import { getActiveLocale, type ResolvedLocale } from "../locale";

export interface SettlementCopy {
  adminTitle: string;
  memberTitle: string;
  backToMembers: string;
  backToRecords: string;
  filterSection: string;
  membersLabel: string;
  allMembers: string;
  pickMembers: string;
  rangeLabel: string;
  projectLabel: string;
  allProjects: string;
  scopeLabel: string;
  scopeUnsettled: string;
  scopeAllExportOnly: string;
  previewAction: string;
  previewTitle: string;
  previewEmpty: string;
  regularHours: string;
  overtimeHours: string;
  totalHours: string;
  reimbursementsLabel: string;
  noReimbursements: string;
  entriesCount: (n: number) => string;
  reimbursementsCount: (n: number) => string;
  alreadySettledSkipped: (entries: number, reimbs: number) => string;
  memberBreakdown: string;
  noteLabel: string;
  notePlaceholder: string;
  confirmHold: string;
  confirmHolding: string;
  confirmDone: string;
  exportZip: string;
  exportOwnZip: string;
  exportingZip: string;
  exportDone: string;
  historyTitle: string;
  myHistoryTitle: string;
  showUndone: string;
  historyEmpty: string;
  statusActive: string;
  statusUndone: string;
  downloadZip: string;
  undoHold: string;
  undoHolding: string;
  undoDone: string;
  confirmedAt: (stamp: string) => string;
  undoneAt: (stamp: string) => string;
  rangeTooLong: string;
  membersSelected: (n: number) => string;
  pickMembersRequired: string;
  memberExportIntro: string;
  multiCurrencyHint: string;
  viewDetail: string;
  detailTitle: string;
  jumpToPeriod: string;
  projectBreakdown: string;
  timeEntriesTitle: string;
  timeEntriesEmpty: string;
  reimbursementsTitle: string;
  reimbursementsEmpty: string;
  receiptDownload: string;
  noProject: string;
  createdBy: (name: string) => string;
  undoneBy: (name: string) => string;
  detailNotFound: string;
}

const ZH_CN: SettlementCopy = {
  adminTitle: "结算与导出",
  memberTitle: "导出与结算记录",
  backToMembers: "成员",
  backToRecords: "我的记录",
  filterSection: "筛选范围",
  membersLabel: "成员",
  allMembers: "全部成员",
  pickMembers: "指定成员",
  rangeLabel: "日期范围",
  projectLabel: "项目",
  allProjects: "全部项目",
  scopeLabel: "记录范围",
  scopeUnsettled: "仅未结算",
  scopeAllExportOnly: "含已结算（仅导出）",
  previewAction: "统计汇总",
  previewTitle: "结算汇总",
  previewEmpty: "所选范围内暂无待结算的工时或报销。",
  regularHours: "正常工时",
  overtimeHours: "加班工时",
  totalHours: "合计工时",
  reimbursementsLabel: "已批准报销",
  noReimbursements: "无",
  entriesCount: (n) => `${n} 条工时`,
  reimbursementsCount: (n) => `${n} 笔报销`,
  alreadySettledSkipped: (e, r) => `已跳过 ${e} 条已结算工时、${r} 笔已结算报销。`,
  memberBreakdown: "按成员明细",
  noteLabel: "结算备注（选填）",
  notePlaceholder: "如：2026年12月工资与报销结算",
  confirmHold: "长按确认结算",
  confirmHolding: "继续按住以锁定结算",
  confirmDone: "已完成结算，相关记录已锁定。",
  exportZip: "导出 ZIP 归档",
  exportOwnZip: "导出本人 ZIP 归档",
  exportingZip: "正在打包下载…",
  exportDone: "归档已开始下载。",
  historyTitle: "结算记录",
  myHistoryTitle: "我的结算记录",
  showUndone: "显示已撤销",
  historyEmpty: "暂无结算记录。",
  statusActive: "已结算",
  statusUndone: "已撤销",
  downloadZip: "下载 ZIP",
  undoHold: "长按撤销",
  undoHolding: "继续按住以撤销结算",
  undoDone: "已撤销结算，相关记录已解除锁定。",
  confirmedAt: (s) => `结算于 ${s}`,
  undoneAt: (s) => `撤销于 ${s}`,
  rangeTooLong: "单次筛选范围不能超过 366 天。",
  membersSelected: (n) => `已选 ${n} 人`,
  pickMembersRequired: "请至少选择一位成员。",
  memberExportIntro: "选择日期范围查看并结算你本人的未结算工时与已批准报销，导出个人 ZIP 归档，或撤销本人发起的结算。",
  multiCurrencyHint: "不同币种分开汇总，不合并计算。",
  viewDetail: "查看详情",
  detailTitle: "结算详情",
  jumpToPeriod: "查看此时段",
  projectBreakdown: "按项目汇总",
  timeEntriesTitle: "工时明细",
  timeEntriesEmpty: "本次结算未包含工时记录。",
  reimbursementsTitle: "报销明细",
  reimbursementsEmpty: "本次结算未包含报销记录。",
  receiptDownload: "下载原件",
  noProject: "未分项目",
  createdBy: (name) => `由 ${name} 发起`,
  undoneBy: (name) => `由 ${name} 撤销`,
  detailNotFound: "找不到这条结算记录，或你无权查看。",
};

const ZH_HK: SettlementCopy = {
  adminTitle: "結算與匯出",
  memberTitle: "匯出與結算紀錄",
  backToMembers: "成員",
  backToRecords: "我的紀錄",
  filterSection: "篩選範圍",
  membersLabel: "成員",
  allMembers: "全部成員",
  pickMembers: "指定成員",
  rangeLabel: "日期範圍",
  projectLabel: "項目",
  allProjects: "全部項目",
  scopeLabel: "紀錄範圍",
  scopeUnsettled: "僅未結算",
  scopeAllExportOnly: "含已結算（僅匯出）",
  previewAction: "統計彙總",
  previewTitle: "結算彙總",
  previewEmpty: "所選範圍內暫無待結算的工時或報銷。",
  regularHours: "正常工時",
  overtimeHours: "加班工時",
  totalHours: "合計工時",
  reimbursementsLabel: "已批准報銷",
  noReimbursements: "無",
  entriesCount: (n) => `${n} 條工時`,
  reimbursementsCount: (n) => `${n} 筆報銷`,
  alreadySettledSkipped: (e, r) => `已略過 ${e} 條已結算工時、${r} 筆已結算報銷。`,
  memberBreakdown: "按成員明細",
  noteLabel: "結算備註（選填）",
  notePlaceholder: "如：2026年12月工時與報銷結算",
  confirmHold: "長按確認結算",
  confirmHolding: "繼續按住以鎖定結算",
  confirmDone: "已完成結算，相關紀錄已鎖定。",
  exportZip: "匯出 ZIP 歸檔",
  exportOwnZip: "匯出本人 ZIP 歸檔",
  exportingZip: "正在打包下載…",
  exportDone: "歸檔已開始下載。",
  historyTitle: "結算紀錄",
  myHistoryTitle: "我的結算紀錄",
  showUndone: "顯示已撤銷",
  historyEmpty: "暫無結算紀錄。",
  statusActive: "已結算",
  statusUndone: "已撤銷",
  downloadZip: "下載 ZIP",
  undoHold: "長按撤銷",
  undoHolding: "繼續按住以撤銷結算",
  undoDone: "已撤銷結算，相關紀錄已解除鎖定。",
  confirmedAt: (s) => `結算於 ${s}`,
  undoneAt: (s) => `撤銷於 ${s}`,
  rangeTooLong: "單次篩選範圍不可超過 366 天。",
  membersSelected: (n) => `已選 ${n} 人`,
  pickMembersRequired: "請至少選擇一位成員。",
  memberExportIntro: "選擇日期範圍查看並結算你本人的未結算工時與已批准報銷，匯出個人 ZIP 歸檔，或撤銷本人發起的結算。",
  multiCurrencyHint: "不同幣種分開彙總，不合併計算。",
  viewDetail: "查看詳情",
  detailTitle: "結算詳情",
  jumpToPeriod: "查看此時段",
  projectBreakdown: "按項目匯總",
  timeEntriesTitle: "工時明細",
  timeEntriesEmpty: "本次結算未包含工時紀錄。",
  reimbursementsTitle: "報銷明細",
  reimbursementsEmpty: "本次結算未包含報銷紀錄。",
  receiptDownload: "下載原件",
  noProject: "未分項目",
  createdBy: (name) => `由 ${name} 發起`,
  undoneBy: (name) => `由 ${name} 撤銷`,
  detailNotFound: "找不到這條結算紀錄，或你無權查看。",
};

const EN_GB: SettlementCopy = {
  adminTitle: "Settlements & export",
  memberTitle: "Export & settlements",
  backToMembers: "Members",
  backToRecords: "My records",
  filterSection: "Filter",
  membersLabel: "Members",
  allMembers: "All members",
  pickMembers: "Select members",
  rangeLabel: "Date range",
  projectLabel: "Project",
  allProjects: "All projects",
  scopeLabel: "Records",
  scopeUnsettled: "Unsettled only",
  scopeAllExportOnly: "Include settled (export only)",
  previewAction: "Calculate summary",
  previewTitle: "Settlement summary",
  previewEmpty: "No unsettled hours or approved expenses in this range.",
  regularHours: "Regular hours",
  overtimeHours: "Overtime hours",
  totalHours: "Total hours",
  reimbursementsLabel: "Approved expenses",
  noReimbursements: "None",
  entriesCount: (n) => `${n} ${n === 1 ? "entry" : "entries"}`,
  reimbursementsCount: (n) => `${n} ${n === 1 ? "expense" : "expenses"}`,
  alreadySettledSkipped: (e, r) => `Skipped ${e} already settled entries and ${r} already settled expenses.`,
  memberBreakdown: "By member",
  noteLabel: "Settlement note (optional)",
  notePlaceholder: "e.g. December 2026 payroll and expenses",
  confirmHold: "Hold to settle",
  confirmHolding: "Keep holding to lock settlement",
  confirmDone: "Settlement recorded and included records are now locked.",
  exportZip: "Export ZIP archive",
  exportOwnZip: "Export my ZIP archive",
  exportingZip: "Preparing archive…",
  exportDone: "Download started.",
  historyTitle: "Settlement history",
  myHistoryTitle: "My settlements",
  showUndone: "Show undone",
  historyEmpty: "No settlements yet.",
  statusActive: "Settled",
  statusUndone: "Undone",
  downloadZip: "Download ZIP",
  undoHold: "Hold to undo",
  undoHolding: "Keep holding to undo settlement",
  undoDone: "Settlement undone and records unlocked.",
  confirmedAt: (s) => `Settled ${s}`,
  undoneAt: (s) => `Undone ${s}`,
  rangeTooLong: "Date range cannot exceed 366 days.",
  membersSelected: (n) => `${n} selected`,
  pickMembersRequired: "Select at least one member.",
  memberExportIntro: "Preview and settle your own unsettled hours and approved expenses, export your ZIP archive, or undo settlements you created.",
  multiCurrencyHint: "Amounts are grouped per currency and never combined.",
  viewDetail: "View details",
  detailTitle: "Settlement details",
  jumpToPeriod: "Open this period",
  projectBreakdown: "By project",
  timeEntriesTitle: "Time entries",
  timeEntriesEmpty: "No time entries in this settlement.",
  reimbursementsTitle: "Reimbursements",
  reimbursementsEmpty: "No reimbursements in this settlement.",
  receiptDownload: "Download",
  noProject: "No project",
  createdBy: (name) => `Created by ${name}`,
  undoneBy: (name) => `Undone by ${name}`,
  detailNotFound: "This settlement could not be found.",
};

const HI: SettlementCopy = {
  adminTitle: "सेटलमेंट व एक्सपोर्ट",
  memberTitle: "एक्सपोर्ट व सेटलमेंट",
  backToMembers: "सदस्य",
  backToRecords: "मेरे रिकॉर्ड",
  filterSection: "फ़िल्टर",
  membersLabel: "सदस्य",
  allMembers: "सभी सदस्य",
  pickMembers: "सदस्य चुनें",
  rangeLabel: "तिथि सीमा",
  projectLabel: "प्रोजेक्ट",
  allProjects: "सभी प्रोजेक्ट",
  scopeLabel: "रिकॉर्ड सीमा",
  scopeUnsettled: "केवल अनसेटल",
  scopeAllExportOnly: "सेटल सहित (केवल एक्सपोर्ट)",
  previewAction: "सारांश निकालें",
  previewTitle: "सेटलमेंट सारांश",
  previewEmpty: "इस अवधि में कोई अनसेटल घंटे या स्वीकृत खर्च नहीं है।",
  regularHours: "सामान्य घंटे",
  overtimeHours: "ओवरटाइम",
  totalHours: "कुल घंटे",
  reimbursementsLabel: "स्वीकृत खर्च",
  noReimbursements: "कोई नहीं",
  entriesCount: (n) => `${n} एंट्री`,
  reimbursementsCount: (n) => `${n} खर्च`,
  alreadySettledSkipped: (e, r) => `${e} सेटल एंट्री और ${r} सेटल खर्च छोड़े गए।`,
  memberBreakdown: "सदस्य अनुसार विवरण",
  noteLabel: "नोट (वैकल्पिक)",
  notePlaceholder: "जैसे: दिसंबर 2026 सेटलमेंट",
  confirmHold: "सेटल करने के लिए दबाए रखें",
  confirmHolding: "लॉक करने के लिए दबाए रखें",
  confirmDone: "सेटलमेंट दर्ज हो गया और संबंधित रिकॉर्ड लॉक हो गए।",
  exportZip: "ZIP आर्काइव एक्सपोर्ट करें",
  exportOwnZip: "अपना ZIP एक्सपोर्ट करें",
  exportingZip: "फाइल तैयार हो रही है…",
  exportDone: "डाउनलोड शुरू हो गया।",
  historyTitle: "सेटलमेंट इतिहास",
  myHistoryTitle: "मेरे सेटलमेंट",
  showUndone: "रद्द किए गए दिखाएँ",
  historyEmpty: "अभी कोई सेटलमेंट नहीं है।",
  statusActive: "सेटल",
  statusUndone: "रद्द",
  downloadZip: "ZIP डाउनलोड",
  undoHold: "रद्द करने के लिए दबाए रखें",
  undoHolding: "रद्द करने के लिए दबाए रखें",
  undoDone: "सेटलमेंट रद्द हो गया और रिकॉर्ड अनलॉक हो गए।",
  confirmedAt: (s) => `${s} को सेटल`,
  undoneAt: (s) => `${s} को रद्द`,
  rangeTooLong: "तिथि सीमा 366 दिन से अधिक नहीं हो सकती।",
  membersSelected: (n) => `${n} चुने गए`,
  pickMembersRequired: "कम से कम एक सदस्य चुनें।",
  memberExportIntro: "अपने अनसेटल घंटे और स्वीकृत खर्च देखें व सेटल करें, अपनी ZIP डाउनलोड करें, या अपने बनाए सेटलमेंट रद्द करें।",
  multiCurrencyHint: "अलग-अलग मुद्राएँ अलग जोड़ी जाती हैं।",
  viewDetail: "विवरण देखें",
  detailTitle: "निपटान विवरण",
  jumpToPeriod: "यह अवधि खोलें",
  projectBreakdown: "प्रोजेक्ट के अनुसार",
  timeEntriesTitle: "समय रिकॉर्ड",
  timeEntriesEmpty: "इस निपटान में कोई समय रिकॉर्ड नहीं है।",
  reimbursementsTitle: "खर्च विवरण",
  reimbursementsEmpty: "इस निपटान में कोई खर्च रिकॉर्ड नहीं है।",
  receiptDownload: "डाउनलोड",
  noProject: "बिना प्रोजेक्ट",
  createdBy: (name) => `${name} द्वारा बनाया गया`,
  undoneBy: (name) => `${name} द्वारा वापस लिया गया`,
  detailNotFound: "यह निपटान रिकॉर्ड नहीं मिला।",
};

const UR: SettlementCopy = {
  adminTitle: "سیٹلمنٹ اور ایکسپورٹ",
  memberTitle: "ایکسپورٹ اور سیٹلمنٹ",
  backToMembers: "اراکین",
  backToRecords: "میرے ریکارڈ",
  filterSection: "فلٹر",
  membersLabel: "اراکین",
  allMembers: "تمام اراکین",
  pickMembers: "اراکین منتخب کریں",
  rangeLabel: "تاریخ کی حد",
  projectLabel: "پراجیکٹ",
  allProjects: "تمام پراجیکٹس",
  scopeLabel: "ریکارڈ کی حد",
  scopeUnsettled: "صرف غیر سیٹل",
  scopeAllExportOnly: "سیٹل شدہ سمیت (صرف ایکسپورٹ)",
  previewAction: "خلاصہ نکالیں",
  previewTitle: "سیٹلمنٹ کا خلاصہ",
  previewEmpty: "اس مدت میں کوئی غیر سیٹل گھنٹے یا منظور شدہ اخراجات نہیں۔",
  regularHours: "معمول کے گھنٹے",
  overtimeHours: "اوور ٹائم",
  totalHours: "کل گھنٹے",
  reimbursementsLabel: "منظور شدہ اخراجات",
  noReimbursements: "کوئی نہیں",
  entriesCount: (n) => `${n} اندراجات`,
  reimbursementsCount: (n) => `${n} اخراجات`,
  alreadySettledSkipped: (e, r) => `${e} پہلے سے سیٹل اندراجات اور ${r} اخراجات چھوڑ دیے گئے۔`,
  memberBreakdown: "رکن کے مطابق تفصیل",
  noteLabel: "نوٹ (اختیاری)",
  notePlaceholder: "مثلاً: دسمبر 2026 سیٹلمنٹ",
  confirmHold: "سیٹل کرنے کے لیے دبا کر رکھیں",
  confirmHolding: "لاک کرنے کے لیے دبا کر رکھیں",
  confirmDone: "سیٹلمنٹ محفوظ ہو گئی اور متعلقہ ریکارڈ لاک ہو گئے۔",
  exportZip: "ZIP آرکائیو ایکسپورٹ کریں",
  exportOwnZip: "اپنا ZIP ایکسپورٹ کریں",
  exportingZip: "آرکائیو تیار ہو رہا ہے…",
  exportDone: "ڈاؤن لوڈ شروع ہو گیا۔",
  historyTitle: "سیٹلمنٹ ریکارڈ",
  myHistoryTitle: "میری سیٹلمنٹس",
  showUndone: "منسوخ شدہ دکھائیں",
  historyEmpty: "ابھی تک کوئی سیٹلمنٹ نہیں۔",
  statusActive: "سیٹل شدہ",
  statusUndone: "منسوخ",
  downloadZip: "ZIP ڈاؤن لوڈ",
  undoHold: "منسوخ کرنے کے لیے دبا کر رکھیں",
  undoHolding: "منسوخ کرنے کے لیے دبا کر رکھیں",
  undoDone: "سیٹلمنٹ منسوخ ہو گئی اور ریکارڈ ان لاک ہو گئے۔",
  confirmedAt: (s) => `سیٹل: ${s}`,
  undoneAt: (s) => `منسوخ: ${s}`,
  rangeTooLong: "تاریخ کی حد 366 دن سے زیادہ نہیں ہو سکتی۔",
  membersSelected: (n) => `${n} منتخب`,
  pickMembersRequired: "کم از کم ایک رکن منتخب کریں۔",
  memberExportIntro: "اپنے غیر سیٹل گھنٹے اور منظور شدہ اخراجات دیکھیں اور سیٹل کریں، اپنی ZIP ڈاؤن لوڈ کریں یا اپنی بنائی سیٹلمنٹ منسوخ کریں۔",
  multiCurrencyHint: "مختلف کرنسیاں الگ الگ جمع کی جاتی ہیں۔",
  viewDetail: "تفصیل دیکھیں",
  detailTitle: "تصفیہ کی تفصیل",
  jumpToPeriod: "اس مدت پر جائیں",
  projectBreakdown: "پروجیکٹ کے لحاظ سے",
  timeEntriesTitle: "اوقات کی تفصیل",
  timeEntriesEmpty: "اس تصفیے میں کوئی اوقات کا ریکارڈ شامل نہیں۔",
  reimbursementsTitle: "اخراجات کی تفصیل",
  reimbursementsEmpty: "اس تصفیے میں کوئی خرچ شامل نہیں۔",
  receiptDownload: "ڈاؤن لوڈ",
  noProject: "بغیر پروجیکٹ",
  createdBy: (name) => `${name} نے بنایا`,
  undoneBy: (name) => `${name} نے واپس لیا`,
  detailNotFound: "یہ تصفیہ ریکارڈ نہیں ملا۔",
};

const TABLES: Record<ResolvedLocale, SettlementCopy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};

export function settlementCopy(locale: ResolvedLocale = getActiveLocale()): SettlementCopy {
  return TABLES[locale];
}
