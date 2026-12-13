/** User-facing strings of the M1 pages. SPEC section 3 / 4 wording; entries marked NEW are not in the SPEC (see PR notes). */
export const COPY = {
  invalidCode: "这个码无效或已失效。请检查后重试，或联系管理员重新发一个。",
  invalidCredentials: "账号或密码不对。",
  turnstileFailed: "人机验证没通过，请刷新页面再试。",
  emailTaken: "这个邮箱已经注册过了。",
  weakPassword: "这个密码太常见或太短，换一个，至少 12 个字符。",
  passwordMismatch: "两次输入的密码不一致。",
  displayNameTaken: "这个名字已经有人用了，换一个吧",
  invalidMfaCode: "验证码不对。",
  invalidRecoveryCode: "这个恢复码不对，或者已经用过了。",
  generic: "出了点问题，请稍后再试。",
  mfaRequired: "请先完成二步验证，再继续。",
  expired: "登录已过期，请重新登录。",
  /** SPEC §12.3: after disabling, demoting, resetting the second step of or signing out yourself (M3). */
  signedOut: "你已登出。",
  passwordResetDone: "密码已重设，所有设备已退出。请用新密码登录。",
  resetCodeNotice: "这是密码重置码，设一个新密码。",
  codeKept: "你的码仍然有效，已经帮你留着",
  inviteLink: "已从邀请链接带入注册码",
  enrollRequired: "需要二步验证才能继续。",
  // NEW: not in the SPEC
  fieldInvalid: "这一项的格式不对，请检查。",
  passkeyFailed: "通行密钥没有验证通过，请再试一次。",
  passkeyAddFailed: "没能添加通行密钥，请再试一次。",
  copied: "已复制",
  copyFailed: "复制失败，请手动选中复制。",
} as const;

/** 尝试太频繁，请 N 分钟后再试。 N = ceil(seconds / 60). Without a usable retry time the generic form is used. */
export function rateLimitText(retryAfterSeconds: number | undefined): string {
  if (retryAfterSeconds === undefined) return "尝试太频繁，请稍后再试。";
  return "尝试太频繁，请 " + Math.ceil(retryAfterSeconds / 60) + " 分钟后再试。";
}

/** 582 -> "9:42" */
export function formatMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
