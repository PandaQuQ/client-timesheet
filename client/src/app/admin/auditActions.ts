/**
 * Chinese names for audit-log actions (contract v1.5 item 12, #37: AUDIT_ACTIONS, add-only), approved by UI姐 2026-12-13.
 * The map is keyed by AuditAction, so a new contract value without a name fails typecheck. Unknown actions (future
 * additions) have no name: the UI shows only their before/after values, never the raw action string.
 */
import { AUDIT_ACTIONS, type AuditAction } from "@shared/contract";

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  "time_entry.clock_in": "上班打卡",
  "time_entry.clock_out": "下班打卡",
  "time_entry.admin_created": "管理员补录",
  "time_entry.admin_edited": "管理员修改",
  "time_entry.voided": "作废",
  "time_entry.self_voided": "撤销打卡",
  "time_entry.manual_created": "手动补录工时",
  "project.created": "新建项目",
  "project.updated": "修改项目",
  "project.archived": "归档项目",
  "project.restored": "恢复项目",
  "project.members_updated": "调整项目成员",
  "reimbursement.submitted": "提交报销",
  "reimbursement.admin_edited": "管理员修改报销",
  "reimbursement.approved": "批准报销",
  "reimbursement.rejected": "驳回报销",
  "change_request.created": "申请修改",
  "change_request.withdrawn": "撤回申请",
  "change_request.approved": "批准申请",
  "change_request.rejected": "驳回申请",
  "auth.login.success": "登录",
  "auth.login.failure": "登录失败",
  "auth.lockout": "账号暂时锁定",
  "auth.logout": "退出登录",
  "auth.logout_all": "退出所有设备",
  "auth.password_changed": "修改密码",
  "auth.mfa.success": "两步验证通过",
  "auth.mfa.failure": "两步验证失败",
  "mfa.totp.enrolled": "绑定验证器",
  "mfa.totp.removed": "解绑验证器",
  "mfa.passkey.added": "添加通行密钥",
  "mfa.passkey.removed": "移除通行密钥",
  "mfa.recovery.regenerated": "重新生成恢复码",
  "mfa.recovery.used": "用了恢复码",
  "mfa.reset_by_admin": "管理员重置两步验证",
  "regcode.created": "生成邀请码",
  "regcode.redeemed": "用邀请码注册",
  "regcode.failed": "邀请码无效",
  "regcode.revoked": "作废邀请码",
  "regcode.deleted": "删除过期码",
  "user.created": "新建成员",
  "user.display_name_changed": "改名字",
  "user.profile_updated": "更新资料",
  "user.role_changed": "改角色",
  "user.password_reset": "重置密码",
  "user.sessions_revoked": "强制下线",
  "user.disabled": "停用成员",
  "user.enabled": "恢复成员",
  "user.deleted": "删除账号",
  "settings.ledger_timezone_changed": "改账本时区",
  "share.created": "新建展示页",
  "share.updated": "修改展示页",
  "share.revoked": "撤销展示页",
  "user.session_timeout_changed": "修改登录超时",
  "user.locale_changed": "切换界面语言",
};

const KNOWN = new Set<string>(AUDIT_ACTIONS);
export function isAuditAction(action: string): action is AuditAction {
  return KNOWN.has(action);
}

/** The Chinese name, or null for an unknown action. Approving an op 'void' request reads 「批准申请（作废这条）」. */
export function auditActionLabel(action: string, meta?: Record<string, unknown> | null): string | null {
  if (!isAuditAction(action)) return null;
  if (action === "change_request.approved" && meta?.op === "void") return "批准申请（作废这条）";
  return AUDIT_ACTION_LABEL[action];
}

/** 25a record timeline: only time_entry.* rows and the change_request.* rows that hang on that record. */
export function isRecordTimelineAction(action: string): boolean {
  return action.startsWith("time_entry.") || action.startsWith("change_request.");
}
