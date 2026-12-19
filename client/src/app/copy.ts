import type { ReceiptMeta, ReimbursementCategory } from "@shared/contract";
import { tzTimeLabel } from "./tz";
/**
 * User-facing strings of the app screens (M2). Wording from the wireframe SPEC section 3 / 4 (client-worklog-design)
 * and UI decisions posted in the project room. Entries marked NEW are not in the SPEC (see PR notes).
 * The four G1-G3 lines were approved by the PM on 2026-12-13 together with contract changes G1-G3.
 */
import type { DateString } from "@shared/contract";
import { hm, localDate, addDays, mdLabel } from "./time";

export { COPY as AUTH_COPY, rateLimitText, formatMmSs } from "../auth/copy";

export const APP_COPY = {
  generic: "出了点问题，请稍后再试。",
  notFound: "找不到这条内容，可能已被删除，或者你没有权限看。",
  loading: "加载中…",
  retry: "重试",

  // punch (10a-10e)
  notClockedYet: "还没上班打卡。",
  systemTime: "时间由系统记，精确到分钟。",
  clockIn: "上班打卡",
  clockOut: "下班打卡",
  clockAgain: "再打一段",
  tooShort: "不到 1 分钟，没有记录。",
  alreadyClockedIn: "你已经上班打卡了。",
  notClockedIn: "现在没有上班中的记录。",
  underAMinute: "不到 1 分钟",
  notePlaceholder: "例如：现场巡检",
  hintIdle: "提交后不能自己改。要改，在「记录」里发修改申请。",
  hintRunning: "下班打卡后，这一段就提交了，不能自己改。",
  adminSelfTitle: "管理员改自己的记录，直接改。",
  adminSelfBody: "不用发修改申请。每次修改都会写进修改记录。",
  noSegmentsToday: "还没有记录。",

  // records and change requests (12a, 13a-13f)
  recordsLede: "只显示你自己的。点一条可以看详情，或申请修改。",
  submitted: "已提交",
  crPendingTag: "修改申请中",
  approvedTag: "已批",
  rejectedTag: "已驳回",
  inReview: "已在审批中",
  requestChange: "申请修改",
  requestAgain: "再发一个申请",
  withdraw: "撤回申请",
  submitRequest: "提交申请",
  cancel: "取消",
  crWaitRecord: "等管理员处理。处理前可以撤回，撤回后记录保持原样。",
  crWaitReimbursement: "等管理员处理。处理前可以撤回，撤回后这笔报销保持原样。",
  recordLocked: "提交后不能自己改。有错的话，发一个修改申请，等管理员处理。",
  rejectedTitle: "管理员驳回了这条申请",
  lastRejected: "上次修改申请被驳回",
  endBeforeStart: "下班时间要晚于上班时间。",
  /** G2 (approved): 422 validation_failed for a time later than the current server minute. */
  notInFuture: "不能晚于现在。",
  crNotPending: "这条申请已经处理过了，请刷新。",
  viewConflict: "查看那条记录",
  splitTitle: "按天拆开",
  openRecord: "这条记录还在进行中。下班打卡后才能申请修改。", // NEW
  reasonRequired: "请写一下原因。", // NEW
  noChange: "没有改动。改一下时间再提交。", // NEW
  noRecords: "还没有记录。", // NEW

  // reimbursements (15a, 16b, 17a)
  reimbursementsLede: "只有你自己能看到。",
  newReimbursement: "提交报销",
  newReimbursementLede: "提交后不能自己改；要改请发修改申请。",
  reimbursementLocked: "提交后不能自己改。要改，发修改申请，等管理员处理。",
  statusLegend: "每行左边的标签是管理员对这笔报销的决定，右边的标签是你发的修改申请的进度。两个分开显示。",
  reimbursementApproved: "已通过",
  addReceipt: "添加图片或 PDF",
  remove: "移除",
  receiptAttached: "已附凭证", // NEW: the contract has no file name
  noReceipt: "没有凭证", // NEW
  /** G3 (approved): 413 file_too_large, also the client-side size check. */
  fileTooLarge: "文件超过 5 MB，换一个小点的。",
  /** G3 (approved): 415 unsupported_file_type, also the client-side type check. */
  unsupportedFileType: "只支持 JPG、PNG、WebP 或 PDF。",
  uploading: "正在上传…", // NEW
  amountInvalid: "金额要大于 0，最多两位小数。", // NEW
  dateRequired: "请选日期。", // NEW
  descriptionRequired: "请写一下说明。", // NEW (description is NOT NULL in the contract)
  noReimbursements: "还没有报销。", // NEW
  fieldInvalid: "这一项的格式不对，请检查。",
  category: "类别",
  categoryPick: "选一个类别",
  categoryRequired: "请选类别。", // NEW
  idempotencyRequired: "没保存成功，请再试一次。",
  idempotencyReuse: "没保存成功，请刷新后再试。",
  // v1.10: admin personal entry & self-void (34a-34c, 35a-35c, 36a-36c)
  backToClock: "打卡",
  myRecords: "我的记录",
  myRecordsSub: "查看和修改自己的工时",
  myReimbursements: "我的报销",
  myReimbursementsSub: "提交和查看自己的报销",
  adminRecordsLede: "点任意记录可直接修改。",
  adminReimbursementLocked: "提交后不能自己改，需由其他管理员处理。",
  adminSelfReimbursementNotice: "不能审批自己的报销，需由其他管理员处理。",
  selfVoidOpen: "撤销这次打卡",
  selfVoidOpenTitle: "撤销这次打卡？",
  selfVoidAction: "撤销打卡",
  selfVoidDone: "已撤销刚才的打卡。",
  selfVoidClosedTitle: "撤销这条记录？",
  voidWindowExpired: "已超过 15 分钟，不能直接撤销。请点「申请修改」提交作废申请。",
  versionConflict: "这条记录刚刚被改动，已刷新。",

  // v1.12: custom clock time, manual entry & optional photo proofs (38a-38c)
  manualEntryBtn: "补记一段工时",
  customTimeBtn: "自选时间",
  manualSheetTitle: "补记工时",
  customClockTitle: "自选时间打卡",
  modeCustomClockIn: "自选时间上班",
  modeCustomClockOut: "自选时间下班",
  modeManualRange: "补记一段工时",
  entryModeLabel: "录入方式",
  startDate: "开始日期",
  startTime: "开始时间",
  endDate: "结束日期",
  endTime: "结束时间",
  estimatedDuration: "预计时长（允许跨天，单段最长 24 小时）",
  manualRuleHint: "可补记近 30 天内的工时，不可选未来时间，不可与已有记录重叠。",
  photoProofTitle: "照片凭证（可选，最多 3 张）",
  addPhoto: "添加照片",
  photoHint: "支持拍照或从相册选择 JPEG、PNG、WebP，不阻塞直接打卡。",
  photoUploading: "上传中…",
  photoTooMany: "单条记录最多上传 3 张照片。",
  photoBadType: "仅支持 JPEG、PNG 或 WebP 格式的照片。",
  photoTooLarge: "照片体积超过限制，请压缩或换一张后重试。",
  photoUploadFailed: "照片上传失败，可重试或移除后先提交打卡。",
  saveRecord: "保存记录",
  recordSaved: "已保存工时记录。",
  manualSourceMeta: "自选时间录入",
  photoSectionTitle: "照片凭证",
  photoPrivacyHint: "仅本人与管理员可见；默认不在对外展示页显示。",
  noteSectionTitle: "备注",
  futureTime: "不能选择未来时间，请调整到当前时间之前。",
  endBeforeStartV112: "下班时间必须晚于上班时间。",
  entryTooLong: "单段工时不能超过 24 小时，请拆分记录。",
  beforeLookback: "仅支持补记近 30 天内的工时，更早记录请联系管理员修改。",
  entryOverlap: "该时段与已有工时记录重叠，请检查起止时间。",
  // v1.13 projects
  currentProject: "当前项目",
  autoSelectedProject: "已自动选中上次使用的项目",
  switchProject: "切换项目",
  noAssignedProjects: "暂无已分配项目，请联系管理员指派。",
  projectArchivedError: "这个项目已归档，请重新选择项目。",
  projectNameTaken: "已有同名项目，请换一个名称。",
  projectNameInvalid: "请填写项目名称，最多 80 个字符。",
  allProjects: "全部项目",
  noProjectRecord: "无项目记录",
  recordsProjectHint: "不筛选项目时，显示自己的全部历史记录，包括没有项目的记录。",
  dateFilterLabel: "日期",
  projectFilterLabel: "项目",
  projectRowLabel: "项目",
  projectLockedHint: "下班打卡沿用上班项目",
} as const;

/** "你在 12-12 18:40 撤回了这条记录的修改申请，记录保持原样。" (13f) */
export function withdrawnLine(updatedAt: string, tz: string, kind: "time_entry" | "reimbursement" = "time_entry"): string {
  const when = mdLabel(localDate(updatedAt, tz)) + " " + hm(updatedAt, tz);
  return kind === "time_entry"
    ? "你在 " + when + " 撤回了这条记录的修改申请，记录保持原样。"
    : "你在 " + when + " 撤回了这笔报销的修改申请，报销保持原样。";
}

/** SPEC §12.3: 「跨过午夜，按伦敦时间拆到两天。」, the city following the ledger timezone from M3 on. */
export function splitDetail(tz: string): string {
  return "跨过午夜，按" + tzTimeLabel(tz) + "拆到两天。";
}

/** "跨过午夜：按伦敦时间，12-09 记 6h，12-10 记 2h。" (city follows the ledger timezone) */
export function splitNote(parts: { date: DateString; label: string }[], tz: string): string {
  return "跨过午夜：按" + tzTimeLabel(tz) + "，" + parts.map((p) => mdLabel(p.date) + " 记 " + p.label).join("，") + "。";
}

/**
 * entry_overlap copy from details.conflicting (13e, 25b, 23d). Times in the ledger timezone; an end on the next day
 * is written 「次日 HH:MM」. G2 (approved): an in-progress conflicting entry has endedAt null and gets
 * 「和 09:00 开始、还在进行的那条记录重叠。」. Null-safe even while the shared type still says IsoMinute.
 */
export function overlapText(conflicting: { startedAt: string; endedAt?: string | null }, tz: string): string {
  const start = hm(conflicting.startedAt, tz);
  const endIso = conflicting.endedAt ?? null;
  if (!endIso) return "和 " + start + " 开始、还在进行的那条记录重叠。";
  const sd = localDate(conflicting.startedAt, tz);
  const ed = localDate(endIso, tz);
  const end = ed === sd ? hm(endIso, tz) : ed === addDays(sd, 1) ? "次日 " + hm(endIso, tz) : mdLabel(ed) + " " + hm(endIso, tz);
  return "和 " + start + "–" + end + " 那条记录重叠。";
}

/** Contract v1.5 ReimbursementCategory labels (UI final): 交通、餐饮、住宿、办公用品、其他. */
export const CATEGORY_LABEL = {
  transport: "交通",
  meals: "餐饮",
  lodging: "住宿",
  supplies: "办公用品",
  other: "其他",
} as const satisfies Record<ReimbursementCategory, string>;
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as ReimbursementCategory[];

const MIME_LABEL: Record<string, string> = { "application/pdf": "PDF", "image/jpeg": "JPG", "image/png": "PNG", "image/webp": "WebP" };

/** 「1.2 MB」 / 「340 KB」 (binary units, as file managers show). */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1048576) return (Math.round((bytes / 1048576) * 10) / 10).toFixed(1) + " MB";
  const kb = Math.max(1, Math.round(bytes / 1024));
  if (kb >= 1024) return "1.0 MB";
  return kb + " KB";
}

/** 17a detail: 「已附凭证（PDF，1.2 MB）」 from v1.5 receipt meta. */
export function receiptLine(receipt: ReceiptMeta): string {
  return "已附凭证（" + (MIME_LABEL[receipt.mime] ?? "文件") + "，" + sizeLabel(receipt.sizeBytes) + "）";
}

/** v1.10 (35b): "09:00 开始的打卡会被作废，不计入工时。之后可以重新上班打卡。" */
export function selfVoidOpenBody(startedAt: string, tz: string): string {
  return hm(startedAt, tz) + " 开始的打卡会被作废，不计入工时。之后可以重新上班打卡。";
}

/** v1.10 (36a): "17:15 前可直接撤销（伦敦时间）" */
export function selfVoidDeadlineLine(deadlineMs: number, tz: string): string {
  return hm(deadlineMs, tz) + " 前可直接撤销（" + tzTimeLabel(tz) + "）";
}

/** v1.10 (36b, PM ruling: keep 「，共 8h」): "09:00 至 17:00，共 8h，会被作废，不计入工时。撤销后不能恢复。" */
export function selfVoidClosedBody(range: string, duration: string | null): string {
  return range + (duration ? "，共 " + duration : "") + "，会被作废，不计入工时。撤销后不能恢复。";
}

/** v1.12 (38c): "共 2 张，点击查看大图" */
export function photoCountLine(count: number): string {
  return "共 " + count + " 张，点击查看大图";
}

/** v1.12 (38c): "提交于 12-17 18:42" */
export function submittedAtLine(stamp: string): string {
  return "提交于 " + stamp;
}
