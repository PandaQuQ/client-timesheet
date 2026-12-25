/**
 * M4 + v1.12 + v1.13 + v1.14 share pages: 4-language copy (zh-CN, zh-HK, en-GB, hi).
 * Zero "·" separators, zero "确定", zero runtime @shared/contract dependency.
 */
import { createLocaleProxy, getActiveLocale, useLocale, type ResolvedLocale } from "../locale";

const ZH_CN = {
  brand: "MKPM 账本",
  totalsTab: "总计",
  perUser: "每人合计",
  byDay: "按天明细",
  grandTotal: "全员总计",
  dateCol: "日期",
  sum: "合计",
  userTotal: "合计",
  continuesToNext: "接下一天",
  overtimeTag: "加班",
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
  photoStripLabel: "打卡照片凭证",
  // admin (M4 + v1.12)
  entry: "展示页",
  entryLine: "给甲方看的只读链接：新建、查看、撤销。",
  listTitle: "展示页",
  create: "新建展示页",
  listLine: "创建只读工时链接给外部查看，有效链接可随时复制或预览。",
  all: "全部",
  active: "有效",
  expired: "已过期",
  revoked: "已撤销",
  withPhotosTag: "含照片",
  edit: "编辑",
  revoke: "撤销",
  delete: "删除",
  deleteLine1: "删除后这条展示页会从列表中移除，原来的链接马上打不开。",
  deleteLine2: "删除后不能恢复。",
  openPreview: "打开预览",
  legacyLinkNote: "历史链接未留存原文，如需查看可新建",
  never: "永不过期",
  neverOpened: "还没人打开过",
  emptyList: "还没有展示页",
  emptyListLine: "新建一个，把链接发给甲方。",
  loadMore: "加载更多",
  backMembers: "成员",
  title: "标题",
  titleHint: "甲方打开页面时看到的标题。",
  titleInvalid: "标题需 1–80 个字。",
  members: "成员",
  membersHint: "标签页按列表里的顺序排。新建后不能再改成员和日期，只能改标题、有效期和照片展示。",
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
  createdTitle: "链接已生成",
  createdBody: "之后随时可以在展示页列表或编辑页复制链接或打开预览。",
  linkKind: "展示链接，只读",
  shareLinkLabel: "展示页链接",
  fullLinkAria: "完整链接",
  photoSectionLabel: "照片凭证",
  showPhotosToggle: "展示打卡照片凭证",
  showPhotosHint: "开启后，打开该链接的外部访客可见所选成员在时段内的打卡照片；撤销链接后照片立即失效。",
  copyLink: "复制链接",
  copied: "已复制",
  copyFailed: "没复制成功，请手动选中上面的链接复制。",
  done: "完成",
  editTitle: "编辑展示页",
  until: "有效至",
  editHint: "要换成员或日期，就新建一个，再撤销这个。",
  save: "保存修改",
  revokeLine1: "撤销后这个链接马上打不开，已经发出去的也一样。",
  revokeLine2: "撤销不能恢复。要再给甲方看，就新建一个。",
  revokedNotice: "已撤销。这个链接现在打不开了。",
  // v1.13 projects
  projectsFilterLabel: "按项目筛选（可选）",
  projectsFilterHint: "不选表示包含全部项目",
  projectPrefix: "项目：",
  projectTagLabel: "项目",
  // v2.9 password lock & in-scope export ZIP
  lockedTag: "已加密",
  exportOffTag: "禁导出",
  exportSectionLabel: "导出设置",
  allowExportToggle: "允许导出 Excel（含凭证 ZIP）",
  allowExportHint: "开启后，外部访客可下载当前展示页范围内的工时汇总、成员子表与凭证压缩包。",
  passwordSectionLabel: "访问密码（可选）",
  passwordNewLabel: "设置新密码（留空则不改）",
  passwordCreateHint: "留空表示不加密；设密后访客需输入密码才能查看或导出（4–128 个字符）。",
  passwordEditSetHint: "当前已加密。输入新密码可改密，改密或清密后旧访客需重新解锁。",
  passwordEditUnsetHint: "当前未加密。输入密码即可上锁（4–128 个字符）。",
  clearPasswordToggle: "清除访问密码",
  passwordInvalid: "访问密码需为 4–128 个字符。",
  lockedTitle: "该展示页已加密",
  lockedLine: "请输入访问密码以查看工时记录。",
  passwordLabel: "访问密码",
  passwordPlaceholder: "输入访问密码",
  unlockBtn: "解锁查看",
  unlockingBtn: "正在解锁…",
  passwordRequired: "请输入访问密码。",
  wrongPassword: "访问密码不正确，请重试。",
  exportZip: "导出 Excel（含凭证 ZIP）",
  exportingZip: "正在导出…",
  exportDisabled: "该展示页未开启导出功能。",
  exportRateLimited: "导出过于频繁，请稍后再试。",
  exportFailed: "导出失败，请稍后再试。",
} as const;

export type ShareCopy = { [K in keyof typeof ZH_CN]: string };

const ZH_HK: ShareCopy = {
  brand: "MKPM 帳本",
  totalsTab: "總計",
  perUser: "每人合計",
  byDay: "按日明細",
  grandTotal: "全員總計",
  dateCol: "日期",
  sum: "合計",
  userTotal: "合計",
  continuesToNext: "接下一日",
  overtimeTag: "加班",
  continuesFromPrev: "接上一日",
  emptyAll: "這段時間還沒有工時紀錄",
  emptyAllLine: "有紀錄後，這裡會顯示合計和每日明細。",
  emptyUser: "這段時間沒有紀錄",
  invalid: "連結無效或已撤銷",
  invalidLine: "請向發給你連結的人確認，或請對方重新發送。",
  rateLimited: "嘗試太頻繁，請稍後再試。",
  rateLimitedLine: "稍等片刻後重新整理此頁面即可。",
  generic: "出了點問題，請稍後再試。",
  tabsLabel: "展示頁分頁",
  dash: "—",
  photoStripLabel: "打卡照片憑證",
  entry: "展示頁",
  entryLine: "給外部檢視的唯讀連結：新建、查看、撤銷。",
  listTitle: "展示頁",
  create: "新建展示頁",
  listLine: "建立唯讀工時連結給外部檢視，有效連結可隨時複製或預覽。",
  all: "全部",
  active: "有效",
  expired: "已過期",
  revoked: "已撤銷",
  withPhotosTag: "含照片",
  edit: "編輯",
  revoke: "撤銷",
  delete: "刪除",
  deleteLine1: "刪除後此展示頁會從列表中移除，原來的連結會立即失效。",
  deleteLine2: "刪除後無法恢復。",
  openPreview: "打開預覽",
  legacyLinkNote: "歷史連結未保留原文，如需查看可新建",
  never: "永不過期",
  neverOpened: "還未有人打開過",
  emptyList: "還沒有展示頁",
  emptyListLine: "新建一個，把連結發給甲方。",
  loadMore: "載入更多",
  backMembers: "成員",
  title: "標題",
  titleHint: "外部打開頁面時看到的標題。",
  titleInvalid: "標題須為 1–80 個字。",
  members: "成員",
  membersHint: "分頁按列表順序排列。建立後不能更改成員和日期，只能修改標題、有效期及照片展示。",
  membersInvalid: "最少選 1 名成員，最多 200 名。",
  disabled: "已停用",
  from: "由",
  to: "至",
  rangeInvalid: "結束日期不能早於開始日期，最長 366 日。",
  expiry: "有效期",
  days7: "7 日",
  days30: "30 日",
  days90: "90 日",
  expiryInvalid: "有效期須為將來的時間。",
  cancel: "取消",
  generate: "產生連結",
  createdTitle: "連結已產生",
  createdBody: "之後隨時可在展示頁列表或編輯頁複製連結或打開預覽。",
  linkKind: "展示連結，唯讀",
  shareLinkLabel: "展示頁連結",
  fullLinkAria: "完整連結",
  photoSectionLabel: "照片憑證",
  showPhotosToggle: "展示打卡照片憑證",
  showPhotosHint: "開啟後，打開該連結的外部訪客可見所選成員在時段內的打卡照片；撤銷連結後照片立即失效。",
  copyLink: "複製連結",
  copied: "已複製",
  copyFailed: "未能複製，請手動選取上面的連結複製。",
  done: "完成",
  editTitle: "編輯展示頁",
  until: "有效至",
  editHint: "如需更換成員或日期，請新建一個，再撤銷此連結。",
  save: "儲存修改",
  revokeLine1: "撤銷後此連結會立即失效，已發出的亦然。",
  revokeLine2: "撤銷後無法恢復。如需再次分享，請新建連結。",
  revokedNotice: "已撤銷。此連結現已無法打開。",
  projectsFilterLabel: "按項目篩選（可選）",
  projectsFilterHint: "不選代表包含全部項目",
  projectPrefix: "項目：",
  projectTagLabel: "項目",
  lockedTag: "已加密",
  exportOffTag: "禁匯出",
  exportSectionLabel: "匯出設定",
  allowExportToggle: "允許匯出 Excel（含憑證 ZIP）",
  allowExportHint: "開啟後，外部訪客可下載此展示頁範圍內的工時彙總、成員子表與憑證壓縮檔。",
  passwordSectionLabel: "存取密碼（可選）",
  passwordNewLabel: "設定新密碼（留空則不變）",
  passwordCreateHint: "留空代表不加密；設密後訪客須輸入密碼方可查看或匯出（4–128 個字元）。",
  passwordEditSetHint: "目前已加密。輸入新密碼可更改密碼，改密或清密後舊訪客須重新解鎖。",
  passwordEditUnsetHint: "目前未加密。輸入密碼即可上鎖（4–128 個字元）。",
  clearPasswordToggle: "清除存取密碼",
  passwordInvalid: "存取密碼須為 4–128 個字元。",
  lockedTitle: "此展示頁已加密",
  lockedLine: "請輸入存取密碼以查看工時紀錄。",
  passwordLabel: "存取密碼",
  passwordPlaceholder: "輸入存取密碼",
  unlockBtn: "解鎖查看",
  unlockingBtn: "正在解鎖…",
  passwordRequired: "請輸入存取密碼。",
  wrongPassword: "存取密碼不正確，請重試。",
  exportZip: "匯出 Excel（含憑證 ZIP）",
  exportingZip: "正在匯出…",
  exportDisabled: "此展示頁未開啟匯出功能。",
  exportRateLimited: "匯出過於頻繁，請稍後再試。",
  exportFailed: "匯出失敗，請稍後再試。",
};

const EN_GB: ShareCopy = {
  brand: "MKPM Timesheet",
  totalsTab: "Totals",
  perUser: "Totals by person",
  byDay: "Daily breakdown",
  grandTotal: "Team total",
  dateCol: "Date",
  sum: "Total",
  userTotal: "Total",
  continuesToNext: "Continues next day",
  overtimeTag: "Overtime",
  continuesFromPrev: "Continued from previous day",
  emptyAll: "No timesheet entries for this period",
  emptyAllLine: "Totals and daily breakdowns will appear here once hours are logged.",
  emptyUser: "No entries for this period",
  invalid: "Link invalid or revoked",
  invalidLine: "Please check with the person who shared this link, or ask for a new one.",
  rateLimited: "Too many attempts. Please try again shortly.",
  rateLimitedLine: "Wait a moment, then refresh this page.",
  generic: "Something went wrong. Please try again shortly.",
  tabsLabel: "Share page tabs",
  dash: "—",
  photoStripLabel: "Clock-in photo proofs",
  entry: "Share pages",
  entryLine: "Read-only links for clients: create, preview and revoke.",
  listTitle: "Share pages",
  create: "New share page",
  listLine: "Create read-only timesheet links for external viewing. Active links can be copied or previewed at any time.",
  all: "All",
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
  withPhotosTag: "With photos",
  edit: "Edit",
  revoke: "Revoke",
  delete: "Delete",
  deleteLine1: "Deleting removes this share page from the list, and its link stops working immediately.",
  deleteLine2: "This cannot be undone.",
  openPreview: "Open preview",
  legacyLinkNote: "Older links did not store the URL. Create a new link to view or copy it.",
  never: "Never expires",
  neverOpened: "Not opened yet",
  emptyList: "No share pages yet",
  emptyListLine: "Create one and send the link to your client.",
  loadMore: "Load more",
  backMembers: "Members",
  title: "Title",
  titleHint: "Heading shown to external viewers.",
  titleInvalid: "Title must be 1 to 80 characters.",
  members: "Members",
  membersHint: "Tabs follow this order. Members and dates cannot be changed after creation; only title, expiry and photos can be edited.",
  membersInvalid: "Select between 1 and 200 members.",
  disabled: "Disabled",
  from: "From",
  to: "To",
  rangeInvalid: "End date cannot be before start date. Maximum range is 366 days.",
  expiry: "Expiry",
  days7: "7 days",
  days30: "30 days",
  days90: "90 days",
  expiryInvalid: "Expiry must be in the future.",
  cancel: "Cancel",
  generate: "Generate link",
  createdTitle: "Link created",
  createdBody: "You can copy or preview this link from the share pages list or edit screen at any time.",
  linkKind: "Read-only share link",
  shareLinkLabel: "Share page link",
  fullLinkAria: "Full link",
  photoSectionLabel: "Photo proofs",
  showPhotosToggle: "Show clock-in photo proofs",
  showPhotosHint: "When enabled, external viewers can see clock-in photos for selected members in this period. Revoking the link disables photo access immediately.",
  copyLink: "Copy link",
  copied: "Copied",
  copyFailed: "Could not copy automatically. Please select and copy the link above.",
  done: "Done",
  editTitle: "Edit share page",
  until: "Valid until",
  editHint: "To change members or dates, create a new link and revoke this one.",
  save: "Save changes",
  revokeLine1: "Revoking disables this link immediately, including copies already shared.",
  revokeLine2: "This cannot be undone. Create a new link if you need to share again.",
  revokedNotice: "Revoked. This link can no longer be opened.",
  projectsFilterLabel: "Filter by project (optional)",
  projectsFilterHint: "Leave empty to include all projects",
  projectPrefix: "Project: ",
  projectTagLabel: "Project",
  lockedTag: "Locked",
  exportOffTag: "Export off",
  exportSectionLabel: "Export",
  allowExportToggle: "Allow Excel export (with receipt ZIP)",
  allowExportHint: "When enabled, external viewers can download an Excel workbook with member tabs and in-scope proof files.",
  passwordSectionLabel: "Access password (optional)",
  passwordNewLabel: "New password (leave blank to keep current)",
  passwordCreateHint: "Leave blank for open access. Setting a password (4–128 characters) locks both viewing and export.",
  passwordEditSetHint: "Password protection is on. Entering a new password or clearing it signs out existing viewers immediately.",
  passwordEditUnsetHint: "Not password-protected. Enter 4–128 characters to lock this share page.",
  clearPasswordToggle: "Remove access password",
  passwordInvalid: "Password must be 4 to 128 characters.",
  lockedTitle: "This share page is locked",
  lockedLine: "Enter the access password to view the timesheet.",
  passwordLabel: "Access password",
  passwordPlaceholder: "Enter access password",
  unlockBtn: "Unlock",
  unlockingBtn: "Unlocking…",
  passwordRequired: "Please enter the access password.",
  wrongPassword: "Incorrect password. Please try again.",
  exportZip: "Export Excel (with receipt ZIP)",
  exportingZip: "Exporting…",
  exportDisabled: "Export is disabled for this share page.",
  exportRateLimited: "Too many export requests. Please try again shortly.",
  exportFailed: "Export failed. Please try again shortly.",
};

const HI: ShareCopy = {
  brand: "MKPM कार्य समय बही",
  totalsTab: "कुल",
  perUser: "प्रत्येक सदस्य का कुल",
  byDay: "दैनिक विवरण",
  grandTotal: "सभी का कुल",
  dateCol: "तारीख",
  sum: "कुल",
  userTotal: "कुल",
  continuesToNext: "अगले दिन जारी",
  overtimeTag: "ओवरटाइम",
  continuesFromPrev: "पिछले दिन से जारी",
  emptyAll: "इस अवधि में कोई कार्य समय रिकॉर्ड नहीं है",
  emptyAllLine: "रिकॉर्ड जुड़ने के बाद कुल और दैनिक विवरण यहाँ दिखेंगे।",
  emptyUser: "इस अवधि में कोई रिकॉर्ड नहीं है",
  invalid: "लिंक अमान्य है या रद्द कर दिया गया है",
  invalidLine: "जिन्होंने यह लिंक भेजा है उनसे पुष्टि करें या नया लिंक माँगें।",
  rateLimited: "बहुत अधिक प्रयास हो गए हैं, कृपया थोड़ी देर बाद फिर कोशिश करें।",
  rateLimitedLine: "थोड़ी देर प्रतीक्षा करें और यह पृष्ठ रीफ़्रेश करें।",
  generic: "कुछ गड़बड़ हो गई, कृपया थोड़ी देर बाद फिर कोशिश करें।",
  tabsLabel: "साझा पृष्ठ टैब",
  dash: "—",
  photoStripLabel: "हाज़िरी फ़ोटो प्रमाण",
  entry: "साझा पृष्ठ",
  entryLine: "बाहरी देखने के लिए केवल-पढ़ने योग्य लिंक: बनाएँ, देखें, रद्द करें।",
  listTitle: "साझा पृष्ठ",
  create: "नया साझा पृष्ठ",
  listLine: "बाहरी देखने के लिए केवल-पढ़ने योग्य कार्य समय लिंक बनाएँ। सक्रिय लिंक कभी भी कॉपी या प्रीव्यू करें।",
  all: "सभी",
  active: "सक्रिय",
  expired: "समाप्त",
  revoked: "रद्द",
  withPhotosTag: "फ़ोटो सहित",
  edit: "बदलें",
  revoke: "रद्द करें",
  delete: "हटाएँ",
  deleteLine1: "हटाने के बाद यह शेयर पेज सूची से हट जाएगा, और इसका लिंक तुरंत बंद हो जाएगा।",
  deleteLine2: "हटाने के बाद वापस नहीं लाया जा सकता।",
  openPreview: "प्रीव्यू खोलें",
  legacyLinkNote: "पुराने लिंक का पूरा पता सहेजा नहीं गया था। देखने के लिए नया लिंक बनाएँ।",
  never: "कभी समाप्त नहीं",
  neverOpened: "अभी तक नहीं खोला गया",
  emptyList: "अभी कोई साझा पृष्ठ नहीं है",
  emptyListLine: "नया बनाएँ और लिंक क्लाइंट को भेजें।",
  loadMore: "और लोड करें",
  backMembers: "सदस्य",
  title: "शीर्षक",
  titleHint: "लिंक खोलने पर क्लाइंट को दिखने वाला शीर्षक।",
  titleInvalid: "शीर्षक 1 से 80 अक्षरों का होना चाहिए।",
  members: "सदस्य",
  membersHint: "टैब इसी क्रम में दिखेंगे। बनने के बाद सदस्य और तारीखें नहीं बदली जा सकतीं, केवल शीर्षक, अवधि और फ़ोटो सेटिंग बदली जा सकती है।",
  membersInvalid: "कम से कम 1 और अधिकतम 200 सदस्य चुनें।",
  disabled: "निष्क्रिय",
  from: "से",
  to: "तक",
  rangeInvalid: "अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती, अधिकतम 366 दिन।",
  expiry: "वैधता अवधि",
  days7: "7 दिन",
  days30: "30 दिन",
  days90: "90 दिन",
  expiryInvalid: "वैधता अवधि भविष्य का समय होना चाहिए।",
  cancel: "रद्द करें",
  generate: "लिंक बनाएँ",
  createdTitle: "लिंक बन गया",
  createdBody: "आप साझा पृष्ठ सूची या संपादन स्क्रीन से कभी भी लिंक कॉपी या प्रीव्यू कर सकते हैं।",
  linkKind: "साझा लिंक, केवल पढ़ने योग्य",
  shareLinkLabel: "साझा पृष्ठ लिंक",
  fullLinkAria: "पूरा लिंक",
  photoSectionLabel: "फ़ोटो प्रमाण",
  showPhotosToggle: "हाज़िरी फ़ोटो प्रमाण दिखाएँ",
  showPhotosHint: "चालू करने पर इस लिंक के बाहरी दर्शक चुने गए सदस्यों की हाज़िरी फ़ोटो देख सकेंगे। लिंक रद्द होते ही फ़ोटो बंद हो जाएँगी।",
  copyLink: "लिंक कॉपी करें",
  copied: "कॉपी हो गया",
  copyFailed: "कॉपी नहीं हो सका, कृपया ऊपर दिया लिंक चुनकर कॉपी करें।",
  done: "पूर्ण",
  editTitle: "साझा पृष्ठ बदलें",
  until: "वैधता समाप्त",
  editHint: "सदस्य या तारीख बदलने के लिए नया लिंक बनाएँ और इसे रद्द करें।",
  save: "बदलाव सहेजें",
  revokeLine1: "रद्द करने के बाद यह लिंक तुरंत बंद हो जाएगा, पहले भेजे गए लिंक भी।",
  revokeLine2: "रद्द करने के बाद वापस चालू नहीं होगा। फिर साझा करने के लिए नया लिंक बनाएँ।",
  revokedNotice: "रद्द कर दिया गया। यह लिंक अब नहीं खुलेगा।",
  projectsFilterLabel: "प्रोजेक्ट के अनुसार फ़िल्टर (वैकल्पिक)",
  projectsFilterHint: "खाली छोड़ने पर सभी प्रोजेक्ट शामिल होंगे",
  projectPrefix: "प्रोजेक्ट: ",
  projectTagLabel: "प्रोजेक्ट",
  lockedTag: "लॉक",
  exportOffTag: "निर्यात बंद",
  exportSectionLabel: "निर्यात सेटिंग",
  allowExportToggle: "Excel निर्यात की अनुमति दें (प्रमाण ZIP सहित)",
  allowExportHint: "चालू होने पर बाहरी दर्शक इस साझा पृष्ठ की अवधि का Excel और प्रमाण ZIP डाउनलोड कर सकते हैं।",
  passwordSectionLabel: "प्रवेश पासवर्ड (वैकल्पिक)",
  passwordNewLabel: "नया पासवर्ड (बदलने न हों तो खाली छोड़ें)",
  passwordCreateHint: "बिना लॉक के लिए खाली छोड़ें; पासवर्ड लगाने पर देखने और निर्यात के लिए पासवर्ड चाहिए (4–128 अक्षर)।",
  passwordEditSetHint: "अभी पासवर्ड लगा है। नया पासवर्ड सेट करने या हटाने पर पुराने दर्शकों को फिर से अनलॉक करना होगा।",
  passwordEditUnsetHint: "अभी पासवर्ड नहीं लगा है। लॉक करने के लिए 4–128 अक्षरों का पासवर्ड लिखें।",
  clearPasswordToggle: "प्रवेश पासवर्ड हटाएँ",
  passwordInvalid: "प्रवेश पासवर्ड 4 से 128 अक्षरों का होना चाहिए।",
  lockedTitle: "यह साझा पृष्ठ लॉक है",
  lockedLine: "कार्य समय देखने के लिए प्रवेश पासवर्ड दर्ज करें।",
  passwordLabel: "प्रवेश पासवर्ड",
  passwordPlaceholder: "प्रवेश पासवर्ड लिखें",
  unlockBtn: "अनलॉक करें",
  unlockingBtn: "अनलॉक हो रहा है…",
  passwordRequired: "कृपया प्रवेश पासवर्ड दर्ज करें।",
  wrongPassword: "पासवर्ड गलत है, कृपया फिर कोशिश करें।",
  exportZip: "Excel निर्यात करें (प्रमाण ZIP सहित)",
  exportingZip: "निर्यात हो रहा है…",
  exportDisabled: "इस साझा पृष्ठ पर निर्यात बंद है।",
  exportRateLimited: "निर्यात के बहुत अधिक प्रयास हो गए हैं, कृपया थोड़ी देर बाद कोशिश करें।",
  exportFailed: "निर्यात विफल रहा, कृपया थोड़ी देर बाद फिर कोशिश करें।",
};

const UR: ShareCopy = {
  brand: "MKPM ٹائم شیٹ",
  totalsTab: "کل اوقات",
  perUser: "فی فرد کل اوقات",
  byDay: "روزانہ تفصیل",
  grandTotal: "ٹیم کا کل دورانیہ",
  dateCol: "تاریخ",
  sum: "کل",
  userTotal: "کل",
  continuesToNext: "اگلے دن تک جاری",
  overtimeTag: "اوور ٹائم",
  continuesFromPrev: "پچھلے دن سے جاری",
  emptyAll: "اس مدت میں کوئی اوقات درج نہیں ہیں",
  emptyAllLine: "اوقات درج ہونے کے بعد کل دورانیہ اور روزانہ تفصیل یہاں نظر آئے گی۔",
  emptyUser: "اس مدت میں کوئی اندراج نہیں ہے",
  invalid: "لنک غلط یا منسوخ ہو چکا ہے",
  invalidLine: "براہِ کرم اس لنک کو بھیجنے والے سے رابطہ کریں یا نیا لنک حاصل کریں۔",
  rateLimited: "بہت زیادہ کوششیں ہو گئیں۔ کچھ دیر بعد دوبارہ کوشش کریں۔",
  rateLimitedLine: "تھوڑا انتظار کریں، پھر یہ صفحہ تازہ کریں۔",
  generic: "کچھ غلط ہو گیا۔ کچھ دیر بعد دوبارہ کوشش کریں۔",
  tabsLabel: "شیئر صفحہ ٹیبز",
  dash: "—",
  photoStripLabel: "حاضری کی تصویری شہادت",
  entry: "شیئر صفحات",
  entryLine: "کلائنٹس کے لیے صرف پڑھنے کے لنکس: بنائیں، دیکھیں اور منسوخ کریں۔",
  listTitle: "شیئر صفحات",
  create: "نیا شیئر صفحہ",
  listLine: "بیرونی ناظرین کے لیے صرف پڑھنے کے MKPM ٹائم شیٹ لنکس بنائیں۔ فعال لنکس کسی بھی وقت کاپی یا پیش منظر دیکھے جا سکتے ہیں۔",
  all: "سب",
  active: "فعال",
  expired: "زائد المیعاد",
  revoked: "منسوخ",
  withPhotosTag: "تصاویر سمیت",
  edit: "تبدیل کریں",
  revoke: "منسوخ کریں",
  delete: "حذف کریں",
  deleteLine1: "حذف کرنے کے بعد یہ شیئر صفحہ فہرست سے ہٹ جائے گا، اور اس کا لنک فوراً بند ہو جائے گا۔",
  deleteLine2: "حذف کرنے کے بعد واپس نہیں لایا جا سکتا۔",
  openPreview: "پیش منظر کھولیں",
  legacyLinkNote: "پرانے لنکس میں مکمل پتہ محفوظ نہیں تھا۔ دیکھنے یا کاپی کرنے کے لیے نیا لنک بنائیں۔",
  never: "کبھی ختم نہیں ہوتا",
  neverOpened: "ابھی تک نہیں کھولا گیا",
  emptyList: "ابھی کوئی شیئر صفحہ نہیں ہے",
  emptyListLine: "ایک نیا شیئر صفحہ بنائیں اور لنک کلائنٹ کو بھیجیں۔",
  loadMore: "مزید لوڈ کریں",
  backMembers: "ارکان",
  title: "عنوان",
  titleHint: "بیرونی ناظرین کو دکھائی دینے والی سرخی۔",
  titleInvalid: "عنوان 1 سے 80 حروف کا ہونا چاہیے۔",
  members: "ارکان",
  membersHint: "ٹیبز اسی ترتیب سے نظر آئیں گے۔ بنانے کے بعد ارکان اور تاریخیں تبدیل نہیں ہو سکتیں؛ صرف عنوان، میعاد اور تصاویر بدلی جا سکتی ہیں۔",
  membersInvalid: "1 سے 200 ارکان منتخب کریں۔",
  disabled: "غیر فعال",
  from: "شروع کی تاریخ",
  to: "آخری تاریخ",
  rangeInvalid: "آخری تاریخ شروع کی تاریخ سے پہلے نہیں ہو سکتی۔ زیادہ سے زیادہ 366 دن۔",
  expiry: "میعاد",
  days7: "7 دن",
  days30: "30 دن",
  days90: "90 دن",
  expiryInvalid: "میعاد آئندہ وقت میں ہونی چاہیے۔",
  cancel: "منسوخ",
  generate: "لنک بنائیں",
  createdTitle: "لنک بن گیا",
  createdBody: "آپ اس لنک کو کسی بھی وقت شیئر صفحات کی فہرست یا ترمیم صفحے سے کاپی یا کھول سکتے ہیں۔",
  linkKind: "صرف پڑھنے کا شیئر لنک",
  shareLinkLabel: "شیئر صفحہ لنک",
  fullLinkAria: "مکمل لنک",
  photoSectionLabel: "تصویری شہادت",
  showPhotosToggle: "حاضری کی تصاویر دکھائیں",
  showPhotosHint: "فعال کرنے پر بیرونی ناظرین منتخب ارکان کی اس مدت کی حاضری تصاویر دیکھ سکیں گے۔ لنک منسوخ کرتے ہی تصاویر تک رسائی فوری بند ہو جائے گی۔",
  copyLink: "لنک کاپی کریں",
  copied: "کاپی ہو گیا",
  copyFailed: "خودکار کاپی نہ ہو سکی۔ براہِ کرم اوپر والا لنک منتخب کر کے کاپی کریں۔",
  done: "مکمل",
  editTitle: "شیئر صفحہ تبدیل کریں",
  until: "میعاد",
  editHint: "ارکان یا تاریخیں بدلنے کے لیے نیا لنک بنائیں اور یہ منسوخ کر دیں۔",
  save: "تبدیلیاں محفوظ کریں",
  revokeLine1: "منسوخ کرنے پر یہ لنک فوراً غیر فعال ہو جائے گا، بشمول پہلے شیئر کی گئی کاپیوں کے۔",
  revokeLine2: "یہ عمل واپس نہیں ہو سکتا۔ دوبارہ شیئر کرنے کے لیے نیا لنک بنائیں۔",
  revokedNotice: "منسوخ ہو چکا ہے۔ یہ لنک اب نہیں کھل سکتا۔",
  projectsFilterLabel: "پروجیکٹ کے مطابق فلٹر (اختیاری)",
  projectsFilterHint: "تمام پروجیکٹس شامل کرنے کے لیے خالی چھوڑ دیں",
  projectPrefix: "پروجیکٹ: ",
  projectTagLabel: "پروجیکٹ",
  lockedTag: "مقفل",
  exportOffTag: "برآمد بند",
  exportSectionLabel: "برآمد کی ترتیب",
  allowExportToggle: "Excel برآمد کی اجازت دیں (ثبوت ZIP سمیت)",
  allowExportHint: "فعال ہونے پر بیرونی ناظرین اس صفحے کی حدود کا Excel اور ثبوت ZIP ڈاؤن لوڈ کر سکتے ہیں۔",
  passwordSectionLabel: "رسائی کا پاس ورڈ (اختیاری)",
  passwordNewLabel: "نیا پاس ورڈ (برقرار رکھنے کے لیے خالی چھوڑیں)",
  passwordCreateHint: "بغیر قفل کے لیے خالی چھوڑیں؛ پاس ورڈ مقرر کرنے پر دیکھنے اور برآمد کے لیے پاس ورڈ درکار ہوگا (4–128 حروف)۔",
  passwordEditSetHint: "فی الحال پاس ورڈ لگا ہوا ہے۔ نیا پاس ورڈ رکھنے یا ہٹانے پر پرانے ناظرین کو دوبارہ ان لاک کرنا ہوگا۔",
  passwordEditUnsetHint: "فی الحال پاس ورڈ نہیں لگا۔ مقفل کرنے کے لیے 4–128 حروف کا پاس ورڈ درج کریں۔",
  clearPasswordToggle: "رسائی کا پاس ورڈ ہٹائیں",
  passwordInvalid: "پاس ورڈ 4 سے 128 حروف کا ہونا چاہیے۔",
  lockedTitle: "یہ شیئر صفحہ مقفل ہے",
  lockedLine: "اوقاتِ کار دیکھنے کے لیے رسائی کا پاس ورڈ درج کریں۔",
  passwordLabel: "رسائی کا پاس ورڈ",
  passwordPlaceholder: "رسائی کا پاس ورڈ درج کریں",
  unlockBtn: "ان لاک کریں",
  unlockingBtn: "ان لاک ہو رہا ہے…",
  passwordRequired: "براہِ کرم رسائی کا پاس ورڈ درج کریں۔",
  wrongPassword: "پاس ورڈ غلط ہے، براہِ کرم دوبارہ کوشش کریں۔",
  exportZip: "Excel برآمد کریں (ثبوت ZIP سمیت)",
  exportingZip: "برآمد ہو رہا ہے…",
  exportDisabled: "اس شیئر صفحے کے لیے برآمد بند ہے۔",
  exportRateLimited: "برآمد کی کوششیں بہت زیادہ ہو گئیں، براہِ کرم تھوڑی دیر بعد کوشش کریں۔",
  exportFailed: "برآمد ناکام رہی، براہِ کرم تھوڑی دیر بعد دوبارہ کوشش کریں۔",
};

export const SHARE_COPY_BY_LOCALE: Record<ResolvedLocale, ShareCopy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};

export const SHARE_COPY: ShareCopy = createLocaleProxy(SHARE_COPY_BY_LOCALE);

export function useShareCopy(): ShareCopy {
  return SHARE_COPY_BY_LOCALE[useLocale()];
}

export function tzLine(city: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "按" + city + "時間";
  if (locale === "en-GB") return city + " time";
  if (locale === "hi") return city + " समय";
  if (locale === "ur") return city + " کے وقت کے مطابق";
  return "按" + city + "时间";
}

export function generatedLine(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "數據截至 " + stamp;
  if (locale === "en-GB") return "Updated " + stamp;
  if (locale === "hi") return "डेटा समय: " + stamp;
  if (locale === "ur") return "تازہ ترین: " + stamp;
  return "数据截至 " + stamp;
}

export function rateLimitedMinutes(minutes: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "嘗試太頻繁，請 " + minutes + " 分鐘後再試。";
  if (locale === "en-GB") return "Too many attempts. Please try again in " + minutes + " minute" + (minutes === 1 ? "" : "s") + ".";
  if (locale === "hi") return "बहुत अधिक प्रयास हो गए हैं, कृपया " + minutes + " मिनट बाद फिर कोशिश करें।";
  if (locale === "ur") return "بہت زیادہ کوششیں ہو گئیں۔ براہِ کرم " + minutes + " منٹ بعد دوبارہ کوشش کریں۔";
  return "尝试太频繁，请 " + minutes + " 分钟后再试。";
}

export function validUntilLine(stamp: string, tzLabel: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 前有效（" + tzLabel + "）";
  if (locale === "en-GB") return "Valid until " + stamp + " (" + tzLabel + ")";
  if (locale === "hi") return stamp + " तक वैध (" + tzLabel + ")";
  if (locale === "ur") return stamp + " تک کارآمد (" + tzLabel + ")";
  return stamp + " 前有效（" + tzLabel + "）";
}

export function expiredLine(stamp: string, tzLabel: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 已過期（" + tzLabel + "）";
  if (locale === "en-GB") return "Expired " + stamp + " (" + tzLabel + ")";
  if (locale === "hi") return stamp + " को समाप्त (" + tzLabel + ")";
  if (locale === "ur") return stamp + " کو ختم (" + tzLabel + ")";
  return stamp + " 已过期（" + tzLabel + "）";
}

export function revokedLine(who: string | undefined, stamp: string, tzLabel: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return (who ? who + " 於 " : "") + stamp + " 撤銷（" + tzLabel + "）";
  if (locale === "en-GB") return "Revoked " + (who ? "by " + who + " on " : "") + stamp + " (" + tzLabel + ")";
  if (locale === "hi") return (who ? who + " द्वारा " : "") + stamp + " को रद्द (" + tzLabel + ")";
  if (locale === "ur") return (who ? who + " کی جانب سے " : "") + stamp + " کو منسوخ (" + tzLabel + ")";
  return (who ? who + " 在 " : "") + stamp + " 撤销（" + tzLabel + "）";
}

/** Open count is not shown (PM 2026-12-13): the server counts at most once a minute, so the number would run low. */
export function openedLine(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "最近打開 " + stamp;
  if (locale === "en-GB") return "Last opened " + stamp;
  if (locale === "hi") return "आख़िरी बार खोला गया " + stamp;
  if (locale === "ur") return "آخری بار کھولا گیا " + stamp;
  return "最近打开 " + stamp;
}

export function rangeLine(from: string, to: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "en-GB" || locale === "hi" || locale === "ur") return from + " – " + to;
  return from + " 至 " + to;
}

export function rangeHint(city: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "含首尾兩日，按" + city + "時間分日，最長 366 日。";
  if (locale === "en-GB") return "Inclusive of both dates, grouped by " + city + " time, up to 366 days.";
  if (locale === "hi") return "दोनों तारीखें शामिल, " + city + " समय के अनुसार, अधिकतम 366 दिन।";
  if (locale === "ur") return "دونوں تاریخیں شامل، " + city + " کے وقت کے مطابق، زیادہ سے زیادہ 366 دن۔";
  return "含首尾两天，按" + city + "时间分天，最长 366 天。";
}

export function nowValidLine(line: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "現在是 " + line + "。";
  if (locale === "en-GB") return "Currently: " + line + ".";
  if (locale === "hi") return "अभी: " + line + "।";
  if (locale === "ur") return "فی الحال: " + line + "۔";
  return "现在是 " + line + "。";
}

export function revokeTitle(title: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "撤銷 " + title + "？";
  if (locale === "en-GB") return "Revoke " + title + "?";
  if (locale === "hi") return title + " रद्द करें?";
  if (locale === "ur") return title + " منسوخ کریں؟";
  return "撤销 " + title + "？";
}

export function deleteTitle(title: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "刪除 " + title + "？";
  if (locale === "en-GB") return "Delete " + title + "?";
  if (locale === "hi") return title + " हटाएँ?";
  if (locale === "ur") return title + " حذف کریں؟";
  return "删除 " + title + "？";
}

/** Cancel button of the delete confirmation. Hindi "रद्द करें" also means "revoke", so that dialog uses "वापस जाएँ". */
export function deleteCancel(locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "hi") return "वापस जाएँ";
  return SHARE_COPY_BY_LOCALE[locale].cancel;
}

export function sharePhotoCap(count: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "打卡照片 " + count + " 張，點擊檢視大圖";
  if (locale === "en-GB") return count + " clock-in photo" + (count === 1 ? "" : "s") + ", tap to view";
  if (locale === "hi") return count + " हाज़िरी फ़ोटो, बड़ा देखने के लिए टैप करें";
  if (locale === "ur") return "حاضری کی " + count + " تصاویر، بڑا دیکھنے کے لیے ٹیپ کریں";
  return "打卡照片 " + count + " 张，点击查看大图";
}

export function sharePhotoLabel(idx: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "en-GB") return "Photo " + (idx + 1);
  if (locale === "hi") return "फ़ोटो " + (idx + 1);
  if (locale === "ur") return "تصویر " + (idx + 1);
  return "照片 " + (idx + 1);
}

export function sharePhotoViewAria(idx: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "檢視照片 " + (idx + 1);
  if (locale === "en-GB") return "View photo " + (idx + 1);
  if (locale === "hi") return "फ़ोटो " + (idx + 1) + " देखें";
  if (locale === "ur") return "تصویر " + (idx + 1) + " دیکھیں";
  return "查看照片 " + (idx + 1);
}

export function sharePeopleRange(count: number, range: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return count + " 人，" + range;
  if (locale === "en-GB") return count + " " + (count === 1 ? "person" : "people") + ", " + range;
  if (locale === "hi") return count + " सदस्य, " + range;
  if (locale === "ur") return count + " ارکان، " + range;
  return count + " 人，" + range;
}

export function shareSplitNote(city: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "跨過午夜，按" + city + "時間拆成兩日。";
  if (locale === "en-GB") return "Shifts crossing midnight are split across two days in " + city + " time.";
  if (locale === "hi") return "आधी रात पार करने वाली शिफ़्ट " + city + " समय के अनुसार दो दिनों में विभाजित हैं।";
  if (locale === "ur") return "آدھی رات پار کرنے والی شفٹیں " + city + " کے وقت کے مطابق دو دنوں میں تقسیم ہیں۔";
  return "跨过午夜，按" + city + "时间拆到两天。";
}

export function shareRetryAfterLine(seconds: number, kind: "unlock" | "export", locale: ResolvedLocale = getActiveLocale()): string {
  const secs = Math.max(1, Math.ceil(seconds));
  const mins = Math.ceil(secs / 60);
  if (secs >= 60) {
    if (kind === "export") {
      if (locale === "zh-HK") return "匯出過於頻繁，請 " + mins + " 分鐘後再試。";
      if (locale === "en-GB") return "Too many export requests. Please try again in " + mins + " minute" + (mins === 1 ? "" : "s") + ".";
      if (locale === "hi") return "निर्यात के बहुत अधिक प्रयास हो गए हैं, कृपया " + mins + " मिनट बाद कोशिश करें।";
      if (locale === "ur") return "برآمد کی کوششیں بہت زیادہ ہو گئیں، براہِ کرم " + mins + " منٹ بعد کوشش کریں۔";
      return "导出过于频繁，请 " + mins + " 分钟后再试。";
    }
    return rateLimitedMinutes(mins, locale);
  }
  if (kind === "export") {
    if (locale === "zh-HK") return "匯出過於頻繁，請 " + secs + " 秒後再試。";
    if (locale === "en-GB") return "Too many export requests. Please try again in " + secs + " second" + (secs === 1 ? "" : "s") + ".";
    if (locale === "hi") return "निर्यात के बहुत अधिक प्रयास हो गए हैं, कृपया " + secs + " सेकंड बाद कोशिश करें।";
    if (locale === "ur") return "برآمد کی کوششیں بہت زیادہ ہو گئیں، براہِ کرم " + secs + " سیکنڈ بعد کوشش کریں۔";
    return "导出过于频繁，请 " + secs + " 秒后再试。";
  }
  if (locale === "zh-HK") return "嘗試太頻繁，請 " + secs + " 秒後再試。";
  if (locale === "en-GB") return "Too many attempts. Please try again in " + secs + " second" + (secs === 1 ? "" : "s") + ".";
  if (locale === "hi") return "बहुत अधिक प्रयास हो गए हैं, कृपया " + secs + " सेकंड बाद फिर कोशिश करें।";
  if (locale === "ur") return "کوششیں بہت زیادہ ہو گئیں، براہِ کرم " + secs + " سیکنڈ بعد دوبارہ کوشش کریں۔";
  return "尝试太频繁，请 " + secs + " 秒后再试。";
}
