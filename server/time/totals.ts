import type { UserTotals } from "../../shared/contract";
import { all, type Db } from "../db";
import { addDays, dateWindow, splitByLocalDay } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";

/**
 * Contract 6.3, shared by /api/me/totals, /api/admin/totals and (M4) the share page. Closed entries only, clipped to
 * the ledger-local window [from 00:00, to+1 00:00), split at real local midnights (DST days have 23 or 25 hours).
 * Per-user totals, per-day totals and the grand total are all sums of the same day slices, so they always agree.
 */
export function computeTotals(db: Db, userIds: readonly string[], from: string, to: string, tz: string): UserTotals {
  const { start, end } = dateWindow(from, to, tz);
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const byDay = new Map<string, Map<string, number>>(dates.map((d) => [d, new Map(userIds.map((u) => [u, 0]))]));

  if (userIds.length > 0) {
    const rows = all<{ user_id: string; started_at: string; ended_at: string }>(
      db,
      "SELECT user_id, started_at, ended_at FROM time_entries WHERE status = 'closed' AND user_id IN (" +
        userIds.map(() => "?").join(",") +
        ") AND started_at < ? AND ended_at > ?",
      ...userIds,
      isoSeconds(end),
      isoSeconds(start),
    );
    for (const r of rows) {
      const a = Math.max(Date.parse(r.started_at), start);
      const b = Math.min(Date.parse(r.ended_at), end);
      for (const slice of splitByLocalDay(a, b, tz)) {
        const day = byDay.get(slice.date);
        if (day) day.set(r.user_id, (day.get(r.user_id) ?? 0) + slice.minutes);
      }
    }
  }

  const days = dates.map((date) => {
    const m = byDay.get(date)!;
    const byUser = Object.fromEntries(userIds.map((u) => [u, m.get(u) ?? 0]));
    return { date, byUser, totalMinutes: userIds.reduce((n, u) => n + byUser[u], 0) };
  });
  const perUser = userIds.map((userId) => ({ userId, totalMinutes: days.reduce((n, d) => n + d.byUser[userId], 0) }));
  return { perUser, days, grandTotalMinutes: days.reduce((n, d) => n + d.totalMinutes, 0) };
}
