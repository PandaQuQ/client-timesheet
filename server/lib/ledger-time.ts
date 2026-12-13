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

/** UTC instant of local midnight at the start of date in tz. */
export function localMidnight(date: string, tz: string): number {
  const guess = Date.parse(date + "T00:00:00Z");
  const first = guess - tzOffsetMs(guess, tz);
  const second = guess - tzOffsetMs(first, tz);
  return second;
}

/** UTC window [from 00:00 local, (to + 1 day) 00:00 local) for an inclusive local date range. */
export function dateWindow(from: string, to: string, tz: string): { start: number; end: number } {
  return { start: localMidnight(from, tz), end: localMidnight(addDays(to, 1), tz) };
}

/**
 * Splits [startMs, endMs) at local midnights in tz. Returns minutes per local date; the sum always equals the
 * interval's whole minutes (entries are minute aligned and UK midnights are whole minutes).
 */
export function splitByLocalDay(startMs: number, endMs: number, tz: string): { date: string; minutes: number }[] {
  const out: { date: string; minutes: number }[] = [];
  let cursor = startMs;
  let date = localDate(startMs, tz);
  while (cursor < endMs) {
    const next = localMidnight(addDays(date, 1), tz);
    const segEnd = Math.min(endMs, next);
    if (segEnd > cursor) out.push({ date, minutes: Math.round((segEnd - cursor) / MINUTE) });
    cursor = segEnd;
    date = addDays(date, 1);
  }
  return out;
}
