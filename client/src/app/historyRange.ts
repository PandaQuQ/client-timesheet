import { createLocaleProxy, useLocale, type ResolvedLocale } from "../locale";
import { addDays, weekStart } from "./time";

/** Same bound as server/http/ranges.ts (MAX_RANGE_DAYS, inclusive). */
export const MAX_RANGE_DAYS = 366;

export type HistoryRange = "all" | "week" | "lastWeek" | "month" | "lastMonth" | "custom";

const RANGE_ZH_CN = {
  all: "全部",
  week: "本周",
  lastWeek: "上周",
  month: "本月",
  lastMonth: "上月",
  custom: "自定义",
  from: "开始日期",
  to: "结束日期",
  apply: "查询",
  order: "结束日期不能早于开始日期。",
  tooLong: "单次查询最多 366 天。",
  incomplete: "请选择开始日期和结束日期。",
  loadMore: "加载更多",
  rangeLabel: "时间范围",
} as const;

export type HistoryRangeCopy = { [K in keyof typeof RANGE_ZH_CN]: string };

export const HISTORY_RANGE_COPY_BY_LOCALE: Record<ResolvedLocale, HistoryRangeCopy> = {
  "zh-CN": RANGE_ZH_CN,
  "zh-HK": {
    all: "全部",
    week: "本週",
    lastWeek: "上週",
    month: "本月",
    lastMonth: "上月",
    custom: "自訂",
    from: "開始日期",
    to: "結束日期",
    apply: "查詢",
    order: "結束日期不能早於開始日期。",
    tooLong: "單次查詢最多 366 日。",
    incomplete: "請選擇開始日期和結束日期。",
    loadMore: "載入更多",
    rangeLabel: "時間範圍",
  },
  "en-GB": {
    all: "All",
    week: "This week",
    lastWeek: "Last week",
    month: "This month",
    lastMonth: "Last month",
    custom: "Custom",
    from: "From",
    to: "To",
    apply: "Apply",
    order: "End date cannot be before start date.",
    tooLong: "Maximum range is 366 days.",
    incomplete: "Please select both start and end dates.",
    loadMore: "Load more",
    rangeLabel: "Date range",
  },
  hi: {
    all: "सभी",
    week: "इस हफ़्ते",
    lastWeek: "पिछले हफ़्ते",
    month: "इस महीने",
    lastMonth: "पिछले महीने",
    custom: "अपनी पसंद",
    from: "शुरुआती तारीख",
    to: "अंतिम तारीख",
    apply: "खोजें",
    order: "अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती।",
    tooLong: "एक बार में अधिकतम 366 दिन चुने जा सकते हैं।",
    incomplete: "कृपया शुरुआती और अंतिम दोनों तारीखें चुनें।",
    loadMore: "और लोड करें",
    rangeLabel: "समय अवधि",
  },
  ur: {
    all: "سب",
    week: "اس ہفتے",
    lastWeek: "پچھلے ہفتے",
    month: "اس ماہ",
    lastMonth: "پچھلے ماہ",
    custom: "مخصوص",
    from: "شروع کی تاریخ",
    to: "آخری تاریخ",
    apply: "لاگو کریں",
    order: "آخری تاریخ شروع کی تاریخ سے پہلے نہیں ہو سکتی۔",
    tooLong: "زیادہ سے زیادہ 366 دن کی مدت منتخب کی جا سکتی ہے۔",
    incomplete: "براہِ کرم شروع اور آخری دونوں تاریخیں منتخب کریں۔",
    loadMore: "مزید لوڈ کریں",
    rangeLabel: "تاریخ کی مدت",
  },
};

export const RANGE_COPY: HistoryRangeCopy = createLocaleProxy(HISTORY_RANGE_COPY_BY_LOCALE);
export const HISTORY_RANGE_COPY = RANGE_COPY;
export function useHistoryRangeCopy(): HistoryRangeCopy {
  return HISTORY_RANGE_COPY_BY_LOCALE[useLocale()];
}

export interface DateRange {
  from: string;
  to: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDateString(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** First and last day of the calendar month offset months away from today's month (offset -1 = 上月, handles Jan -> Dec). */
export function monthRange(today: string, offset: number): DateRange {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1 + offset;
  const first = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(y, m + 1, 0));
  const f = (t: Date) => t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate());
  return { from: f(first), to: f(last) };
}

/** Preset ranges; "all" and "custom" have no fixed range and return null. */
export function presetRange(r: HistoryRange, today: string): DateRange | null {
  if (r === "month") return monthRange(today, 0);
  if (r === "lastMonth") return monthRange(today, -1);
  if (r === "week" || r === "lastWeek") {
    const ws = weekStart(today);
    const from = r === "week" ? ws : addDays(ws, -7);
    return { from, to: addDays(from, 6) };
  }
  return null;
}

/** Inclusive number of days from from to to. */
export function inclusiveDays(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000) + 1;
}

/** Client-side check matching the server's 400 range_invalid; null when the range is valid. */
export function validateRange(from: string, to: string): string | null {
  if (!isDateString(from) || !isDateString(to)) return RANGE_COPY.incomplete;
  if (from > to) return RANGE_COPY.order;
  if (inclusiveDays(from, to) > MAX_RANGE_DAYS) return RANGE_COPY.tooLong;
  return null;
}

/** Latest window of at most 366 days ending at to, so totals never hit 400 range_invalid on long histories. */
export function clampTotalsWindow(from: string, to: string): DateRange {
  return inclusiveDays(from, to) > MAX_RANGE_DAYS ? { from: addDays(to, -(MAX_RANGE_DAYS - 1)), to } : { from, to };
}

export interface StoredHistoryView<R extends HistoryRange = HistoryRange> {
  range: R;
  custom?: DateRange;
  projectFilter?: string;
  statusFilter?: string;
}

const VALID_RANGES: readonly HistoryRange[] = ["all", "week", "lastWeek", "month", "lastMonth", "custom"];

/** Persist active history range & filters in sessionStorage so returning from an entry keeps the user's window. */
export function saveHistoryView<R extends HistoryRange>(key: string, state: StoredHistoryView<R>): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function loadHistoryView<R extends HistoryRange>(
  key: string,
  allowedRanges: readonly R[] = VALID_RANGES as readonly R[],
): StoredHistoryView<R> | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredHistoryView<R>>;
    if (!parsed || typeof parsed !== "object" || !parsed.range || !allowedRanges.includes(parsed.range)) return null;
    let custom: DateRange | undefined;
    if (
      parsed.custom &&
      typeof parsed.custom.from === "string" &&
      typeof parsed.custom.to === "string" &&
      !validateRange(parsed.custom.from, parsed.custom.to)
    ) {
      custom = { from: parsed.custom.from, to: parsed.custom.to };
    }
    return {
      range: parsed.range,
      custom,
      projectFilter: typeof parsed.projectFilter === "string" ? parsed.projectFilter : undefined,
      statusFilter: typeof parsed.statusFilter === "string" ? parsed.statusFilter : undefined,
    };
  } catch {
    return null;
  }
}
