import type { DateString, ReceiptMeta, ReimbursementCategory } from "@shared/contract";
import { createLocaleProxy, getActiveLocale, useLocale, type ResolvedLocale } from "../locale";
import { tzTimeLabel } from "./tz";
import { hm, localDate, addDays, mdLabel } from "./time";

export { COPY as AUTH_COPY, rateLimitText, formatMmSs } from "../auth/copy";

const ZH_CN = {
  // Brand & nav (App.tsx)
  brand: "MKPM 账本",
  brandSub: "团队版",
  mainNavLabel: "主导航",
  navToday: "今天",
  navClock: "打卡",
  navRecords: "记录",
  navExpenses: "报销",
  navMembers: "成员",
  navApprovals: "审批",
  accountTitle: "个人账号",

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
  noteOptionalLabel: "备注（可选）",
  hintIdle: "提交后不能自己改。要改，在「记录」里发修改申请。",
  hintRunning: "下班打卡后，这一段就提交了，不能自己改。",
  adminSelfTitle: "管理员改自己的记录，直接改。",
  adminSelfBody: "不用发修改申请。每次修改都会写进修改记录。",
  noSegmentsToday: "还没有记录。",
  todaySegments: "今天的时段",
  thisWeekHeading: "本周",
  thisWeekLogged: "本周已记",
  runningTag: "进行中",
  currentTimeAria: "现在时间",
  clockedOutTodayBold: "今天已下班。",
  mySectionAria: "我的",

  // records and change requests (12a, 13a-13f)
  recordsLede: "只显示你自己的。点一条可以看详情，或申请修改。",
  filterLabel: "筛选",
  filterAll: "全部",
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
  myChangeRequest: "我的修改申请",
  endBeforeStart: "下班时间要晚于上班时间。",
  notInFuture: "不能晚于现在。",
  crNotPending: "这条申请已经处理过了，请刷新。",
  viewConflict: "查看那条记录",
  splitTitle: "按天拆开",
  openRecord: "这条记录还在进行中。下班打卡后才能申请修改。",
  reasonRequired: "请写一下原因。",
  noChange: "没有改动。改一下时间再提交。",
  noRecords: "还没有记录。",
  startLabel: "上班",
  endLabel: "下班",
  nextDayHint: "次日",
  reasonFieldLabel: "原因（必填）",
  beforeDuration: "改前时长",
  afterDuration: "改后时长",
  amountBefore: "金额 改前",
  amountAfter: "金额 改后",
  crSubmitHint: "提交后等管理员处理，处理前可以撤回。",

  // reimbursements (15a, 16b, 17a)
  reimbursementsLede: "只有你自己能看到。",
  newReimbursement: "提交报销",
  newReimbursementLede: "提交后不能自己改；要改请发修改申请。",
  reimbursementLocked: "提交后不能自己改。要改，发修改申请，等管理员处理。",
  statusLegend: "每行左边的标签是管理员对这笔报销的决定，右边的标签是你发的修改申请的进度。两个分开显示。",
  reimbursementApproved: "已通过",
  addReceipt: "添加图片或 PDF",
  remove: "移除",
  receiptAttached: "已附凭证",
  noReceipt: "没有凭证",
  fileTooLarge: "文件超过 50 MB，换一个小点的。",
  unsupportedFileType: "只支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 或 PDF。",
  uploading: "正在上传…",
  amountInvalid: "金额要大于 0，最多两位小数。",
  dateRequired: "请选日期。",
  descriptionRequired: "请写一下说明。",
  noReimbursements: "还没有报销。",
  fieldInvalid: "这一项的格式不对，请检查。",
  category: "类别",
  categoryPick: "选一个类别",
  categoryRequired: "请选类别。",
  dateLabel: "日期",
  amountLabel: "金额",
  descriptionLabel: "说明",
  receiptLabel: "凭证",
  receiptHint: "JPG、PNG、WebP、HEIC、AVIF、GIF、BMP 或 PDF，不超过 50 MB。",
  receiptPhotoRequiredLabel: "图片凭证（必填）",
  addPhotoReceipt: "上传图片凭证",
  receiptPhotoHint: "仅支持 JPG、PNG、WebP、HEIC、AVIF、GIF 或 BMP 图片，不超过 50 MB。",
  chargingFuelPhotoRequired: "充电和加油报销必须上传至少 1 份图片或 PDF 凭证。",
  positionReimbursementNotAllowed: "当前职位未开启充电与加油报销权限。",
  positionNameTaken: "已有同名职位，请换一个名称。",
  positionArchivedError: "该职位已归档，无法分配。",
  reimbursementDefaultTitle: "报销",
  idempotencyRequired: "没保存成功，请再试一次。",
  idempotencyReuse: "没保存成功，请刷新后再试。",

  // v1.10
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

  // v1.12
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
  photoHint: "支持拍照或从相册选择 JPG、PNG、WebP、HEIC、AVIF、GIF、BMP（单张不超过 50 MB），不阻塞直接打卡。",
  photoUploading: "上传中…",
  photoTooMany: "单条记录最多上传 3 张照片。",
  photoBadType: "仅支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF 或 BMP 格式的照片。",
  photoTooLarge: "照片超过 50 MB 上限，请压缩或换一张后重试。",
  photoUploadFailed: "照片上传失败，可重试或移除后先提交打卡。",
  photoUploadNetwork: "照片上传超时或网络异常，请检查网络后重试，或移除后先提交打卡。",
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
  cannotDeleteSelf: "不能删除自己的账号。",
  userDeleted: "这个账号已删除。",
  codeNotDeletable: "可用的码要先撤销，已用的码保留，不能删除。",
  projectNameInvalid: "请填写项目名称，最多 80 个字符。",
  allProjects: "全部项目",
  noProjectRecord: "无项目记录",
  workType: "工时类型",
  workTypeRegular: "正常",
  workTypeOvertime: "加班",
  overtimeTag: "加班",
  recordsProjectHint: "不筛选项目时，显示自己的全部历史记录，包括没有项目的记录。",
  dateFilterLabel: "日期",
  projectFilterLabel: "项目",
  projectRowLabel: "项目",
  projectLockedHint: "下班打卡沿用上班项目",

  // PWA install
  pwaClose: "关闭",
  pwaInstallApp: "安装应用",
  pwaAddHome: "添加到桌面",
  pwaBannerTitle: "安装 MKPM 账本到桌面",
  pwaBannerSub: "像原生应用一样快速打卡，不占存储空间。",
  pwaDismiss: "暂不",
  pwaNativeTitle: "下载独立 App",
  pwaNativeSub: "获得更流畅的打卡体验。",
  pwaDownloadApp: "下载安装包",
  pwaUseWeb: "改为网页添加到桌面",
  pwaWebkitTitle: "添加到主屏幕",
  pwaWebkitStep1: "点浏览器底部的「分享」按钮。",
  pwaWebkitStep2: "向下滑动，选择「添加到主屏幕」，再点「添加」。",
  pwaMenuTitle: "添加到桌面",
  pwaMenuBody: "打开浏览器右上角菜单，选择「安装应用」或「添加到主屏幕」即可。",
  pwaGotIt: "知道了",
} as const;

export type AppCopy = { [K in keyof typeof ZH_CN]: string };

const ZH_HK: AppCopy = {
  brand: "MKPM 帳本",
  brandSub: "團隊版",
  mainNavLabel: "主導覽",
  navToday: "今天",
  navClock: "打卡",
  navRecords: "紀錄",
  navExpenses: "報銷",
  navMembers: "成員",
  navApprovals: "審批",
  accountTitle: "個人帳戶",

  generic: "出了點問題，請稍後再試。",
  notFound: "找不到此內容，可能已被刪除，或你沒有權限查看。",
  loading: "載入中…",
  retry: "重試",

  notClockedYet: "還未上班打卡。",
  systemTime: "時間由系統記錄，精確至分鐘。",
  clockIn: "上班打卡",
  clockOut: "下班打卡",
  clockAgain: "再打一段",
  tooShort: "不足 1 分鐘，未有紀錄。",
  alreadyClockedIn: "你已經上班打卡。",
  notClockedIn: "目前沒有進行中的上班紀錄。",
  underAMinute: "不足 1 分鐘",
  notePlaceholder: "例如：現場巡檢",
  noteOptionalLabel: "備註（可選）",
  hintIdle: "提交後不能自行修改。如需修改，請在「紀錄」內發送修改申請。",
  hintRunning: "下班打卡後，此段即已提交，不能自行修改。",
  adminSelfTitle: "管理員修改自己的紀錄，可直接編輯。",
  adminSelfBody: "毋須發送修改申請。每次修改都會寫入修改紀錄。",
  noSegmentsToday: "還沒有紀錄。",
  todaySegments: "今天的時段",
  thisWeekHeading: "本週",
  thisWeekLogged: "本週已記",
  runningTag: "進行中",
  currentTimeAria: "目前時間",
  clockedOutTodayBold: "今天已下班。",
  mySectionAria: "我的",

  recordsLede: "只顯示你自己的紀錄。點選一條可檢視詳情或申請修改。",
  filterLabel: "篩選",
  filterAll: "全部",
  submitted: "已提交",
  crPendingTag: "修改申請中",
  approvedTag: "已批核",
  rejectedTag: "已駁回",
  inReview: "審批中",
  requestChange: "申請修改",
  requestAgain: "再發一個申請",
  withdraw: "撤回申請",
  submitRequest: "提交申請",
  cancel: "取消",
  crWaitRecord: "等候管理員處理。處理前可以撤回，撤回後紀錄維持原樣。",
  crWaitReimbursement: "等候管理員處理。處理前可以撤回，撤回後此筆報銷維持原樣。",
  recordLocked: "提交後不能自行修改。如有錯誤，請發送修改申請等候管理員處理。",
  rejectedTitle: "管理員駁回了此申請",
  lastRejected: "上次修改申請被駁回",
  myChangeRequest: "我的修改申請",
  endBeforeStart: "下班時間須晚於上班時間。",
  notInFuture: "不能晚於目前時間。",
  crNotPending: "此申請已處理，請重新整理。",
  viewConflict: "檢視該紀錄",
  splitTitle: "按日拆開",
  openRecord: "此紀錄仍在進行中。下班打卡後方可申請修改。",
  reasonRequired: "請填寫原因。",
  noChange: "沒有改動。請先修改時間再提交。",
  noRecords: "還沒有紀錄。",
  startLabel: "上班",
  endLabel: "下班",
  nextDayHint: "次日",
  reasonFieldLabel: "原因（必填）",
  beforeDuration: "改前時長",
  afterDuration: "改後時長",
  amountBefore: "金額 改前",
  amountAfter: "金額 改後",
  crSubmitHint: "提交後等候管理員處理，處理前可以撤回。",

  reimbursementsLede: "只有你自己能看到。",
  newReimbursement: "提交報銷",
  newReimbursementLede: "提交後不能自行修改；如需更改請發送修改申請。",
  reimbursementLocked: "提交後不能自行修改。如需修改，請發送修改申請等候管理員處理。",
  statusLegend: "每行左邊標籤為管理員對此筆報銷的決定，右邊標籤為你修改申請的進度，兩者分開顯示。",
  reimbursementApproved: "已通過",
  addReceipt: "新增圖片或 PDF",
  remove: "移除",
  receiptAttached: "已附憑證",
  noReceipt: "沒有憑證",
  fileTooLarge: "檔案超過 50 MB，請換一個較小的。",
  unsupportedFileType: "只支援 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 或 PDF。",
  uploading: "正在上傳…",
  amountInvalid: "金額須大於 0，最多兩位小數。",
  dateRequired: "請選擇日期。",
  descriptionRequired: "請填寫說明。",
  noReimbursements: "還沒有報銷。",
  fieldInvalid: "這一項的格式不正確，請檢查。",
  category: "類別",
  categoryPick: "選一個類別",
  categoryRequired: "請選擇類別。",
  dateLabel: "日期",
  amountLabel: "金額",
  descriptionLabel: "說明",
  receiptLabel: "憑證",
  receiptHint: "JPG、PNG、WebP、HEIC、AVIF、GIF、BMP 或 PDF，不超過 50 MB。",
  receiptPhotoRequiredLabel: "圖片憑證（必填）",
  addPhotoReceipt: "上傳圖片憑證",
  receiptPhotoHint: "僅支援 JPG、PNG、WebP、HEIC、AVIF、GIF 或 BMP 圖片，不超過 50 MB。",
  chargingFuelPhotoRequired: "充電及入油報銷必須上傳至少 1 份圖片或 PDF 憑證。",
  positionReimbursementNotAllowed: "目前職位未開啟充電及入油報銷權限。",
  positionNameTaken: "已有同名職位，請換一個名稱。",
  positionArchivedError: "此職位已歸檔，無法指派。",
  reimbursementDefaultTitle: "報銷",
  idempotencyRequired: "未能儲存，請再試一次。",
  idempotencyReuse: "未能儲存，請重新整理後再試。",

  backToClock: "打卡",
  myRecords: "我的紀錄",
  myRecordsSub: "檢視及修改自己的工時",
  myReimbursements: "我的報銷",
  myReimbursementsSub: "提交及檢視自己的報銷",
  adminRecordsLede: "點選任意紀錄即可直接修改。",
  adminReimbursementLocked: "提交後不能自行修改，須由其他管理員處理。",
  adminSelfReimbursementNotice: "不能批核自己的報銷，須由其他管理員處理。",
  selfVoidOpen: "撤銷這次打卡",
  selfVoidOpenTitle: "撤銷這次打卡？",
  selfVoidAction: "撤銷打卡",
  selfVoidDone: "已撤銷剛才的打卡。",
  selfVoidClosedTitle: "撤銷這條紀錄？",
  voidWindowExpired: "已超過 15 分鐘，不能直接撤銷。請點「申請修改」提交作廢申請。",
  versionConflict: "此紀錄剛被改動，已重新整理。",

  manualEntryBtn: "補記一段工時",
  customTimeBtn: "自選時間",
  manualSheetTitle: "補記工時",
  customClockTitle: "自選時間打卡",
  modeCustomClockIn: "自選時間上班",
  modeCustomClockOut: "自選時間下班",
  modeManualRange: "補記一段工時",
  entryModeLabel: "錄入方式",
  startDate: "開始日期",
  startTime: "開始時間",
  endDate: "結束日期",
  endTime: "結束時間",
  estimatedDuration: "預計時長（可跨日，單段最長 24 小時）",
  manualRuleHint: "可補記近 30 日內的工時，不可選未來時間，不可與現有紀錄重疊。",
  photoProofTitle: "照片憑證（可選，最多 3 張）",
  addPhoto: "新增照片",
  photoHint: "支援拍照或由相簿選擇 JPG、PNG、WebP、HEIC、AVIF、GIF、BMP（單張不超過 50 MB），不阻礙直接打卡。",
  photoUploading: "上傳中…",
  photoTooMany: "單條紀錄最多上傳 3 張照片。",
  photoBadType: "僅支援 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF 或 BMP 格式照片。",
  photoTooLarge: "照片超過 50 MB 上限，請壓縮或更換後重試。",
  photoUploadFailed: "照片上傳失敗，可重試或移除後先提交打卡。",
  photoUploadNetwork: "照片上傳逾時或網絡異常，請檢查網絡後重試，或移除後先提交打卡。",
  saveRecord: "儲存紀錄",
  recordSaved: "已儲存工時紀錄。",
  manualSourceMeta: "自選時間錄入",
  photoSectionTitle: "照片憑證",
  photoPrivacyHint: "僅本人及管理員可見；預設不會在對外展示頁顯示。",
  noteSectionTitle: "備註",
  futureTime: "不能選擇未來時間，請調整至目前時間之前。",
  endBeforeStartV112: "下班時間必須晚於上班時間。",
  entryTooLong: "單段工時不能超過 24 小時，請拆分紀錄。",
  beforeLookback: "僅支援補記近 30 日內的工時，更早紀錄請聯絡管理員修改。",
  entryOverlap: "該時段與現有工時紀錄重疊，請檢查起止時間。",

  currentProject: "目前項目",
  autoSelectedProject: "已自動選取上次使用的項目",
  switchProject: "切換項目",
  noAssignedProjects: "暫無已指派項目，請聯絡管理員指派。",
  projectArchivedError: "此項目已歸檔，請重新選擇項目。",
  projectNameTaken: "已有同名項目，請換一個名稱。",
  cannotDeleteSelf: "不能刪除自己的帳戶。",
  userDeleted: "此帳戶已刪除。",
  codeNotDeletable: "可用的碼須先撤銷，已用的碼保留，不能刪除。",
  projectNameInvalid: "請填寫項目名稱，最多 80 個字元。",
  allProjects: "全部項目",
  noProjectRecord: "無項目紀錄",
  workType: "工時類型",
  workTypeRegular: "正常",
  workTypeOvertime: "加班",
  overtimeTag: "加班",
  recordsProjectHint: "不篩選項目時，顯示自己的全部歷史紀錄，包括沒有項目的紀錄。",
  dateFilterLabel: "日期",
  projectFilterLabel: "項目",
  projectRowLabel: "項目",
  projectLockedHint: "下班打卡沿用上班項目",

  pwaClose: "關閉",
  pwaInstallApp: "安裝應用",
  pwaAddHome: "加至主畫面",
  pwaBannerTitle: "將 MKPM 帳本加至桌面",
  pwaBannerSub: "像原生應用一樣快速打卡，不佔儲存空間。",
  pwaDismiss: "暫不",
  pwaNativeTitle: "下載獨立 App",
  pwaNativeSub: "獲得更流暢的打卡體驗。",
  pwaDownloadApp: "下載安裝包",
  pwaUseWeb: "改為網頁加至桌面",
  pwaWebkitTitle: "加至主畫面",
  pwaWebkitStep1: "點選瀏覽器底部的「分享」按鈕。",
  pwaWebkitStep2: "向下滑動，選擇「加入主畫面」，再點「加入」。",
  pwaMenuTitle: "加至主畫面",
  pwaMenuBody: "打開瀏覽器右上角選單，選擇「安裝應用」或「加入主畫面」即可。",
  pwaGotIt: "知道了",
};

const EN_GB: AppCopy = {
  brand: "MKPM Timesheet",
  brandSub: "Team",
  mainNavLabel: "Main navigation",
  navToday: "Today",
  navClock: "Clock",
  navRecords: "Records",
  navExpenses: "Expenses",
  navMembers: "Members",
  navApprovals: "Approvals",
  accountTitle: "Your account",

  generic: "Something went wrong. Please try again shortly.",
  notFound: "This item could not be found, or you do not have permission to view it.",
  loading: "Loading…",
  retry: "Try again",

  notClockedYet: "Not clocked in yet.",
  systemTime: "Time is recorded by the system to the minute.",
  clockIn: "Clock in",
  clockOut: "Clock out",
  clockAgain: "Clock in again",
  tooShort: "Under 1 minute; nothing was recorded.",
  alreadyClockedIn: "You are already clocked in.",
  notClockedIn: "You are not currently clocked in.",
  underAMinute: "Under 1 minute",
  notePlaceholder: "e.g. Site inspection",
  noteOptionalLabel: "Note (optional)",
  hintIdle: "Entries lock once submitted. To edit one, submit a change request in Records.",
  hintRunning: "Clocking out locks this shift. Submit a change request if you need to adjust it later.",
  adminSelfTitle: "Admins can edit their own entries directly.",
  adminSelfBody: "No change request needed. Every edit is recorded in the audit log.",
  noSegmentsToday: "No entries yet today.",
  todaySegments: "Today's shifts",
  thisWeekHeading: "This week",
  thisWeekLogged: "Logged this week",
  runningTag: "In progress",
  currentTimeAria: "Current time",
  clockedOutTodayBold: "Clocked out for now.",
  mySectionAria: "Personal",

  recordsLede: "Your own entries only. Select one to view details or request a change.",
  filterLabel: "Filter",
  filterAll: "All",
  submitted: "Submitted",
  crPendingTag: "Change pending",
  approvedTag: "Approved",
  rejectedTag: "Declined",
  inReview: "In review",
  requestChange: "Request change",
  requestAgain: "Request again",
  withdraw: "Withdraw request",
  submitRequest: "Submit request",
  cancel: "Cancel",
  crWaitRecord: "Waiting for an admin. You can withdraw before review and the entry stays unchanged.",
  crWaitReimbursement: "Waiting for an admin. You can withdraw before review and this claim stays unchanged.",
  recordLocked: "Locked after submission. If something is wrong, send a change request to an admin.",
  rejectedTitle: "An admin declined this request",
  lastRejected: "Last change request declined",
  myChangeRequest: "My change request",
  endBeforeStart: "Clock-out time must be after clock-in time.",
  notInFuture: "Cannot be in the future.",
  crNotPending: "This request has already been handled. Please refresh.",
  viewConflict: "View conflicting entry",
  splitTitle: "Split by day",
  openRecord: "This shift is still in progress. Clock out before requesting a change.",
  reasonRequired: "Please give a reason.",
  noChange: "Nothing changed. Adjust the times before submitting.",
  noRecords: "No records yet.",
  startLabel: "Clock in",
  endLabel: "Clock out",
  nextDayHint: "Next day",
  reasonFieldLabel: "Reason (required)",
  beforeDuration: "Before",
  afterDuration: "After",
  amountBefore: "Amount before",
  amountAfter: "Amount after",
  crSubmitHint: "Waiting for admin review after submission; you can withdraw beforehand.",

  reimbursementsLede: "Visible only to you.",
  newReimbursement: "Submit expense",
  newReimbursementLede: "Locked once submitted; send a change request if you need to edit it.",
  reimbursementLocked: "Locked once submitted. Send a change request for an admin to review.",
  statusLegend: "The left tag shows the admin's decision on this expense; the right tag tracks your change request.",
  reimbursementApproved: "Approved",
  addReceipt: "Add image or PDF",
  remove: "Remove",
  receiptAttached: "Receipt attached",
  noReceipt: "No receipt",
  fileTooLarge: "File exceeds 50 MB. Please choose a smaller one.",
  unsupportedFileType: "Only JPG, PNG, WebP, HEIC, HEIF, AVIF, GIF, BMP or PDF files are supported.",
  uploading: "Uploading…",
  amountInvalid: "Enter an amount greater than 0 with up to two decimal places.",
  dateRequired: "Please select a date.",
  descriptionRequired: "Please add a description.",
  noReimbursements: "No expenses yet.",
  fieldInvalid: "Please check the format of this field.",
  category: "Category",
  categoryPick: "Choose a category",
  categoryRequired: "Please choose a category.",
  dateLabel: "Date",
  amountLabel: "Amount",
  descriptionLabel: "Description",
  receiptLabel: "Receipt",
  receiptHint: "JPG, PNG, WebP, HEIC, AVIF, GIF, BMP or PDF, up to 50 MB.",
  receiptPhotoRequiredLabel: "Photo receipt (required)",
  addPhotoReceipt: "Add photo receipt",
  receiptPhotoHint: "JPG, PNG, WebP, HEIC, AVIF, GIF or BMP images only, up to 50 MB.",
  chargingFuelPhotoRequired: "At least one image or PDF receipt is required for charging and fuel expenses.",
  positionReimbursementNotAllowed: "Your current position does not include charging or fuel expenses.",
  positionNameTaken: "A position with this name already exists.",
  positionArchivedError: "This position is archived and cannot be assigned.",
  reimbursementDefaultTitle: "Expense",
  idempotencyRequired: "Could not save. Please try again.",
  idempotencyReuse: "Could not save. Please refresh and try again.",

  backToClock: "Clock",
  myRecords: "My records",
  myRecordsSub: "View and edit your own hours",
  myReimbursements: "My expenses",
  myReimbursementsSub: "Submit and view your expenses",
  adminRecordsLede: "Select any entry to edit it directly.",
  adminReimbursementLocked: "Locked after submission; another admin must handle changes.",
  adminSelfReimbursementNotice: "You cannot approve your own expense; another admin must review it.",
  selfVoidOpen: "Undo this clock-in",
  selfVoidOpenTitle: "Undo this clock-in?",
  selfVoidAction: "Undo clock-in",
  selfVoidDone: "Clock-in undone.",
  selfVoidClosedTitle: "Undo this entry?",
  voidWindowExpired: "More than 15 minutes have passed. Use Request change to void this entry.",
  versionConflict: "This entry was just updated and has been refreshed.",

  manualEntryBtn: "Add past hours",
  customTimeBtn: "Custom time",
  manualSheetTitle: "Add past hours",
  customClockTitle: "Custom time clock",
  modeCustomClockIn: "Custom clock in",
  modeCustomClockOut: "Custom clock out",
  modeManualRange: "Add past hours",
  entryModeLabel: "Entry mode",
  startDate: "Start date",
  startTime: "Start time",
  endDate: "End date",
  endTime: "End time",
  estimatedDuration: "Duration (overnight allowed, max 24h)",
  manualRuleHint: "Log hours within the past 30 days. Future times and overlapping shifts are not allowed.",
  photoProofTitle: "Photo proofs (optional, up to 3)",
  addPhoto: "Add photo",
  photoHint: "Take or choose JPG, PNG, WebP, HEIC, AVIF, GIF or BMP photos (up to 50 MB each) without blocking clock-in.",
  photoUploading: "Uploading…",
  photoTooMany: "Up to 3 photos per entry.",
  photoBadType: "Only JPG, PNG, WebP, HEIC, HEIF, AVIF, GIF or BMP photos are supported.",
  photoTooLarge: "Photo exceeds 50 MB. Please compress or choose another.",
  photoUploadFailed: "Photo upload failed. Retry or remove it before submitting.",
  photoUploadNetwork: "Photo upload timed out or lost connection. Retry or remove it before submitting.",
  saveRecord: "Save entry",
  recordSaved: "MKPM Timesheet entry saved.",
  manualSourceMeta: "Custom time entry",
  photoSectionTitle: "Photo proofs",
  photoPrivacyHint: "Visible only to you and admins; hidden on share pages by default.",
  noteSectionTitle: "Note",
  futureTime: "Cannot select a future time. Adjust it to now or earlier.",
  endBeforeStartV112: "Clock-out time must be after clock-in time.",
  entryTooLong: "A single entry cannot exceed 24 hours. Please split it.",
  beforeLookback: "Only hours within the past 30 days can be added. Contact an admin for older dates.",
  entryOverlap: "This time overlaps an existing entry. Please check the start and end times.",

  currentProject: "Current project",
  autoSelectedProject: "Last used project selected automatically",
  switchProject: "Switch project",
  noAssignedProjects: "No projects assigned yet. Ask an admin to assign you.",
  projectArchivedError: "This project is archived. Please choose another project.",
  projectNameTaken: "A project with this name already exists.",
  cannotDeleteSelf: "You cannot delete your own account.",
  userDeleted: "This account has been deleted.",
  codeNotDeletable: "Revoke active codes first. Used codes are kept and cannot be deleted.",
  projectNameInvalid: "Enter a project name (up to 80 characters).",
  allProjects: "All projects",
  noProjectRecord: "No project",
  workType: "Work type",
  workTypeRegular: "Regular",
  workTypeOvertime: "Overtime",
  overtimeTag: "Overtime",
  recordsProjectHint: "When no project filter is set, all your entries are shown including those without a project.",
  dateFilterLabel: "Date",
  projectFilterLabel: "Project",
  projectRowLabel: "Project",
  projectLockedHint: "Clock-out uses your clock-in project",

  pwaClose: "Close",
  pwaInstallApp: "Install app",
  pwaAddHome: "Add to Home Screen",
  pwaBannerTitle: "Install MKPM Timesheet",
  pwaBannerSub: "Quick access from your home screen with minimal storage.",
  pwaDismiss: "Not now",
  pwaNativeTitle: "Download native app",
  pwaNativeSub: "Faster clock-in experience.",
  pwaDownloadApp: "Download installer",
  pwaUseWeb: "Add web app to home screen instead",
  pwaWebkitTitle: "Add to Home Screen",
  pwaWebkitStep1: "Tap the Share button in your browser toolbar.",
  pwaWebkitStep2: "Scroll down, tap Add to Home Screen, then tap Add.",
  pwaMenuTitle: "Add to Home Screen",
  pwaMenuBody: "Open your browser menu and choose Install app or Add to Home Screen.",
  pwaGotIt: "Got it",
};

const HI: AppCopy = {
  brand: "MKPM कार्य समय बही",
  brandSub: "टीम",
  mainNavLabel: "मुख्य नेविगेशन",
  navToday: "आज",
  navClock: "हाज़िरी",
  navRecords: "रिकॉर्ड",
  navExpenses: "ख़र्च दावे",
  navMembers: "सदस्य",
  navApprovals: "मंज़ूरी",
  accountTitle: "आपका खाता",

  generic: "कुछ गड़बड़ हो गई, कृपया थोड़ी देर बाद फिर कोशिश करें।",
  notFound: "यह सामग्री नहीं मिली, संभवतः हटा दी गई है या आपको देखने की अनुमति नहीं है।",
  loading: "लोड हो रहा है…",
  retry: "फिर कोशिश करें",

  notClockedYet: "अभी शिफ़्ट शुरू नहीं हुई है।",
  systemTime: "समय सिस्टम द्वारा मिनट तक दर्ज किया जाता है।",
  clockIn: "शिफ़्ट शुरू करें",
  clockOut: "शिफ़्ट समाप्त करें",
  clockAgain: "नई शिफ़्ट शुरू करें",
  tooShort: "1 मिनट से कम समय था, रिकॉर्ड दर्ज नहीं हुआ।",
  alreadyClockedIn: "आपकी शिफ़्ट पहले से जारी है।",
  notClockedIn: "अभी कोई जारी शिफ़्ट नहीं है।",
  underAMinute: "1 मिनट से कम",
  notePlaceholder: "जैसे: साइट निरीक्षण",
  noteOptionalLabel: "टिप्पणी (वैकल्पिक)",
  hintIdle: "जमा होने के बाद स्वयं नहीं बदल सकते। बदलाव के लिए रिकॉर्ड से अनुरोध भेजें।",
  hintRunning: "शिफ़्ट समाप्त करने पर यह रिकॉर्ड जमा हो जाएगा और स्वयं बदला नहीं जा सकेगा।",
  adminSelfTitle: "एडमिन अपना रिकॉर्ड सीधे बदल सकते हैं।",
  adminSelfBody: "बदलाव अनुरोध की ज़रूरत नहीं है। हर बदलाव ऑडिट लॉग में दर्ज होता है।",
  noSegmentsToday: "आज अभी कोई रिकॉर्ड नहीं है।",
  todaySegments: "आज की शिफ़्ट",
  thisWeekHeading: "इस हफ़्ते",
  thisWeekLogged: "इस हफ़्ते दर्ज",
  runningTag: "जारी",
  currentTimeAria: "वर्तमान समय",
  clockedOutTodayBold: "आज की शिफ़्ट समाप्त हुई।",
  mySectionAria: "मेरा",

  recordsLede: "केवल आपके अपने रिकॉर्ड दिखते हैं। विवरण देखने या बदलाव के लिए किसी एक पर टैप करें।",
  filterLabel: "फ़िल्टर",
  filterAll: "सभी",
  submitted: "जमा",
  crPendingTag: "बदलाव बाक़ी",
  approvedTag: "स्वीकृत",
  rejectedTag: "अस्वीकृत",
  inReview: "समीक्षा में",
  requestChange: "बदलाव का अनुरोध",
  requestAgain: "फिर अनुरोध भेजें",
  withdraw: "अनुरोध वापस लें",
  submitRequest: "अनुरोध भेजें",
  cancel: "रद्द करें",
  crWaitRecord: "एडमिन के निर्णय की प्रतीक्षा है। उससे पहले वापस लेने पर रिकॉर्ड वैसा ही रहेगा।",
  crWaitReimbursement: "एडमिन के निर्णय की प्रतीक्षा है। उससे पहले वापस लेने पर ख़र्च दावा वैसा ही रहेगा।",
  recordLocked: "जमा होने के बाद स्वयं बदलाव नहीं हो सकता। ग़लती होने पर बदलाव का अनुरोध भेजें।",
  rejectedTitle: "एडमिन ने यह अनुरोध अस्वीकार किया",
  lastRejected: "पिछला बदलाव अनुरोध अस्वीकृत हुआ",
  myChangeRequest: "मेरा बदलाव अनुरोध",
  endBeforeStart: "शिफ़्ट समाप्त होने का समय शुरू होने के बाद होना चाहिए।",
  notInFuture: "भविष्य का समय नहीं चुना जा सकता।",
  crNotPending: "यह अनुरोध पहले ही निपटाया जा चुका है, कृपया रीफ़्रेश करें।",
  viewConflict: "टकराव वाला रिकॉर्ड देखें",
  splitTitle: "दिन के अनुसार विभाजन",
  openRecord: "यह शिफ़्ट अभी जारी है। बदलाव का अनुरोध भेजने से पहले शिफ़्ट समाप्त करें।",
  reasonRequired: "कृपया कारण लिखें।",
  noChange: "कोई बदलाव नहीं किया गया। पहले समय बदलें फिर जमा करें।",
  noRecords: "अभी कोई रिकॉर्ड नहीं है।",
  startLabel: "शुरू",
  endLabel: "समाप्त",
  nextDayHint: "अगला दिन",
  reasonFieldLabel: "कारण (आवश्यक)",
  beforeDuration: "पहले की अवधि",
  afterDuration: "बाद की अवधि",
  amountBefore: "राशि पहले",
  amountAfter: "राशि बाद",
  crSubmitHint: "जमा करने के बाद एडमिन समीक्षा करेंगे; उससे पहले वापस ले सकते हैं।",

  reimbursementsLede: "केवल आपको दिखाई देता है।",
  newReimbursement: "ख़र्च दावा भेजें",
  newReimbursementLede: "जमा होने के बाद स्वयं नहीं बदल सकते; बदलाव के लिए अनुरोध भेजें।",
  reimbursementLocked: "जमा होने के बाद स्वयं बदलाव नहीं हो सकता। बदलाव का अनुरोध भेजें।",
  statusLegend: "बाईं ओर का टैग एडमिन का निर्णय दिखाता है और दाईं ओर का टैग आपके बदलाव अनुरोध की स्थिति।",
  reimbursementApproved: "स्वीकृत",
  addReceipt: "तस्वीर या PDF जोड़ें",
  remove: "हटाएँ",
  receiptAttached: "रसीद संलग्न है",
  noReceipt: "कोई रसीद नहीं",
  fileTooLarge: "फ़ाइल 50 MB से बड़ी है, कृपया छोटी फ़ाइल चुनें।",
  unsupportedFileType: "केवल JPG, PNG, WebP, HEIC, HEIF, AVIF, GIF, BMP या PDF समर्थित हैं।",
  uploading: "अपलोड हो रहा है…",
  amountInvalid: "राशि 0 से अधिक और अधिकतम दो दशमलव स्थान तक होनी चाहिए।",
  dateRequired: "कृपया तारीख चुनें।",
  descriptionRequired: "कृपया विवरण लिखें।",
  noReimbursements: "अभी कोई ख़र्च दावा नहीं है।",
  fieldInvalid: "इस फ़ील्ड का फ़ॉर्मेट सही नहीं है, कृपया जाँचें।",
  category: "श्रेणी",
  categoryPick: "एक श्रेणी चुनें",
  categoryRequired: "कृपया श्रेणी चुनें।",
  dateLabel: "तारीख",
  amountLabel: "राशि",
  descriptionLabel: "विवरण",
  receiptLabel: "रसीद",
  receiptHint: "JPG, PNG, WebP, HEIC, AVIF, GIF, BMP या PDF, अधिकतम 50 MB।",
  receiptPhotoRequiredLabel: "फ़ोटो रसीद (अनिवार्य)",
  addPhotoReceipt: "फ़ोटो रसीद जोड़ें",
  receiptPhotoHint: "केवल JPG, PNG, WebP, HEIC, AVIF, GIF या BMP फ़ोटो, अधिकतम 50 MB।",
  chargingFuelPhotoRequired: "चार्जिंग और ईंधन खर्च के लिए कम से कम 1 इमेज या PDF रसीद अपलोड करना अनिवार्य है।",
  positionReimbursementNotAllowed: "आपके वर्तमान पद के लिए चार्जिंग और ईंधन ख़र्च की अनुमति नहीं है।",
  positionNameTaken: "इस नाम का पद पहले से मौजूद है।",
  positionArchivedError: "यह पद संग्रहीत है और सौंपा नहीं जा सकता।",
  reimbursementDefaultTitle: "ख़र्च दावा",
  idempotencyRequired: "सहेजा नहीं जा सका, कृपया फिर कोशिश करें।",
  idempotencyReuse: "सहेजा नहीं जा सका, कृपया रीफ़्रेश करके फिर कोशिश करें।",

  backToClock: "हाज़िरी",
  myRecords: "मेरे रिकॉर्ड",
  myRecordsSub: "अपना कार्य समय देखें और बदलें",
  myReimbursements: "मेरे ख़र्च दावे",
  myReimbursementsSub: "अपने ख़र्च दावे भेजें और देखें",
  adminRecordsLede: "सीधे बदलने के लिए किसी भी रिकॉर्ड पर टैप करें।",
  adminReimbursementLocked: "जमा होने के बाद स्वयं नहीं बदल सकते, दूसरे एडमिन द्वारा निपटाया जाएगा।",
  adminSelfReimbursementNotice: "आप अपना ख़र्च दावा स्वयं स्वीकृत नहीं कर सकते, दूसरे एडमिन समीक्षा करेंगे।",
  selfVoidOpen: "यह हाज़िरी पूर्ववत करें",
  selfVoidOpenTitle: "यह हाज़िरी पूर्ववत करें?",
  selfVoidAction: "हाज़िरी पूर्ववत करें",
  selfVoidDone: "अभी की हाज़िरी पूर्ववत कर दी गई।",
  selfVoidClosedTitle: "यह रिकॉर्ड पूर्ववत करें?",
  voidWindowExpired: "15 मिनट बीत चुके हैं। रद्द करने के लिए बदलाव का अनुरोध भेजें।",
  versionConflict: "यह रिकॉर्ड अभी बदला गया था, ताज़ा डेटा लोड कर दिया गया है।",

  manualEntryBtn: "पिछले घंटे जोड़ें",
  customTimeBtn: "समय चुनें",
  manualSheetTitle: "पिछले घंटे जोड़ें",
  customClockTitle: "चुने हुए समय से हाज़िरी",
  modeCustomClockIn: "चुने समय से शुरू",
  modeCustomClockOut: "चुने समय पर समाप्त",
  modeManualRange: "पिछले घंटे जोड़ें",
  entryModeLabel: "प्रविष्टि का तरीका",
  startDate: "शुरुआती तारीख",
  startTime: "शुरुआती समय",
  endDate: "अंतिम तारीख",
  endTime: "अंतिम समय",
  estimatedDuration: "अनुमानित अवधि (अगले दिन तक संभव, अधिकतम 24 घंटे)",
  manualRuleHint: "पिछले 30 दिनों का समय जोड़ सकते हैं। भविष्य का समय या ओवरलैप की अनुमति नहीं है।",
  photoProofTitle: "फ़ोटो प्रमाण (वैकल्पिक, अधिकतम 3)",
  addPhoto: "फ़ोटो जोड़ें",
  photoHint: "JPG, PNG, WebP, HEIC, AVIF, GIF या BMP फ़ोटो (अधिकतम 50 MB) लें या चुनें; इससे हाज़िरी नहीं रुकती।",
  photoUploading: "अपलोड हो रहा है…",
  photoTooMany: "प्रति रिकॉर्ड अधिकतम 3 फ़ोटो अपलोड की जा सकती हैं।",
  photoBadType: "केवल JPG, PNG, WebP, HEIC, HEIF, AVIF, GIF या BMP फ़ोटो समर्थित हैं।",
  photoTooLarge: "फ़ोटो 50 MB से बड़ी है, कृपया छोटी फ़ोटो चुनें।",
  photoUploadFailed: "फ़ोटो अपलोड विफल रहा। फिर कोशिश करें या हटाकर आगे बढ़ें।",
  photoUploadNetwork: "फ़ोटो अपलोड नेटवर्क या समय सीमा के कारण विफल रहा। फिर कोशिश करें या हटाकर आगे बढ़ें।",
  saveRecord: "रिकॉर्ड सहेजें",
  recordSaved: "कार्य समय रिकॉर्ड सहेजा गया।",
  manualSourceMeta: "चुने समय से दर्ज",
  photoSectionTitle: "फ़ोटो प्रमाण",
  photoPrivacyHint: "केवल आपको और एडमिन को दिखेगा; साझा पृष्ठ पर डिफ़ॉल्ट रूप से छिपा रहता है।",
  noteSectionTitle: "टिप्पणी",
  futureTime: "भविष्य का समय नहीं चुना जा सकता, कृपया वर्तमान समय से पहले का समय चुनें।",
  endBeforeStartV112: "शिफ़्ट समाप्त समय शुरू होने के बाद होना चाहिए।",
  entryTooLong: "एक शिफ़्ट 24 घंटे से अधिक नहीं हो सकती, कृपया अलग-अलग दर्ज करें।",
  beforeLookback: "केवल पिछले 30 दिनों का समय जोड़ा जा सकता है। पुराने रिकॉर्ड के लिए एडमिन से संपर्क करें।",
  entryOverlap: "यह समय पहले से दर्ज रिकॉर्ड से टकरा रहा है, कृपया समय जाँचें।",

  currentProject: "वर्तमान प्रोजेक्ट",
  autoSelectedProject: "पिछला उपयोग किया गया प्रोजेक्ट अपने आप चुना गया",
  switchProject: "प्रोजेक्ट बदलें",
  noAssignedProjects: "अभी कोई प्रोजेक्ट सौंपा नहीं गया है, कृपया एडमिन से संपर्क करें।",
  projectArchivedError: "यह प्रोजेक्ट संग्रहीत है, कृपया दूसरा प्रोजेक्ट चुनें।",
  projectNameTaken: "इस नाम का प्रोजेक्ट पहले से मौजूद है।",
  cannotDeleteSelf: "आप अपना खाता नहीं हटा सकते।",
  userDeleted: "यह खाता हटाया जा चुका है।",
  codeNotDeletable: "सक्रिय कोड पहले रद्द करें। उपयोग किए गए कोड रखे जाते हैं और हटाए नहीं जा सकते।",
  projectNameInvalid: "कृपया प्रोजेक्ट का नाम लिखें (अधिकतम 80 अक्षर)।",
  allProjects: "सभी प्रोजेक्ट",
  noProjectRecord: "बिना प्रोजेक्ट रिकॉर्ड",
  workType: "कार्य प्रकार",
  workTypeRegular: "सामान्य",
  workTypeOvertime: "ओवरटाइम",
  overtimeTag: "ओवरटाइम",
  recordsProjectHint: "प्रोजेक्ट फ़िल्टर न चुनने पर बिना प्रोजेक्ट वाले रिकॉर्ड सहित सभी रिकॉर्ड दिखते हैं।",
  dateFilterLabel: "तारीख",
  projectFilterLabel: "प्रोजेक्ट",
  projectRowLabel: "प्रोजेक्ट",
  projectLockedHint: "शिफ़्ट समाप्ति पर शुरुआती प्रोजेक्ट ही रहेगा",

  pwaClose: "बंद करें",
  pwaInstallApp: "ऐप इंस्टॉल करें",
  pwaAddHome: "होम स्क्रीन पर जोड़ें",
  pwaBannerTitle: "होम स्क्रीन पर जोड़ें",
  pwaBannerSub: "कम स्टोरेज में तेज़ हाज़िरी अनुभव।",
  pwaDismiss: "अभी नहीं",
  pwaNativeTitle: "अलग ऐप डाउनलोड करें",
  pwaNativeSub: "बेहतर और तेज़ हाज़िरी अनुभव के लिए।",
  pwaDownloadApp: "ऐप डाउनलोड करें",
  pwaUseWeb: "वेब ऐप को होम स्क्रीन पर जोड़ें",
  pwaWebkitTitle: "होम स्क्रीन पर जोड़ें",
  pwaWebkitStep1: "ब्राउज़र के नीचे दिए Share बटन पर टैप करें।",
  pwaWebkitStep2: "नीचे स्क्रॉल करके Add to Home Screen चुनें और Add दबाएँ।",
  pwaMenuTitle: "होम स्क्रीन पर जोड़ें",
  pwaMenuBody: "ब्राउज़र मेनू खोलें और Install app या Add to Home Screen चुनें।",
  pwaGotIt: "समझ गया",
};

const UR: AppCopy = {
  brand: "MKPM ٹائم شیٹ",
  brandSub: "ٹیم",
  mainNavLabel: "مرکزی نیویگیشن",
  navToday: "آج",
  navClock: "حاضری",
  navRecords: "ریکارڈز",
  navExpenses: "اخراجات",
  navMembers: "ارکان",
  navApprovals: "منظوریاں",
  accountTitle: "آپ کا اکاؤنٹ",

  generic: "کچھ غلط ہو گیا۔ کچھ دیر بعد دوبارہ کوشش کریں۔",
  notFound: "یہ اندراج نہیں ملا یا آپ کو اسے دیکھنے کی اجازت نہیں ہے۔",
  loading: "لوڈ ہو رہا ہے…",
  retry: "دوبارہ کوشش کریں",

  notClockedYet: "ابھی حاضری شروع نہیں ہوئی۔",
  systemTime: "وقت سسٹم کے ذریعے منٹ کے مطابق درج ہوتا ہے۔",
  clockIn: "حاضری شروع",
  clockOut: "حاضری ختم",
  clockAgain: "دوبارہ حاضری شروع",
  tooShort: "1 منٹ سے کم؛ کوئی ریکارڈ محفوظ نہیں ہوا۔",
  alreadyClockedIn: "آپ پہلے ہی حاضری لگا چکے ہیں۔",
  notClockedIn: "آپ فی الحال حاضری پر نہیں ہیں۔",
  underAMinute: "1 منٹ سے کم",
  notePlaceholder: "مثلاً سائٹ معائنہ",
  noteOptionalLabel: "نوٹ (اختیاری)",
  hintIdle: "جمع ہونے کے بعد اندراج لاک ہو جاتا ہے۔ تبدیلی کے لیے ریکارڈز میں درخواست بھیجیں۔",
  hintRunning: "حاضری ختم کرنے پر یہ شفٹ لاک ہو جائے گی۔ بعد میں تبدیلی کے لیے درخواست جمع کرائیں۔",
  adminSelfTitle: "ایڈمن اپنے اندراجات براہِ راست تبدیل کر سکتے ہیں۔",
  adminSelfBody: "تبدیلی کی درخواست کی ضرورت نہیں۔ ہر ترمیم آڈٹ لاگ میں درج ہوتی ہے۔",
  noSegmentsToday: "آج ابھی تک کوئی اندراج نہیں ہے۔",
  todaySegments: "آج کی شفٹیں",
  thisWeekHeading: "اس ہفتے",
  thisWeekLogged: "اس ہفتے درج اوقات",
  runningTag: "جاری ہے",
  currentTimeAria: "موجودہ وقت",
  clockedOutTodayBold: "فی الحال حاضری ختم ہے۔",
  mySectionAria: "ذاتی",

  recordsLede: "صرف آپ کے اپنے اندراجات۔ تفصیل دیکھنے یا تبدیلی کی درخواست کے لیے کسی پر کلک کریں۔",
  filterLabel: "فلٹر",
  filterAll: "سب",
  submitted: "جمع شدہ",
  crPendingTag: "تبدیلی زیرِ التوا",
  approvedTag: "منظور شدہ",
  rejectedTag: "مسترد",
  inReview: "جائزہ جاری",
  requestChange: "تبدیلی کی درخواست",
  requestAgain: "دوبارہ درخواست دیں",
  withdraw: "درخواست واپس لیں",
  submitRequest: "درخواست جمع کرائیں",
  cancel: "منسوخ",
  crWaitRecord: "ایڈمن کے جائزے کا انتظار ہے۔ جائزے سے پہلے آپ درخواست واپس لے سکتے ہیں اور اندراج بدستور رہے گا۔",
  crWaitReimbursement: "ایڈمن کے جائزے کا انتظار ہے۔ جائزے سے پہلے آپ درخواست واپس لے سکتے ہیں اور یہ دعویٰ بدستور رہے گا۔",
  recordLocked: "جمع ہونے کے بعد لاک ہے۔ اگر کچھ غلط ہو تو ایڈمن کو تبدیلی کی درخواست بھیجیں۔",
  rejectedTitle: "ایڈمن نے یہ درخواست مسترد کر دی",
  lastRejected: "آخری تبدیلی کی درخواست مسترد ہوئی",
  myChangeRequest: "میری تبدیلی کی درخواست",
  endBeforeStart: "رخصت کا وقت آمد کے وقت کے بعد ہونا چاہیے۔",
  notInFuture: "آئندہ کا وقت منتخب نہیں کیا جا سکتا۔",
  crNotPending: "اس درخواست پر پہلے ہی کارروائی ہو چکی ہے۔ براہِ کرم صفحہ تازہ کریں۔",
  viewConflict: "متصادم اندراج دیکھیں",
  splitTitle: "دن کے مطابق تقسیم",
  openRecord: "یہ شفٹ ابھی جاری ہے۔ تبدیلی کی درخواست سے پہلے حاضری ختم کریں۔",
  reasonRequired: "براہِ کرم وجہ درج کریں۔",
  noChange: "کوئی تبدیلی نہیں کی گئی۔ جمع کرانے سے پہلے اوقات تبدیل کریں۔",
  noRecords: "ابھی تک کوئی ریکارڈ نہیں ہے۔",
  startLabel: "آمد",
  endLabel: "رخصت",
  nextDayHint: "اگلا دن",
  reasonFieldLabel: "وجہ (لازمی)",
  beforeDuration: "پہلے",
  afterDuration: "بعد میں",
  amountBefore: "پہلے رقم",
  amountAfter: "بعد میں رقم",
  crSubmitHint: "جمع کرانے کے بعد ایڈمن کے جائزے کا انتظار رہے گا؛ پہلے واپس لیا جا سکتا ہے۔",

  reimbursementsLede: "صرف آپ کو نظر آتا ہے۔",
  newReimbursement: "خرچ جمع کرائیں",
  newReimbursementLede: "جمع ہونے کے بعد لاک ہو جاتا ہے؛ تبدیلی کے لیے درخواست بھیجیں۔",
  reimbursementLocked: "جمع ہونے کے بعد لاک ہے۔ تبدیلی کے لیے ایڈمن کو درخواست بھیجیں۔",
  statusLegend: "پہلا لیبل اس خرچ پر ایڈمن کا فیصلہ دکھاتا ہے؛ دوسرا آپ کی تبدیلی کی درخواست کا حال دکھاتا ہے۔",
  reimbursementApproved: "منظور شدہ",
  addReceipt: "تصویر یا PDF شامل کریں",
  remove: "ہٹائیں",
  receiptAttached: "رسید منسلک ہے",
  noReceipt: "کوئی رسید نہیں",
  fileTooLarge: "فائل 50 MB سے بڑی ہے۔ براہِ کرم چھوٹی فائل منتخب کریں۔",
  unsupportedFileType: "صرف JPG، PNG، WebP، HEIC، HEIF، AVIF، GIF، BMP یا PDF فائلیں سپورٹ ہیں۔",
  uploading: "اپ لوڈ ہو رہا ہے…",
  amountInvalid: "0 سے بڑی رقم درج کریں، زیادہ سے زیادہ دو اعشاریہ ہندسوں کے ساتھ۔",
  dateRequired: "براہِ کرم تاریخ منتخب کریں۔",
  descriptionRequired: "براہِ کرم تفصیل درج کریں۔",
  noReimbursements: "ابھی تک کوئی خرچ درج نہیں ہے۔",
  fieldInvalid: "براہِ کرم اس خانے کا فارمیٹ چیک کریں۔",
  category: "زمرہ",
  categoryPick: "زمرہ منتخب کریں",
  categoryRequired: "براہِ کرم زمرہ منتخب کریں۔",
  dateLabel: "تاریخ",
  amountLabel: "رقم",
  descriptionLabel: "تفصیل",
  receiptLabel: "رسید",
  receiptHint: "JPG، PNG، WebP، HEIC، AVIF، GIF، BMP یا PDF، زیادہ سے زیادہ 50 MB۔",
  receiptPhotoRequiredLabel: "تصویر کی رسید (لازمی)",
  addPhotoReceipt: "تصویر کی رسید اپ لوڈ کریں",
  receiptPhotoHint: "صرف JPG، PNG، WebP، HEIC، AVIF، GIF یا BMP تصاویر، زیادہ سے زیادہ 50 MB۔",
  chargingFuelPhotoRequired: "چارجنگ اور ایندھن کے اخراجات کے لیے کم از کم 1 تصویر یا PDF رسید لازمی ہے۔",
  positionReimbursementNotAllowed: "آپ کے موجودہ عہدے میں چارجنگ اور ایندھن کے اخراجات کی اجازت نہیں ہے۔",
  positionNameTaken: "اس نام کا عہدہ پہلے سے موجود ہے۔",
  positionArchivedError: "یہ عہدہ محفوظ ہو چکا ہے اور مقرر نہیں کیا جا سکتا۔",
  reimbursementDefaultTitle: "خرچ",
  idempotencyRequired: "محفوظ نہ ہو سکا۔ دوبارہ کوشش کریں۔",
  idempotencyReuse: "محفوظ نہ ہو سکا۔ صفحہ تازہ کر کے دوبارہ کوشش کریں۔",

  backToClock: "حاضری",
  myRecords: "میرے ریکارڈز",
  myRecordsSub: "اپنے اوقات دیکھیں اور تبدیل کریں",
  myReimbursements: "میرے اخراجات",
  myReimbursementsSub: "اپنے اخراجات جمع کرائیں اور دیکھیں",
  adminRecordsLede: "براہِ راست تبدیلی کے لیے کوئی بھی اندراج منتخب کریں۔",
  adminReimbursementLocked: "جمع ہونے کے بعد لاک ہے؛ تبدیلی کسی دوسرے ایڈمن کو کرنی ہوگی۔",
  adminSelfReimbursementNotice: "آپ اپنا خرچ خود منظور نہیں کر سکتے؛ کسی دوسرے ایڈمن کو جائزہ لینا ہوگا۔",
  selfVoidOpen: "یہ حاضری واپس لیں",
  selfVoidOpenTitle: "یہ حاضری واپس لیں؟",
  selfVoidAction: "حاضری واپس لیں",
  selfVoidDone: "حاضری واپس لے لی گئی۔",
  selfVoidClosedTitle: "یہ اندراج واپس لیں؟",
  voidWindowExpired: "15 منٹ سے زیادہ گزر چکے ہیں۔ اس اندراج کو منسوخ کرنے کے لیے تبدیلی کی درخواست دیں۔",
  versionConflict: "یہ اندراج ابھی اپ ڈیٹ ہوا ہے اور تازہ کر دیا گیا ہے۔",

  manualEntryBtn: "گزشتہ اوقات شامل کریں",
  customTimeBtn: "مخصوص وقت",
  manualSheetTitle: "گزشتہ اوقات شامل کریں",
  customClockTitle: "مخصوص وقت حاضری",
  modeCustomClockIn: "مخصوص وقت آمد",
  modeCustomClockOut: "مخصوص وقت رخصت",
  modeManualRange: "گزشتہ اوقات شامل کریں",
  entryModeLabel: "اندراج کا طریقہ",
  startDate: "شروع کی تاریخ",
  startTime: "شروع کا وقت",
  endDate: "آخری تاریخ",
  endTime: "آخری وقت",
  estimatedDuration: "دورانیہ (رات بھر جائز، زیادہ سے زیادہ 24 گھنٹے)",
  manualRuleHint: "گزشتہ 30 دن کے اندر اوقات درج کریں۔ آئندہ وقت اور متصادم شفٹیں جائز نہیں۔",
  photoProofTitle: "تصویری شہادت (اختیاری، زیادہ سے زیادہ 3)",
  addPhoto: "تصویر شامل کریں",
  photoHint: "حاضری روکے بغیر JPG، PNG، WebP، HEIC، AVIF، GIF یا BMP تصاویر (زیادہ سے زیادہ 50 MB) شامل کریں۔",
  photoUploading: "اپ لوڈ ہو رہا ہے…",
  photoTooMany: "فی اندراج زیادہ سے زیادہ 3 تصاویر۔",
  photoBadType: "صرف JPG، PNG، WebP، HEIC، HEIF، AVIF، GIF یا BMP تصاویر سپورٹ ہیں۔",
  photoTooLarge: "تصویر 50 MB سے بڑی ہے۔ براہِ کرم چھوٹی تصویر منتخب کریں۔",
  photoUploadFailed: "تصویر اپ لوڈ ناکام رہی۔ جمع کرانے سے پہلے دوبارہ کوشش کریں یا ہٹائیں۔",
  photoUploadNetwork: "نیٹ ورک یا ٹائم آؤٹ کے باعث تصویر اپ لوڈ نہیں ہو سکی۔ دوبارہ کوشش کریں یا ہٹا کر آگے بڑھیں۔",
  saveRecord: "اندراج محفوظ کریں",
  recordSaved: "MKPM ٹائم شیٹ اندراج محفوظ ہو گیا۔",
  manualSourceMeta: "مخصوص وقت اندراج",
  photoSectionTitle: "تصویری شہادت",
  photoPrivacyHint: "صرف آپ اور ایڈمن کو نظر آتی ہے؛ شیئر صفحات پر بطورِ ڈیفالٹ پوشیدہ ہے۔",
  noteSectionTitle: "نوٹ",
  futureTime: "آئندہ کا وقت منتخب نہیں کیا جا سکتا۔ موجودہ یا گزشتہ وقت منتخب کریں۔",
  endBeforeStartV112: "رخصت کا وقت آمد کے وقت کے بعد ہونا چاہیے۔",
  entryTooLong: "ایک اندراج 24 گھنٹوں سے زیادہ نہیں ہو سکتا۔ براہِ کرم اسے تقسیم کریں۔",
  beforeLookback: "صرف گزشتہ 30 دن کے اوقات شامل کیے جا سکتے ہیں۔ پرانی تاریخوں کے لیے ایڈمن سے رابطہ کریں۔",
  entryOverlap: "یہ وقت کسی موجودہ اندراج سے متصادم ہے۔ شروع اور آخری وقت چیک کریں۔",

  currentProject: "موجودہ پروجیکٹ",
  autoSelectedProject: "آخری استعمال شدہ پروجیکٹ خود بخود منتخب ہوا",
  switchProject: "پروجیکٹ بدلیں",
  noAssignedProjects: "ابھی کوئی پروجیکٹ مقرر نہیں ہوا۔ ایڈمن سے پروجیکٹ مقرر کروائیں۔",
  projectArchivedError: "یہ پروجیکٹ محفوظ ہو چکا ہے۔ کوئی دوسرا پروجیکٹ منتخب کریں۔",
  projectNameTaken: "اس نام کا پروجیکٹ پہلے سے موجود ہے۔",
  cannotDeleteSelf: "آپ اپنا اکاؤنٹ خود حذف نہیں کر سکتے۔",
  userDeleted: "یہ اکاؤنٹ حذف ہو چکا ہے۔",
  codeNotDeletable: "پہلے فعال کوڈ منسوخ کریں۔ استعمال شدہ کوڈ محفوظ رہتے ہیں اور حذف نہیں ہو سکتے۔",
  projectNameInvalid: "پروجیکٹ کا نام درج کریں (زیادہ سے زیادہ 80 حروف)۔",
  allProjects: "تمام پروجیکٹس",
  noProjectRecord: "بغیر پروجیکٹ",
  workType: "کام کی قسم",
  workTypeRegular: "معمول",
  workTypeOvertime: "اوور ٹائم",
  overtimeTag: "اوور ٹائم",
  recordsProjectHint: "جب کوئی پروجیکٹ فلٹر نہ ہو تو بغیر پروجیکٹ اندراجات سمیت سب نظر آتے ہیں۔",
  dateFilterLabel: "تاریخ",
  projectFilterLabel: "پروجیکٹ",
  projectRowLabel: "پروجیکٹ",
  projectLockedHint: "رخصت پر آمد والا پروجیکٹ ہی استعمال ہوتا ہے",

  pwaClose: "بند کریں",
  pwaInstallApp: "ایپ انسٹال کریں",
  pwaAddHome: "ہوم اسکرین پر شامل کریں",
  pwaBannerTitle: "MKPM ٹائم شیٹ انسٹال کریں",
  pwaBannerSub: "ہوم اسکرین سے فوری رسائی، کم جگہ کے ساتھ۔",
  pwaDismiss: "ابھی نہیں",
  pwaNativeTitle: "موبائل ایپ ڈاؤن لوڈ کریں",
  pwaNativeSub: "تیز تر حاضری کا تجربہ۔",
  pwaDownloadApp: "انسٹالر ڈاؤن لوڈ کریں",
  pwaUseWeb: "اس کے بجائے ویب ایپ ہوم اسکرین پر شامل کریں",
  pwaWebkitTitle: "ہوم اسکرین پر شامل کریں",
  pwaWebkitStep1: "اپنے براؤزر ٹول بار میں شیئر بٹن پر ٹیپ کریں۔",
  pwaWebkitStep2: "نیچے سکرول کریں، Add to Home Screen پر ٹیپ کریں، پھر Add دبائیں۔",
  pwaMenuTitle: "ہوم اسکرین پر شامل کریں",
  pwaMenuBody: "براؤزر مینو کھولیں اور Install app یا Add to Home Screen منتخب کریں۔",
  pwaGotIt: "سمجھ گیا",
};

export const APP_COPY_BY_LOCALE: Record<ResolvedLocale, AppCopy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};

export const APP_COPY: AppCopy = createLocaleProxy(APP_COPY_BY_LOCALE);

export function useAppCopy(): AppCopy {
  return APP_COPY_BY_LOCALE[useLocale()];
}

export function accountAriaLabel(name: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "個人帳戶：" + name;
  if (locale === "en-GB") return "Your account: " + name;
  if (locale === "hi") return "आपका खाता: " + name;
  if (locale === "ur") return "آپ کا اکاؤنٹ: " + name;
  return "个人账号：" + name;
}

export function withdrawnLine(
  updatedAt: string,
  tz: string,
  kind: "time_entry" | "reimbursement" = "time_entry",
  locale: ResolvedLocale = getActiveLocale(),
): string {
  const when = mdLabel(localDate(updatedAt, tz)) + " " + hm(updatedAt, tz);
  if (locale === "zh-HK") {
    return kind === "time_entry"
      ? "你於 " + when + " 撤回了這條紀錄的修改申請，紀錄維持原樣。"
      : "你於 " + when + " 撤回了這筆報銷的修改申請，報銷維持原樣。";
  }
  if (locale === "en-GB") {
    return kind === "time_entry"
      ? "You withdrew this change request on " + when + ". The entry remains unchanged."
      : "You withdrew this change request on " + when + ". The expense remains unchanged.";
  }
  if (locale === "hi") {
    return kind === "time_entry"
      ? "आपने " + when + " को यह बदलाव अनुरोध वापस ले लिया, रिकॉर्ड वैसा ही है।"
      : "आपने " + when + " को यह बदलाव अनुरोध वापस ले लिया, ख़र्च दावा वैसा ही है।";
  }
  if (locale === "ur") {
    return kind === "time_entry"
      ? "آپ نے " + when + " کو یہ تبدیلی کی درخواست واپس لے لی۔ اندراج بدستور ہے۔"
      : "آپ نے " + when + " کو یہ تبدیلی کی درخواست واپس لے لی۔ خرچ دعویٰ بدستور ہے۔";
  }
  return kind === "time_entry"
    ? "你在 " + when + " 撤回了这条记录的修改申请，记录保持原样。"
    : "你在 " + when + " 撤回了这笔报销的修改申请，报销保持原样。";
}

export function splitDetail(tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const tzLabel = tzTimeLabel(tz, locale);
  if (locale === "zh-HK") return "跨過午夜，按" + tzLabel + "拆成兩日。";
  if (locale === "en-GB") return "Crosses midnight; split across two days in " + tzLabel + ".";
  if (locale === "hi") return "आधी रात पार करने पर " + tzLabel + " के अनुसार दो दिनों में विभाजित।";
  if (locale === "ur") return "آدھی رات پار؛ " + tzLabel + " کے مطابق دو دنوں میں تقسیم۔";
  return "跨过午夜，按" + tzLabel + "拆到两天。";
}

export function splitNote(parts: { date: DateString; label: string }[], tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const tzLabel = tzTimeLabel(tz, locale);
  if (locale === "zh-HK") return "跨過午夜：按" + tzLabel + "，" + parts.map((p) => mdLabel(p.date) + " 記 " + p.label).join("，") + "。";
  if (locale === "en-GB") return "Crosses midnight (" + tzLabel + "): " + parts.map((p) => mdLabel(p.date) + " " + p.label).join(", ") + ".";
  if (locale === "hi") return "आधी रात पार (" + tzLabel + "): " + parts.map((p) => mdLabel(p.date) + " " + p.label).join(", ") + "।";
  if (locale === "ur") return "آدھی رات پار (" + tzLabel + "): " + parts.map((p) => mdLabel(p.date) + " " + p.label).join("، ") + "۔";
  return "跨过午夜：按" + tzLabel + "，" + parts.map((p) => mdLabel(p.date) + " 记 " + p.label).join("，") + "。";
}

export function overlapText(conflicting: { startedAt: string; endedAt?: string | null }, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const start = hm(conflicting.startedAt, tz);
  const endIso = conflicting.endedAt ?? null;
  if (!endIso) {
    if (locale === "zh-HK") return "與 " + start + " 開始、仍在進行的那條紀錄重疊。";
    if (locale === "en-GB") return "Overlaps with the shift started at " + start + " (still in progress).";
    if (locale === "hi") return start + " पर शुरू हुई जारी शिफ़्ट से टकरा रहा है।";
    if (locale === "ur") return start + " پر شروع ہونے والی جاری شفٹ سے متصادم ہے۔";
    return "和 " + start + " 开始、还在进行的那条记录重叠。";
  }
  const sd = localDate(conflicting.startedAt, tz);
  const ed = localDate(endIso, tz);
  const nextPrefix = locale === "en-GB" ? "(+1d) " : locale === "hi" ? "अगले दिन " : locale === "ur" ? "اگلا دن " : "次日 ";
  const end = ed === sd ? hm(endIso, tz) : ed === addDays(sd, 1) ? nextPrefix + hm(endIso, tz) : mdLabel(ed) + " " + hm(endIso, tz);
  if (locale === "zh-HK") return "與 " + start + "–" + end + " 那條紀錄重疊。";
  if (locale === "en-GB") return "Overlaps with the entry from " + start + "–" + end + ".";
  if (locale === "hi") return start + "–" + end + " वाले रिकॉर्ड से टकरा रहा है।";
  if (locale === "ur") return start + "–" + end + " والے اندراج سے متصادم ہے۔";
  return "和 " + start + "–" + end + " 那条记录重叠。";
}

const CATEGORY_LABELS_BY_LOCALE: Record<ResolvedLocale, Record<ReimbursementCategory, string>> = {
  "zh-CN": { transport: "交通", meals: "餐饮", lodging: "住宿", supplies: "办公用品", other: "其他", charging: "充电", fuel: "加油" },
  "zh-HK": { transport: "交通", meals: "餐飲", lodging: "住宿", supplies: "辦公用品", other: "其他", charging: "充電", fuel: "入油" },
  "en-GB": { transport: "Transport", meals: "Meals", lodging: "Lodging", supplies: "Office supplies", other: "Other", charging: "EV Charging", fuel: "Fuel" },
  hi: { transport: "यात्रा", meals: "भोजन", lodging: "आवास", supplies: "ऑफ़िस सामग्री", other: "अन्य", charging: "चार्जिंग", fuel: "ईंधन" },
  ur: { transport: "سفر", meals: "کھانا", lodging: "قیام", supplies: "دفتری سامان", other: "دیگر", charging: "ای وی چارجنگ", fuel: "ایندھن" },
};

export const CATEGORY_LABEL: Record<ReimbursementCategory, string> = createLocaleProxy(CATEGORY_LABELS_BY_LOCALE);
export const CATEGORIES: ReimbursementCategory[] = ["transport", "meals", "lodging", "supplies", "other"];

const MIME_LABEL: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPG",
  "image/png": "PNG",
  "image/webp": "WebP",
  "image/heic": "HEIC",
  "image/heif": "HEIF",
  "image/avif": "AVIF",
  "image/gif": "GIF",
  "image/bmp": "BMP",
};

export function sizeLabel(bytes: number): string {
  if (bytes >= 1048576) return (Math.round((bytes / 1048576) * 10) / 10).toFixed(1) + " MB";
  const kb = Math.max(1, Math.round(bytes / 1024));
  if (kb >= 1024) return "1.0 MB";
  return kb + " KB";
}

export function receiptLine(receipt: ReceiptMeta, locale: ResolvedLocale = getActiveLocale()): string {
  const kind = MIME_LABEL[receipt.mime] ?? (locale === "en-GB" ? "File" : locale === "hi" ? "फ़ाइल" : locale === "ur" ? "فائل" : locale === "zh-HK" ? "檔案" : "文件");
  const sz = sizeLabel(receipt.sizeBytes);
  if (locale === "zh-HK") return "已附憑證（" + kind + "，" + sz + "）";
  if (locale === "en-GB") return "Receipt attached (" + kind + ", " + sz + ")";
  if (locale === "hi") return "रसीद संलग्न (" + kind + ", " + sz + ")";
  if (locale === "ur") return "رسید منسلک (" + kind + "، " + sz + ")";
  return "已附凭证（" + kind + "，" + sz + "）";
}

export function selfVoidOpenBody(startedAt: string, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const t = hm(startedAt, tz);
  if (locale === "zh-HK") return t + " 開始的打卡會被作廢，不計入工時。之後可重新上班打卡。";
  if (locale === "en-GB") return "The clock-in started at " + t + " will be voided and excluded from hours. You can clock in again afterwards.";
  if (locale === "hi") return t + " पर शुरू हुई हाज़िरी रद्द हो जाएगी और घंटों में नहीं गिनी जाएगी। बाद में फिर से शिफ़्ट शुरू कर सकते हैं।";
  if (locale === "ur") return t + " پر شروع کی گئی حاضری منسوخ ہو جائے گی اور اوقات میں شامل نہیں ہوگی۔ بعد میں دوبارہ حاضری لگا سکتے ہیں۔";
  return t + " 开始的打卡会被作废，不计入工时。之后可以重新上班打卡。";
}

export function selfVoidDeadlineLine(deadlineMs: number, tz: string, locale: ResolvedLocale = getActiveLocale()): string {
  const t = hm(deadlineMs, tz);
  const tzLabel = tzTimeLabel(tz, locale);
  if (locale === "zh-HK") return t + " 前可直接撤銷（" + tzLabel + "）";
  if (locale === "en-GB") return "Can be undone until " + t + " (" + tzLabel + ")";
  if (locale === "hi") return t + " तक सीधे पूर्ववत करें (" + tzLabel + ")";
  if (locale === "ur") return t + " تک براہِ راست واپس لیں (" + tzLabel + ")";
  return t + " 前可直接撤销（" + tzLabel + "）";
}

export function selfVoidClosedBody(range: string, duration: string | null, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return range + (duration ? "，共 " + duration : "") + "，會被作廢，不計入工時。撤銷後不能恢復。";
  if (locale === "en-GB") return range + (duration ? " (" + duration + ")" : "") + " will be voided and excluded from hours. This cannot be undone.";
  if (locale === "hi") return range + (duration ? " (" + duration + ")" : "") + " रद्द हो जाएगा और घंटों में नहीं गिना जाएगा। इसे वापस नहीं किया जा सकता।";
  if (locale === "ur") return range + (duration ? " (" + duration + ")" : "") + " منسوخ ہو جائے گا اور اوقات میں شامل نہیں ہوگا۔ یہ عمل واپس نہیں ہو سکتا۔";
  return range + (duration ? "，共 " + duration : "") + "，会被作废，不计入工时。撤销后不能恢复。";
}

export function photoCountLine(count: number, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "共 " + count + " 張，點擊檢視大圖";
  if (locale === "en-GB") return count + " photo" + (count === 1 ? "" : "s") + ", tap to view";
  if (locale === "hi") return count + " फ़ोटो, बड़ा देखने के लिए टैप करें";
  if (locale === "ur") return count + " تصاویر، بڑا دیکھنے کے لیے ٹیپ کریں";
  return "共 " + count + " 张，点击查看大图";
}

export function submittedAtLine(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "提交於 " + stamp;
  if (locale === "en-GB") return "Submitted " + stamp;
  if (locale === "hi") return stamp + " को जमा";
  if (locale === "ur") return "جمع کردہ " + stamp;
  return "提交于 " + stamp;
}

export function totalPrefix(duration: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "共 " + duration;
  if (locale === "en-GB") return "Total " + duration;
  if (locale === "hi") return "कुल " + duration;
  if (locale === "ur") return "کل " + duration;
  return "共 " + duration;
}

export function submittedStamp(stamp: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return stamp + " 提交";
  if (locale === "en-GB") return "Submitted " + stamp;
  if (locale === "hi") return stamp + " को भेजा";
  if (locale === "ur") return "جمع کردہ " + stamp;
  return stamp + " 提交";
}

export function reasonLine(note: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "zh-HK") return "理由：" + note;
  if (locale === "en-GB") return "Reason: " + note;
  if (locale === "hi") return "कारण: " + note;
  if (locale === "ur") return "وجہ: " + note;
  return "理由：" + note;
}

export function weekRangeText(startMd: string, endMd: string, locale: ResolvedLocale = getActiveLocale()): string {
  if (locale === "en-GB" || locale === "hi" || locale === "ur") return startMd + " – " + endMd;
  return startMd + " 至 " + endMd;
}

export function receiptTruncatedLine(kept: number, max: number, locale: ResolvedLocale = getActiveLocale()): string {
  switch (locale) {
    case "zh-HK": return `每筆報銷最多上傳 ${max} 份憑證，已自動保留前 ${kept} 份。`;
    case "en-GB": return `Up to ${max} receipts per claim; kept the first ${kept}.`;
    case "hi": return `प्रति क्लेम अधिकतम ${max} रसीदें; पहली ${kept} रखी गई हैं।`;
    case "ur": return `فی کلیم زیادہ سے زیادہ ${max} رسیدیں؛ پہلی ${kept} شامل کی گئی ہیں۔`;
    default: return `每笔报销最多上传 ${max} 份凭证，已自动保留前 ${kept} 份。`;
  }
}
