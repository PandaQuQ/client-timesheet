import { Router } from "express";
import type { ClockResponse, ClockStatusResponse } from "../../shared/contract";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError } from "../http/errors";
import { body, requireSession } from "../http/guards";
import { idempotent } from "../http/idempotency";
import { isoMinute } from "../lib/ledger-time";
import type { Services } from "../services";
import { NOTE_MAX, PROJECT_MAX, assertNoOverlap, entryJson, entrySnapshot, findOpenEntry, insertEntry, valuesOf, writeEntry } from "../time/entries";
import { audit } from "./shared";

/** Server time with milliseconds for the client's clock-skew display (contract 5.3); never stored. */
const serverNow = (ms: number) => new Date(ms).toISOString();
const blankToNull = (v: string | undefined) => (v === undefined || v === "" ? null : v);

/** Contract 5.3: clock in/out use server time truncated to the minute; Idempotency-Key required. */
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
      const b = body<{ project?: string; note?: string }>(req, res, {
        project: { type: "string", max: PROJECT_MAX, optional: true, trim: true },
        note: { type: "string", max: NOTE_MAX, optional: true, trim: true },
      });
      return tx(s.db, () => {
        const now = s.now();
        const open = findOpenEntry(s.db, user.id);
        if (open) throw new ApiError("already_clocked_in", { entryId: open.id, startedAt: open.started_at, serverNow: serverNow(now) });
        const startedAt = isoMinute(now);
        // Unreachable under v1.4 G2 (stored times are never after the current minute); kept as a guard.
        assertNoOverlap(s.db, user.id, startedAt, null, null);
        const row = insertEntry(s.db, now, { userId: user.id, startedAt, endedAt: null, project: blankToNull(b.project), note: blankToNull(b.note), source: "clock" });
        audit(s, res, { action: "time_entry.clock_in", targetKind: "time_entry", targetId: row.id, after: entrySnapshot(row) });
        return { status: 201, body: { entry: entryJson(s.db, row), serverNow: serverNow(now) } satisfies ClockResponse };
      });
    });
  }));

  r.post("/clock/out", session, h((req, res) => {
    const { user } = authed(res);
    idempotent(s, req, res, user.id, "clock/out", () => {
      const b = body<{ note?: string }>(req, res, { note: { type: "string", max: NOTE_MAX, optional: true, trim: true } });
      return tx(s.db, () => {
        const now = s.now();
        const open = findOpenEntry(s.db, user.id);
        if (!open) throw new ApiError("not_clocked_in", { serverNow: serverNow(now) });
        const endedAt = isoMinute(now);
        if (endedAt <= open.started_at) {
          throw new ApiError("entry_too_short", { entryId: open.id, startedAt: open.started_at, serverNow: serverNow(now) });
        }
        const note = open.note ?? blankToNull(b.note);
        const row = writeEntry(s.db, now, open, { ...valuesOf(open), endedAt, note, status: "closed" });
        audit(s, res, { action: "time_entry.clock_out", targetKind: "time_entry", targetId: row.id, before: entrySnapshot(open), after: entrySnapshot(row) });
        return { status: 200, body: { entry: entryJson(s.db, row), serverNow: serverNow(now) } satisfies ClockResponse };
      });
    });
  }));

  return r;
}
