import type { TimeEntry, TimeEntryRange, TimeValidationReason } from "../../shared/contract";
import { latestChangeRequests } from "../change-requests/latest";
import { all, get, run, type Db } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { decodeCursor } from "../http/pagination";
import { DEFAULT_LEDGER_TZ, addDays, isoMinute, localMidnight, parseIsoMinute } from "../lib/ledger-time";
import { ulid } from "../lib/ids";
import { MINUTE, isoSeconds } from "../lib/time";
import { charLength } from "../http/validate";
import { projectNamesById } from "../projects/projects";
import { photosByEntry } from "./photos";

/** time_entries repository and rules (contract 1.4, 5.3, v1.4 G2/D1/D2). Callers own the transaction. */
export type EntryStatus = TimeEntry["status"];

export interface EntryRow {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  duration_minutes: number | null;
  project: string | null;
  project_id: string | null;
  note: string | null;
  status: EntryStatus;
  source: "clock" | "admin" | "manual";
  version: number;
  created_at: string;
  updated_at: string;
}

export const PROJECT_MAX = 80;
export const NOTE_MAX = 500;

/** The entry fields without latestChangeRequest: what audit before/after and applied_before/after store. */
export type EntrySnapshot = Omit<TimeEntry, "latestChangeRequest" | "photos" | "projectName">;

export function entrySnapshot(r: EntryRow): EntrySnapshot {
  return {
    id: r.id,
    userId: r.user_id,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    durationMinutes: r.duration_minutes,
    project: r.project,
    projectId: r.project_id,
    note: r.note,
    status: r.status,
    source: r.source,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Entries as API JSON, each with its latestChangeRequest (one query for the whole list). */
export function entriesJson(db: Db, rows: readonly EntryRow[]): TimeEntry[] {
  const ids = rows.map((r) => r.id);
  const latest = latestChangeRequests(db, "time_entry", ids);
  const photos = photosByEntry(db, ids);
  const projNames = projectNamesById(db, rows.map((r) => r.project_id));
  return rows.map((r) => ({
    ...entrySnapshot(r),
    projectName: r.project_id ? (projNames.get(r.project_id) ?? null) : null,
    photos: photos.get(r.id) ?? [],
    latestChangeRequest: latest.get(r.id) ?? null,
  }));
}

export function entryJson(db: Db, row: EntryRow): TimeEntry {
  return entriesJson(db, [row])[0];
}

export function findEntry(db: Db, id: string): EntryRow | undefined {
  return get<EntryRow>(db, "SELECT * FROM time_entries WHERE id = ?", id);
}

export function findOpenEntry(db: Db, userId: string): EntryRow | undefined {
  return get<EntryRow>(db, "SELECT * FROM time_entries WHERE user_id = ? AND status = 'open'", userId);
}

/**
 * The first open/closed entry of the user that overlaps [startedAt, endedAt) (v1.4 D1: half-open, touching is not
 * overlap; an open entry and endedAt = null both mean +infinity; void entries never count).
 */
export function findOverlap(db: Db, userId: string, startedAt: string, endedAt: string | null, excludeId: string | null): EntryRow | undefined {
  return get<EntryRow>(
    db,
    "SELECT * FROM time_entries WHERE user_id = ? AND status IN ('open','closed') AND id <> ? AND (ended_at IS NULL OR ended_at > ?) AND (? IS NULL OR started_at < ?) ORDER BY started_at, id LIMIT 1",
    userId,
    excludeId ?? "",
    startedAt,
    endedAt,
    endedAt,
  );
}

/** 409 entry_overlap with details.conflicting (endedAt null when the conflicting entry is open, v1.4 G2). */
export function assertNoOverlap(db: Db, userId: string, startedAt: string, endedAt: string | null, excludeId: string | null): void {
  const c = findOverlap(db, userId, startedAt, endedAt, excludeId);
  if (!c) return;
  const conflicting: TimeEntryRange = { id: c.id, startedAt: c.started_at, endedAt: c.ended_at };
  throw new ApiError("entry_overlap", { conflicting });
}

export function durationMinutes(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null;
  return Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / MINUTE);
}

export function insertEntry(
  db: Db,
  nowMs: number,
  e: { userId: string; startedAt: string; endedAt: string | null; project: string | null; projectId?: string | null; note: string | null; source: "clock" | "admin" | "manual" },
): EntryRow {
  const id = ulid(nowMs);
  const at = isoSeconds(nowMs);
  run(
    db,
    "INSERT INTO time_entries(id, user_id, started_at, ended_at, duration_minutes, project, project_id, note, status, source, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)",
    id,
    e.userId,
    e.startedAt,
    e.endedAt,
    durationMinutes(e.startedAt, e.endedAt),
    e.project,
    e.projectId ?? null,
    e.note,
    e.endedAt ? "closed" : "open",
    e.source,
    at,
    at,
  );
  return findEntry(db, id)!;
}

export interface EntryValues {
  startedAt: string;
  endedAt: string | null;
  project: string | null;
  projectId?: string | null;
  note: string | null;
  status: EntryStatus;
}

/** Writes new values, recomputes the duration and bumps version (every change counts, v1.4 D2). */
export function writeEntry(db: Db, nowMs: number, row: EntryRow, v: EntryValues): EntryRow {
  run(
    db,
    "UPDATE time_entries SET started_at = ?, ended_at = ?, duration_minutes = ?, project = ?, project_id = ?, note = ?, status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
    v.startedAt,
    v.endedAt,
    durationMinutes(v.startedAt, v.endedAt),
    v.project,
    v.projectId !== undefined ? v.projectId : row.project_id,
    v.note,
    v.status,
    isoSeconds(nowMs),
    row.id,
    row.version,
  );
  return findEntry(db, row.id)!;
}

export function valuesOf(row: EntryRow): EntryValues {
  return { startedAt: row.started_at, endedAt: row.ended_at, project: row.project, projectId: row.project_id, note: row.note, status: row.status };
}

/** v1.5: 422 for a time rule carries details.reason so the client never has to guess from its own clock. */
export type TimeInvalidReason = TimeValidationReason;
export function timeInvalid(field: "at" | "startedAt" | "endedAt", reason: TimeInvalidReason): ApiError {
  return new ApiError("validation_failed", { field, reason });
}

/** A time-entry diff (admin PATCH and change requests; contract 5.5 whitelist). Only given keys are present. */
export interface EntryDiff {
  startedAt?: string;
  endedAt?: string;
  project?: string | null;
  note?: string | null;
}

export const ENTRY_DIFF_KEYS = ["startedAt", "endedAt", "project", "note"] as const;

/** Validates field types and formats of a diff object; unknown keys -> 422 with that key as field. */
export function parseEntryDiff(input: Record<string, unknown>, unknownField?: string): EntryDiff {
  const out: EntryDiff = {};
  for (const [k, v] of Object.entries(input)) {
    switch (k) {
      case "startedAt":
      case "endedAt":
        if (typeof v !== "string" || parseIsoMinute(v) === null) throw validationFailed(k);
        out[k] = v;
        break;
      case "project":
      case "note": {
        const max = k === "project" ? PROJECT_MAX : NOTE_MAX;
        if (v === null) {
          out[k] = null;
          break;
        }
        if (typeof v !== "string") throw validationFailed(k);
        const t = v.trim();
        if (charLength(t) > max) throw validationFailed(k);
        out[k] = t === "" ? null : t;
        break;
      }
      default:
        throw validationFailed(unknownField ?? k);
    }
  }
  return out;
}

/**
 * Applies a diff to an entry and checks the result (contract 5.3/5.6, v1.4 G2): every given time must be at or
 * before the server's current minute, and endedAt must be after startedAt (422 field endedAt). An open entry
 * stays open unless the diff gives endedAt, which closes it.
 */
export function applyEntryDiff(base: EntryValues, diff: EntryDiff, nowMs: number): EntryValues {
  const nowMinute = isoMinute(nowMs);
  for (const k of ["startedAt", "endedAt"] as const) {
    const v = diff[k];
    if (v !== undefined && v > nowMinute) throw timeInvalid(k, "after_now");
  }
  const next: EntryValues = {
    startedAt: diff.startedAt ?? base.startedAt,
    endedAt: diff.endedAt ?? base.endedAt,
    project: diff.project !== undefined ? diff.project : base.project,
    projectId: base.projectId,
    note: diff.note !== undefined ? diff.note : base.note,
    status: base.status,
  };
  if (next.endedAt !== null && next.endedAt <= next.startedAt) throw timeInvalid("endedAt", "before_start");
  if (next.status === "open" && next.endedAt !== null) next.status = "closed";
  return next;
}

/**
 * The part of an admin PATCH diff whose values differ from the entry (PM 2026-12-13): unchanged fields are
 * dropped, so only changed fields are written and audited. An empty result means a no-op PATCH.
 */
export function changedEntryDiff(row: EntryRow, diff: EntryDiff): EntryDiff {
  const out: EntryDiff = {};
  if (diff.startedAt !== undefined && diff.startedAt !== row.started_at) out.startedAt = diff.startedAt;
  if (diff.endedAt !== undefined && diff.endedAt !== row.ended_at) out.endedAt = diff.endedAt;
  if (diff.project !== undefined && diff.project !== row.project) out.project = diff.project;
  if (diff.note !== undefined && diff.note !== row.note) out.note = diff.note;
  return out;
}

/** Audit before/after holding only the listed fields of the entry (plus durationMinutes and status, which follow from them). */
export function entryFieldAudit(r: EntryRow, fields: readonly string[], other: EntryRow): Record<string, unknown> {
  const snap = entrySnapshot(r) as unknown as Record<string, unknown>;
  const keys = new Set(fields);
  if (other.duration_minutes !== r.duration_minutes) keys.add("durationMinutes");
  if (other.status !== r.status) keys.add("status");
  return Object.fromEntries([...keys].filter((k) => k in snap).map((k) => [k, snap[k]]));
}

/** True when the diff changes at least one value. */
export function entryDiffChanges(row: EntryRow, diff: EntryDiff): boolean {
  return (
    (diff.startedAt !== undefined && diff.startedAt !== row.started_at) ||
    (diff.endedAt !== undefined && diff.endedAt !== row.ended_at) ||
    (diff.project !== undefined && diff.project !== row.project) ||
    (diff.note !== undefined && diff.note !== row.note)
  );
}

export type EntryProjectFilter = { kind: "none" } | { kind: "id"; id: string };

export interface EntryListQuery {
  userId?: string;
  projectFilter?: EntryProjectFilter;
  from?: string;
  to?: string;
  status?: EntryStatus;
  limit: number;
  cursor?: string;
  tz?: string;
}

/**
 * Entries that intersect the ledger-local [from, to] window, whole (not clipped). Void entries only when
 * status=void is asked for (v1.4). Sorted started_at DESC, id DESC; returns limit+1 rows for page().
 */
export function listEntries(db: Db, q: EntryListQuery): EntryRow[] {
  const tz = q.tz ?? DEFAULT_LEDGER_TZ;
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.userId !== undefined) {
    where.push("user_id = ?");
    params.push(q.userId);
  }
  if (q.projectFilter) {
    if (q.projectFilter.kind === "none") where.push("project_id IS NULL");
    else {
      where.push("project_id = ?");
      params.push(q.projectFilter.id);
    }
  }
  if (q.status !== undefined) {
    where.push("status = ?");
    params.push(q.status);
  } else where.push("status <> 'void'");
  if (q.from !== undefined) {
    where.push("(ended_at IS NULL OR ended_at > ?)");
    params.push(isoSeconds(localMidnight(q.from, tz)));
  }
  if (q.to !== undefined) {
    where.push("started_at < ?");
    params.push(isoSeconds(localMidnight(addDays(q.to, 1), tz)));
  }
  const c = decodeCursor(q.cursor);
  if (c) {
    where.push("(started_at < ? OR (started_at = ? AND id < ?))");
    params.push(c.sortKey, c.sortKey, c.id);
  }
  return all<EntryRow>(
    db,
    "SELECT * FROM time_entries" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY started_at DESC, id DESC LIMIT ?",
    ...params,
    q.limit + 1,
  );
}

