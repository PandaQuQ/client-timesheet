import type { ResolvedLocale } from "../locale";

export const PARKING_LOCATION_LABELS: Record<ResolvedLocale, string> = {
  "zh-CN": "停车地点",
  "zh-HK": "泊車地點",
  "en-GB": "Parking location",
  hi: "पार्किंग का स्थान",
  ur: "پارکنگ کی جگہ",
};

export const PARKING_LOCATION_REQUIRED: Record<ResolvedLocale, string> = {
  "zh-CN": "请填写停车地点。",
  "zh-HK": "請填寫泊車地點。",
  "en-GB": "Enter the parking location.",
  hi: "कृपया पार्किंग का स्थान लिखें।",
  ur: "پارکنگ کی جگہ درج کریں۔",
};

const LOCATION_SEPARATORS: Record<ResolvedLocale, string> = {
  "zh-CN": "：",
  "zh-HK": "：",
  "en-GB": ": ",
  hi: ": ",
  ur: ": ",
};

/** Single display format for a parking reimbursement that has one location. */
export function formatParkingLocation(mode: string, location: string, locale: ResolvedLocale): string {
  return mode + LOCATION_SEPARATORS[locale] + location;
}

export function tripParts(
  r: { transportMode?: string | null; transportFrom?: string | null; transportTo?: string | null },
  modes: Partial<Record<string, string>>,
  locale: ResolvedLocale,
): { mode: string | null; route: string | null } | null {
  const mode = r.transportMode && r.transportMode in modes ? modes[r.transportMode] ?? null : null;
  const from = r.transportFrom?.trim() || "";
  const to = r.transportTo?.trim() || "";
  if (r.transportMode === "parking" && mode && from && !to) {
    return { mode: formatParkingLocation(mode, from, locale), route: null };
  }
  const arrow = locale === "ur" ? " ← " : " → ";
  const route = from && to ? from + arrow + to : from || to || null;
  if (!mode && !route) return null;
  return { mode, route };
}
