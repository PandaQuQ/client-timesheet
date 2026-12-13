/**
 * M3 admin strings: member management (20a-20e, 24b), registration and reset codes (21a-21c, 22a/22b) and ledger
 * settings (29a-29g). Every string is from SPEC §12.3 (main ee81637); there are no NEW strings in this file.
 * Role labels say 「员工」/「管理员」; people in general are still 「成员」.
 */
import { tzTimeLabel } from "../tz";

export const ROLE_LABEL = { employee: "员工", admin: "管理员" } as const;

export const M3_COPY = {
  // 20a
  membersTitle: "成员",
  addMember: "添加成员",
  filterAll: "全部",
  filterEmployee: "员工",
  filterAdmin: "管理员",
  filterDisabled: "已停用",
  you: "（你）",
  disabledTag: "已停用",
  manage: "管理",
  mfaOn: "两步验证已开启",
  mfaOff: "没开两步验证",
  mfaPending: "两步验证待设置",
  codesEntry: "注册码",
  codesEntryLine: "注册码和重置码：生成、查看、撤销。",
  settingsEntry: "账本设置",

  // 20d
  viewHours: "看工时",
  profile: "资料",
  displayName: "显示名",
  displayNameHint: "在所有成员里不能重名，已停用的也算。",
  save: "保存",
  nameTaken: "这个名字已经有人用了，换一个吧",
  nameInvalid: "显示名要 1 到 60 个字。",
  role: "角色",
  employeeRoleLine: "升为管理员后，下次登录要先设好两步验证。",
  promote: "设为管理员",
  adminRoleLine: "管理员能看到所有成员的工时和修改记录。",
  demote: "降为员工",
  disabledRole: "先恢复，再改角色。",
  lastAdmin: "至少要留一个管理员",
  lastAdminNotice: "没有改成：至少要留一个管理员。",
  refresh: "刷新",
  security: "登录和安全",
  mfaRowTitle: "两步验证", // WF
  signoutRowTitle: "强制下线", // WF
  resetRowTitle: "重置码", // WF
  signoutLine: "他会在所有设备上退出。",
  signout: "强制下线",
  mfaOnLine: "已开启。重置后他要重新设置。",
  mfaOffLine: "没开。",
  mfaPendingLine: "待设置。他下次登录要先设好。",
  mfaReset: "重置两步验证",
  mfaNone: "他还没开两步验证。",
  resetCodeLine: "他忘了密码时用。新码会让旧码作废。",
  resetCode: "生成重置码",
  disabledNoReset: "已停用的成员不能重置密码，先恢复。",
  status: "账号状态",
  disableLine: "停用后他不能登录，已有的记录都保留。",
  disable: "停用",
  enableLine: "恢复后他可以重新登录。",
  enable: "恢复",
  selfTitle: "这是你自己的账号。",
  selfBody: "降为员工、停用、重置两步验证、强制下线，都会让你被登出。",
  notFound: "找不到这条内容，可能已被删除，或者你没有权限看。",

  // 20e
  cancel: "取消",
  youSignOut: "你会被登出。",
  demoteSelfTitle: "把自己降为员工？",
  demoteSelfBody: "你将不能再管理成员和账本设置。你会被登出。",
  disableBody: "停用后他不能登录，他会在所有设备上退出。已有的记录都保留。",
  openEntry: "他还有一段进行中的打卡，需要你手动处理。",
  disableSelfTitle: "停用你自己？",
  disableSelfBody: "停用后你不能再登录，要由另一位管理员来恢复。",
  mfaResetBody: "他现有的两步验证会清掉，他会在所有设备上退出。",
  mfaResetEmployee: "他可以之后在设置里再开。",
  mfaResetAdmin: "下次登录要先设好两步验证。",
  signoutBody: "他会在所有设备上退出，要重新登录。记录不受影响。",
  promoteBody: ["他会在所有设备上退出。", "下次登录要先设好两步验证。", "管理员能看到所有成员的工时和修改记录。"],
  demoteBody: "他会在所有设备上退出。",

  // 20c
  resetCodeBody: "他忘了密码时用。生成后，他现有的旧重置码会作废。",
  expiry: "有效期",
  onlyOnce: "只显示这一次",
  resetShownBody: "关掉后看不到完整的码。现在复制，发给他。",
  resetCodeKind: "重置码，一次性",
  resetShownHow: "他输入这个码，再设一个新密码。设好后他在所有设备上退出，要重新登录。",
  copyResetCode: "复制重置码",
  done: "完成",

  // 21a-21c
  createTitle: "添加成员：生成注册码",
  presetRole: "加入后的角色",
  adminNeedsMfa: "管理员注册后要先开两步验证。",
  presetName: "成员姓名（可选）",
  presetNameHint: "对方注册时可以改。",
  days30: "30 天",
  note: "备注（可选，只有管理员看得到）",
  createCode: "生成注册码",
  createHow: "把注册码或邀请链接发给对方，对方自己设置邮箱和密码。",
  codeShownBody: "关掉后看不到完整的码。现在复制，或直接复制邀请链接。",
  copyCode: "复制注册码",
  copyInvite: "复制邀请链接",
  copied: "已复制",
  copyFailed: "没复制成功，请手动选中上面的码复制。",

  // 22a / 22b
  codesTitle: "注册码",
  codesLede: "一次性。用过、过期或撤销后立刻失效。",
  tabSignup: "注册码",
  tabReset: "重置码",
  statusAll: "全部",
  statusActive: "可用",
  statusUsed: "已用",
  statusExpired: "已过期",
  statusRevoked: "已撤销",
  revoke: "撤销",
  codeNotActive: "这个码已经用过或失效，不能撤销。",
  resetTabLede: "重置码在成员的管理页生成。同一个成员同时只有一个有效的重置码。",

  // 29a-29g
  settingsTitle: "账本设置",
  settingsLede: "整本账共用一个时区，所有的天、周汇总都按它算。",
  adminOnlyEdit: "仅管理员可改",
  tzCard: "账本时区",
  tzField: "时区",
  defaultTag: "默认",
  pickTitle: "选账本时区",
  searchPlaceholder: "输入城市名搜索",
  whatIf: "换一下会怎样",
  sample: "示例数据",
  confirmBody: "会按新时区重新计算所有历史汇总，已经分享出去的展示页也会跟着变。",
  confirmChange: "确认修改",
  tzInvalid: "找不到这个时区。",
  recent: "最近的修改",
  adminOnlySee: "仅管理员可见",
  tzChanged: "改账本时区",
  effects: "会影响什么",
  effectRows: [
    ["每一天从几点算起", "按这个时区的 0 点分天，周和月跟着变。"],
    ["跨午夜的班次", "在这个时区的 0 点拆成两天，总时长不变。"],
    ["总计、按天明细、展示页", "全都按这个时区重新算。"],
    ["不变的", "每条记录的上班、下班时刻不变。"],
  ] as const,

  // 24b
  openEntryDisabled: "停用不会自动关掉它。点「编辑」补上下班时间。",
  notOff: "还没下班",
} as const;

export const joinedLabel = (date: string) => "加入于 " + date;
export const emailLabel = (email: string) => "登录邮箱 " + email;
export const ledgerTzEntryLine = (tz: string) => "账本时区：" + tz;
export const disableTitle = (name: string) => "停用 " + name + "？";
export const mfaResetTitle = (name: string) => "重置 " + name + " 的两步验证？";
export const signoutTitle = (name: string) => "强制 " + name + " 下线？";
export const promoteTitle = (name: string) => "把 " + name + " 设为管理员？";
export const demoteTitle = (name: string) => "把 " + name + " 降为员工？";
export const resetCodeTitle = (name: string) => "给 " + name + " 生成重置码";
export const resetCodeShownTitle = (name: string) => name + " 的重置码";
/** 22b row title; a code whose member name is unknown shows 「重置码」. */
export const resetRowTitle = (name: string | undefined) => (name ? resetCodeShownTitle(name) : "重置码");
/** 21b: 「注册码，员工，一次性」 */
export const signupKindLine = (role: "employee" | "admin") => "注册码，" + ROLE_LABEL[role] + "，一次性";
/** 20c / 21b: 「12-14 16:40 前有效（伦敦时间）」, the bracket following the ledger timezone from M3 on. */
export const validUntil = (stamp: string, tz: string) => stamp + " 前有效（" + tzTimeLabel(tz) + "）";
export const hoursOption = (h: number) => h + " 小时";
/** 29a: 「这个时区现在是 12-14 00:20。」 */
export const tzNowLine = (stamp: string) => "这个时区现在是 " + stamp + "。";
/** 29c: 「改成 上海？」 */
export const confirmTzTitle = (city: string) => "改成 " + city + "？";
/** 29e: 「已保存。账本时区现在是 上海，Asia/Shanghai。」 */
export const tzSaved = (city: string, iana: string) => "已保存。账本时区现在是 " + city + "，" + iana + "。";

/** 29b caption (WF): 「一段班次：伦敦时间 12-09 18:00 至次日 02:00，8h。」 */
export const whatIfShift = (tzLabel: string, range: string, duration: string) => "一段班次：" + tzLabel + " " + range + "，" + duration + "。";
/** 29b column labels (WF): 「按伦敦分天」「按上海分天」 */
export const splitByLabel = (city: string) => "按" + city + "分天";
