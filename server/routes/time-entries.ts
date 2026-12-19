import { Router } from "express";
import type { AuditAction, ClockResponse, TimeEntry } from "../../shared/contract";
import { pendingFor } from "../change-requests/change-requests";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { idempotent } from "../http/idempotency";
import { page, parseLimit } from "../http/pagination";
import { parseDateRange } from "../http/ranges";
import { canRead, scopeUserId } from "../http/scope";
import { parseQuery } from "../http/validate";
import { floorMinute, parseUtcIsoToMinute } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";
import type { Services } from "../services";
import {
  ENTRY_DIFF_KEYS,
  NOTE_MAX,
  changedEntryDiff,
  entryFieldAudit,
  applyEntryDiff,
  assertNoOverlap,
  entriesJson,
  entryJson,
  entrySnapshot,
  findEntry,
  insertEntry,
  listEntries,
  parseEntryDiff,
  timeInvalid,
  valuesOf,
  writeEntry,
  type EntryStatus,
} from "../time/entries";
import { assertCanClockProject, findProject, isMemberAssigned } from "../projects/projects";
import { attachEntryPhotos, parsePhotoIds } from "../time/photos";
import type { EntryProjectFilter } from "../time/entries";
import { ledgerTimezone } from "../users/onboarding";
import { findUserById } from "../users/users";
import { parseReason } from "./admin-shared";
import { CUSTOM_LOOKBACK_MS, CUSTOM_MAX_DURATION_MS } from "./clock";
import { audit } from "./shared";

const STATUSES: EntryStatus[] = ["open", "closed", "void"];
const SELF_VOID_WINDOW_MS = 15 * 60_000;
const SELF_VOID_AUDIT: AuditAction = "time_entry.self_voided";
const MANUAL_AUDIT: AuditAction = "time_entry.manual_created";

/** Contract 5.3 (lists, detail) and the time-entry half of 5.6 (admin create, edit, void). */
export function timeEntryRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);
  const admin = [session, requireAdmin()];

  r.get("/time-entries", session, h((req, res) => {
    const { user } = authed(res);
    const q = parseQuery(req.query as Record<string, unknown>, ["userId", "projectId", "from", "to", "status", "limit", "cursor"]);
    if (q.status !== undefined && !STATUSES.includes(q.status as EntryStatus)) throw validationFailed("status");
    let projectFilter: EntryProjectFilter | undefined;
    if (q.projectId !== undefined) {
      if (q.projectId === "none") projectFilter = { kind: "none" };
      else {
        if (user.role !== "admin" && !isMemberAssigned(s.db, user.id, q.projectId)) throw new ApiError("project_not_assigned");
        projectFilter = { kind: "id", id: q.projectId };
      }
    }
    const range = parseDateRange(q.from, q.to);
    const limit = parseLimit(q.limit);
    const rows = listEntries(s.db, { userId: scopeUserId(user, q.userId), projectFilter, ...range, status: q.status as EntryStatus | undefined, limit, cursor: q.cursor, tz: ledgerTimezone(s.db) });
    const p = page(rows, limit, (e) => [e.started_at, e.id]);
    res.json({ items: entriesJson(s.db, p.items), nextCursor: p.nextCursor });
  }));


  r.post("/time-entries/manual", session, h((req, res) => {
    const { user } = authed(res);
    idempotent(s, req, res, user.id, "time-entries/manual", () => {
      const b = body<{ projectId?: unknown; startedAt: unknown; endedAt: unknown; note?: string; photoIds?: unknown }>(req, res, {
        projectId: { type: "json", optional: true },
        startedAt: { type: "json" },
        endedAt: { type: "json" },
        note: { type: "string", max: NOTE_MAX, optional: true, trim: true },
        photoIds: { type: "json", optional: true },
      });

      return tx(s.db, () => {
        const proj = assertCanClockProject(s.db, user.id, b.projectId);
        const start = typeof b.startedAt === "string" ? parseUtcIsoToMinute(b.startedAt) : null;
        if (!start) throw validationFailed("startedAt");
        const end = typeof b.endedAt === "string" ? parseUtcIsoToMinute(b.endedAt) : null;
        if (!end) throw validationFailed("endedAt");
        const photoIds = parsePhotoIds(b.photoIds);
        const now = s.now();
        const nowMin = floorMinute(now);
        if (start.ms > nowMin) throw timeInvalid("startedAt", "after_now");
        if (end.ms > nowMin) throw timeInvalid("endedAt", "after_now");
        if (start.ms < nowMin - CUSTOM_LOOKBACK_MS) throw timeInvalid("startedAt", "before_lookback");
        if (end.ms < nowMin - CUSTOM_LOOKBACK_MS) throw timeInvalid("endedAt", "before_lookback");
        if (end.ms <= start.ms) throw timeInvalid("endedAt", "before_start");
        if (end.ms - start.ms > CUSTOM_MAX_DURATION_MS) throw timeInvalid("endedAt", "too_long");
        assertNoOverlap(s.db, user.id, start.iso, end.iso, null);
        const note = b.note === undefined || b.note === "" ? null : b.note;
        const row = insertEntry(s.db, now, { userId: user.id, startedAt: start.iso, endedAt: end.iso, project: null, projectId: proj.id, note, source: "manual" });
        attachEntryPhotos(s.db, now, row.id, user.id, photoIds);
        const meta: Record<string, unknown> = {
          customTime: true,
          startedAt: start.iso,
          endedAt: end.iso,
          submittedAt: isoSeconds(now),
          ...(photoIds.length > 0 ? { photoIds } : {}),
        };
        audit(s, res, { action: MANUAL_AUDIT, targetKind: "time_entry", targetId: row.id, after: entrySnapshot(row), meta });
        return { status: 201, body: { entry: entryJson(s.db, row), serverNow: new Date(now).toISOString() } satisfies ClockResponse };
      });
    });
  }));

  r.get("/time-entries/:id", session, h((req, res) => {
    const { user } = authed(res);
    const row = findEntry(s.db, String(req.params.id));
    if (!row || !canRead(user, row.user_id)) throw new ApiError("not_found");
    res.json(entryJson(s.db, row) satisfies TimeEntry);
  }));

  r.post("/time-entries/:id/self-void", session, h((req, res) => {
    const { user } = authed(res);
    const id = String(req.params.id);
    // Contract v1.10 order: 404 (missing or not owner) -> 422 (body) -> 422 (already void) -> 409 version_conflict -> 409 change_request_pending -> 409 void_window_expired.
    const existing = findEntry(s.db, id);
    if (!existing || existing.user_id !== user.id) throw new ApiError("not_found");
    const b = body<{ expectedVersion: number }>(req, res, {
      expectedVersion: { type: "int", min: 1, max: Number.MAX_SAFE_INTEGER },
    });
    const out = tx(s.db, () => {
      const row = findEntry(s.db, id);
      if (!row || row.user_id !== user.id) throw new ApiError("not_found");
      if (row.status === "void") throw validationFailed("status");
      if (row.version !== b.expectedVersion) throw new ApiError("version_conflict");
      if (pendingFor(s.db, "time_entry", row.id)) throw new ApiError("change_request_pending");
      const now = s.now();
      if (row.status === "closed" && now - Date.parse(row.ended_at!) > SELF_VOID_WINDOW_MS) {
        throw new ApiError("void_window_expired");
      }
      const next = writeEntry(s.db, now, row, { ...valuesOf(row), status: "void" });
      audit(s, res, {
        action: SELF_VOID_AUDIT,
        targetKind: "time_entry",
        targetId: row.id,
        before: entrySnapshot(row),
        after: entrySnapshot(next),
      });
      return entryJson(s.db, next) satisfies TimeEntry;
    });
    res.json(out);
  }));

  r.post("/admin/time-entries", ...admin, h((req, res) => {
    const raw = body<Record<string, unknown>>(req, res, {
      userId: { type: "string", min: 1, max: 64 },
      startedAt: { type: "json" },
      endedAt: { type: "json" },
      project: { type: "json", optional: true },
      projectId: { type: "json", optional: true },
      note: { type: "json", optional: true },
      reason: { type: "json" },
    });
    const { userId, reason: rawReason, projectId: rawProjectId, ...fields } = raw;
    const reason = parseReason(rawReason);
    const diff = parseEntryDiff(fields);
    const out = tx(s.db, () => {
      if (!findUserById(s.db, String(userId))) throw validationFailed("userId");
      let projectId: string | null = null;
      if (rawProjectId !== undefined && rawProjectId !== null) {
        if (typeof rawProjectId !== "string" || !findProject(s.db, rawProjectId)) throw validationFailed("projectId");
        projectId = rawProjectId;
      }
      const now = s.now();
      // Admin create and edit share the same time rules: applied as a diff onto an empty closed entry.
      const v = applyEntryDiff({ startedAt: diff.startedAt!, endedAt: diff.endedAt!, project: null, projectId, note: null, status: "closed" }, diff, now);
      assertNoOverlap(s.db, String(userId), v.startedAt, v.endedAt, null);
      const row = insertEntry(s.db, now, { userId: String(userId), startedAt: v.startedAt, endedAt: v.endedAt, project: v.project, projectId, note: v.note, source: "admin" });
      audit(s, res, { action: "time_entry.admin_created", targetKind: "time_entry", targetId: row.id, before: null, after: entrySnapshot(row), meta: { reason } });
      return entryJson(s.db, row);
    });
    res.status(201).json(out);
  }));

  r.patch("/admin/time-entries/:id", ...admin, h((req, res) => {
    const raw = body<Record<string, unknown>>(req, res, {
      startedAt: { type: "json", optional: true },
      endedAt: { type: "json", optional: true },
      project: { type: "json", optional: true },
      projectId: { type: "json", optional: true },
      note: { type: "json", optional: true },
      reason: { type: "json" },
      expectedVersion: { type: "int", min: 1, max: Number.MAX_SAFE_INTEGER, optional: true },
    });
    const { reason: rawReason, expectedVersion, projectId: rawProjectId, ...fields } = raw;
    const reason = parseReason(rawReason);
    const diff = parseEntryDiff(fields);
    const hasProjectId = "projectId" in raw;
    if (!ENTRY_DIFF_KEYS.some((k) => k in diff) && !hasProjectId) throw validationFailed("body");
    const out = tx(s.db, () => {
      const row = findEntry(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      if (row.status === "void") throw validationFailed("status");
      if (expectedVersion !== undefined && expectedVersion !== row.version) throw new ApiError("version_conflict");
      let nextProjectId: string | null | undefined;
      if (hasProjectId) {
        if (rawProjectId === null) nextProjectId = null;
        else if (typeof rawProjectId === "string" && findProject(s.db, rawProjectId)) nextProjectId = rawProjectId;
        else throw validationFailed("projectId");
      }
      const now = s.now();
      // The submitted times are validated even when unchanged; then only the fields that really change are kept.
      applyEntryDiff(valuesOf(row), diff, now);
      const changed = changedEntryDiff(row, diff);
      const projectIdChanged = nextProjectId !== undefined && nextProjectId !== row.project_id;
      if (Object.keys(changed).length === 0 && !projectIdChanged) throw validationFailed("body");
      const v = applyEntryDiff(valuesOf(row), changed, now);
      if (projectIdChanged) v.projectId = nextProjectId;
      assertNoOverlap(s.db, row.user_id, v.startedAt, v.endedAt, row.id);
      const next = writeEntry(s.db, now, row, v);
      const changedFields = [...Object.keys(changed), ...(projectIdChanged ? ["projectId"] : [])];
      audit(s, res, { action: "time_entry.admin_edited", targetKind: "time_entry", targetId: row.id, before: entryFieldAudit(row, changedFields, next), after: entryFieldAudit(next, changedFields, row), meta: { reason } });
      return entryJson(s.db, next);
    });
    res.json(out);
  }));

  r.post("/admin/time-entries/:id/void", ...admin, h((req, res) => {
    const b = body<{ reason: unknown }>(req, res, { reason: { type: "json" } });
    const reason = parseReason(b.reason);
    const out = tx(s.db, () => {
      const row = findEntry(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      if (row.status === "void") throw validationFailed("status");
      const next = writeEntry(s.db, s.now(), row, { ...valuesOf(row), status: "void" });
      audit(s, res, { action: "time_entry.voided", targetKind: "time_entry", targetId: row.id, before: entrySnapshot(row), after: entrySnapshot(next), meta: { reason } });
      return entryJson(s.db, next);
    });
    res.json(out);
  }));

  return r;
}

