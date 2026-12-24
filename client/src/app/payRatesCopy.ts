/**
 * v2.8.2 copy for:
 * - Member × project pay rates (admin direct edit + member change request)
 * - 3-in-1 Approvals tabs (All / Time changes / Expenses / Pay-rate requests)
 * - Settled record capsule badge (aligned with Worklog)
 * All 5 locales: zh-CN, zh-HK, en-GB, hi, ur.
 */

import type { ContractLocale } from "@shared/contract";
import { getActiveLocale } from "../locale";

export interface V282Copy {
  // Settled badge (item 4)
  settledTag: string;
  // Project pay rates (item 2)
  projectPayRatesTitle: string;
  payTypeDaily: string;
  payTypeHourly: string;
  overtimeHourlyRate: string;
  currencyLabel: string;
  rateNotSet: string;
  saveRate: string;
  clearRate: string;
  requestChange: string;
  submitForApproval: string;
  underReviewTag: string;
  proposedPrefix: string;
  reasonOptional: string;
  rateSaved: string;
  rateRequestSubmitted: string;
  rateRequestPendingErr: string;
  rateInvalidNumber: string;
  noProjectsYet: string;
  // 3-in-1 Approval page (item 1 + 2)
  tabAll: (n: number) => string;
  tabChanges: (n: number) => string;
  tabExpenses: (n: number) => string;
  tabPayRates: (n: number) => string;
  pendingExpensesTitle: string;
  rateRequestsTitle: string;
  approve: string;
  reject: string;
  rejectNotePlaceholder: string;
  emptyTab: string;
  // Settlement amount summary (item 2)
  settlementTotal: string;
  regularPay: string;
  overtimePay: string;
  approvedExpenses: string;
  pendingExpensesExcluded: string;
  goToReview: string;
  missingRateHint: string;
}

const ZH_CN: V282Copy = {
  settledTag: "已结算",
  projectPayRatesTitle: "项目费率",
  payTypeDaily: "日薪",
  payTypeHourly: "时薪",
  overtimeHourlyRate: "加班时薪",
  currencyLabel: "币种",
  rateNotSet: "未设费率",
  saveRate: "保存费率",
  clearRate: "清除费率",
  requestChange: "申请修改",
  submitForApproval: "提交审批",
  underReviewTag: "审核中",
  proposedPrefix: "拟改为",
  reasonOptional: "备注（选填）",
  rateSaved: "费率已保存。",
  rateRequestSubmitted: "费率修改申请已提交，等待管理员审批。",
  rateRequestPendingErr: "该项目已有待审核的费率申请。",
  rateInvalidNumber: "请输入有效金额。",
  noProjectsYet: "暂无关联项目。",
  tabAll: (n) => `全部 (${n})`,
  tabChanges: (n) => `工时变更 (${n})`,
  tabExpenses: (n) => `报销 (${n})`,
  tabPayRates: (n) => `费率申请 (${n})`,
  pendingExpensesTitle: "待审报销",
  rateRequestsTitle: "费率申请",
  approve: "通过",
  reject: "拒绝",
  rejectNotePlaceholder: "拒绝原因（选填）",
  emptyTab: "当前分类没有待处理事项。",
  settlementTotal: "本次结算合计",
  regularPay: "常规工资",
  overtimePay: "加班工资",
  approvedExpenses: "已通过审核报销",
  pendingExpensesExcluded: "待审核报销（不计）",
  goToReview: "前往审批",
  missingRateHint: "部分工时未设费率，金额未含未设费率条目。",
};

const ZH_HK: V282Copy = {
  settledTag: "已結算",
  projectPayRatesTitle: "項目費率",
  payTypeDaily: "日薪",
  payTypeHourly: "時薪",
  overtimeHourlyRate: "加班時薪",
  currencyLabel: "幣種",
  rateNotSet: "未設費率",
  saveRate: "儲存費率",
  clearRate: "清除費率",
  requestChange: "申請修改",
  submitForApproval: "提交審批",
  underReviewTag: "審核中",
  proposedPrefix: "擬改為",
  reasonOptional: "備註（選填）",
  rateSaved: "費率已儲存。",
  rateRequestSubmitted: "費率修改申請已提交，等待管理員審批。",
  rateRequestPendingErr: "該項目已有待審核的費率申請。",
  rateInvalidNumber: "請輸入有效金額。",
  noProjectsYet: "暫無關聯項目。",
  tabAll: (n) => `全部 (${n})`,
  tabChanges: (n) => `工時變更 (${n})`,
  tabExpenses: (n) => `報銷 (${n})`,
  tabPayRates: (n) => `費率申請 (${n})`,
  pendingExpensesTitle: "待審報銷",
  rateRequestsTitle: "費率申請",
  approve: "通過",
  reject: "拒絕",
  rejectNotePlaceholder: "拒絕原因（選填）",
  emptyTab: "目前分類沒有待處理事項。",
  settlementTotal: "本次結算合計",
  regularPay: "常規工資",
  overtimePay: "加班工資",
  approvedExpenses: "已通過審核報銷",
  pendingExpensesExcluded: "待審核報銷（不計）",
  goToReview: "前往審批",
  missingRateHint: "部分工時未設費率，金額未含未設費率項目。",
};

const EN_GB: V282Copy = {
  settledTag: "Settled",
  projectPayRatesTitle: "Project pay rates",
  payTypeDaily: "Daily rate",
  payTypeHourly: "Hourly rate",
  overtimeHourlyRate: "Overtime hourly rate",
  currencyLabel: "Currency",
  rateNotSet: "Rate not set",
  saveRate: "Save rate",
  clearRate: "Clear rate",
  requestChange: "Request change",
  submitForApproval: "Submit for approval",
  underReviewTag: "Under review",
  proposedPrefix: "Proposed",
  reasonOptional: "Note (optional)",
  rateSaved: "Pay rate saved.",
  rateRequestSubmitted: "Pay rate request submitted for admin approval.",
  rateRequestPendingErr: "A pending pay rate request already exists for this project.",
  rateInvalidNumber: "Enter a valid amount.",
  noProjectsYet: "No projects assigned yet.",
  tabAll: (n) => `All (${n})`,
  tabChanges: (n) => `Time changes (${n})`,
  tabExpenses: (n) => `Expenses (${n})`,
  tabPayRates: (n) => `Rate requests (${n})`,
  pendingExpensesTitle: "Pending expenses",
  rateRequestsTitle: "Rate requests",
  approve: "Approve",
  reject: "Reject",
  rejectNotePlaceholder: "Rejection note (optional)",
  emptyTab: "No pending items in this tab.",
  settlementTotal: "Settlement total",
  regularPay: "Regular pay",
  overtimePay: "Overtime pay",
  approvedExpenses: "Approved expenses",
  pendingExpensesExcluded: "Pending expenses (excluded)",
  goToReview: "Review now",
  missingRateHint: "Some entries have no pay rate set and are excluded from wage totals.",
};

const HI: V282Copy = {
  settledTag: "निपटान हो गया",
  projectPayRatesTitle: "परियोजना वेतन दरें",
  payTypeDaily: "दैनिक दर",
  payTypeHourly: "घंटे की दर",
  overtimeHourlyRate: "ओवरटाइम प्रति घंटा दर",
  currencyLabel: "मुद्रा",
  rateNotSet: "दर निर्धारित नहीं",
  saveRate: "दर सहेजें",
  clearRate: "दर हटाएँ",
  requestChange: "बदलाव का अनुरोध",
  submitForApproval: "मंजूरी के लिए भेजें",
  underReviewTag: "समीक्षा में",
  proposedPrefix: "प्रस्तावित",
  reasonOptional: "टिप्पणी (वैकल्पिक)",
  rateSaved: "वेतन दर सहेजी गई।",
  rateRequestSubmitted: "वेतन दर अनुरोध स्वीकृति के लिए भेजा गया।",
  rateRequestPendingErr: "इस परियोजना के लिए पहले से एक लंबित दर अनुरोध है।",
  rateInvalidNumber: "कृपया मान्य राशि दर्ज करें।",
  noProjectsYet: "अभी कोई परियोजना नहीं।",
  tabAll: (n) => `सभी (${n})`,
  tabChanges: (n) => `समय बदलाव (${n})`,
  tabExpenses: (n) => `खर्च (${n})`,
  tabPayRates: (n) => `दर अनुरोध (${n})`,
  pendingExpensesTitle: "लंबित व्यय",
  rateRequestsTitle: "दर अनुरोध",
  approve: "मंजूर करें",
  reject: "अस्वीकार करें",
  rejectNotePlaceholder: "अस्वीकृति कारण (वैकल्पिक)",
  emptyTab: "इस श्रेणी में कोई लंबित आइटम नहीं।",
  settlementTotal: "निपटान कुल राशि",
  regularPay: "सामान्य वेतन",
  overtimePay: "ओवरटाइम वेतन",
  approvedExpenses: "स्वीकृत व्यय प्रतिपूर्ति",
  pendingExpensesExcluded: "लंबित व्यय (शामिल नहीं)",
  goToReview: "समीक्षा पर जाएँ",
  missingRateHint: "कुछ प्रविष्टियों की दर निर्धारित नहीं है।",
};

const UR: V282Copy = {
  settledTag: "تصفیہ شدہ",
  projectPayRatesTitle: "پروجیکٹ تنخواہ کی شرحیں",
  payTypeDaily: "یومیہ شرح",
  payTypeHourly: "فی گھنٹہ شرح",
  overtimeHourlyRate: "اوور ٹائم فی گھنٹہ شرح",
  currencyLabel: "کرنسی",
  rateNotSet: "شرح مقرر نہیں",
  saveRate: "شرح محفوظ کریں",
  clearRate: "شرح صاف کریں",
  requestChange: "تبدیلی کی درخواست",
  submitForApproval: "منظوری کے لیے جمع کریں",
  underReviewTag: "زیرِ جائزہ",
  proposedPrefix: "مجوزہ",
  reasonOptional: "نوٹ (اختیاری)",
  rateSaved: "تنخواہ کی شرح محفوظ ہو گئی۔",
  rateRequestSubmitted: "شرح تبدیلی کی درخواست منظوری کے لیے جمع ہو گئی۔",
  rateRequestPendingErr: "اس پروجیکٹ کے لیے پہلے سے ایک زیرِ التوا درخواست موجود ہے۔",
  rateInvalidNumber: "درست رقم درج کریں۔",
  noProjectsYet: "ابھی کوئی پروجیکٹ نہیں۔",
  tabAll: (n) => `سب (${n})`,
  tabChanges: (n) => `وقت میں تبدیلی (${n})`,
  tabExpenses: (n) => `اخراجات (${n})`,
  tabPayRates: (n) => `شرح کی درخواستیں (${n})`,
  pendingExpensesTitle: "زیرِ غور اخراجات",
  rateRequestsTitle: "شرح کی درخواستیں",
  approve: "منظور کریں",
  reject: "مسترد کریں",
  rejectNotePlaceholder: "مسترد کرنے کی وجہ (اختیاری)",
  emptyTab: "اس حصے میں کوئی زیرِ التوا آئٹم نہیں۔",
  settlementTotal: "تصفیہ کل رقم",
  regularPay: "باقاعدہ تنخواہ",
  overtimePay: "اوور ٹائم تنخواہ",
  approvedExpenses: "منظور شدہ اخراجات",
  pendingExpensesExcluded: "زیرِ غور اخراجات (شامل نہیں)",
  goToReview: "منظوری پر جائیں",
  missingRateHint: "کچھ اندراجات کی شرح مقرر نہیں ہے۔",
};

const BY_LOCALE: Record<ContractLocale, V282Copy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};

export function v282Copy(): V282Copy {
  return BY_LOCALE[getActiveLocale()] ?? ZH_CN;
}
