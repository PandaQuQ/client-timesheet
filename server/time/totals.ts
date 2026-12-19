import type { UserTotals } from "../../shared/contract";
import { all, type Db } from "../db";
import { addDays, dateWindow, sliceByLocalDay } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";

/** A closed entry's piece inside one ledger-local day, clipped to the requested window. */
export type TotalsProjectFilter = { kind: "none" } | { kind: "ids"; ids: readonly string[] };

export interface UserDaySlice {
  entryId: string;
  userId: string;
  projectId: string | null;
  date: string;
  startMs: number;
  endMs: number;
  minutes: number;
  /** The whole entry's bounds, to tell whether a slice continues from or into a neighbouring piece. */
  entryStartMs: number;
  entryEndMs: number;
}

/**
 * Closed entries of the given users, clipped to the ledger-local window [from 00:00, to+1 00:00) and split at real
 * local midnights (contract 6.3 items 1 to 3). The single source of day slices for totals and the share page.
 * Ordered by user, then start.
 */
export function closedDaySlices(db: Db, userIds: readonly string[], from: string, to: string, tz: string, projectFilter?: TotalsProjectFilter): UserDaySlice[] {
  if (userIds.length === 0) return [];
  const { start, end } = dateWindow(from, to, tz);
  let projectClause = "";
  const projectParams: string[] = [];
  if (projectFilter?.kind === "none") {
    projectClause = " AND project_id IS NULL";
  } else if (projectFilter?.kind === "ids" && projectFilter.ids.length > 0) {
    projectClause = " AND project_id IN (" + projectFilter.ids.map(() => "?").join(",") + ")";
    projectParams.push(...projectFilter.ids);
  }
  const rows = all<{ id: string; user_id: string; project_id: string | null; started_at: string; ended_at: string }>(
    db,
    "SELECT id, user_id, project_id, started_at, ended_at FROM time_entries WHERE status = 'closed' AND user_id IN (" +
      userIds.map(() => "?").join(",") +
      ")" + projectClause + " AND started_at < ? AND ended_at > ? ORDER BY user_id, started_at",
    ...userIds,
    ...projectParams,
    isoSeconds(end),
    isoSeconds(start),
  );
  const out: UserDaySlice[] = [];
  for (const r of rows) {
    const entryStartMs = Date.parse(r.started_at);
    const entryEndMs = Date.parse(r.ended_at);
    const a = Math.max(entryStartMs, start);
    const b = Math.min(entryEndMs, end);
    for (const slice of sliceByLocalDay(a, b, tz)) out.push({ entryId: r.id, userId: r.user_id, projectId: r.project_id, ...slice, entryStartMs, entryEndMs });
  }
  return out;
}

/**
 * Contract 6.3, shared by /api/me/totals, /api/admin/totals and the share page. Closed entries only, clipped to
 * the ledger-local window [from 00:00, to+1 00:00), split at real local midnights (DST days have 23 or 25 hours).
 * Per-user totals, per-day totals and the grand total are all sums of the same day slices, so they always agree.
 */
export function computeTotals(db: Db, userIds: readonly string[], from: string, to: string, tz: string, projectFilter?: TotalsProjectFilter): UserTotals {
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const byDay = new Map<string, Map<string, number>>(dates.map((d) => [d, new Map(userIds.map((u) => [u, 0]))]));

  for (const slice of closedDaySlices(db, userIds, from, to, tz, projectFilter)) {
    const day = byDay.get(slice.date);
    if (day) day.set(slice.userId, (day.get(slice.userId) ?? 0) + slice.minutes);
  }

  const days = dates.map((date) => {
    const m = byDay.get(date)!;
    const byUser = Object.fromEntries(userIds.map((u) => [u, m.get(u) ?? 0]));
    return { date, byUser, totalMinutes: userIds.reduce((n, u) => n + byUser[u], 0) };
  });
  const perUser = userIds.map((userId) => ({ userId, totalMinutes: days.reduce((n, d) => n + d.byUser[userId], 0) }));
  return { perUser, days, grandTotalMinutes: days.reduce((n, d) => n + d.totalMinutes, 0) };
}
