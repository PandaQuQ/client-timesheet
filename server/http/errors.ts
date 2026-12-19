import { ERROR_STATUS, type ErrorCode } from "../../shared/contract";

/** Server-only codes that are not part of the frontend table. */
/** internal_error is part of ErrorCode since contract v1.3. */
export type ServerErrorCode = ErrorCode;

const MESSAGES: Partial<Record<ServerErrorCode, string>> = {
  invalid_code: "码无效或已失效",
  turnstile_failed: "人机验证没有通过，请重试",
  unauthenticated: "请先登录",
  invalid_credentials: "邮箱或密码不对",
  invalid_mfa_code: "验证码不对",
  csrf_invalid: "请求校验失败，请刷新后重试",
  mfa_required: "需要先完成两步验证",
  not_found: "找不到",
  last_admin: "至少要保留一个启用的管理员",
  mfa_last_method: "管理员至少要保留一种两步验证方式",
  code_not_active: "这个码已经不能撤销",
  email_taken: "这个邮箱已经注册过了",
  display_name_taken: "这个名字已经有人用了，换一个吧",
  weak_password: "密码太弱：12–128 个字符，不能是常见密码，也不能和邮箱相同",
  validation_failed: "输入不合法",
  too_many_attempts: "尝试太频繁，请稍后再试",
  internal_error: "服务器出错了，请稍后再试",
  range_invalid: "日期区间不对",
  idempotency_key_required: "请求缺少有效的 Idempotency-Key",
  idempotency_key_reuse: "这个 Idempotency-Key 已经用于另一个请求",
  self_approval_forbidden: "不能批准自己的申请",
  already_clocked_in: "已经在上班中了",
  not_clocked_in: "现在没有进行中的打卡",
  entry_too_short: "不到 1 分钟，没有记录",
  entry_overlap: "和另一条记录的时间重叠",
  change_request_pending: "这条记录已经有一个待处理的修改申请",
  change_request_not_pending: "这个申请已经处理过了",
  target_changed: "记录在申请提交后已经变了",
  version_conflict: "记录已经被改过，请刷新后再试",
  void_window_expired: "已超过 15 分钟，不能直接撤销",
  file_too_large: "文件超过 5 MiB",
  unsupported_file_type: "只支持 JPEG、PNG、WebP 和 PDF",
  project_not_assigned: "你没有被派遣到该项目",
  project_archived: "该项目已归档，无法打卡",
  project_name_taken: "项目名已被使用，换一个吧",
  cannot_delete_self: "不能删除自己的账号",
  user_deleted: "这个账号已删除",
  code_not_deletable: "可用的码要先撤销，已用的码不能删除",
  position_name_taken: "职位名已被使用，换一个吧",
  position_archived: "该职位已归档，无法分配",
  position_reimbursement_not_allowed: "当前职位不支持充电或加油报销",
};


/** Thrown anywhere in a handler; the error middleware turns it into the contract error body. */
export class ApiError extends Error {
  constructor(
    readonly code: ServerErrorCode,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
    message?: string,
  ) {
    super(message ?? MESSAGES[code] ?? code);
  }
  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

/** 429 with Retry-After and details.retryAfterSeconds (integer, rounded up, at least 1). */
export function tooManyAttempts(remainingMs: number): ApiError {
  const secs = Math.max(1, Math.ceil(remainingMs / 1000));
  return new ApiError("too_many_attempts", { retryAfterSeconds: secs }, { "Retry-After": String(secs) });
}

export const validationFailed = (field: string) => new ApiError("validation_failed", { field });
