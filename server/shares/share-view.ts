import type { ShareDay, ShareResponse, ShareSlice, ShareUser } from "../../shared/contract";
import { all, type Db } from "../db";
import { isoMinute } from "../lib/ledger-time";
import { projectNamesById } from "../projects/projects";
import { photosByEntry } from "../time/photos";
import { closedDaySlices, computeTotals, type TotalsProjectFilter } from "../time/totals";
import { shareProjects, shareUserIds, type SharePageRow } from "./share-pages";

/**
 * The anonymous share page body (contract 6.2, v1.12). Minutes only: people are page-local keys u1, u2, ... in sort order,
 * never ids or emails. Totals come from the same function as /api/admin/totals (6.3) and the day slices from the same
 * clipping and splitting, in the given ledger timezone (the current settings.ledger_timezone, v1.7 B11), so the
 * per-user, per-day and grand totals always agree with the slices.
 */
export function buildShareView(db: Db, page: SharePageRow, nowMs: number, tz: string): ShareResponse {
  const ids = shareUserIds(db, page.id);
  const keyOf = new Map(ids.map((id, i) => [id, "u" + (i + 1)]));
  const names = new Map(
    all<{ id: string; display_name: string }>(db, "SELECT id, display_name FROM users WHERE id IN (" + ids.map(() => "?").join(",") + ")", ...ids).map((u) => [u.id, u.display_name]),
  );

  const projs = shareProjects(db, page.id);
  const projectFilter: TotalsProjectFilter | undefined = projs.length > 0 ? { kind: "ids", ids: projs.map((p) => p.id) } : undefined;
  const showPhotos = Boolean(page.show_photos);
  const slices = closedDaySlices(db, ids, page.range_start, page.range_end, tz, projectFilter);
  const photoMap = showPhotos ? photosByEntry(db, slices.map((s) => s.entryId)) : null;
  const projNames = projectNamesById(db, slices.map((s) => s.projectId));

  const byUser = new Map<string, Map<string, ShareDay>>(ids.map((id) => [id, new Map()]));
  for (const s of slices) {
    const days = byUser.get(s.userId)!;
    let day = days.get(s.date);
    if (!day) days.set(s.date, (day = { date: s.date, minutes: 0, slices: [] }));
    const slice: ShareSlice = {
      startedAt: isoMinute(s.startMs) as ShareSlice["startedAt"],
      endedAt: isoMinute(s.endMs) as ShareSlice["endedAt"],
      minutes: s.minutes,
      continuesFromPrev: s.entryStartMs < s.startMs,
      continuesToNext: s.entryEndMs > s.endMs,
      projectName: s.projectId ? (projNames.get(s.projectId) ?? null) : null,
      ...(photoMap ? { photos: (photoMap.get(s.entryId) ?? []).map((p) => ({ id: p.id, mime: p.mime })) } : {}),
    };
    day.slices.push(slice);
    day.minutes += s.minutes;
  }

  const users: ShareUser[] = ids.map((id) => {
    const days = [...byUser.get(id)!.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    for (const d of days) d.slices.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
    return { key: keyOf.get(id)!, displayName: names.get(id) ?? "", totalMinutes: days.reduce((n, d) => n + d.minutes, 0), days };
  });

  const t = computeTotals(db, ids, page.range_start, page.range_end, tz, projectFilter);
  return {
    page: {
      title: page.title,
      from: page.range_start,
      to: page.range_end,
      timezone: tz,
      generatedAt: isoMinute(nowMs) as ShareResponse["page"]["generatedAt"],
      showPhotos,
      projects: projs.map((p) => ({ name: p.name })),
    },
    users,
    totals: {
      perUser: t.perUser.map((p) => ({ key: keyOf.get(p.userId)!, totalMinutes: p.totalMinutes })),
      days: t.days.map((d) => ({ date: d.date, byUser: Object.fromEntries(ids.map((id) => [keyOf.get(id)!, d.byUser[id] ?? 0])), totalMinutes: d.totalMinutes })),
      grandTotalMinutes: t.grandTotalMinutes,
    },
  };
}
