/**
 * Ledger-timezone helpers for the app screens. Every date and time on the employee pages is shown in the ledger
 * timezone (SPEC section 6, PM UI decision 2), never the device timezone. All instants are UTC ISO strings or epoch ms.
 * Day attribution and totals come from the server; splitByDay only labels a single entry's cross-midnight split,
 * because the entry JSON carries no per-day breakdown (see PR notes).
 */
import type { DateString, IsoMinute } from "@shared/contract";
import { h } from "signal-dom";
import { getActiveLocale, useLocale, type ResolvedLocale } from "../locale";

export const DEFAULT_LEDGER_TZ = "Europe/London";
export const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
/** Monday-first single characters for the week chart. */
export const WEEK_CHARS = ["一", "二", "三", "四", "五", "六", "日"] as const;

const WEEKDAYS_BY_LOCALE: Record<ResolvedLocale, readonly string[]> = {
  "zh-CN": WEEKDAYS,
  "zh-HK": ["週日", "週一", "週二", "週三", "週四", "週五", "週六"],
  "en-GB": ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hi: ["रवि", "सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि"],
  ur: ["اتوار", "پیر", "منگل", "بدھ", "جمعرات", "جمعہ", "ہفتہ"],
};

const WEEK_CHARS_BY_LOCALE: Record<ResolvedLocale, readonly string[]> = {
  "zh-CN": WEEK_CHARS,
  "zh-HK": ["一", "二", "三", "四", "五", "六", "日"],
  "en-GB": ["M", "T", "W", "T", "F", "S", "S"],
  hi: ["सो", "मं", "बु", "गु", "शु", "श", "र"],
  ur: ["پ", "م", "ب", "ج", "جمع", "ہ", "ا"],
};

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_HI = ["जन", "फ़र", "मार्च", "अप्रै", "मई", "जून", "जुल", "अग", "सित", "अक्तू", "नवं", "दिसं"] as const;
const MONTHS_UR = ["جنوری", "فروری", "مارچ", "اپریل", "مئی", "جون", "جولائی", "اگست", "ستمبر", "اکتوبر", "نومبر", "دسمبر"] as const;

export function weekChars(locale: ResolvedLocale = getActiveLocale()): readonly string[] {
  return WEEK_CHARS_BY_LOCALE[locale];
}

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

/** "2026-12-09" -> localized short day label */
export function dayLabel(date: DateString, locale: ResolvedLocale = getActiveLocale()): string {
  const wd = WEEKDAYS_BY_LOCALE[locale][weekdayOf(date)];
  if (locale === "en-GB") {
    const [, m, d] = dateParts(date);
    return wd + " " + d + " " + MONTHS_EN[m - 1];
  }
  return mdLabel(date) + " " + wd;
}

/** "12 月 13 日 周日" / "Sun, 13 Dec" / "13 दिसं, रवि" */
export function longDayLabel(date: DateString, locale: ResolvedLocale = getActiveLocale()): string {
  const [, m, d] = dateParts(date);
  const wd = WEEKDAYS_BY_LOCALE[locale][weekdayOf(date)];
  if (locale === "en-GB") return wd + ", " + d + " " + MONTHS_EN[m - 1];
  if (locale === "hi") return d + " " + MONTHS_HI[m - 1] + ", " + wd;
  if (locale === "ur") return d + " " + MONTHS_UR[m - 1] + "، " + wd;
  return m + " 月 " + d + " 日 " + wd;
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

/** Localized short duration units (v2 signal-dom): number and unit are separated by a space. */
const DURATION_UNITS: Record<ResolvedLocale, { h: string; m: string }> = {
  "zh-CN": { h: "时", m: "分" },
  "zh-HK": { h: "時", m: "分" },
  "en-GB": { h: "h", m: "m" },
  hi: { h: "घं", m: "मि" },
  ur: { h: "گھنٹے", m: "منٹ" },
};

export type DurationPart = { text: string; unit: boolean };

/** Split a duration into number / unit parts; units carry their leading space. */
export function durationParts(minutes: number, locale: ResolvedLocale = useLocale()): DurationPart[] {
  const u = DURATION_UNITS[locale] ?? DURATION_UNITS["zh-CN"];
  const m = Math.max(0, Math.round(minutes));
  const hh = Math.floor(m / 60);
  const r = m % 60;
  if (hh === 0 && r !== 0) return [{ text: String(r), unit: false }, { text: " " + u.m, unit: true }];
  const out: DurationPart[] = [{ text: String(hh), unit: false }, { text: " " + u.h, unit: true }];
  if (r !== 0) out.push({ text: " " + r, unit: false }, { text: " " + u.m, unit: true });
  return out;
}

/** Localized duration text: "0 时", "30 分", "8 时 30 分" (zh-CN); "0 h", "30 m", "8 h 30 m" (en-GB). */
export function fmtMinutes(minutes: number, locale: ResolvedLocale = useLocale()): string {
  return durationParts(minutes, locale).map((p) => p.text).join("");
}

/** Week-chart label: whole hours stay whole, otherwise one decimal ("7.5 h"). Empty for zero. */
export function fmtHoursShort(minutes: number, locale: ResolvedLocale = useLocale()): string {
  if (minutes <= 0) return "";
  const u = (DURATION_UNITS[locale] ?? DURATION_UNITS["zh-CN"]).h;
  const hh = Math.round((minutes / 60) * 10) / 10;
  return (Number.isInteger(hh) ? String(hh) : hh.toFixed(1)) + " " + u;
}

/** Big display duration: units go in their own span (.dur-u, 0.55em, weight 400) so "0 h" never reads "oh". */
export function durationDisplay(minutes: number): (string | HTMLSpanElement)[] {
  return durationParts(minutes).map((p) => (p.unit ? h("span", { class: "dur-u" }, p.text) : p.text));
}

/**
 * End time relative to the start day: same day "17:00", next day "次日 02:00", later "12-11 02:00".
 */
export function endLabel(startIso: string, endIso: string, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const sd = localDate(startIso, tz);
  const ed = localDate(endIso, tz);
  const t = hm(endIso, tz);
  if (ed === sd) return t;
  if (ed === addDays(sd, 1)) {
    if (locale === "en-GB") return t + " (+1d)";
    if (locale === "hi") return "अगले दिन " + t;
    if (locale === "ur") return "اگلا دن " + t;
    return "次日 " + t;
  }
  return mdLabel(ed) + " " + t;
}

/** "09:00 至 17:00", "09:00–17:00", etc. */
export function rangeLabel(startIso: string, endIso: string | null, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (!endIso) {
    if (locale === "zh-HK") return hm(startIso, tz) + " 開始，進行中";
    if (locale === "en-GB") return "Started " + hm(startIso, tz) + ", in progress";
    if (locale === "hi") return hm(startIso, tz) + " से शुरू, जारी";
    if (locale === "ur") return hm(startIso, tz) + " سے جاری";
    return hm(startIso, tz) + " 开始，进行中";
  }
  const end = endLabel(startIso, endIso, tz, locale);
  if (locale === "en-GB" || locale === "hi" || locale === "ur") return hm(startIso, tz) + "–" + end;
  return hm(startIso, tz) + " 至" + (end.startsWith("次日") ? end : " " + end);
}
