/**
 * Ledger-time helpers (contract sections 6.3 and 7). Dates are YYYY-MM-DD strings in the ledger time zone;
 * instants are UTC milliseconds. Days are split at the real local midnight, never by adding 24 hours, so DST days
 * have 23 or 25 hours.
 */
import { MINUTE } from "./time";

/** The ledger zone until M3 adds the setting (contract v1.4 change 7). */
export const DEFAULT_LEDGER_TZ = "Europe/London";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Minute-precision UTC instant in the contract format (seconds are always 00). */
const MINUTE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isValidDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

const UTC_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

/** Parses any valid UTC ISO-8601 instant (with seconds and optional fractional seconds) and truncates to the minute. */
export function parseUtcIsoToMinute(s: string): { ms: number; iso: string } | null {
  const m = UTC_ISO_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  const raw = Date.UTC(y, mo - 1, d, h, mi, sec);
  const check = new Date(raw);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d ||
    check.getUTCHours() !== h ||
    check.getUTCMinutes() !== mi ||
    check.getUTCSeconds() !== sec
  ) {
    return null;
  }
  const ms = floorMinute(raw);
  return { ms, iso: isoMinute(ms) };
}

/** Parses YYYY-MM-DDTHH:MM:00Z to ms, or null when malformed or not a real instant. */
export function parseIsoMinute(s: string): number | null {
  if (!MINUTE_RE.test(s)) return null;
  const ms = Date.parse(s);
  if (Number.isNaN(ms) || isoMinute(ms) !== s) return null;
  return ms;
}

/** UTC instant truncated to the minute, in the contract format. */
export function isoMinute(ms: number): string {
  return new Date(floorMinute(ms)).toISOString().slice(0, 17) + "00Z";
}

export function floorMinute(ms: number): number {
  return Math.floor(ms / MINUTE) * MINUTE;
}

/** Calendar arithmetic on date strings (zone independent). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Inclusive number of days from a to b (1 when equal). */
export function daySpan(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000) + 1;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(tz, f);
  }
  return f;
}

function localParts(ms: number, tz: string): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const p: Record<string, number> = {};
  for (const part of formatter(tz).formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** Offset of tz from UTC at the instant, in ms (Europe/London: 0 or +3600000). */
export function tzOffsetMs(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The local calendar date of an instant in tz. */
export function localDate(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  return String(p.y).padStart(4, "0") + "-" + String(p.mo).padStart(2, "0") + "-" + String(p.d).padStart(2, "0");
}

const DAY_MS = 86_400_000;
const midnightCache = new Map<string, number>();
const MIDNIGHT_CACHE_MAX = 20_000;

/**
 * UTC instant (whole minute) at which the local date `date` starts in tz (contract §6.3/§7, v1.6 item 5).
 *
 * The fast path is the real local 00:00 (Europe/London and almost every zone). The search handles what other ledger
 * zones allowed from M3 can do: a DST gap at midnight (the day starts at 01:00 local), a skipped date (it starts
 * where the next date starts) and historical offsets with seconds (rounded up to the next whole UTC minute). The
 * result is always minute aligned, so every slice between two boundaries is a whole number of minutes and the
 * slices of an entry add up exactly to its length.
 */
export function localMidnight(date: string, tz: string): number {
  const key = tz + "|" + date;
  const hit = midnightCache.get(key);
  if (hit !== undefined) return hit;
  const v = computeLocalMidnight(date, tz);
  if (midnightCache.size >= MIDNIGHT_CACHE_MAX) midnightCache.clear();
  midnightCache.set(key, v);
  return v;
}

function computeLocalMidnight(date: string, tz: string): number {
  const guess = Date.parse(date + "T00:00:00Z");
  const fast = guess - tzOffsetMs(guess - tzOffsetMs(guess, tz), tz);
  if (fast % MINUTE === 0 && localDate(fast, tz) === date && localDate(fast - MINUTE, tz) < date) {
    const p = localParts(fast, tz);
    if (p.h === 0 && p.mi === 0 && p.s === 0) return fast;
  }
  // First whole minute whose local date is on or after `date`. Offsets stay within ±26 h, so ±2 days brackets it.
  let lo = Math.floor((guess - 2 * DAY_MS) / MINUTE);
  let hi = Math.ceil((guess + 2 * DAY_MS) / MINUTE);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDate(mid * MINUTE, tz) >= date) hi = mid;
    else lo = mid + 1;
  }
  return lo * MINUTE;
}

/** UTC window [from 00:00 local, (to + 1 day) 00:00 local) for an inclusive local date range. */
export function dateWindow(from: string, to: string, tz: string): { start: number; end: number } {
  return { start: localMidnight(from, tz), end: localMidnight(addDays(to, 1), tz) };
}

/** One piece of an interval inside a single ledger-local day: [startMs, endMs) on date. */
export interface DaySlice {
  date: string;
  startMs: number;
  endMs: number;
  minutes: number;
}

/**
 * Splits [startMs, endMs) at local day starts in tz (localMidnight). Returns the pieces with their bounds. Boundaries
 * are whole minutes and the dates strictly increase, so every slice is an integer number of minutes and the slices
 * add up to the whole minutes of the interval in any zone (contract section 6.3 item 7).
 */
export function sliceByLocalDay(startMs: number, endMs: number, tz: string): DaySlice[] {
  const out: DaySlice[] = [];
  let cursor = startMs;
  let date = localDate(startMs, tz);
  while (cursor < endMs) {
    let nextDate = addDays(date, 1);
    let next = localMidnight(nextDate, tz);
    // A day start at or before the cursor (a skipped date, or a fall-back across midnight) cannot end this slice.
    while (next <= cursor) {
      nextDate = addDays(nextDate, 1);
      next = localMidnight(nextDate, tz);
    }
    // A skipped date (Pacific/Apia 2011-12-30) starts where the following date starts; the next slice belongs to the later one.
    while (localMidnight(addDays(nextDate, 1), tz) === next) nextDate = addDays(nextDate, 1);
    const segEnd = Math.min(endMs, next);
    out.push({ date, startMs: cursor, endMs: segEnd, minutes: Math.round(segEnd / MINUTE) - Math.round(cursor / MINUTE) });
    cursor = segEnd;
    date = nextDate;
  }
  return out;
}

/** Minutes per local date for [startMs, endMs); see sliceByLocalDay. */
export function splitByLocalDay(startMs: number, endMs: number, tz: string): { date: string; minutes: number }[] {
  return sliceByLocalDay(startMs, endMs, tz).map((x) => ({ date: x.date, minutes: x.minutes }));
}
