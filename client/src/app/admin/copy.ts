/**
 * Admin screen strings in 4 languages (zh-CN, zh-HK, en-GB, hi).
 */
import { createLocaleProxy, getActiveLocale, useLocale, type ResolvedLocale } from "../../locale";
import { overlapText } from "../copy";
import { tzTimeLabel } from "../tz";

export function auditTzLine(tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const tzLabel = tzTimeLabel(tz, locale);
  if (locale === "zh-HK") return "時間按" + tzLabel + "。";
  if (locale === "en-GB") return "Times shown in " + tzLabel + ".";
  if (locale === "hi") return "समय " + tzLabel + " के अनुसार है।";
  return "时间按" + tzLabel + "。";
}

const ZH_CN = {
  reviewTitle: "审批",
  reviewLede: "成员发来的修改申请。批准后记录立刻改，并写进修改记录。",
  pendingTag: "待处理",
  approve: "批准",
  reject: "驳回",
  confirmReject: "确认驳回",
  refresh: "刷新",
  deleteEntryTitle: "删除这条工时记录",
  deleteEntryHint: "删除后将从工时列表和统计中移除（保留审计日志），返回列表时保留当前时间窗口。",
  holdToDeleteEntry: "长按删除记录",
  keepHoldingToDelete: "继续按住以删除…",
  defaultDeleteReason: "管理员删除工时记录",
  rejectNoteLabel: "驳回理由（必填）",
  rejectNoteRequired: "请写驳回理由。",
  selfApproval: "不能批自己的，要另一位管理员来批。",
  targetChangedTitle: "这条记录在申请之后被改过，申请已经对不上了。",
  targetChangedBody: "请刷新看最新内容，或者驳回这条申请，让成员重新申请。",
  overlapPending: "这条申请还在待处理。可以驳回，让成员重新申请；或者先改那条冲突的记录。",
  voided: "这条已经作废，不能再改。",
  noPending: "没有待处理的申请。",
  you: "（你）",
  voidOp: "作废这条",
  voidAfter: "作废",
  entryKind: "记录",
  reimbursementKind: "报销",
  categoryLabel: "类别",
  amountLabel: "金额",
  dateLabel: "日期",
  descriptionLabel: "说明",
  receiptLabel: "凭证",

  membersTitle: "成员",
  membersLede: "点一个成员，看他的工时。",
  viewHours: "看工时",
  hoursLede: "直接改会留下修改记录，只有管理员看得到。",
  thisWeek: "本周",
  lastWeek: "上周",
  thisMonth: "本月",
  edit: "编辑",
  running: "进行中",
  noEntries: "这段时间没有记录。",
  userGone: "有的员工已经不在了，刷新后重新选。",

  backToHours: "返回工时列表",
  editTitle: "改工时",
  reasonLabel: "修改说明（必填）",
  reasonHint: "会记进修改记录，成员看不到。",
  reasonRequired: "请写修改说明。",
  save: "保存修改",
  noChange: "没有改动。改一下再保存。",
  saved: "已保存，记进了修改记录。",
  versionConflict: "这条记录刚被别人改过，请刷新后再改。",
  auditTitle: "修改记录",
  auditAdminOnly: "仅管理员可见",
  auditEmpty: "还没有修改记录。",
  adminRole: "管理员",
  start: "上班",
  end: "下班",
  note: "备注",
  duration: "时长",
  status: "状态",
} as const;

export type AdminCopy = { [K in keyof typeof ZH_CN]: string };

const ZH_HK: AdminCopy = {
  reviewTitle: "審批",
  reviewLede: "成員發來的修改申請。批核後紀錄會立即更新，並寫入修改紀錄。",
  pendingTag: "待處理",
  approve: "批核",
  reject: "駁回",
  confirmReject: "確認駁回",
  refresh: "重新整理",
  deleteEntryTitle: "刪除這條工時紀錄",
  deleteEntryHint: "刪除後將從工時清單與統計中移除（保留審計日誌），返回清單時保留當前時間窗口。",
  holdToDeleteEntry: "長按刪除紀錄",
  keepHoldingToDelete: "繼續按住以刪除…",
  defaultDeleteReason: "管理員刪除工時紀錄",
  rejectNoteLabel: "駁回理由（必填）",
  rejectNoteRequired: "請填寫駁回理由。",
  selfApproval: "不能批核自己的申請，須由另一位管理員處理。",
  targetChangedTitle: "此紀錄在申請後曾被修改，申請已對應不上。",
  targetChangedBody: "請重新整理檢視最新內容，或駁回此申請讓成員重新提交。",
  overlapPending: "此申請仍在待處理。可駁回讓成員重提，或先修改衝突的紀錄。",
  voided: "此紀錄已作廢，不能再修改。",
  noPending: "沒有待處理的申請。",
  you: "（你）",
  voidOp: "作廢此條",
  voidAfter: "作廢",
  entryKind: "紀錄",
  reimbursementKind: "報銷",
  categoryLabel: "類別",
  amountLabel: "金額",
  dateLabel: "日期",
  descriptionLabel: "說明",
  receiptLabel: "憑證",

  membersTitle: "成員",
  membersLede: "點選一名成員以檢視其工時。",
  viewHours: "看工時",
  hoursLede: "直接修改會留下修改紀錄，只有管理員可見。",
  thisWeek: "本週",
  lastWeek: "上週",
  thisMonth: "本月",
  edit: "編輯",
  running: "進行中",
  noEntries: "這段時間沒有紀錄。",
  userGone: "有成員已不在名單中，請重新整理後再選。",

  backToHours: "返回工時列表",
  editTitle: "修改工時",
  reasonLabel: "修改說明（必填）",
  reasonHint: "會記入修改紀錄，成員看不到。",
  reasonRequired: "請填寫修改說明。",
  save: "儲存修改",
  noChange: "沒有改動。請先修改再儲存。",
  saved: "已儲存並記入修改紀錄。",
  versionConflict: "此紀錄剛被其他人修改，請重新整理後再試。",
  auditTitle: "修改紀錄",
  auditAdminOnly: "僅管理員可見",
  auditEmpty: "還沒有修改紀錄。",
  adminRole: "管理員",
  start: "上班",
  end: "下班",
  note: "備註",
  duration: "時長",
  status: "狀態",
};

const EN_GB: AdminCopy = {
  reviewTitle: "Approvals",
  reviewLede: "Change requests from team members. Approved changes apply immediately and are logged.",
  pendingTag: "Pending",
  approve: "Approve",
  reject: "Decline",
  confirmReject: "Confirm decline",
  refresh: "Refresh",
  deleteEntryTitle: "Delete this time entry",
  deleteEntryHint: "Removes this entry from lists and totals (audit log is kept). Your current date range stays intact.",
  holdToDeleteEntry: "Hold to delete entry",
  keepHoldingToDelete: "Keep holding to delete…",
  defaultDeleteReason: "Deleted by admin",
  rejectNoteLabel: "Reason for declining (required)",
  rejectNoteRequired: "Please enter a reason for declining.",
  selfApproval: "You cannot approve your own request. Another admin must review it.",
  targetChangedTitle: "This entry changed after the request was submitted.",
  targetChangedBody: "Refresh to view the latest version, or decline this request so the member can submit a new one.",
  overlapPending: "This request is still pending. Decline it or adjust the conflicting entry first.",
  voided: "This entry has been voided and cannot be edited.",
  noPending: "No pending requests.",
  you: " (you)",
  voidOp: "Void entry",
  voidAfter: "Void",
  entryKind: "Entry",
  reimbursementKind: "Expense",
  categoryLabel: "Category",
  amountLabel: "Amount",
  dateLabel: "Date",
  descriptionLabel: "Description",
  receiptLabel: "Receipt",

  membersTitle: "Members",
  membersLede: "Select a member to view their hours.",
  viewHours: "View hours",
  hoursLede: "Direct edits are recorded in the audit log, visible only to admins.",
  thisWeek: "This week",
  lastWeek: "Last week",
  thisMonth: "This month",
  edit: "Edit",
  running: "In progress",
  noEntries: "No entries for this period.",
  userGone: "One or more members are no longer available. Refresh and try again.",

  backToHours: "Back to hours",
  editTitle: "Edit entry",
  reasonLabel: "Edit note (required)",
  reasonHint: "Recorded in the audit log; hidden from employees.",
  reasonRequired: "Please enter an edit note.",
  save: "Save changes",
  noChange: "Nothing changed. Make an edit before saving.",
  saved: "Saved and recorded in the audit log.",
  versionConflict: "This entry was just updated by someone else. Refresh and try again.",
  auditTitle: "Audit log",
  auditAdminOnly: "Admins only",
  auditEmpty: "No audit records yet.",
  adminRole: "Admin",
  start: "Clock in",
  end: "Clock out",
  note: "Note",
  duration: "Duration",
  status: "Status",
};

const HI: AdminCopy = {
  reviewTitle: "मंज़ूरी",
  reviewLede: "सदस्यों के बदलाव अनुरोध। स्वीकृत होने पर रिकॉर्ड तुरंत अपडेट होकर ऑडिट लॉग में दर्ज होता है।",
  pendingTag: "मंज़ूरी बाक़ी",
  approve: "स्वीकृत करें",
  reject: "अस्वीकार करें",
  confirmReject: "अस्वीकार पुष्टि करें",
  refresh: "रीफ़्रेश",
  deleteEntryTitle: "यह कार्य समय रिकॉर्ड हटाएँ",
  deleteEntryHint: "हटाने पर यह रिकॉर्ड सूची और कुल योग से हट जाएगा (ऑडिट लॉग सुरक्षित रहेगा)।",
  holdToDeleteEntry: "हटाने के लिए दबाए रखें",
  keepHoldingToDelete: "हटाने के लिए दबाए रखें…",
  defaultDeleteReason: "एडमिन द्वारा रिकॉर्ड हटाया गया",
  rejectNoteLabel: "अस्वीकार करने का कारण (आवश्यक)",
  rejectNoteRequired: "कृपया कारण लिखें।",
  selfApproval: "आप अपना अनुरोध स्वयं स्वीकृत नहीं कर सकते, दूसरे एडमिन को करना होगा।",
  targetChangedTitle: "अनुरोध के बाद यह रिकॉर्ड बदल दिया गया है।",
  targetChangedBody: "ताज़ा विवरण देखने के लिए रीफ़्रेश करें, या इसे अस्वीकार करें ताकि सदस्य नया अनुरोध भेज सकें।",
  overlapPending: "यह अनुरोध अभी बाक़ी है। इसे अस्वीकार करें या पहले टकराव वाला रिकॉर्ड बदलें।",
  voided: "यह रिकॉर्ड रद्द हो चुका है, अब नहीं बदला जा सकता।",
  noPending: "कोई लंबित अनुरोध नहीं है।",
  you: " (आप)",
  voidOp: "रिकॉर्ड रद्द करें",
  voidAfter: "रद्द",
  entryKind: "रिकॉर्ड",
  reimbursementKind: "ख़र्च दावा",
  categoryLabel: "श्रेणी",
  amountLabel: "राशि",
  dateLabel: "तारीख",
  descriptionLabel: "विवरण",
  receiptLabel: "रसीद",

  membersTitle: "सदस्य",
  membersLede: "कार्य समय देखने के लिए किसी सदस्य को चुनें।",
  viewHours: "घंटे देखें",
  hoursLede: "सीधे बदलाव ऑडिट लॉग में दर्ज होते हैं और केवल एडमिन को दिखते हैं।",
  thisWeek: "इस हफ़्ते",
  lastWeek: "पिछले हफ़्ते",
  thisMonth: "इस महीने",
  edit: "बदलें",
  running: "जारी",
  noEntries: "इस अवधि में कोई रिकॉर्ड नहीं है।",
  userGone: "कुछ सदस्य अब उपलब्ध नहीं हैं, रीफ़्रेश करके फिर चुनें।",

  backToHours: "घंटों की सूची पर वापस",
  editTitle: "समय बदलें",
  reasonLabel: "बदलाव का कारण (आवश्यक)",
  reasonHint: "ऑडिट लॉग में दर्ज होगा, कर्मचारियों को नहीं दिखेगा।",
  reasonRequired: "कृपया बदलाव का कारण लिखें।",
  save: "बदलाव सहेजें",
  noChange: "कोई बदलाव नहीं है। पहले कुछ बदलें फिर सहेजें।",
  saved: "सहेजा गया और ऑडिट लॉग में दर्ज हुआ।",
  versionConflict: "यह रिकॉर्ड अभी किसी और ने बदल दिया था, रीफ़्रेश करके फिर कोशिश करें।",
  auditTitle: "ऑडिट लॉग",
  auditAdminOnly: "केवल एडमिन को दिखेगा",
  auditEmpty: "अभी कोई ऑडिट रिकॉर्ड नहीं है।",
  adminRole: "एडमिन",
  start: "शुरू",
  end: "समाप्त",
  note: "टिप्पणी",
  duration: "अवधि",
  status: "स्थिति",
};

const UR: AdminCopy = {
  reviewTitle: "منظوریاں",
  reviewLede: "ٹیم کے ارکان کی تبدیلی کی درخواستیں۔ منظور ہونے پر فوراً لاگو ہو کر آڈٹ لاگ میں درج ہوتی ہیں۔",
  pendingTag: "زیرِ التوا",
  approve: "منظور کریں",
  reject: "مسترد کریں",
  confirmReject: "مسترد کرنے کی توثیق کریں",
  refresh: "تازہ کریں",
  deleteEntryTitle: "یہ اوقاتِ کار کا اندراج حذف کریں",
  deleteEntryHint: "حذف کرنے سے یہ اندراج فہرست اور کل حساب سے ہٹ جائے گا (آڈٹ لاگ محفوظ رہے گا)۔",
  holdToDeleteEntry: "حذف کرنے کے لیے دبا کر رکھیں",
  keepHoldingToDelete: "حذف کرنے کے لیے دبائے رکھیں…",
  defaultDeleteReason: "ایڈمن نے اندراج حذف کیا",
  rejectNoteLabel: "مسترد کرنے کی وجہ (لازمی)",
  rejectNoteRequired: "براہِ کرم مسترد کرنے کی وجہ درج کریں۔",
  selfApproval: "آپ اپنی درخواست خود منظور نہیں کر سکتے۔ کسی دوسرے ایڈمن کو جائزہ لینا ہوگا۔",
  targetChangedTitle: "درخواست جمع کرانے کے بعد یہ اندراج تبدیل ہو چکا ہے۔",
  targetChangedBody: "تازہ ترین ورژن دیکھنے کے لیے تازہ کریں، یا اسے مسترد کریں تاکہ رکن نئی درخواست دے سکے۔",
  overlapPending: "یہ درخواست ابھی زیرِ التوا ہے۔ اسے مسترد کریں یا پہلے متصادم اندراج درست کریں۔",
  voided: "یہ اندراج منسوخ ہو چکا ہے اور تبدیل نہیں کیا جا سکتا۔",
  noPending: "کوئی زیرِ التوا درخواست نہیں ہے۔",
  you: " (آپ)",
  voidOp: "اندراج منسوخ کریں",
  voidAfter: "منسوخ",
  entryKind: "اندراج",
  reimbursementKind: "خرچ دعویٰ",
  categoryLabel: "زمرہ",
  amountLabel: "رقم",
  dateLabel: "تاریخ",
  descriptionLabel: "تفصیل",
  receiptLabel: "رسید",

  membersTitle: "ارکان",
  membersLede: "اوقات دیکھنے کے لیے کسی رکن کو منتخب کریں۔",
  viewHours: "اوقات دیکھیں",
  hoursLede: "براہِ راست تبدیلیاں آڈٹ لاگ میں درج ہوتی ہیں، جو صرف ایڈمن کو نظر آتی ہیں۔",
  thisWeek: "اس ہفتے",
  lastWeek: "پچھلے ہفتے",
  thisMonth: "اس ماہ",
  edit: "تبدیل کریں",
  running: "جاری ہے",
  noEntries: "اس مدت میں کوئی اندراج نہیں ہے۔",
  userGone: "ایک یا زیادہ ارکان اب دستیاب نہیں ہیں۔ تازہ کر کے دوبارہ کوشش کریں۔",

  backToHours: "اوقات پر واپس",
  editTitle: "اندراج تبدیل کریں",
  reasonLabel: "تبدیلی کی وضاحت (لازمی)",
  reasonHint: "آڈٹ لاگ میں درج ہوتی ہے؛ ملازمین کو نظر نہیں آتی۔",
  reasonRequired: "براہِ کرم تبدیلی کی وضاحت درج کریں۔",
  save: "تبدیلیاں محفوظ کریں",
  noChange: "کوئی تبدیلی نہیں کی گئی۔ محفوظ کرنے سے پہلے ترمیم کریں۔",
  saved: "محفوظ ہو گیا اور آڈٹ لاگ میں درج ہو گیا۔",
  versionConflict: "یہ اندراج ابھی کسی اور نے اپ ڈیٹ کیا ہے۔ تازہ کر کے دوبارہ کوشش کریں۔",
  auditTitle: "آڈٹ لاگ",
  auditAdminOnly: "صرف ایڈمن کے لیے",
  auditEmpty: "ابھی تک کوئی آڈٹ ریکارڈ نہیں ہے۔",
  adminRole: "ایڈمن",
  start: "آمد",
  end: "رخصت",
  note: "نوٹ",
  duration: "دورانیہ",
  status: "حیثیت",
};

export const ADMIN_COPY_BY_LOCALE: Record<ResolvedLocale, AdminCopy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};

export const ADMIN_COPY: AdminCopy = createLocaleProxy(ADMIN_COPY_BY_LOCALE);

export function useAdminCopy(): AdminCopy {
  return ADMIN_COPY_BY_LOCALE[useLocale()];
}

export function notApprovedOverlap(conflicting: { startedAt: string; endedAt?: string | null }, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const ov = overlapText(conflicting, tz, locale);
  if (locale === "zh-HK") return "未批核：" + ov;
  if (locale === "en-GB") return "Not approved: " + ov;
  if (locale === "hi") return "स्वीकृत नहीं हुआ: " + ov;
  if (locale === "ur") return "منظور نہیں ہوا: " + ov;
  return "没批准：" + ov;
}

export function notApprovedReason(reason: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "未批核：" + reason;
  if (locale === "en-GB") return "Not approved: " + reason;
  if (locale === "hi") return "स्वीकृत नहीं हुआ: " + reason;
  if (locale === "ur") return "منظور نہیں ہوا: " + reason;
  return "没批准：" + reason;
}

export function rejectHintFor(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "會顯示給 " + name + "。";
  if (locale === "en-GB") return "Visible to " + name + ".";
  if (locale === "hi") return name + " को दिखाई देगा।";
  if (locale === "ur") return name + " کو نظر آئے گا۔";
  return "会显示给 " + name + "。";
}

export function diffBeforeLabel(field: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return field + "改前";
  if (locale === "en-GB") return field + " (before)";
  if (locale === "hi") return field + " (पहले)";
  if (locale === "ur") return field + " (پہلے)";
  return field + "改前";
}

export function diffAfterLabel(field: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return field + "改後";
  if (locale === "en-GB") return field + " (after)";
  if (locale === "hi") return field + " (बाद में)";
  if (locale === "ur") return field + " (بعد میں)";
  return field + "改后";
}

export function reviewEntryTitle(who: string, day: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return who + "，" + day + "的班次";
  if (locale === "en-GB") return who + ", shift on " + day;
  if (locale === "hi") return who + ", " + day + " की शिफ़्ट";
  if (locale === "ur") return who + "، " + day + " کی شفٹ";
  return who + "，" + day + "的班次";
}

export function reviewExpenseTitle(who: string, md: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return who + "，" + md + " 的報銷";
  if (locale === "en-GB") return who + ", expense on " + md;
  if (locale === "hi") return who + ", " + md + " का ख़र्च दावा";
  if (locale === "ur") return who + "، " + md + " کا خرچ دعویٰ";
  return who + "，" + md + " 的报销";
}

export function reviewFallbackTitle(who: string, isEntry: boolean, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return who + (isEntry ? " 的班次" : " 的報銷");
  if (locale === "en-GB") return who + (isEntry ? "'s shift" : "'s expense");
  if (locale === "hi") return who + (isEntry ? " की शिफ़्ट" : " का ख़र्च दावा");
  if (locale === "ur") return who + (isEntry ? " کی شفٹ" : " کا خرچ دعویٰ");
  return who + (isEntry ? " 的班次" : " 的报销");
}

// v1.14: remaining inline admin strings (25a edit page, 24a member hours, members entry).
const pick = <T,>(locale: ResolvedLocale, zhCN: T, zhHK: T, enGB: T, hi: T, ur: T): T =>
  locale === "zh-HK" ? zhHK : locale === "en-GB" ? enGB : locale === "hi" ? hi : locale === "ur" ? ur : zhCN;

export function entryStatusLabel(status: string, locale: ResolvedLocale = getActiveLocale()): string {
  const m: Record<string, string> = {
    open: pick(locale, "进行中", "進行中", "In progress", "जारी", "جاری ہے"),
    closed: pick(locale, "已结束", "已結束", "Ended", "समाप्त", "ختم"),
    void: pick(locale, "已作废", "已作廢", "Voided", "रद्द किया गया", "منسوخ"),
  };
  return m[status] ?? status;
}
export function auditActorCli(locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "命令行", "命令列", "Command line", "कमांड लाइन", "کمانڈ لائن");
}
export function auditActorSystem(locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "系统", "系統", "System", "सिस्टम", "سسٹم");
}
export function auditAdminSuffix(role: string, locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "，", "，", ", ", ", ", "، ") + role;
}
export function auditSubmitted(range: string, locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "提交 ", "提交 ", "Submitted ", "जमा ", "جمع ") + range;
}
export function auditNote(note: string, locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "说明：", "說明：", "Note: ", "विवरण: ", "نوٹ: ") + note;
}
export function editEntryLede(who: string, range: string, duration: string | null, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return who + " 的紀錄，現為 " + range + (duration ? "，" + duration : "") + "。";
  if (locale === "en-GB") return who + "'s entry, currently " + range + (duration ? ", " + duration : "") + ".";
  if (locale === "hi") return who + " का रिकॉर्ड, अभी " + range + (duration ? ", " + duration : "") + "।";
  if (locale === "ur") return who + " کا اندراج، فی الحال " + range + (duration ? "، " + duration : "") + "۔";
  return who + " 的记录，现在是 " + range + (duration ? "，" + duration : "") + "。";
}
export function archivedSuffix(locale: ResolvedLocale = getActiveLocale()): string {
  return pick(locale, "（已归档）", "（已歸檔）", " (archived)", " (संग्रहीत)", " (محفوظ)");
}
export function memberHoursTitle(name: string | undefined, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return name ? name + " 的工時" : "工時";
  if (locale === "en-GB") return name ? name + "'s hours" : "Hours";
  if (locale === "hi") return name ? name + " के कार्य घंटे" : "कार्य घंटे";
  if (locale === "ur") return name ? name + " کے اوقاتِ کار" : "اوقاتِ کار";
  return name ? name + " 的工时" : "工时";
}
export const PROJECTS_ENTRY_SUB: Record<ResolvedLocale, string> = {
  "zh-CN": "新建项目、归档或指派成员",
  "zh-HK": "新建項目、歸檔或指派成員",
  "en-GB": "Create, archive or assign members to projects",
  hi: "प्रोजेक्ट बनाएँ, संग्रहीत करें या सदस्य सौंपें",
  ur: "پروجیکٹس بنائیں، محفوظ کریں یا ارکان مقرر کریں",
};
export const POSITIONS_ENTRY_SUB: Record<ResolvedLocale, string> = {
  "zh-CN": "自定义成员职位、配置充电与加油报销权限",
  "zh-HK": "自訂成員職位、設定充電及入油報銷權限",
  "en-GB": "Customise member positions and charging/fuel expense access",
  hi: "सदस्य पद बनाएँ और चार्जिंग/ईंधन ख़र्च अधिकार सेट करें",
  ur: "ارکان کے عہدے بنائیں اور چارجنگ/ایندھن خرچ کی اجازت ترتیب دیں",
};
