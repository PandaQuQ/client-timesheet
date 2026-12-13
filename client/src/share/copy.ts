/**
 * M4 share pages: copy. SPEC §5 text where SPEC has it; the rest follows the M4 wireframes (docs/wireframes/m4,
 * PR #55), whose added copy still waits for PM approval. No "·" separators.
 */
export const SHARE_COPY = {
  brand: "工时账本",
  totalsTab: "总计",
  perUser: "每人合计",
  byDay: "按天明细",
  grandTotal: "全员总计",
  dateCol: "日期",
  sum: "合计",
  userTotal: "合计",
  continuesToNext: "接下一天",
  continuesFromPrev: "接上一天",
  emptyAll: "这段时间还没有工时记录",
  emptyAllLine: "有了记录，这里会出现合计和每天的明细。",
  emptyUser: "这段时间没有记录",
  invalid: "链接无效或已撤销",
  invalidLine: "请向发给你链接的人确认，或请他重新发一个。",
  rateLimited: "尝试太频繁，请稍后再试。",
  rateLimitedLine: "时间到了，刷新这个页面就行。",
  generic: "出了点问题，请稍后再试。",
  tabsLabel: "展示页标签",
  dash: "—",
  // admin
  entry: "展示页",
  entryLine: "给甲方看的只读链接：新建、查看、撤销。",
  listTitle: "展示页",
  create: "新建展示页",
  listLine: "链接只在新建时显示一次，丢了就撤销，再新建一个。",
  all: "全部",
  active: "有效",
  expired: "已过期",
  revoked: "已撤销",
  edit: "编辑",
  revoke: "撤销",
  never: "永不过期",
  neverOpened: "还没人打开过",
  emptyList: "还没有展示页",
  emptyListLine: "新建一个，把链接发给甲方。",
  loadMore: "加载更多",
  backMembers: "成员",
  title: "标题",
  titleHint: "甲方打开页面时看到的标题。",
  titleInvalid: "标题去掉首尾空格后要有 1 到 80 个字。",
  members: "成员",
  membersHint: "标签页按列表里的顺序排。新建后不能再改成员和日期，只能改标题和有效期。",
  membersInvalid: "至少选 1 个成员，最多 200 个。",
  disabled: "已停用",
  from: "从",
  to: "到",
  rangeInvalid: "结束日期不能早于开始日期，最长 366 天。",
  expiry: "有效期",
  days7: "7 天",
  days30: "30 天",
  days90: "90 天",
  expiryInvalid: "有效期要是将来的时间。",
  cancel: "取消",
  generate: "生成链接",
  onlyOnce: "只显示这一次",
  linkShownBody: "关掉后看不到完整的链接。现在复制，发给甲方。",
  linkKind: "展示链接，只读",
  copyLink: "复制链接",
  copied: "已复制",
  copyFailed: "没复制成功，请手动选中上面的链接复制。",
  done: "完成",
  editTitle: "编辑展示页",
  until: "有效至",
  editHint: "要换成员或日期，就新建一个，再撤销这个。",
  save: "保存",
  revokeLine1: "撤销后这个链接马上打不开，已经发出去的也一样。",
  revokeLine2: "撤销不能恢复。要再给甲方看，就新建一个。",
  revokedNotice: "已撤销。这个链接现在打不开了。",
} as const;

export const tzLine = (city: string) => "按" + city + "时间";
export const generatedLine = (stamp: string) => "数据截至 " + stamp;
export const rateLimitedMinutes = (minutes: number) => "尝试太频繁，请 " + minutes + " 分钟后再试。";
export const validUntilLine = (stamp: string, tzLabel: string) => stamp + " 前有效（" + tzLabel + "）";
export const expiredLine = (stamp: string, tzLabel: string) => stamp + " 已过期（" + tzLabel + "）";
export const revokedLine = (who: string | undefined, stamp: string, tzLabel: string) =>
  (who ? who + " 在 " : "") + stamp + " 撤销（" + tzLabel + "）";
/** Open count is not shown (PM 2026-12-13): the server counts at most once a minute, so the number would run low. */
export const openedLine = (stamp: string) => "最近打开 " + stamp;
export const rangeLine = (from: string, to: string) => from + " 至 " + to;
export const rangeHint = (city: string) => "含首尾两天，按" + city + "时间分天，最长 366 天。";
export const nowValidLine = (line: string) => "现在是 " + line + "。";
export const revokeTitle = (title: string) => "撤销 " + title + "？";
