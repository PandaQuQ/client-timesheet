/**
 * Ledger-timezone helpers for the app screens. Every date and time on the employee pages is shown in the ledger
 * timezone (SPEC section 6, PM UI decision 2), never the device timezone. All instants are UTC ISO strings or epoch ms.
 * Day attribution and totals come from the server; splitByDay only labels a single entry's cross-midnight split,
 * because the entry JSON carries no per-day breakdown (see PR notes).
 */
import type { DateString, IsoMinute } from "@shared/contract";

export const DEFAULT_LEDGER_TZ = "Europe/London";
export const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
/** Monday-first single characters for the week chart. */
export const WEEK_CHARS = ["一", "二", "三", "四", "五", "六", "日"] as const;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  ss: number;
}

export function zoned(ms: number, tz: string): ZonedParts {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { y: p.year, m: p.month, d: p.day, hh: p.hour === 24 ? 0 : p.hour, mm: p.minute, ss: p.second };
}

const pad = (n: number) => String(n).padStart(2, "0");
const toMs = (v: number | string) => (typeof v === "number" ? v : Date.parse(v));

/** Local calendar date (YYYY-MM-DD) of an instant in tz. */
export function localDate(at: number | string, tz: string): DateString {
  const z = zoned(toMs(at), tz);
  return z.y + "-" + pad(z.m) + "-" + pad(z.d);
}

/** "HH:MM" of an instant in tz. */
export function hm(at: number | string, tz: string): string {
  const z = zoned(toMs(at), tz);
  return pad(z.hh) + ":" + pad(z.mm);
}

function dateParts(date: DateString): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y, m, d];
}

/** 0 = Sunday. */
export function weekdayOf(date: DateString): number {
  const [y, m, d] = dateParts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: DateString, n: number): DateString {
  const [y, m, d] = dateParts(date);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate());
}

/** Monday of the week that contains date. */
export function weekStart(date: DateString): DateString {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

/** "2026-12-09" -> "12-09" */
export function mdLabel(date: DateString): string {
  return date.slice(5);
}

/** "2026-12-09" -> "12-09 周三" */
export function dayLabel(date: DateString): string {
  return mdLabel(date) + " " + WEEKDAYS[weekdayOf(date)];
}

/** "12 月 13 日 周日" */
export function longDayLabel(date: DateString): string {
  const [, m, d] = dateParts(date);
  return m + " 月 " + d + " 日 " + WEEKDAYS[weekdayOf(date)];
}

/** "12-12 18:20" in tz. */
export function stampLabel(at: number | string, tz: string): string {
  return mdLabel(localDate(at, tz)) + " " + hm(at, tz);
}

/** Offset of tz from UTC at an instant, in ms (positive east of Greenwich). */
function offsetMs(ms: number, tz: string): number {
  const z = zoned(ms, tz);
  return Date.UTC(z.y, z.m - 1, z.d, z.hh, z.mm, z.ss) - Math.floor(ms / 1000) * 1000;
}

/**
 * Wall-clock date + "HH:MM" in tz -> epoch ms. In a spring-forward gap the later valid instant is used; in the
 * autumn overlap the first (summer-time) occurrence.
 */
export function zonedToUtcMs(date: DateString, time: string, tz: string): number {
  const [y, m, d] = dateParts(date);
  const [hh, mm] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wall - offsetMs(wall, tz);
  const second = wall - offsetMs(guess, tz);
  if (second !== guess) guess = Math.min(guess, second);
  return guess;
}

/** UTC ISO with seconds 00, the contract's IsoMinute. */
export function toIsoMinute(ms: number): IsoMinute {
  const t = new Date(Math.floor(ms / 60000) * 60000);
  return t.toISOString().slice(0, 17) + "00Z";
}

/** Splits [start, end) at local midnights of tz (DST-aware). Minutes per local day, in order. */
export function splitByDay(startIso: string, endIso: string, tz: string): { date: DateString; minutes: number }[] {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  const out: { date: DateString; minutes: number }[] = [];
  if (!(end > start)) return out;
  let cursor = start;
  let date = localDate(start, tz);
  while (cursor < end) {
    const next = Math.min(end, zonedToUtcMs(addDays(date, 1), "00:00", tz));
    out.push({ date, minutes: Math.round((next - cursor) / 60000) });
    cursor = next;
    date = addDays(date, 1);
  }
  return out.filter((p) => p.minutes > 0);
}

/** 480 -> "8h", 510 -> "8h 30m", 45 -> "45m", 0 -> "0h". */
export function fmtMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return r === 0 ? "0h" : r + "m";
  return r === 0 ? h + "h" : h + "h " + r + "m";
}

/** Week-chart label: whole hours stay whole, otherwise one decimal ("7.5h"). Empty for zero. */
export function fmtHoursShort(minutes: number): string {
  if (minutes <= 0) return "";
  const h = Math.round((minutes / 60) * 10) / 10;
  return (Number.isInteger(h) ? String(h) : h.toFixed(1)) + "h";
}

/**
 * End time relative to the start day: same day "17:00", next day "次日 02:00", later "12-11 02:00".
 */
export function endLabel(startIso: string, endIso: string, tz: string): string {
  const sd = localDate(startIso, tz);
  const ed = localDate(endIso, tz);
  const t = hm(endIso, tz);
  if (ed === sd) return t;
  if (ed === addDays(sd, 1)) return "次日 " + t;
  return mdLabel(ed) + " " + t;
}

/** "09:00 至 17:00", "18:00 至次日 02:00". */
export function rangeLabel(startIso: string, endIso: string | null, tz: string): string {
  if (!endIso) return hm(startIso, tz) + " 开始，进行中";
  const end = endLabel(startIso, endIso, tz);
  return hm(startIso, tz) + " 至" + (end.startsWith("次日") ? end : " " + end);
}
