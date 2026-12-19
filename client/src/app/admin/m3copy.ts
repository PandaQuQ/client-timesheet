/**
 * M3 + v1.13 admin strings in 4 languages (zh-CN, zh-HK, en-GB, hi):
 * member management, registration/reset codes, ledger settings, and projects.
 */
import type { ResolvedLocale } from "@shared/contract";
import { createLocaleProxy, getActiveLocale, useLocale } from "../../locale";
import { tzTimeLabel } from "../tz";

const ROLE_LABELS_BY_LOCALE: Record<ResolvedLocale, { employee: string; admin: string }> = {
  "zh-CN": { employee: "员工", admin: "管理员" },
  "zh-HK": { employee: "員工", admin: "管理員" },
  "en-GB": { employee: "Employee", admin: "Admin" },
  hi: { employee: "कर्मचारी", admin: "एडमिन" },
};

export const ROLE_LABEL: { employee: string; admin: string } = createLocaleProxy(ROLE_LABELS_BY_LOCALE);

const ZH_CN = {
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
  mfaRowTitle: "两步验证",
  signoutRowTitle: "强制下线",
  resetRowTitle: "重置码",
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
  promoteBody: ["他会在所有设备上退出。", "下次登录要先设好两步验证。", "管理员能看到所有成员的工时和修改记录。"] as readonly string[],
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
  ] as readonly (readonly [string, string])[],

  // 24b
  openEntryDisabled: "停用不会自动关掉它。点「编辑」补上下班时间。",
  notOff: "还没下班",

  // v1.13 Projects
  projectsTitle: "项目管理",
  projectsEntryLine: "新建项目并指派成员，按项目统计工时。",
  projectsLede: "新建项目并指派成员。项目不删除，只归档，可以随时恢复。",
  projectStatusLabel: "项目状态",
  projectActive: "启用中",
  projectArchived: "已归档",
  projectNew: "新建项目",
  projectEdit: "编辑项目",
  projectAssign: "指派成员",
  projectSave: "保存项目",
  projectNameLabel: "项目名称",
  projectNameUniqueHint: "项目名称在全部项目中唯一，已归档的项目也算。",
  projectDescLabel: "项目说明（可选）",
  projectDescTooLong: "项目说明最多 300 个字符。",
  projectAssignHint: "成员打卡和筛选工时时，仅可见被指派的启用项目。",
  projectAdminSelfHint: "管理员，可指派给自己",
  projectMemberRole: "成员",
  projectCreatedNotice: "已新建项目。",
  projectUpdatedNotice: "已保存项目修改。",
  projectMembersSavedNotice: "已更新项目成员。",
  projectArchivedNotice: "已归档项目，历史工时仍保留。",
  projectRestoredNotice: "已恢复项目。",
  projectEmptyActive: "还没有启用中的项目。",
  projectEmptyArchived: "没有已归档的项目。",
  projectArchivedNote: "历史工时保留，不能再用于打卡",
  projectEditBtn: "编辑",
  projectArchiveBtn: "归档",
  projectRestoreBtn: "恢复",
  // v1.15: code cleanup & account soft-delete linkage
  filterDeleted: "已删除",
  deletedTag: "已删除",
  accountDisabledTag: "账号已停用",
  accountDeletedTag: "账号已删除",
  reEnable: "重新启用",
  enableAccount: "启用账号",
  goMembers: "去成员页",
  deleteAccount: "删除账号",
  regenerate: "重新生成",
  deleteCode: "删除",
  confirmDeleteRegion: "确认删除",
  confirmDeleteBtn: "确认删除",
  savedClose: "我已保存",
  viewHoursFull: "查看工时",
  deletedMemberLine: "账号已删除，历史工时与审计归属仍保留",
  deletedMemberDetailLine: "这个账号已删除。不能登录、恢复、修改资料或发重置码；历史工时、报销、展示页与审计日志仍保留。",
  deleteAccountLine: "删除后他不能登录，也不能恢复；原有邮箱和显示名可重新使用，历史工时与审计日志仍保留。",
  deleteAccountBody: "删除后他会立即退出所有设备，未用的重置码会作废，且无法恢复。原邮箱和显示名将释放，历史工时、报销、展示页与审计日志仍保留。",
  codeUsedDeletedLine: "原账号已删除，历史工时仍保留，审计日志不受影响",
  resetDeletedLine: "关联账号已删除，无法重新生成重置码",
  regeneratedSignupTitle: "已重新生成注册码",
  regeneratedResetTitle: "已重新生成重置码",
  regeneratedOnceNote: "只显示这一次。关闭后无法再次查看原文，如对方过期可随时在列表中重新生成。",
  regeneratedSignupBoxK: "一次性注册码（72 小时内有效）",
  regeneratedResetBoxK: "一次性重置码（24 小时内有效）",
  cannotDeleteSelfNotice: "不能删除自己的账号。",
  userDeletedNotice: "这个账号已删除。",
  codeNotDeletableNotice: "可用的码要先撤销，已用的码保留，不能删除。",
  resetDisabledNotice: "这个账号当前已停用，请先启用账号再生成重置码。",
  emptyDeletedMembers: "没有已删除的成员。",
  emptyCodes: "当前筛选下没有记录。",
} as const;

export type M3Copy = {
  [K in keyof typeof ZH_CN]: K extends "promoteBody"
    ? readonly string[]
    : K extends "effectRows"
      ? readonly (readonly [string, string])[]
      : string;
};

const ZH_HK: M3Copy = {
  membersTitle: "成員",
  addMember: "新增成員",
  filterAll: "全部",
  filterEmployee: "員工",
  filterAdmin: "管理員",
  filterDisabled: "已停用",
  you: "（你）",
  disabledTag: "已停用",
  manage: "管理",
  mfaOn: "兩步驗證已開啟",
  mfaOff: "未開兩步驗證",
  mfaPending: "兩步驗證待設定",
  codesEntry: "註冊碼",
  codesEntryLine: "註冊碼與重設碼：產生、查看、撤銷。",
  settingsEntry: "帳本設定",

  viewHours: "看工時",
  profile: "資料",
  displayName: "顯示名稱",
  displayNameHint: "在所有成員中不可重複，已停用的亦算。",
  save: "儲存",
  nameTaken: "此名稱已經有人使用，請換一個。",
  nameInvalid: "顯示名稱須為 1 至 60 個字。",
  role: "角色",
  employeeRoleLine: "升為管理員後，下次登入須先設定兩步驗證。",
  promote: "設為管理員",
  adminRoleLine: "管理員可查看所有成員的工時和修改紀錄。",
  demote: "降為員工",
  disabledRole: "請先恢復，再更改角色。",
  lastAdmin: "最少須保留一名管理員",
  lastAdminNotice: "未能更改：最少須保留一名管理員。",
  refresh: "重新整理",
  security: "登入與安全",
  mfaRowTitle: "兩步驗證",
  signoutRowTitle: "強制登出",
  resetRowTitle: "重設碼",
  signoutLine: "對方會在所有裝置上登出。",
  signout: "強制登出",
  mfaOnLine: "已開啟。重設後對方須重新設定。",
  mfaOffLine: "未開。",
  mfaPendingLine: "待設定。對方下次登入須先設定好。",
  mfaReset: "重設兩步驗證",
  mfaNone: "對方尚未開啟兩步驗證。",
  resetCodeLine: "對方忘記密碼時使用。新碼會令舊碼作廢。",
  resetCode: "產生重設碼",
  disabledNoReset: "已停用成員不能重設密碼，請先恢復。",
  status: "帳戶狀態",
  disableLine: "停用後對方無法登入，原有紀錄會保留。",
  disable: "停用",
  enableLine: "恢復後對方可重新登入。",
  enable: "恢復",
  selfTitle: "這是你自己的帳戶。",
  selfBody: "降為員工、停用、重設兩步驗證、強制登出，均會令你登出。",
  notFound: "找不到此內容，可能已被刪除，或你沒有權限查看。",

  cancel: "取消",
  youSignOut: "你會被登出。",
  demoteSelfTitle: "將自己降為員工？",
  demoteSelfBody: "你將無法再管理成員及帳本設定，並會被登出。",
  disableBody: "停用後對方無法登入，所有裝置亦會登出。原有紀錄會保留。",
  openEntry: "對方仍有一段進行中的打卡，須由你手動處理。",
  disableSelfTitle: "停用你自己？",
  disableSelfBody: "停用後你將無法登入，須由另一位管理員恢復。",
  mfaResetBody: "對方現有的兩步驗證會被清除，並於所有裝置登出。",
  mfaResetEmployee: "對方之後可在設定中重新開啟。",
  mfaResetAdmin: "下次登入須先設定兩步驗證。",
  signoutBody: "對方會在所有裝置登出並須重新登入，紀錄不受影響。",
  promoteBody: ["對方會在所有裝置登出。", "下次登入須先設定兩步驗證。", "管理員可查看所有成員的工時和修改紀錄。"],
  demoteBody: "對方會在所有裝置登出。",

  resetCodeBody: "對方忘記密碼時使用。產生後，現有的舊重設碼會作廢。",
  expiry: "有效期",
  onlyOnce: "只顯示這一次",
  resetShownBody: "關閉後無法再查看完整重設碼。請立即複製並發給對方。",
  resetCodeKind: "重設碼，一次性",
  resetShownHow: "對方輸入此碼並設定新密碼後，所有裝置會登出並須重新登入。",
  copyResetCode: "複製重設碼",
  done: "完成",

  createTitle: "新增成員：產生註冊碼",
  presetRole: "加入後的角色",
  adminNeedsMfa: "管理員註冊後須先開啟兩步驗證。",
  presetName: "成員姓名（可選）",
  presetNameHint: "對方註冊時可更改。",
  days30: "30 日",
  note: "備註（可選，僅管理員可見）",
  createCode: "產生註冊碼",
  createHow: "把註冊碼或邀請連結發給對方，對方自行設定電郵和密碼。",
  codeShownBody: "關閉後無法再查看完整註冊碼。請立即複製，或直接複製邀請連結。",
  copyCode: "複製註冊碼",
  copyInvite: "複製邀請連結",
  copied: "已複製",
  copyFailed: "未能複製，請手動選取上面的碼複製。",

  codesTitle: "註冊碼",
  codesLede: "一次性。使用、過期或撤銷後立即失效。",
  tabSignup: "註冊碼",
  tabReset: "重設碼",
  statusAll: "全部",
  statusActive: "可用",
  statusUsed: "已用",
  statusExpired: "已過期",
  statusRevoked: "已撤銷",
  revoke: "撤銷",
  codeNotActive: "此碼已使用或失效，不能撤銷。",
  resetTabLede: "重設碼在成員管理頁產生。同一成員同時只會有一個有效重設碼。",

  settingsTitle: "帳本設定",
  settingsLede: "整本帳本共用一個時區，所有日、週匯總均按此計算。",
  adminOnlyEdit: "僅管理員可改",
  tzCard: "帳本時區",
  tzField: "時區",
  defaultTag: "預設",
  pickTitle: "選擇帳本時區",
  searchPlaceholder: "輸入城市名稱搜尋",
  whatIf: "更改後會怎樣",
  sample: "示例數據",
  confirmBody: "會按新時區重新計算所有歷史匯總，已分享的展示頁亦會同步更新。",
  confirmChange: "確認修改",
  tzInvalid: "找不到此時區。",
  recent: "最近的修改",
  adminOnlySee: "僅管理員可見",
  tzChanged: "更改帳本時區",
  effects: "會影響什麼",
  effectRows: [
    ["每日由幾點起計", "按此時區的 0 點分日，週和月同步變更。"],
    ["跨午夜班次", "於此時區的 0 點拆成兩日，總時長不變。"],
    ["總計、按日明細、展示頁", "全部按此時區重新計算。"],
    ["不變的部分", "每條紀錄的上班與下班時刻不變。"],
  ],

  openEntryDisabled: "停用不會自動結束打卡。點「編輯」補上下班時間。",
  notOff: "未下班",

  projectsTitle: "項目管理",
  projectsEntryLine: "新建項目並指派成員，按項目統計工時。",
  projectsLede: "新建項目並指派成員。項目不會刪除，只會歸檔，可隨時恢復。",
  projectStatusLabel: "項目狀態",
  projectActive: "啟用中",
  projectArchived: "已歸檔",
  projectNew: "新建項目",
  projectEdit: "編輯項目",
  projectAssign: "指派成員",
  projectSave: "儲存項目",
  projectNameLabel: "項目名稱",
  projectNameUniqueHint: "項目名稱於全部項目中唯一，已歸檔的亦算。",
  projectDescLabel: "項目說明（可選）",
  projectDescTooLong: "項目說明最多 300 個字元。",
  projectAssignHint: "成員打卡及篩選工時時，僅可見獲指派的啟用項目。",
  projectAdminSelfHint: "管理員，可指派給自己",
  projectMemberRole: "成員",
  projectCreatedNotice: "已新建項目。",
  projectUpdatedNotice: "已儲存項目修改。",
  projectMembersSavedNotice: "已更新項目成員。",
  projectArchivedNotice: "已歸檔項目，歷史工時仍保留。",
  projectRestoredNotice: "已恢復項目。",
  projectEmptyActive: "還沒有啟用中的項目。",
  projectEmptyArchived: "沒有已歸檔的項目。",
  projectArchivedNote: "歷史工時保留，不能再用於打卡",
  projectEditBtn: "編輯",
  projectArchiveBtn: "歸檔",
  projectRestoreBtn: "恢復",
  // v1.15: code cleanup & account soft-delete linkage
  filterDeleted: "已刪除",
  deletedTag: "已刪除",
  accountDisabledTag: "帳戶已停用",
  accountDeletedTag: "帳戶已刪除",
  reEnable: "重新啟用",
  enableAccount: "啟用帳戶",
  goMembers: "去成員頁",
  deleteAccount: "刪除帳戶",
  regenerate: "重新產生",
  deleteCode: "刪除",
  confirmDeleteRegion: "確認刪除",
  confirmDeleteBtn: "確認刪除",
  savedClose: "我已儲存",
  viewHoursFull: "查看工時",
  deletedMemberLine: "帳戶已刪除，歷史工時與審計歸屬仍保留",
  deletedMemberDetailLine: "此帳戶已刪除。不能登入、恢復、修改資料或發重設碼；歷史工時、報銷、展示頁與審計紀錄仍保留。",
  deleteAccountLine: "刪除後他不能登入，亦不能恢復；原有電郵與顯示名稱可重新使用，歷史工時與審計紀錄仍保留。",
  deleteAccountBody: "刪除後他會立即登出所有裝置，未用的重設碼會作廢，且無法恢復。原電郵與顯示名稱將釋放，歷史工時、報銷、展示頁與審計紀錄仍保留。",
  codeUsedDeletedLine: "原帳戶已刪除，歷史工時仍保留，審計紀錄不受影響",
  resetDeletedLine: "關聯帳戶已刪除，無法重新產生重設碼",
  regeneratedSignupTitle: "已重新產生註冊碼",
  regeneratedResetTitle: "已重新產生重設碼",
  regeneratedOnceNote: "只顯示這一次。關閉後無法再次查看原文，如對方過期可隨時在列表中重新產生。",
  regeneratedSignupBoxK: "一次性註冊碼（72 小時內有效）",
  regeneratedResetBoxK: "一次性重設碼（24 小時內有效）",
  cannotDeleteSelfNotice: "不能刪除自己的帳戶。",
  userDeletedNotice: "此帳戶已刪除。",
  codeNotDeletableNotice: "可用的碼須先撤銷，已用的碼保留，不能刪除。",
  resetDisabledNotice: "此帳戶現已停用，請先啟用帳戶再產生重設碼。",
  emptyDeletedMembers: "沒有已刪除的成員。",
  emptyCodes: "此篩選下沒有紀錄。",
};

const EN_GB: M3Copy = {
  membersTitle: "Members",
  addMember: "Add member",
  filterAll: "All",
  filterEmployee: "Employee",
  filterAdmin: "Admin",
  filterDisabled: "Disabled",
  you: " (you)",
  disabledTag: "Disabled",
  manage: "Manage",
  mfaOn: "Two-step verification on",
  mfaOff: "Two-step verification off",
  mfaPending: "Two-step setup pending",
  codesEntry: "Sign-up codes",
  codesEntryLine: "Sign-up and reset codes: create, view and revoke.",
  settingsEntry: "Ledger settings",

  viewHours: "View hours",
  profile: "Profile",
  displayName: "Display name",
  displayNameHint: "Must be unique across all members, including disabled ones.",
  save: "Save",
  nameTaken: "This display name is already taken. Please choose another.",
  nameInvalid: "Display name must be 1 to 60 characters.",
  role: "Role",
  employeeRoleLine: "After promotion, they must set up two-step verification on next sign-in.",
  promote: "Make admin",
  adminRoleLine: "Admins can view all members' hours and the audit log.",
  demote: "Make employee",
  disabledRole: "Re-enable this member before changing their role.",
  lastAdmin: "At least one admin must remain",
  lastAdminNotice: "Not changed: at least one admin must remain.",
  refresh: "Refresh",
  security: "Sign-in & security",
  mfaRowTitle: "Two-step verification",
  signoutRowTitle: "Force sign-out",
  resetRowTitle: "Reset code",
  signoutLine: "Signs them out on all devices.",
  signout: "Force sign-out",
  mfaOnLine: "Enabled. Resetting requires them to set it up again.",
  mfaOffLine: "Not enabled.",
  mfaPendingLine: "Pending setup on next sign-in.",
  mfaReset: "Reset two-step verification",
  mfaNone: "Two-step verification is not enabled.",
  resetCodeLine: "Used if they forget their password. Replaces any existing reset code.",
  resetCode: "Create reset code",
  disabledNoReset: "Disabled members cannot reset their password. Re-enable them first.",
  status: "Account status",
  disableLine: "Disabled accounts cannot sign in; past entries are kept.",
  disable: "Disable",
  enableLine: "Re-enabling lets them sign in again.",
  enable: "Re-enable",
  selfTitle: "This is your own account.",
  selfBody: "Demoting, disabling, resetting two-step verification or forcing sign-out will sign you out.",
  notFound: "This item could not be found, or you do not have permission to view it.",

  cancel: "Cancel",
  youSignOut: "You will be signed out.",
  demoteSelfTitle: "Demote yourself to employee?",
  demoteSelfBody: "You will lose access to member management and ledger settings, and you will be signed out.",
  disableBody: "They will be signed out on all devices and cannot sign in. Past entries remain.",
  openEntry: "They still have a shift in progress that you will need to close manually.",
  disableSelfTitle: "Disable your own account?",
  disableSelfBody: "You will not be able to sign in until another admin re-enables your account.",
  mfaResetBody: "Their current two-step verification will be cleared and they will be signed out on all devices.",
  mfaResetEmployee: "They can re-enable it later in settings.",
  mfaResetAdmin: "They must set up two-step verification on next sign-in.",
  signoutBody: "They will be signed out on all devices and must sign in again. Entries are unaffected.",
  promoteBody: ["They will be signed out on all devices.", "They must set up two-step verification on next sign-in.", "Admins can view all members' hours and the audit log."],
  demoteBody: "They will be signed out on all devices.",

  resetCodeBody: "Used if they forget their password. Creating one voids any existing reset code.",
  expiry: "Expiry",
  onlyOnce: "Shown this once only",
  resetShownBody: "Once closed, the full code cannot be viewed again. Copy and send it now.",
  resetCodeKind: "Reset code, single-use",
  resetShownHow: "They enter this code and set a new password, signing out all devices.",
  copyResetCode: "Copy reset code",
  done: "Done",

  createTitle: "Add member: create sign-up code",
  presetRole: "Role on join",
  adminNeedsMfa: "Admins must set up two-step verification after registering.",
  presetName: "Member name (optional)",
  presetNameHint: "They can change this when registering.",
  days30: "30 days",
  note: "Note (optional, admins only)",
  createCode: "Create sign-up code",
  createHow: "Send the code or invite link so they can set their email and password.",
  codeShownBody: "Once closed, the full code cannot be viewed again. Copy it or the invite link now.",
  copyCode: "Copy sign-up code",
  copyInvite: "Copy invite link",
  copied: "Copied",
  copyFailed: "Could not copy automatically. Please select and copy the code above.",

  codesTitle: "Sign-up codes",
  codesLede: "Single-use. Invalidated immediately once used, expired or revoked.",
  tabSignup: "Sign-up codes",
  tabReset: "Reset codes",
  statusAll: "All",
  statusActive: "Active",
  statusUsed: "Used",
  statusExpired: "Expired",
  statusRevoked: "Revoked",
  revoke: "Revoke",
  codeNotActive: "This code has already been used or invalidated and cannot be revoked.",
  resetTabLede: "Reset codes are created on a member's management page. Each member has at most one active reset code.",

  settingsTitle: "Ledger settings",
  settingsLede: "One time zone applies across the whole ledger for all daily and weekly totals.",
  adminOnlyEdit: "Admins only",
  tzCard: "Ledger time zone",
  tzField: "Time zone",
  defaultTag: "default",
  pickTitle: "Choose ledger time zone",
  searchPlaceholder: "Search by city or region",
  whatIf: "Preview impact",
  sample: "Sample data",
  confirmBody: "All historical totals and existing share pages will recalculate in the new time zone.",
  confirmChange: "Confirm change",
  tzInvalid: "Time zone not found.",
  recent: "Recent changes",
  adminOnlySee: "Admins only",
  tzChanged: "Changed ledger time zone",
  effects: "What changes",
  effectRows: [
    ["Day boundaries", "Days start at 00:00 in this time zone; weeks and months follow."],
    ["Overnight shifts", "Split at 00:00 in this time zone; total duration stays unchanged."],
    ["Totals, breakdowns & share pages", "All recalculate using this time zone."],
    ["Unchanged", "Every entry's exact clock-in and clock-out instants stay the same."],
  ],

  openEntryDisabled: "Disabling does not close an open shift. Select Edit to add a clock-out time.",
  notOff: "Not clocked out",

  projectsTitle: "Projects",
  projectsEntryLine: "Create projects, assign members and track hours by project.",
  projectsLede: "Create projects and assign members. Projects are archived rather than deleted and can be restored at any time.",
  projectStatusLabel: "Project status",
  projectActive: "Active",
  projectArchived: "Archived",
  projectNew: "New project",
  projectEdit: "Edit project",
  projectAssign: "Assign members",
  projectSave: "Save project",
  projectNameLabel: "Project name",
  projectNameUniqueHint: "Must be unique across all projects, including archived ones.",
  projectDescLabel: "Description (optional)",
  projectDescTooLong: "Description cannot exceed 300 characters.",
  projectAssignHint: "Members only see active projects assigned to them when clocking in or filtering records.",
  projectAdminSelfHint: "Admin, can assign to self",
  projectMemberRole: "Member",
  projectCreatedNotice: "Project created.",
  projectUpdatedNotice: "Project updated.",
  projectMembersSavedNotice: "Project members updated.",
  projectArchivedNotice: "Project archived. Historical hours remain intact.",
  projectRestoredNotice: "Project restored.",
  projectEmptyActive: "No active projects yet.",
  projectEmptyArchived: "No archived projects.",
  projectArchivedNote: "Past hours are kept; cannot be used for new clock-ins",
  projectEditBtn: "Edit",
  projectArchiveBtn: "Archive",
  projectRestoreBtn: "Restore",
  // v1.15: code cleanup & account soft-delete linkage
  filterDeleted: "Deleted",
  deletedTag: "Deleted",
  accountDisabledTag: "Account disabled",
  accountDeletedTag: "Account deleted",
  reEnable: "Re-enable",
  enableAccount: "Enable account",
  goMembers: "Members",
  deleteAccount: "Delete account",
  regenerate: "Regenerate",
  deleteCode: "Delete",
  confirmDeleteRegion: "Confirm deletion",
  confirmDeleteBtn: "Delete record",
  savedClose: "I have saved it",
  viewHoursFull: "View hours",
  deletedMemberLine: "Account deleted. Historical hours and audit attribution are preserved.",
  deletedMemberDetailLine: "This account has been deleted. It cannot sign in, be restored, edited, or receive reset codes. Historical hours, expenses, share pages, and audit logs remain.",
  deleteAccountLine: "Deleting signs them out permanently. Their email and display name are released for reuse; historical hours and audit logs remain.",
  deleteAccountBody: "This signs them out of all devices, revokes unused reset codes, and cannot be undone. Their email and display name will be released for reuse, while historical hours, expenses, share pages, and audit logs remain.",
  codeUsedDeletedLine: "Original account deleted. Historical hours and audit logs remain intact.",
  resetDeletedLine: "Linked account deleted. Cannot regenerate a reset code.",
  regeneratedSignupTitle: "Sign-up code regenerated",
  regeneratedResetTitle: "Reset code regenerated",
  regeneratedOnceNote: "Shown once only. You cannot view it again after closing; regenerate from the list anytime if it expires.",
  regeneratedSignupBoxK: "One-time sign-up code (valid for 72 hours)",
  regeneratedResetBoxK: "One-time reset code (valid for 24 hours)",
  cannotDeleteSelfNotice: "You cannot delete your own account.",
  userDeletedNotice: "This account has been deleted.",
  codeNotDeletableNotice: "Revoke active codes first. Used codes are kept and cannot be deleted.",
  resetDisabledNotice: "This account is disabled. Enable it before generating a reset code.",
  emptyDeletedMembers: "No deleted members.",
  emptyCodes: "No codes match this filter.",
};

const HI: M3Copy = {
  membersTitle: "सदस्य",
  addMember: "सदस्य जोड़ें",
  filterAll: "सभी",
  filterEmployee: "कर्मचारी",
  filterAdmin: "एडमिन",
  filterDisabled: "निष्क्रिय",
  you: " (आप)",
  disabledTag: "निष्क्रिय",
  manage: "प्रबंधन",
  mfaOn: "दो-चरण सत्यापन चालू",
  mfaOff: "दो-चरण सत्यापन बंद",
  mfaPending: "दो-चरण सत्यापन बाक़ी",
  codesEntry: "साइन-अप कोड",
  codesEntryLine: "साइन-अप और रीसेट कोड: बनाएँ, देखें, रद्द करें।",
  settingsEntry: "बही सेटिंग्स",

  viewHours: "घंटे देखें",
  profile: "प्रोफ़ाइल",
  displayName: "प्रदर्शन नाम",
  displayNameHint: "निष्क्रिय सदस्यों सहित सभी सदस्यों में नाम अलग होना चाहिए।",
  save: "सहेजें",
  nameTaken: "यह नाम पहले से उपयोग में है, कृपया दूसरा चुनें।",
  nameInvalid: "प्रदर्शन नाम 1 से 60 अक्षरों का होना चाहिए।",
  role: "भूमिका",
  employeeRoleLine: "एडमिन बनने के बाद अगली बार लॉग इन पर दो-चरण सत्यापन सेट करना होगा।",
  promote: "एडमिन बनाएँ",
  adminRoleLine: "एडमिन सभी सदस्यों के कार्य घंटे और ऑडिट लॉग देख सकते हैं।",
  demote: "कर्मचारी बनाएँ",
  disabledRole: "भूमिका बदलने से पहले सदस्य को पुनः सक्रिय करें।",
  lastAdmin: "कम से कम एक एडमिन रहना आवश्यक है",
  lastAdminNotice: "बदलाव नहीं हुआ: कम से कम एक एडमिन रहना आवश्यक है।",
  refresh: "रीफ़्रेश",
  security: "लॉग इन और सुरक्षा",
  mfaRowTitle: "दो-चरण सत्यापन",
  signoutRowTitle: "जबरन लॉग आउट",
  resetRowTitle: "रीसेट कोड",
  signoutLine: "उन्हें सभी डिवाइस से लॉग आउट कर दिया जाएगा।",
  signout: "जबरन लॉग आउट",
  mfaOnLine: "चालू है। रीसेट करने पर उन्हें फिर से सेट करना होगा।",
  mfaOffLine: "चालू नहीं है।",
  mfaPendingLine: "अगली लॉग इन पर सेटअप बाक़ी है।",
  mfaReset: "दो-चरण सत्यापन रीसेट करें",
  mfaNone: "उन्होंने अभी दो-चरण सत्यापन चालू नहीं किया है।",
  resetCodeLine: "पासवर्ड भूलने पर उपयोग करें। नया कोड पुराने कोड को रद्द कर देगा।",
  resetCode: "रीसेट कोड बनाएँ",
  disabledNoReset: "निष्क्रिय सदस्य पासवर्ड रीसेट नहीं कर सकते, पहले सक्रिय करें।",
  status: "खाता स्थिति",
  disableLine: "निष्क्रिय होने पर वे लॉग इन नहीं कर सकेंगे, पुराने रिकॉर्ड सुरक्षित रहेंगे।",
  disable: "निष्क्रिय करें",
  enableLine: "सक्रिय करने पर वे फिर से लॉग इन कर सकेंगे।",
  enable: "पुनः सक्रिय करें",
  selfTitle: "यह आपका अपना खाता है।",
  selfBody: "भूमिका घटाने, निष्क्रिय करने, दो-चरण रीसेट या जबरन लॉग आउट से आप लॉग आउट हो जाएँगे।",
  notFound: "यह सामग्री नहीं मिली, या आपको देखने की अनुमति नहीं है।",

  cancel: "रद्द करें",
  youSignOut: "आप लॉग आउट हो जाएँगे।",
  demoteSelfTitle: "स्वयं को कर्मचारी बनाएँ?",
  demoteSelfBody: "आप सदस्य प्रबंधन और बही सेटिंग्स का अधिकार खो देंगे और लॉग आउट हो जाएँगे।",
  disableBody: "निष्क्रिय होने पर वे सभी डिवाइस से लॉग आउट हो जाएँगे और लॉग इन नहीं कर सकेंगे। रिकॉर्ड सुरक्षित रहेंगे।",
  openEntry: "उनकी एक शिफ़्ट अभी जारी है, जिसे आपको मैन्युअल रूप से बंद करना होगा।",
  disableSelfTitle: "अपना खाता निष्क्रिय करें?",
  disableSelfBody: "निष्क्रिय करने के बाद आप लॉग इन नहीं कर सकेंगे; दूसरे एडमिन को खाता सक्रिय करना होगा।",
  mfaResetBody: "उनका मौजूदा दो-चरण सत्यापन हट जाएगा और वे सभी डिवाइस से लॉग आउट हो जाएँगे।",
  mfaResetEmployee: "वे बाद में सेटिंग्स से फिर चालू कर सकते हैं।",
  mfaResetAdmin: "अगली बार लॉग इन पर दो-चरण सत्यापन सेट करना होगा।",
  signoutBody: "वे सभी डिवाइस से लॉग आउट हो जाएँगे और फिर से लॉग इन करना होगा। रिकॉर्ड सुरक्षित रहेंगे।",
  promoteBody: ["वे सभी डिवाइस से लॉग आउट हो जाएँगे।", "अगली लॉग इन पर दो-चरण सत्यापन सेट करना होगा।", "एडमिन सभी सदस्यों के घंटे और ऑडिट लॉग देख सकते हैं।"],
  demoteBody: "वे सभी डिवाइस से लॉग आउट हो जाएँगे।",

  resetCodeBody: "पासवर्ड भूलने पर उपयोग करें। नया कोड बनते ही पुराना रीसेट कोड रद्द हो जाएगा।",
  expiry: "वैधता अवधि",
  onlyOnce: "केवल इसी बार दिखाया जाएगा",
  resetShownBody: "बंद करने के बाद पूरा कोड फिर नहीं दिखेगा। अभी कॉपी करके उन्हें भेजें।",
  resetCodeKind: "रीसेट कोड, एक बार उपयोग",
  resetShownHow: "वे इस कोड से नया पासवर्ड सेट करेंगे और सभी डिवाइस से लॉग आउट हो जाएँगे।",
  copyResetCode: "रीसेट कोड कॉपी करें",
  done: "पूर्ण",

  createTitle: "सदस्य जोड़ें: साइन-अप कोड बनाएँ",
  presetRole: "जुड़ने पर भूमिका",
  adminNeedsMfa: "एडमिन को पंजीकरण के बाद दो-चरण सत्यापन चालू करना होगा।",
  presetName: "सदस्य का नाम (वैकल्पिक)",
  presetNameHint: "पंजीकरण के समय वे इसे बदल सकते हैं।",
  days30: "30 दिन",
  note: "टिप्पणी (वैकल्पिक, केवल एडमिन को दिखेगी)",
  createCode: "साइन-अप कोड बनाएँ",
  createHow: "कोड या आमंत्रण लिंक भेजें ताकि वे अपना ईमेल और पासवर्ड सेट कर सकें।",
  codeShownBody: "बंद करने के बाद पूरा कोड फिर नहीं दिखेगा। अभी कोड या आमंत्रण लिंक कॉपी करें।",
  copyCode: "साइन-अप कोड कॉपी करें",
  copyInvite: "आमंत्रण लिंक कॉपी करें",
  copied: "कॉपी हो गया",
  copyFailed: "कॉपी नहीं हो सका, कृपया ऊपर दिया कोड चुनकर कॉपी करें।",

  codesTitle: "साइन-अप कोड",
  codesLede: "एक बार उपयोग के लिए। उपयोग, समाप्ति या रद्द होने पर तुरंत अमान्य।",
  tabSignup: "साइन-अप कोड",
  tabReset: "रीसेट कोड",
  statusAll: "सभी",
  statusActive: "सक्रिय",
  statusUsed: "उपयोग हुआ",
  statusExpired: "समाप्त",
  statusRevoked: "रद्द",
  revoke: "रद्द करें",
  codeNotActive: "यह कोड पहले ही उपयोग या अमान्य हो चुका है, रद्द नहीं किया जा सकता।",
  resetTabLede: "रीसेट कोड सदस्य प्रबंधन पृष्ठ से बनाए जाते हैं। एक सदस्य के लिए एक समय में केवल एक वैध रीसेट कोड होता है।",

  settingsTitle: "बही सेटिंग्स",
  settingsLede: "पूरी बही में एक ही समय क्षेत्र लागू होता है; सभी दैनिक और साप्ताहिक कुल इसी से गिने जाते हैं।",
  adminOnlyEdit: "केवल एडमिन बदल सकते हैं",
  tzCard: "बही का समय क्षेत्र",
  tzField: "समय क्षेत्र",
  defaultTag: "डिफ़ॉल्ट",
  pickTitle: "बही का समय क्षेत्र चुनें",
  searchPlaceholder: "शहर का नाम खोजें",
  whatIf: "बदलने का असर देखें",
  sample: "नमूना डेटा",
  confirmBody: "सभी ऐतिहासिक कुल और साझा पृष्ठ नए समय क्षेत्र के अनुसार फिर से गिने जाएँगे।",
  confirmChange: "बदलाव की पुष्टि करें",
  tzInvalid: "यह समय क्षेत्र नहीं मिला।",
  recent: "हाल के बदलाव",
  adminOnlySee: "केवल एडमिन को दिखेगा",
  tzChanged: "बही समय क्षेत्र बदला",
  effects: "क्या बदलेगा",
  effectRows: [
    ["दिन की शुरुआत", "इस समय क्षेत्र की मध्यरात्रि 00:00 से दिन, हफ़्ता और महीना गिना जाएगा।"],
    ["मध्यरात्रि पार शिफ़्ट", "इस समय क्षेत्र के 00:00 पर दो दिनों में विभाजित होगी, कुल अवधि वही रहेगी।"],
    ["कुल, दैनिक विवरण व साझा पृष्ठ", "सब इसी समय क्षेत्र के अनुसार पुनः गिने जाएँगे।"],
    ["जो नहीं बदलेगा", "हर रिकॉर्ड का वास्तविक शुरू और समाप्त समय वही रहेगा।"],
  ],

  openEntryDisabled: "निष्क्रिय करने से जारी शिफ़्ट बंद नहीं होती। 'बदलें' दबाकर समाप्ति समय जोड़ें।",
  notOff: "शिफ़्ट समाप्त नहीं हुई",

  projectsTitle: "प्रोजेक्ट प्रबंधन",
  projectsEntryLine: "प्रोजेक्ट बनाएँ, सदस्य जोड़ें और प्रोजेक्ट के अनुसार घंटे ट्रैक करें।",
  projectsLede: "प्रोजेक्ट बनाएँ और सदस्य सौंपें। प्रोजेक्ट हटाए नहीं जाते, केवल संग्रहीत होते हैं और कभी भी बहाल किए जा सकते हैं।",
  projectStatusLabel: "प्रोजेक्ट स्थिति",
  projectActive: "सक्रिय",
  projectArchived: "संग्रहीत",
  projectNew: "नया प्रोजेक्ट",
  projectEdit: "प्रोजेक्ट बदलें",
  projectAssign: "सदस्य सौंपें",
  projectSave: "प्रोजेक्ट सहेजें",
  projectNameLabel: "प्रोजेक्ट का नाम",
  projectNameUniqueHint: "संग्रहीत प्रोजेक्ट सहित सभी प्रोजेक्ट में नाम अलग होना चाहिए।",
  projectDescLabel: "प्रोजेक्ट विवरण (वैकल्पिक)",
  projectDescTooLong: "प्रोजेक्ट विवरण अधिकतम 300 अक्षरों का हो सकता है।",
  projectAssignHint: "सदस्यों को हाज़िरी और फ़िल्टर करते समय केवल उन्हें सौंपे गए सक्रिय प्रोजेक्ट दिखते हैं।",
  projectAdminSelfHint: "एडमिन, स्वयं को सौंप सकते हैं",
  projectMemberRole: "सदस्य",
  projectCreatedNotice: "नया प्रोजेक्ट बनाया गया।",
  projectUpdatedNotice: "प्रोजेक्ट में बदलाव सहेजे गए।",
  projectMembersSavedNotice: "प्रोजेक्ट के सदस्य अपडेट हुए।",
  projectArchivedNotice: "प्रोजेक्ट संग्रहीत किया गया, पुराने घंटे सुरक्षित रहेंगे।",
  projectRestoredNotice: "प्रोजेक्ट बहाल किया गया।",
  projectEmptyActive: "अभी कोई सक्रिय प्रोजेक्ट नहीं है।",
  projectEmptyArchived: "कोई संग्रहीत प्रोजेक्ट नहीं है।",
  projectArchivedNote: "पुराने घंटे सुरक्षित हैं; नई हाज़िरी के लिए उपयोग नहीं हो सकता",
  projectEditBtn: "बदलें",
  projectArchiveBtn: "संग्रहीत करें",
  projectRestoreBtn: "बहाल करें",
  // v1.15: code cleanup & account soft-delete linkage
  filterDeleted: "हटाए गए",
  deletedTag: "हटाया गया",
  accountDisabledTag: "खाता निष्क्रिय",
  accountDeletedTag: "खाता हटाया गया",
  reEnable: "पुनः सक्रिय करें",
  enableAccount: "खाता सक्रिय करें",
  goMembers: "सदस्य पृष्ठ",
  deleteAccount: "खाता हटाएँ",
  regenerate: "फिर से बनाएँ",
  deleteCode: "हटाएँ",
  confirmDeleteRegion: "हटाने की पुष्टि",
  confirmDeleteBtn: "हटाने की पुष्टि करें",
  savedClose: "मैंने सहेज लिया",
  viewHoursFull: "घंटे देखें",
  deletedMemberLine: "खाता हटाया गया, पुराने घंटे और ऑडिट रिकॉर्ड सुरक्षित हैं",
  deletedMemberDetailLine: "यह खाता हटाया जा चुका है। इससे साइन इन, बहाल, बदलाव या रीसेट कोड जारी नहीं किया जा सकता; पुराने घंटे, खर्च, साझा पृष्ठ और ऑडिट लॉग सुरक्षित रहते हैं।",
  deleteAccountLine: "हटाने के बाद वे साइन इन नहीं कर सकेंगे और इसे बहाल नहीं किया जा सकता; उनका ईमेल और नाम फिर से उपयोग हो सकेगा, पुराने घंटे और ऑडिट लॉग सुरक्षित रहेंगे।",
  deleteAccountBody: "हटाने पर वे सभी डिवाइस से साइन आउट हो जाएँगे, अप्रयुक्त रीसेट कोड रद्द होंगे और इसे बहाल नहीं किया जा सकेगा। पुराना ईमेल और नाम मुक्त हो जाएँगे, जबकि पुराने घंटे, खर्च, साझा पृष्ठ और ऑडिट लॉग सुरक्षित रहेंगे।",
  codeUsedDeletedLine: "मूल खाता हटाया गया, पुराने घंटे और ऑडिट लॉग सुरक्षित हैं",
  resetDeletedLine: "जुड़ा हुआ खाता हटाया गया है, रीसेट कोड फिर से नहीं बनाया जा सकता",
  regeneratedSignupTitle: "साइन-अप कोड फिर से बनाया गया",
  regeneratedResetTitle: "रीसेट कोड फिर से बनाया गया",
  regeneratedOnceNote: "यह केवल एक बार दिखेगा। बंद करने के बाद दोबारा नहीं दिखेगा; समय समाप्त होने पर सूची से कभी भी फिर से बना सकते हैं।",
  regeneratedSignupBoxK: "एक बार उपयोग साइन-अप कोड (72 घंटे के लिए वैध)",
  regeneratedResetBoxK: "एक बार उपयोग रीसेट कोड (24 घंटे के लिए वैध)",
  cannotDeleteSelfNotice: "आप अपना खाता नहीं हटा सकते।",
  userDeletedNotice: "यह खाता हटाया जा चुका है।",
  codeNotDeletableNotice: "सक्रिय कोड पहले रद्द करें। उपयोग किए गए कोड रखे जाते हैं और हटाए नहीं जा सकते।",
  resetDisabledNotice: "यह खाता अभी निष्क्रिय है। रीसेट कोड बनाने से पहले खाता सक्रिय करें।",
  emptyDeletedMembers: "कोई हटाया गया सदस्य नहीं है।",
  emptyCodes: "इस फ़िल्टर में कोई रिकॉर्ड नहीं है।",
};

export const M3_COPY_BY_LOCALE: Record<ResolvedLocale, M3Copy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
};

export const M3_COPY: M3Copy = createLocaleProxy(M3_COPY_BY_LOCALE);

export function useM3Copy(): M3Copy {
  return M3_COPY_BY_LOCALE[useLocale()];
}

export function joinedLabel(date: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "加入於 " + date;
  if (locale === "en-GB") return "Joined " + date;
  if (locale === "hi") return date + " को जुड़े";
  return "加入于 " + date;
}

export function emailLabel(email: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "登入電郵 " + email;
  if (locale === "en-GB") return "Email " + email;
  if (locale === "hi") return "ईमेल " + email;
  return "登录邮箱 " + email;
}

export function ledgerTzEntryLine(tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "帳本時區：" + tz;
  if (locale === "en-GB") return "Ledger time zone: " + tz;
  if (locale === "hi") return "बही समय क्षेत्र: " + tz;
  return "账本时区：" + tz;
}

export function disableTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "停用 " + name + "？";
  if (locale === "en-GB") return "Disable " + name + "?";
  if (locale === "hi") return name + " को निष्क्रिय करें?";
  return "停用 " + name + "？";
}

export function mfaResetTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "重設 " + name + " 的兩步驗證？";
  if (locale === "en-GB") return "Reset two-step verification for " + name + "?";
  if (locale === "hi") return name + " का दो-चरण सत्यापन रीसेट करें?";
  return "重置 " + name + " 的两步验证？";
}

export function signoutTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "強制 " + name + " 登出？";
  if (locale === "en-GB") return "Force sign-out for " + name + "?";
  if (locale === "hi") return name + " को जबरन लॉग आउट करें?";
  return "强制 " + name + " 下线？";
}

export function promoteTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "把 " + name + " 設為管理員？";
  if (locale === "en-GB") return "Make " + name + " an admin?";
  if (locale === "hi") return name + " को एडमिन बनाएँ?";
  return "把 " + name + " 设为管理员？";
}

export function demoteTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "把 " + name + " 降為員工？";
  if (locale === "en-GB") return "Make " + name + " an employee?";
  if (locale === "hi") return name + " को कर्मचारी बनाएँ?";
  return "把 " + name + " 降为员工？";
}

export function resetCodeTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "為 " + name + " 產生重設碼";
  if (locale === "en-GB") return "Create reset code for " + name;
  if (locale === "hi") return name + " के लिए रीसेट कोड बनाएँ";
  return "给 " + name + " 生成重置码";
}

export function resetCodeShownTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return name + " 的重設碼";
  if (locale === "en-GB") return "Reset code for " + name;
  if (locale === "hi") return name + " का रीसेट कोड";
  return name + " 的重置码";
}

export function resetRowTitle(name: string | undefined, locale: ResolvedLocale = getActiveLocale()): string {
  if (name) return resetCodeShownTitle(name, locale);
  if (locale === "zh-HK") return "重設碼";
  if (locale === "en-GB") return "Reset code";
  if (locale === "hi") return "रीसेट कोड";
  return "重置码";
}

export function signupKindLine(role: "employee" | "admin", locale: ResolvedLocale = getActiveLocale()): string {
  const r = ROLE_LABELS_BY_LOCALE[locale][role];
  if (locale === "zh-HK") return "註冊碼，" + r + "，一次性";
  if (locale === "en-GB") return "Sign-up code, " + r + ", single-use";
  if (locale === "hi") return "साइन-अप कोड, " + r + ", एक बार उपयोग";
  return "注册码，" + r + "，一次性";
}

export function validUntil(stamp: string, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const tzLabel = tzTimeLabel(tz, locale);
  if (locale === "zh-HK") return stamp + " 前有效（" + tzLabel + "）";
  if (locale === "en-GB") return "Valid until " + stamp + " (" + tzLabel + ")";
  if (locale === "hi") return stamp + " तक वैध (" + tzLabel + ")";
  return stamp + " 前有效（" + tzLabel + "）";
}

export function hoursOption(h: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return h + " 小時";
  if (locale === "en-GB") return h + (h === 1 ? " hour" : " hours");
  if (locale === "hi") return h + " घंटे";
  return h + " 小时";
}

export function tzNowLine(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "此時區現時為 " + stamp + "。";
  if (locale === "en-GB") return "Current time in this zone: " + stamp + ".";
  if (locale === "hi") return "इस समय क्षेत्र में अभी समय: " + stamp + "।";
  return "这个时区现在是 " + stamp + "。";
}

export function confirmTzTitle(city: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "改為 " + city + "？";
  if (locale === "en-GB") return "Change to " + city + "?";
  if (locale === "hi") return city + " में बदलें?";
  return "改成 " + city + "？";
}

export function tzSaved(city: string, iana: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "已儲存。帳本時區現為 " + city + "，" + iana + "。";
  if (locale === "en-GB") return "Saved. Ledger time zone is now " + city + ", " + iana + ".";
  if (locale === "hi") return "सहेजा गया। बही का समय क्षेत्र अब " + city + ", " + iana + " है।";
  return "已保存。账本时区现在是 " + city + "，" + iana + "。";
}

export function whatIfShift(tzLabel: string, range: string, duration: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "一段班次：" + tzLabel + " " + range + "，" + duration + "。";
  if (locale === "en-GB") return "Sample shift: " + tzLabel + " " + range + ", " + duration + ".";
  if (locale === "hi") return "नमूना शिफ़्ट: " + tzLabel + " " + range + ", " + duration + "।";
  return "一段班次：" + tzLabel + " " + range + "，" + duration + "。";
}

export function splitByLabel(city: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "按" + city + "分日";
  if (locale === "en-GB") return "By " + city + " days";
  if (locale === "hi") return city + " दिनों के अनुसार";
  return "按" + city + "分天";
}

export function projectSelectedCount(n: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "已選 " + n + " 人";
  if (locale === "en-GB") return n + " selected";
  if (locale === "hi") return n + " चयनित";
  return "已选 " + n + " 人";
}

export function projectMemberCount(n: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return n + " 名成員";
  if (locale === "en-GB") return n + (n === 1 ? " member" : " members");
  if (locale === "hi") return n + " सदस्य";
  return n + " 名成员";
}

// ---- v1.15 parameterized helpers ----
export function codeExpiredUnused(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已過期，尚未被註冊使用";
  if (locale === "en-GB") return "Expired " + stamp + ", never redeemed";
  if (locale === "hi") return stamp + " को समय समाप्त, उपयोग नहीं हुआ";
  return stamp + " 已过期，尚未被注册使用";
}

export function codeExpiredAt(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已過期";
  if (locale === "en-GB") return "Expired " + stamp;
  if (locale === "hi") return stamp + " को समय समाप्त";
  return stamp + " 已过期";
}

export function codeRevokedAt(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已撤銷";
  if (locale === "en-GB") return "Revoked " + stamp;
  if (locale === "hi") return stamp + " को रद्द किया गया";
  return stamp + " 已撤销";
}

export function codeUsedAt(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已使用";
  if (locale === "en-GB") return "Used " + stamp;
  if (locale === "hi") return stamp + " को उपयोग किया गया";
  return stamp + " 已使用";
}

export function codeUsedDisabled(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已註冊，關聯帳戶現正處於停用狀態";
  if (locale === "en-GB") return "Registered " + stamp + "; linked account is currently disabled";
  if (locale === "hi") return stamp + " को पंजीकृत, जुड़ा खाता अभी निष्क्रिय है";
  return stamp + " 已注册，关联账号当前处于停用状态";
}

export function resetActiveDisabled(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "有效期至 " + stamp + "，帳戶停用期間無法憑此碼登入";
  if (locale === "en-GB") return "Valid until " + stamp + "; cannot sign in while account is disabled";
  if (locale === "hi") return stamp + " तक वैध, खाता निष्क्रिय रहने तक इससे साइन इन नहीं हो सकता";
  return "有效期至 " + stamp + "，账号停用期间无法凭此码登录";
}

export function confirmDeleteCodeBody(
  kind: "signup" | "password_reset",
  status: "expired" | "revoked",
  locale: ResolvedLocale = getActiveLocale(),
): string {
  if (locale === "zh-HK") {
    const k = kind === "signup" ? "註冊碼" : "重設碼";
    const s = status === "expired" ? "已過期" : "已撤銷";
    return "確認刪除這條" + s + "的" + k + "紀錄？刪除後僅從列表移除，審計紀錄仍會保留。";
  }
  if (locale === "en-GB") {
    const k = kind === "signup" ? "sign-up code" : "reset code";
    const s = status === "expired" ? "expired" : "revoked";
    return "Delete this " + s + " " + k + " record? It will only be removed from the list; audit logs remain.";
  }
  if (locale === "hi") {
    const k = kind === "signup" ? "साइन-अप कोड" : "रीसेट कोड";
    const s = status === "expired" ? "समय-समाप्त" : "रद्द";
    return "क्या यह " + s + " " + k + " रिकॉर्ड हटाएँ? यह केवल सूची से हटेगा, ऑडिट लॉग सुरक्षित रहेंगे।";
  }
  const k = kind === "signup" ? "注册码" : "重置码";
  const s = status === "expired" ? "已过期" : "已撤销";
  return "确认删除这条" + s + "的" + k + "记录？删除后仅从列表移除，审计日志仍会保留。";
}

export function regeneratedSignupLede(
  name: string | null,
  role: "employee" | "admin",
  locale: ResolvedLocale = getActiveLocale(),
): string {
  const r = ROLE_LABELS_BY_LOCALE[locale][role];
  const detail = name ? name + (locale === "en-GB" || locale === "hi" ? ", " : "，") + r : r;
  if (locale === "zh-HK") return "已沿用原備註與角色（" + detail + "），原紀錄仍保留在列表中。";
  if (locale === "en-GB") return "Reused original note and role (" + detail + "). The previous record remains in the list.";
  if (locale === "hi") return "मूल टिप्पणी और भूमिका (" + detail + ") के साथ नया कोड बनाया गया। पुराना रिकॉर्ड सूची में बना रहेगा।";
  return "已沿用原备注与角色（" + detail + "），原记录仍保留在列表中。";
}

export function regeneratedResetLede(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "已為 " + name + " 重新產生重設碼，原過期或撤銷紀錄仍保留在列表中。";
  if (locale === "en-GB") return "Generated a new reset code for " + name + ". The previous record remains in the list.";
  if (locale === "hi") return name + " के लिए नया रीसेट कोड बनाया गया है। पुराना रिकॉर्ड सूची में बना रहेगा।";
  return "已为 " + name + " 重新生成重置码，原过期或撤销记录仍保留在列表中。";
}

export function deleteUserTitle(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "刪除 " + name + " 的帳戶？";
  if (locale === "en-GB") return "Delete " + name + "'s account?";
  if (locale === "hi") return name + " का खाता हटाएँ?";
  return "删除 " + name + " 的账号？";
}

export function deletedOnLine(date: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "已於 " + date + " 刪除";
  if (locale === "en-GB") return "Deleted " + date;
  if (locale === "hi") return date + " को हटाया गया";
  return "已于 " + date + " 删除";
}
