import type { ErrorCode } from "../../shared/contract";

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
  mfa_required: "需要先完成二步验证",
  not_found: "找不到",
  last_admin: "至少要保留一个启用的管理员",
  mfa_last_method: "管理员至少要保留一种二步验证方式",
  code_not_active: "这个码已经不能撤销",
  email_taken: "这个邮箱已经注册过了",
  display_name_taken: "这个名字已经有人用了，换一个吧",
  weak_password: "密码太弱：12–128 个字符，不能是常见密码，也不能和邮箱相同",
  validation_failed: "输入不合法",
  too_many_attempts: "尝试太频繁，请稍后再试",
  internal_error: "服务器出错了，请稍后再试",
};

const STATUS: Partial<Record<ServerErrorCode, number>> = {
  invalid_code: 400,
  turnstile_failed: 400,
  range_invalid: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  invalid_mfa_code: 401,
  csrf_invalid: 403,
  mfa_required: 403,
  self_approval_forbidden: 403,
  not_found: 404,
  last_admin: 409,
  mfa_last_method: 409,
  code_not_active: 409,
  email_taken: 409,
  display_name_taken: 409,
  weak_password: 422,
  validation_failed: 422,
  too_many_attempts: 429,
  internal_error: 500,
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
    return STATUS[this.code] ?? 400;
  }
}

/** 429 with Retry-After and details.retryAfterSeconds (integer, rounded up, at least 1). */
export function tooManyAttempts(remainingMs: number): ApiError {
  const secs = Math.max(1, Math.ceil(remainingMs / 1000));
  return new ApiError("too_many_attempts", { retryAfterSeconds: secs }, { "Retry-After": String(secs) });
}

export const validationFailed = (field: string) => new ApiError("validation_failed", { field });
