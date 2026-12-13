/**
 * Admin screen strings (23a-23d, 24a, 25a, 25b). Wording from the wireframe SPEC (client-worklog-design) and SPEC §11 /
 * §12.2. Entries marked NEW are not in the SPEC (see PR notes). Kept apart from copy.ts so the employee PR can change
 * independently.
 */
import { overlapText } from "../copy";
import { tzTimeLabel } from "../tz";

/** 「时间按伦敦时间。」; from M3 the city follows the ledger timezone (SPEC §12.3): 「时间按上海时间。」 */
export function auditTzLine(tz: string): string {
  return "时间按" + tzTimeLabel(tz) + "。";
}

export const ADMIN_COPY = {
  reviewTitle: "审批",
  reviewLede: "成员发来的修改申请。批准后记录立刻改，并写进修改记录。",
  pendingTag: "待处理",
  approve: "批准",
  reject: "驳回",
  confirmReject: "确认驳回",
  refresh: "刷新",
  /** Contract §5.5: note is required for reject; the wireframe says optional (PR notes). */
  rejectNoteLabel: "驳回理由（必填）",
  rejectNoteRequired: "请写驳回理由。", // NEW
  /** PM + UI 2026-12-13: own change request / own reimbursement: no buttons, only this line; same line for a 403. */
  selfApproval: "不能批自己的，要另一位管理员来批。",
  targetChangedTitle: "这条记录在申请之后被改过，申请已经对不上了。",
  targetChangedBody: "请刷新看最新内容，或者驳回这条申请，让成员重新申请。",
  overlapPending: "这条申请还在待处理。可以驳回，让成员重新申请；或者先改那条冲突的记录。",
  /** SPEC §12.2: 422 validation_failed {field:'status'} on a void record. */
  voided: "这条已经作废，不能再改。",
  noPending: "没有待处理的申请。", // NEW
  you: "（你）",
  voidOp: "作废这条", // NEW: op 'void' change request
  voidAfter: "作废", // NEW

  membersTitle: "成员",
  membersLede: "点一个成员，看他的工时。", // NEW: minimal entry to 24a
  viewHours: "看工时", // NEW
  hoursLede: "直接改会留下修改记录，只有管理员看得到。",
  thisWeek: "本周",
  lastWeek: "上周",
  thisMonth: "本月",
  edit: "编辑",
  running: "进行中", // NEW
  noEntries: "这段时间没有记录。", // NEW
  /** 422 {field:'userIds'}: unknown id (calm notice above the list, with 刷新; the selection stays). */
  userGone: "有的员工已经不在了，刷新后重新选。", // NEW

  backToHours: "返回工时列表",
  editTitle: "改工时",
  reasonLabel: "修改说明（必填）",
  reasonHint: "会记进修改记录，成员看不到。",
  reasonRequired: "请写修改说明。", // NEW
  save: "保存修改",
  noChange: "没有改动。改一下再保存。", // SPEC §12.2
  saved: "已保存，记进了修改记录。", // NEW
  versionConflict: "这条记录刚被别人改过，请刷新后再改。",
  auditTitle: "修改记录",
  auditAdminOnly: "仅管理员可见",
  auditEmpty: "还没有修改记录。", // NEW
  adminRole: "管理员",
  start: "上班",
  end: "下班",
  note: "备注",
  duration: "时长",
  status: "状态",
} as const;

/** 23d: 「没批准：和 02:00–02:45 那条记录重叠。」 / 「没批准：和 09:00 开始、还在进行的那条记录重叠。」 (SPEC §12.2) */
export function notApprovedOverlap(conflicting: { startedAt: string; endedAt?: string | null }, tz: string): string {
  return "没批准：" + overlapText(conflicting, tz);
}
