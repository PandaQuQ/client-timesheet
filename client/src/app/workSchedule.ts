import type { Id, TimeEntry } from "@shared/contract";
import {
  SYSTEM_DEFAULT_WORK_SCHEDULE,
  type SplitOvertimeSegment,
  type SplitOvertimeSegmentKind,
  type WorkSchedule,
  type WorkScheduleResponse,
  type WorkScheduleSource,
  type Workday,
} from "../api/timesheet";
import { addDays, localDate, toIsoMinute, weekdayOf, zonedToUtcMs } from "./time";

export const ALL_WORKDAYS: readonly Workday[] = [1, 2, 3, 4, 5, 6, 7];

/** Convert JS Date weekday (0=Sun..6=Sat) from weekdayOf() to ISO weekday (1=Mon..7=Sun). */
export function isoWeekdayOf(date: string): Workday {
  const d = weekdayOf(date);
  return (d === 0 ? 7 : d) as Workday;
}

export function resolveEffectiveSchedule(
  ws: WorkScheduleResponse | null,
  projectId: Id | null,
): { schedule: WorkSchedule; source: WorkScheduleSource } {
  if (ws && projectId) {
    const ov = ws.projectOverrides.find((o) => o.projectId === projectId);
    if (ov) return { schedule: ov.schedule, source: "project_override" };
  }
  if (ws?.defaultSchedule) {
    return { schedule: ws.defaultSchedule, source: "user_default" };
  }
  return {
    schedule: ws?.systemFallback ?? SYSTEM_DEFAULT_WORK_SCHEDULE,
    source: "system_fallback",
  };
}

function parseHmMinutes(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Pure local-TZ segment splitter matching backend v2.8 rules:
 * - Normal daytime shift (startTime < endTime): regular window [date startTime, date endTime] on workdays.
 * - Overnight shift (endTime < startTime): regular window [date startTime, nextDate endTime] on workdays.
 * - Non-workdays: entire portion is non_workday_overtime.
 * - Preserves total duration minutes strictly (sum === endedAt - startedAt).
 */
export function computeSplitOvertimeSegments(
  startedAt: string,
  endedAt: string,
  schedule: WorkSchedule,
  tz: string,
): SplitOvertimeSegment[] {
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

  const startMin = parseHmMinutes(schedule.startTime);
  const endMin = parseHmMinutes(schedule.endTime);
  const overnight = endMin < startMin;
  const workdaySet = new Set<number>(schedule.workdays);

  // Collect all regular shift windows that could intersect [startMs, endMs]
  const startDate = localDate(startMs, tz);
  const endDate = localDate(endMs, tz);
  const windows: { from: number; to: number }[] = [];

  let cursorDate = addDays(startDate, -1);
  const stopDate = addDays(endDate, 1);
  for (let guard = 0; guard < 16; guard++) {
    if (workdaySet.has(isoWeekdayOf(cursorDate))) {
      const winStart = zonedToUtcMs(cursorDate, schedule.startTime, tz);
      const winEndDate = overnight ? addDays(cursorDate, 1) : cursorDate;
      const winEnd = zonedToUtcMs(winEndDate, schedule.endTime, tz);
      if (winEnd > winStart && winEnd > startMs && winStart < endMs) {
        windows.push({ from: Math.max(winStart, startMs), to: Math.min(winEnd, endMs) });
      }
    }
    if (cursorDate === stopDate) break;
    cursorDate = addDays(cursorDate, 1);
  }

  windows.sort((a, b) => a.from - b.from);

  // Build ordered segments covering [startMs, endMs]
  const raw: { from: number; to: number; isOvertime: boolean; kind: SplitOvertimeSegmentKind }[] = [];
  if (windows.length === 0) {
    // Either non-workday or completely outside shift on a workday
    const startIsWorkday = workdaySet.has(isoWeekdayOf(startDate));
    let kind: SplitOvertimeSegmentKind = "non_workday_overtime";
    if (startIsWorkday) {
      const winStart = zonedToUtcMs(startDate, schedule.startTime, tz);
      kind = endMs <= winStart ? "early_overtime" : "late_overtime";
    }
    raw.push({ from: startMs, to: endMs, isOvertime: true, kind });
  } else {
    let pos = startMs;
    for (let i = 0; i < windows.length; i++) {
      const w = windows[i];
      if (w.from > pos) {
        raw.push({
          from: pos,
          to: w.from,
          isOvertime: true,
          kind: i === 0 ? "early_overtime" : "late_overtime",
        });
      }
      if (w.to > w.from) {
        raw.push({ from: w.from, to: w.to, isOvertime: false, kind: "regular" });
      }
      pos = Math.max(pos, w.to);
    }
    if (pos < endMs) {
      raw.push({ from: pos, to: endMs, isOvertime: true, kind: "late_overtime" });
    }
  }

  // Filter zero-minute slices and convert to SplitOvertimeSegment
  const segments: SplitOvertimeSegment[] = [];
  for (const r of raw) {
    const mins = Math.round((r.to - r.from) / 60_000);
    if (mins <= 0) continue;
    segments.push({
      startedAt: toIsoMinute(r.from),
      endedAt: toIsoMinute(r.to),
      durationMinutes: mins,
      isOvertime: r.isOvertime,
      kind: r.kind,
    });
  }
  return segments;
}

/** Whether the entry is eligible to show the one-click "Split overtime" button. */
export function canOfferOvertimeSplit(
  entry: TimeEntry,
  ws: WorkScheduleResponse | null,
  tz: string,
): boolean {
  if (entry.status !== "closed" || !entry.endedAt) return false;
  if (entry.settled) return false;
  if (entry.latestChangeRequest?.status === "pending") return false;
  const { schedule } = resolveEffectiveSchedule(ws, entry.projectId ?? null);
  const segs = computeSplitOvertimeSegments(entry.startedAt, entry.endedAt, schedule, tz);
  if (segs.length >= 2) return true;
  if (segs.length === 1 && segs[0].isOvertime !== Boolean(entry.isOvertime)) return true;
  return false;
}
