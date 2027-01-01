import { getActiveLocale, type ResolvedLocale } from "../locale";
import { PARKING_LOCATION_LABELS, tripParts } from "../components/tripFormat";

export interface ShareReimbCopy {
  parkingLocationLabel: string;
  sectionTitle: string;
  categories: Record<string, string>;
  modes: Record<string, string>;
  invoicePrefix: string;
  platformPrefix: string;
  receiptLabel: string;
  receiptCountText: (n: number) => string;
}

const COPY: Record<ResolvedLocale, ShareReimbCopy> = {
  "zh-CN": {
    sectionTitle: "报销明细",
    parkingLocationLabel: PARKING_LOCATION_LABELS["zh-CN"],
    categories: {
      transport: "交通",
      meals: "餐饮",
      lodging: "住宿",
      supplies: "临时采购 / 办公用品",
      charging: "充电",
      fuel: "加油",
      other: "其他",
    },
    modes: {
      train: "火车",
      flight: "飞机",
      taxi: "打车",
      bus: "公交 / 客车",
      subway: "地铁",
      ferry: "轮渡",
      car_rental: "租车",
      parking: "停车费",
      toll: "过路费",
      fuel: "加油费",
      other: "其他交通",
    },
    invoicePrefix: "Invoice",
    platformPrefix: "平台截图",
    receiptLabel: "凭证",
    receiptCountText: (n) => `共 ${n} 份凭证`,
  },
  "zh-HK": {
    sectionTitle: "報銷明細",
    parkingLocationLabel: PARKING_LOCATION_LABELS["zh-HK"],
    categories: {
      transport: "交通",
      meals: "餐飲",
      lodging: "住宿",
      supplies: "臨時採購 / 辦公用品",
      charging: "充電",
      fuel: "入油",
      other: "其他",
    },
    modes: {
      train: "火車",
      flight: "飛機",
      taxi: "的士",
      bus: "巴士",
      subway: "地鐵",
      ferry: "渡輪",
      car_rental: "租車",
      parking: "泊車費",
      toll: "隧道 / 路費",
      fuel: "入油費",
      other: "其他交通",
    },
    invoicePrefix: "Invoice",
    platformPrefix: "平台截圖",
    receiptLabel: "憑證",
    receiptCountText: (n) => `共 ${n} 份憑證`,
  },
  "en-GB": {
    sectionTitle: "Reimbursements",
    parkingLocationLabel: PARKING_LOCATION_LABELS["en-GB"],
    categories: {
      transport: "Transport",
      meals: "Meals",
      lodging: "Lodging",
      supplies: "Supplies / Ad-hoc",
      charging: "EV Charging",
      fuel: "Fuel",
      other: "Other",
    },
    modes: {
      train: "Train",
      flight: "Flight",
      taxi: "Taxi",
      bus: "Bus / Coach",
      subway: "Underground",
      ferry: "Ferry",
      car_rental: "Car hire",
      parking: "Parking",
      toll: "Toll",
      fuel: "Fuel",
      other: "Other transport",
    },
    invoicePrefix: "Invoice",
    platformPrefix: "Platform screenshot",
    receiptLabel: "Receipt",
    receiptCountText: (n) => (n === 1 ? "1 receipt" : `${n} receipts`),
  },
  hi: {
    sectionTitle: "प्रतिपूर्ति विवरण",
    parkingLocationLabel: PARKING_LOCATION_LABELS["hi"],
    categories: {
      transport: "यात्रा",
      meals: "भोजन",
      lodging: "आवास",
      supplies: "अस्थायी खरीद / कार्यालय सामग्री",
      charging: "चार्जिंग",
      fuel: "ईंधन",
      other: "अन्य",
    },
    modes: {
      train: "ट्रेन",
      flight: "उड़ान",
      taxi: "टैक्सी",
      bus: "बस",
      subway: "मेट्रो",
      ferry: "फेरी",
      car_rental: "किराये की कार",
      parking: "पार्किंग",
      toll: "टोल",
      fuel: "ईंधन",
      other: "अन्य यात्रा",
    },
    invoicePrefix: "Invoice",
    platformPrefix: "प्लेटफ़ॉर्म स्क्रीनशॉट",
    receiptLabel: "रसीद",
    receiptCountText: (n) => `कुल ${n} रसीद`,
  },
  ur: {
    sectionTitle: "اخراجات کی تفصیل",
    parkingLocationLabel: PARKING_LOCATION_LABELS["ur"],
    categories: {
      transport: "سفر",
      meals: "کھانا",
      lodging: "رہائش",
      supplies: "عارضی خریداری / دفتری سامان",
      charging: "ای وی چارجنگ",
      fuel: "ایندھن",
      other: "دیگر",
    },
    modes: {
      train: "ٹرین",
      flight: "پرواز",
      taxi: "ٹیکسی",
      bus: "بس",
      subway: "میٹرو",
      ferry: "فیری",
      car_rental: "کرایہ کی گاڑی",
      parking: "پارکنگ",
      toll: "ٹول",
      fuel: "ایندھن",
      other: "دیگر سفر",
    },
    invoicePrefix: "Invoice",
    platformPrefix: "پلیٹ فارم اسکرین شاٹ",
    receiptLabel: "رسید",
    receiptCountText: (n) => `کل ${n} رسیدیں`,
  },
};

export function shareReimbCopy(locale: ResolvedLocale = getActiveLocale()): ShareReimbCopy {
  return COPY[locale] ?? COPY["zh-CN"];
}

export function shareCategoryLabel(category: string, locale: ResolvedLocale = getActiveLocale()): string {
  const c = shareReimbCopy(locale);
  return c.categories[category] ?? category;
}

export function shareTripParts(
  r: { transportMode?: string | null; transportFrom?: string | null; transportTo?: string | null },
  locale: ResolvedLocale = getActiveLocale(),
): { mode: string | null; route: string | null } | null {
  return tripParts(r, shareReimbCopy(locale).modes, locale);
}

export function shareReceiptKindPrefix(kind: string | undefined, locale: ResolvedLocale = getActiveLocale()): string | null {
  const c = shareReimbCopy(locale);
  if (kind === "invoice") return c.invoicePrefix;
  if (kind === "platform_screenshot") return c.platformPrefix;
  return null;
}

export function shareMoney(amountMinor: number, currency: string): string {
  const code = (currency || "GBP").toUpperCase();
  const sym =
    code === "GBP" ? "£" : code === "USD" ? "$" : code === "EUR" ? "€" : code === "CNY" ? "¥" : code === "HKD" ? "HK$" : `${code} `;
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  return `${sign}${sym}${major}.${minor}`;
}

export function shareMimeShort(mime: string): string {
  const m = (mime || "").toLowerCase();
  if (m === "application/pdf") return "PDF";
  if (m === "image/jpeg" || m === "image/jpg") return "JPG";
  if (m === "image/png") return "PNG";
  if (m === "image/webp") return "WEBP";
  if (m === "image/heic" || m === "image/heif") return "HEIC";
  return "";
}
