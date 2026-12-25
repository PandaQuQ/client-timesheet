import {
  REIMBURSEMENT_DESCRIPTION_MIN_LEN,
  type CreateReimbursementRequest,
  type ReceiptAttachmentInput,
  type ReceiptKind,
  type Reimbursement,
  type ReimbursementCategory,
  type ReimbursementReceipt,
  type TransportMode,
} from "@shared/contract";
import { getActiveLocale, type ResolvedLocale } from "../locale";

export const TRANSPORT_MODES: readonly TransportMode[] = [
  "train",
  "flight",
  "taxi",
  "bus",
  "subway",
  "ferry",
  "car_rental",
  "parking",
  "toll",
  "other",
];

export { REIMBURSEMENT_DESCRIPTION_MIN_LEN };
export type { ReceiptAttachmentInput, ReceiptKind, TransportMode };

export interface ReimbursementReceiptV210 extends ReimbursementReceipt {
  kind?: ReceiptKind;
}

export interface ReimbursementV210 extends Reimbursement {
  transportMode?: TransportMode | null;
  transportFrom?: string | null;
  transportTo?: string | null;
  receipts?: ReimbursementReceiptV210[];
}

export type CreateReimbursementRequestV210 = CreateReimbursementRequest;

export interface ReimbursementV210Copy {
  reasonLabel: string;
  reasonPlaceholderTransport: string;
  reasonPlaceholderSupplies: string;
  reasonPlaceholderDefault: string;
  reasonTooShort: string;
  transportSectionLabel: string;
  transportModeLabel: string;
  transportModePick: string;
  transportModeRequired: string;
  transportFromLabel: string;
  transportFromPlaceholder: string;
  transportFromRequired: string;
  transportToLabel: string;
  transportToPlaceholder: string;
  transportToRequired: string;
  transportTripLabel: string;
  invoiceSlotLabel: string;
  invoiceSlotSub: string;
  platformSlotLabel: string;
  platformSlotSub: string;
  requiredBadge: string;
  invoicePrefix: string;
  platformPrefix: string;
  invoiceRequired: string;
  platformScreenshotRequired: string;
  transportReceiptsRequired: string;
  addInvoice: string;
  addPlatformScreenshot: string;
  suppliesDisplayLabel: string;
  modes: Record<TransportMode, string>;
}

export const REIMB_V210_COPY_BY_LOCALE: Record<ResolvedLocale, ReimbursementV210Copy> = {
  "zh-CN": {
    reasonLabel: "具体原因",
    reasonPlaceholderTransport: "例：London Euston → Birmingham 测试场出差打车",
    reasonPlaceholderSupplies: "例：采购 2 根 Type-C 线，现场测试设备连接用",
    reasonPlaceholderDefault: "例：写明具体事由（如现场加班餐 / 跨夜测试住宿）",
    reasonTooShort: "财务要求填写具体原因（至少 4 个字）。",
    transportSectionLabel: "交通行程信息",
    transportModeLabel: "交通方式",
    transportModePick: "选择交通方式",
    transportModeRequired: "请选择交通方式。",
    transportFromLabel: "出发地",
    transportFromPlaceholder: "如 London Euston",
    transportFromRequired: "请填写出发地。",
    transportToLabel: "终点",
    transportToPlaceholder: "如 Birmingham",
    transportToRequired: "请填写终点。",
    transportTripLabel: "交通行程",
    invoiceSlotLabel: "Invoice 凭证",
    invoiceSlotSub: "PDF / 图片",
    platformSlotLabel: "平台截图",
    platformSlotSub: "订单 / 行程页截图",
    requiredBadge: "必填",
    invoicePrefix: "Invoice",
    platformPrefix: "平台截图",
    invoiceRequired: "请上传至少 1 份 Invoice 凭证。",
    platformScreenshotRequired: "请上传至少 1 份平台截图。",
    transportReceiptsRequired: "交通报销需同时上传 Invoice 凭证和平台截图。",
    addInvoice: "上传 Invoice 凭证",
    addPlatformScreenshot: "上传平台截图",
    suppliesDisplayLabel: "临时采购 / 办公用品",
    modes: {
      train: "火车",
      flight: "机票",
      taxi: "打车 / 网约车",
      bus: "公交 / 长途大巴",
      subway: "地铁",
      ferry: "轮渡",
      car_rental: "租车",
      parking: "停车费",
      toll: "过路费",
      other: "其他交通",
    },
  },
  "zh-HK": {
    reasonLabel: "具體原因",
    reasonPlaceholderTransport: "例：London Euston → Birmingham 測試場出差搭的士",
    reasonPlaceholderSupplies: "例：採購 2 條 Type-C 線，現場測試設備連接用",
    reasonPlaceholderDefault: "例：寫明具體事由（如現場加班餐 / 跨夜測試住宿）",
    reasonTooShort: "財務要求填寫具體原因（至少 4 個字）。",
    transportSectionLabel: "交通行程資料",
    transportModeLabel: "交通方式",
    transportModePick: "選擇交通方式",
    transportModeRequired: "請選擇交通方式。",
    transportFromLabel: "出發地",
    transportFromPlaceholder: "如 London Euston",
    transportFromRequired: "請填寫出發地。",
    transportToLabel: "終點",
    transportToPlaceholder: "如 Birmingham",
    transportToRequired: "請填寫終點。",
    transportTripLabel: "交通行程",
    invoiceSlotLabel: "Invoice 憑證",
    invoiceSlotSub: "PDF / 圖片",
    platformSlotLabel: "平台截圖",
    platformSlotSub: "訂單 / 行程頁截圖",
    requiredBadge: "必填",
    invoicePrefix: "Invoice",
    platformPrefix: "平台截圖",
    invoiceRequired: "請上傳至少 1 份 Invoice 憑證。",
    platformScreenshotRequired: "請上傳至少 1 份平台截圖。",
    transportReceiptsRequired: "交通報銷須同時上傳 Invoice 憑證和平台截圖。",
    addInvoice: "上傳 Invoice 憑證",
    addPlatformScreenshot: "上傳平台截圖",
    suppliesDisplayLabel: "臨時採購 / 辦公用品",
    modes: {
      train: "火車",
      flight: "機票",
      taxi: "的士 / 網約車",
      bus: "巴士 / 長途巴",
      subway: "地鐵",
      ferry: "渡輪",
      car_rental: "租車",
      parking: "泊車費",
      toll: "隧道 / 路費",
      other: "其他交通",
    },
  },
  "en-GB": {
    reasonLabel: "Reason",
    reasonPlaceholderTransport: "e.g. Taxi from London Euston to Birmingham test site",
    reasonPlaceholderSupplies: "e.g. Bought 2 USB-C cables for on-site test rig",
    reasonPlaceholderDefault: "e.g. State the specific purpose (overtime meal, overnight test stay)",
    reasonTooShort: "Finance requires a specific reason (at least 4 characters).",
    transportSectionLabel: "Trip details",
    transportModeLabel: "Transport mode",
    transportModePick: "Choose mode",
    transportModeRequired: "Choose a transport mode.",
    transportFromLabel: "From",
    transportFromPlaceholder: "e.g. London Euston",
    transportFromRequired: "Enter the departure location.",
    transportToLabel: "To",
    transportToPlaceholder: "e.g. Birmingham",
    transportToRequired: "Enter the destination.",
    transportTripLabel: "Trip",
    invoiceSlotLabel: "Invoice",
    invoiceSlotSub: "PDF / image",
    platformSlotLabel: "Platform screenshot",
    platformSlotSub: "Order or trip page screenshot",
    requiredBadge: "Required",
    invoicePrefix: "Invoice",
    platformPrefix: "Platform screenshot",
    invoiceRequired: "Upload at least 1 invoice file.",
    platformScreenshotRequired: "Upload at least 1 platform screenshot.",
    transportReceiptsRequired: "Transport claims need both an invoice and a platform screenshot.",
    addInvoice: "Upload invoice",
    addPlatformScreenshot: "Upload platform screenshot",
    suppliesDisplayLabel: "Supplies / ad-hoc purchase",
    modes: {
      train: "Train",
      flight: "Flight",
      taxi: "Taxi / ride-hail",
      bus: "Bus / coach",
      subway: "Underground / metro",
      ferry: "Ferry",
      car_rental: "Car hire",
      parking: "Parking",
      toll: "Toll",
      other: "Other transport",
    },
  },
  hi: {
    reasonLabel: "विशिष्ट कारण",
    reasonPlaceholderTransport: "उदा. London Euston से Birmingham टेस्ट साइट तक टैक्सी",
    reasonPlaceholderSupplies: "उदा. साइट टेस्ट उपकरण के लिए 2 Type-C केबल खरीदे",
    reasonPlaceholderDefault: "उदा. स्पष्ट कारण लिखें (जैसे ओवरटाइम भोजन या नाइट टेस्ट ठहराव)",
    reasonTooShort: "वित्त विभाग के लिए स्पष्ट कारण आवश्यक है (कम से कम 4 अक्षर)।",
    transportSectionLabel: "यात्रा विवरण",
    transportModeLabel: "यातायात का माध्यम",
    transportModePick: "माध्यम चुनें",
    transportModeRequired: "कृपया यातायात का माध्यम चुनें।",
    transportFromLabel: "प्रस्थान स्थान",
    transportFromPlaceholder: "जैसे London Euston",
    transportFromRequired: "कृपया प्रस्थान स्थान लिखें।",
    transportToLabel: "गंतव्य",
    transportToPlaceholder: "जैसे Birmingham",
    transportToRequired: "कृपया गंतव्य लिखें।",
    transportTripLabel: "यात्रा",
    invoiceSlotLabel: "Invoice रसीद",
    invoiceSlotSub: "PDF / छवि",
    platformSlotLabel: "प्लेटफ़ॉर्म स्क्रीनशॉट",
    platformSlotSub: "ऑर्डर या यात्रा पेज स्क्रीनशॉट",
    requiredBadge: "अनिवार्य",
    invoicePrefix: "Invoice",
    platformPrefix: "प्लेटफ़ॉर्म स्क्रीनशॉट",
    invoiceRequired: "कृपया कम से कम 1 Invoice फ़ाइल अपलोड करें।",
    platformScreenshotRequired: "कृपया कम से कम 1 प्लेटफ़ॉर्म स्क्रीनशॉट अपलोड करें।",
    transportReceiptsRequired: "यातायात दावे के लिए Invoice और प्लेटफ़ॉर्म स्क्रीनशॉट दोनों आवश्यक हैं।",
    addInvoice: "Invoice अपलोड करें",
    addPlatformScreenshot: "प्लेटफ़ॉर्म स्क्रीनशॉट अपलोड करें",
    suppliesDisplayLabel: "अस्थायी खरीद / कार्यालय सामग्री",
    modes: {
      train: "ट्रेन",
      flight: "फ़्लाइट",
      taxi: "टैक्सी / कैब",
      bus: "बस / कोच",
      subway: "मेट्रो",
      ferry: "फ़ेरी",
      car_rental: "किराये की कार",
      parking: "पार्किंग",
      toll: "टोल",
      other: "अन्य यातायात",
    },
  },
  ur: {
    reasonLabel: "مخصوص وجہ",
    reasonPlaceholderTransport: "مثال: London Euston سے Birmingham ٹیسٹ سائٹ تک ٹیکسی",
    reasonPlaceholderSupplies: "مثال: سائٹ ٹیسٹ آلات کے لیے 2 Type-C کیبلز خریدیں",
    reasonPlaceholderDefault: "مثال: واضح وجہ لکھیں (جیسے اوور ٹائم کھانا یا رات کا قیام)",
    reasonTooShort: "فنانس کے لیے واضح وجہ لکھنا لازمی ہے (کم از کم 4 حروف)۔",
    transportSectionLabel: "سفر کی تفصیلات",
    transportModeLabel: "سفر کا ذریعہ",
    transportModePick: "ذریعہ منتخب کریں",
    transportModeRequired: "سفر کا ذریعہ منتخب کریں۔",
    transportFromLabel: "روانگی کی جگہ",
    transportFromPlaceholder: "مثلاً London Euston",
    transportFromRequired: "روانگی کی جگہ درج کریں۔",
    transportToLabel: "منزل",
    transportToPlaceholder: "مثلاً Birmingham",
    transportToRequired: "منزل درج کریں۔",
    transportTripLabel: "سفر",
    invoiceSlotLabel: "Invoice رسید",
    invoiceSlotSub: "PDF / تصویر",
    platformSlotLabel: "پلیٹ فارم اسکرین شاٹ",
    platformSlotSub: "آرڈر یا سفر کے صفحے کا اسکرین شاٹ",
    requiredBadge: "لازمی",
    invoicePrefix: "Invoice",
    platformPrefix: "پلیٹ فارم اسکرین شاٹ",
    invoiceRequired: "کم از کم 1 Invoice فائل اپ لوڈ کریں۔",
    platformScreenshotRequired: "کم از کم 1 پلیٹ فارم اسکرین شاٹ اپ لوڈ کریں۔",
    transportReceiptsRequired: "سفر کے اخراجات کے لیے Invoice اور پلیٹ فارم اسکرین شاٹ دونوں لازمی ہیں۔",
    addInvoice: "Invoice اپ لوڈ کریں",
    addPlatformScreenshot: "پلیٹ فارم اسکرین شاٹ اپ لوڈ کریں",
    suppliesDisplayLabel: "عارضی خریداری / دفتری سامان",
    modes: {
      train: "ٹرین",
      flight: "فلائٹ",
      taxi: "ٹیکسی / رائیڈ ہیل",
      bus: "بس / کوچ",
      subway: "میٹرو",
      ferry: "فیری",
      car_rental: "کرائے کی کار",
      parking: "پارکنگ",
      toll: "ٹول ٹیکس",
      other: "دیگر سفر",
    },
  },
};

export function reimbV210Copy(locale: ResolvedLocale = getActiveLocale()): ReimbursementV210Copy {
  return REIMB_V210_COPY_BY_LOCALE[locale];
}

export function reasonPlaceholderFor(category: ReimbursementCategory | "", locale: ResolvedLocale = getActiveLocale()): string {
  const c = reimbV210Copy(locale);
  if (category === "transport") return c.reasonPlaceholderTransport;
  if (category === "supplies") return c.reasonPlaceholderSupplies;
  return c.reasonPlaceholderDefault;
}

export function categoryOptionLabel(
  category: ReimbursementCategory,
  fallback: string,
  locale: ResolvedLocale = getActiveLocale(),
): string {
  if (category === "supplies") return reimbV210Copy(locale).suppliesDisplayLabel;
  return fallback;
}

export function unicodeLength(s: string): number {
  return Array.from(s.trim()).length;
}

export function receiptKindPrefix(kind: ReceiptKind | undefined, locale: ResolvedLocale = getActiveLocale()): string | null {
  const c = reimbV210Copy(locale);
  if (kind === "invoice") return c.invoicePrefix;
  if (kind === "platform_screenshot") return c.platformPrefix;
  return null;
}

export function formatTripParts(
  r: Pick<ReimbursementV210, "transportMode" | "transportFrom" | "transportTo">,
  locale: ResolvedLocale = getActiveLocale(),
): { mode: string | null; route: string | null } | null {
  const c = reimbV210Copy(locale);
  const mode = r.transportMode && r.transportMode in c.modes ? c.modes[r.transportMode] : null;
  const from = r.transportFrom?.trim() || "";
  const to = r.transportTo?.trim() || "";
  const arrow = locale === "ur" ? " ← " : " → ";
  const route = from && to ? `${from}${arrow}${to}` : from || to || null;
  if (!mode && !route) return null;
  return { mode, route };
}

export function exportMonthXlsxLabel(month: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return `匯出 ${month} 工時表 (.xlsx)`;
  if (locale === "en-GB") return `Export ${month} (.xlsx)`;
  if (locale === "hi") return `${month} तालिका (.xlsx)`;
  if (locale === "ur") return `${month} شیٹ (.xlsx)`;
  return `导出 ${month} 工时表 (.xlsx)`;
}

export function employeeTimesheetXlsxHref(userId: string, month: string): string {
  return `/api/admin/exports/employee-timesheet.xlsx?userId=${encodeURIComponent(userId)}&month=${encodeURIComponent(month)}`;
}

export function myTimesheetXlsxHref(month: string): string {
  return `/api/me/exports/timesheet.xlsx?month=${encodeURIComponent(month)}`;
}
