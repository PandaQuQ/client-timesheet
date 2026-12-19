import { Router } from "express";
import type { ClockResponse, ClockStatusResponse } from "../../shared/contract";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireSession } from "../http/guards";
import { idempotent } from "../http/idempotency";
import { floorMinute, isoMinute, parseUtcIsoToMinute } from "../lib/ledger-time";
import { DAY, HOUR, isoSeconds } from "../lib/time";
import type { Services } from "../services";
import { NOTE_MAX, PROJECT_MAX, assertNoOverlap, entryJson, entrySnapshot, findOpenEntry, insertEntry, timeInvalid, valuesOf, writeEntry } from "../time/entries";
import { assertCanClockProject } from "../projects/projects";
import { attachEntryPhotos, parsePhotoIds } from "../time/photos";
import { audit } from "./shared";

/** Server time with milliseconds for the client's clock-skew display (contract 5.3); never stored. */
const serverNow = (ms: number) => new Date(ms).toISOString();
const blankToNull = (v: string | undefined) => (v === undefined || v === "" ? null : v);

export const CUSTOM_LOOKBACK_MS = 30 * DAY;
export const CUSTOM_MAX_DURATION_MS = 24 * HOUR;

/** Contract 5.3 + v1.12: clock in/out (optional custom `at` and `photoIds`); Idempotency-Key required. */
export function clockRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);

  r.get("/clock/status", session, h((_req, res) => {
    const { user } = authed(res);
    const open = findOpenEntry(s.db, user.id);
    res.json({ open: open ? entryJson(s.db, open) : null, serverNow: serverNow(s.now()) } satisfies ClockStatusResponse);
  }));

  r.post("/clock/in", session, h((req, res) => {
    const { user } = authed(res);
    idempotent(s, req, res, user.id, "clock/in", () => {
      const b = body<{ projectId?: unknown; project?: string; note?: string; at?: unknown; photoIds?: unknown }>(req, res, {
        projectId: { type: "json", optional: true },
        project: { type: "string", max: PROJECT_MAX, optional: true, trim: true },
        note: { type: "string", max: NOTE_MAX, optional: true, trim: true },
        at: { type: "json", optional: true },
        photoIds: { type: "json", optional: true },
      });

      return tx(s.db, () => {
        const proj = assertCanClockProject(s.db, user.id, b.projectId);
        const parsedAt = b.at === undefined ? null : typeof b.at === "string" ? parseUtcIsoToMinute(b.at) : null;
        if (b.at !== undefined && !parsedAt) throw validationFailed("at");
        const photoIds = parsePhotoIds(b.photoIds);
        const now = s.now();
        let startedAt: string;
        if (parsedAt) {
          const nowMin = floorMinute(now);
          if (parsedAt.ms > nowMin) throw timeInvalid("at", "after_now");
          if (parsedAt.ms < nowMin - CUSTOM_LOOKBACK_MS) throw timeInvalid("at", "before_lookback");
          startedAt = parsedAt.iso;
        } else {
          startedAt = isoMinute(now);
        }
        const open = findOpenEntry(s.db, user.id);
        if (open) throw new ApiError("already_clocked_in", { entryId: open.id, startedAt: open.started_at, serverNow: serverNow(now) });
        assertNoOverlap(s.db, user.id, startedAt, null, null);
        const row = insertEntry(s.db, now, { userId: user.id, startedAt, endedAt: null, project: blankToNull(b.project), projectId: proj.id, note: blankToNull(b.note), source: "clock" });
        attachEntryPhotos(s.db, now, row.id, user.id, photoIds);
        const meta: Record<string, unknown> = {};
        if (parsedAt) {
          meta.customTime = true;
          meta.startedAt = startedAt;
          meta.submittedAt = isoSeconds(now);
        }
        if (photoIds.length > 0) meta.photoIds = photoIds;
        audit(s, res, {
          action: "time_entry.clock_in",
          targetKind: "time_entry",
          targetId: row.id,
          after: entrySnapshot(row),
          ...(Object.keys(meta).length > 0 ? { meta } : {}),
        });
        return { status: 201, body: { entry: entryJson(s.db, row), serverNow: serverNow(now) } satisfies ClockResponse };
      });
    });
  }));

  r.post("/clock/out", session, h((req, res) => {
    const { user } = authed(res);
    idempotent(s, req, res, user.id, "clock/out", () => {
      const b = body<{ note?: string; at?: unknown; photoIds?: unknown }>(req, res, {
        note: { type: "string", max: NOTE_MAX, optional: true, trim: true },
        at: { type: "json", optional: true },
        photoIds: { type: "json", optional: true },
      });
      const parsedAt = b.at === undefined ? null : typeof b.at === "string" ? parseUtcIsoToMinute(b.at) : null;
      if (b.at !== undefined && !parsedAt) throw validationFailed("at");
      const photoIds = parsePhotoIds(b.photoIds);

      return tx(s.db, () => {
        const now = s.now();
        let endedAt: string;
        if (parsedAt) {
          const nowMin = floorMinute(now);
          if (parsedAt.ms > nowMin) throw timeInvalid("at", "after_now");
          if (parsedAt.ms < nowMin - CUSTOM_LOOKBACK_MS) throw timeInvalid("at", "before_lookback");
          endedAt = parsedAt.iso;
        } else {
          endedAt = isoMinute(now);
        }
        const open = findOpenEntry(s.db, user.id);
        if (!open) throw new ApiError("not_clocked_in", { serverNow: serverNow(now) });
        if (endedAt <= open.started_at) {
          throw new ApiError("entry_too_short", { entryId: open.id, startedAt: open.started_at, serverNow: serverNow(now) });
        }
        if (parsedAt && parsedAt.ms - Date.parse(open.started_at) > CUSTOM_MAX_DURATION_MS) {
          throw timeInvalid("endedAt", "too_long");
        }
        assertNoOverlap(s.db, user.id, open.started_at, endedAt, open.id);
        attachEntryPhotos(s.db, now, open.id, user.id, photoIds);
        const note = open.note ?? blankToNull(b.note);
        const row = writeEntry(s.db, now, open, { ...valuesOf(open), endedAt, note, status: "closed" });
        const meta: Record<string, unknown> = {};
        if (parsedAt) {
          meta.customTime = true;
          meta.endedAt = endedAt;
          meta.submittedAt = isoSeconds(now);
        }
        if (photoIds.length > 0) meta.photoIds = photoIds;
        audit(s, res, {
          action: "time_entry.clock_out",
          targetKind: "time_entry",
          targetId: row.id,
          before: entrySnapshot(open),
          after: entrySnapshot(row),
          ...(Object.keys(meta).length > 0 ? { meta } : {}),
        });
        return { status: 200, body: { entry: entryJson(s.db, row), serverNow: serverNow(now) } satisfies ClockResponse };
      });
    });
  }));

  return r;
}
