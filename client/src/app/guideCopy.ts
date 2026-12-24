import type { ResolvedLocale as Locale } from "../locale";

export interface GuideSection {
  id: string;
  title: string;
  steps: readonly string[];
}

export interface RoleGuide {
  entryTitle: string;
  entrySubtitle: string;
  pageTitle: string;
  intro: string;
  sections: readonly GuideSection[];
}

export interface GuideLocaleCopy {
  member: RoleGuide;
  admin: RoleGuide;
}

const ZH_CN: GuideLocaleCopy = {
  member: {
    entryTitle: "使用指南",
    entrySubtitle: "打卡、查记录与提交报销的操作说明",
    pageTitle: "成员使用指南",
    intro: "这里整理了日常打卡、管理记录和提交报销的常用操作，按步骤来就行。",
    sections: [
      {
        id: "clock",
        title: "1. 打卡与分段记录",
        steps: [
          "打开「打卡」页，选好当前项目后点击「上班打卡」，下班时点「下班打卡」即可完成一段记录。",
          "同一天有多个项目或中间休息时，可以打完一段后再点「再打一段」，每段独立计时。",
          "如需拍照留证，在对应时段里添加现场照片；支持一次多选，单张不超过 50 MB。"
        ]
      },
      {
        id: "records",
        title: "2. 查看、修改与删除记录",
        steps: [
          "在「记录」页可按本周、本月或自定义日期查看历史工时；点进某条记录返回后仍会留在原来的时间范围。",
          "发现记错了可以直接点进该记录，在页面底部长按「删除记录」确认移除。",
          "当日记录可点击「修改记录」直接更改并立即生效；往日记录点击「申请修改」填写原因后由管理员确认。两种修改均支持附加图片或 PDF 证明（最多 10 份，单个 ≤ 50 MB）。",
          "在「我的记录」顶部可进入「导出与结算记录」，查看并长按结算个人未结算工时与已批准报销、导出个人 ZIP 归档；本人发起的结算可长按撤销，管理员发起的结算仅支持查看与下载归档。",
          "在「个人账号」可设置本人默认工作时间及按项目自定义班次；打卡下班后或在记录详情中，超出班次的未结算记录支持「一键分割加班」。"
        ]
      },
      {
        id: "reimbursements",
        title: "3. 提交报销与多凭证上传",
        steps: [
          "在「报销」页点「新建报销」，选择类目、填写金额和说明后上传票据。",
          "单笔报销最多可一次上传 10 份凭证，所有类目（包括充电、加油）均支持常见图片与 PDF。",
          "点开已提交的报销可随时查看审批进度与打款状态。"
        ]
      },
      {
        id: "account",
        title: "4. 语言、主题与账号安全",
        steps: [
          "在「设置」页可随时切换界面语言和深色/浅色主题。",
          "建议开启通行密钥或两步验证，换设备登录更安心；恢复码请妥善保存。"
        ]
      },
      {
        id: "install",
        title: "5. 安装到手机桌面",
        steps: [
          "在「设置」里的「应用安装」可一键安装到手机桌面，或下载对应系统的安装包，像原生应用一样打开。"
        ]
      }
    ]
  },
  admin: {
    entryTitle: "管理员指南",
    entrySubtitle: "成员管理、审批、对外展示页与账本设置",
    pageTitle: "管理员操作指南",
    intro: "这里汇总了后台日常管理的高频操作，方便快速上手团队与账本维护。",
    sections: [
      {
        id: "team",
        title: "1. 成员、邀请码与职位配置",
        steps: [
          "在「管理」→「成员」中生成一次性邀请码发给新成员；邀请码用过即失效，也可随时撤销。",
          "在职位设置中可自定义团队职位及多语言名称，并为司乘/安全员类职位开启充电与加油报销权限。",
          "成员离职后可停用或移除账号，历史工时与报销记录仍会保留。"
        ]
      },
      {
        id: "approvals",
        title: "2. 工时审批与直接调整",
        steps: [
          "在「审批」中查看成员提交的往日修改申请，核对前后变动及附带的图片或 PDF 凭证后点击批准或驳回。",
          "在「工时」列表中点开任意成员的记录可直接修改时间、项目、上传证明附件或长按删除，所有修改记录均会完整保留。"
        ]
      },
      {
        id: "reimbursements",
        title: "3. 报销审核与财务导出",
        steps: [
          "点开每笔报销可预览全部凭证（最多 10 份，支持图片放大与 PDF 直接打开），确认无误后批准并标记已打款。",
          "按日期、成员或项目筛选后可导出表格，方便对账与归档。",
          "在「成员」顶部进入「结算与导出」可按成员与日期汇总正常和加班工时及分币种已批准报销，长按确认结算锁定记录，支持一键下载 ZIP 归档或长按撤销结算。"
        ]
      },
      {
        id: "shares",
        title: "4. 创建给甲方看的对外展示页",
        steps: [
          "在「对外展示」中新建只读链接，选定成员、日期范围、有效期，并按需决定是否展示各时段的打卡照片。",
          "展示页创建后可随时复制链接、预览效果或改标题；不再需要时点击撤销，旧链接会立即失效。"
        ]
      },
      {
        id: "ledger",
        title: "5. 项目归档与账本设置",
        steps: [
          "已结束的项目可设为「归档」，归档后历史记录只读，成员打卡时不会再误选。",
          "在账本设置中可调整默认时区与团队基础信息；修改时区会影响全员日期切分，建议在月初操作。"
        ]
      }
    ]
  }
};

const ZH_HK: GuideLocaleCopy = {
  member: {
    entryTitle: "使用指南",
    entrySubtitle: "打卡、查閱紀錄及提交報銷的操作說明",
    pageTitle: "成員使用指南",
    intro: "這裡整理了日常打卡、管理紀錄及提交報銷的常用操作，按步驟操作即可。",
    sections: [
      {
        id: "clock",
        title: "1. 打卡與分段紀錄",
        steps: [
          "打開「打卡」頁，選好目前項目後按「上班打卡」，下班時按「下班打卡」即可完成一段紀錄。",
          "同一天有多個項目或中途休息時，可於完成一段後再按「再打一段」，每段獨立計時。",
          "如需拍照留證，於對應時段加入現場照片；支援一次多選，單張不超過 50 MB。"
        ]
      },
      {
        id: "records",
        title: "2. 查閱、修改與刪除紀錄",
        steps: [
          "在「紀錄」頁可按本週、本月或自訂日期查閱歷史工時；點開某項紀錄返回後仍會停留在原來的時間範圍。",
          "若記錯可直接點開該紀錄，在頁面底部長按「刪除紀錄」確認移除。",
          "當日紀錄可按「修改紀錄」直接更改並即時生效；往日紀錄按「申請修改」填寫原因後由管理員確認。兩種修改均支援附加圖片或 PDF 證明（最多 10 份，單個 ≤ 50 MB）。",
          "在「我的紀錄」頂部可進入「匯出與結算紀錄」，查看並長按結算個人未結算工時與已批准報銷、匯出個人 ZIP 歸檔；本人發起的結算可長按撤銷，管理員發起的結算僅支援查看與下載歸檔。",
          "在「個人帳戶」可設定本人預設工作時間及按項目自訂班次；打卡下班後或在紀錄詳情中，超出班次的未結算紀錄支援「一鍵分割加班」。"
        ]
      },
      {
        id: "reimbursements",
        title: "3. 提交報銷與多憑證上載",
        steps: [
          "在「報銷」頁按「新建報銷」，選擇類別、填寫金額與說明後上載單據。",
          "單筆報銷最多可一次上載 10 份憑證，所有類別（包括充電、入油）均支援常見圖片與 PDF。",
          "點開已提交的報銷可隨時查看審批進度與付款狀態。"
        ]
      },
      {
        id: "account",
        title: "4. 語言、主題與帳戶安全",
        steps: [
          "在「設定」頁可隨時切換介面語言及深色／淺色主題。",
          "建議開啟通行密鑰或兩步驗證，換裝置登入更安心；請妥善保存恢復碼。"
        ]
      },
      {
        id: "install",
        title: "5. 安裝到手機桌面",
        steps: [
          "在「設定」中的「應用程式安裝」可一鍵加到手機桌面，或下載對應系統的安裝包，像原生應用程式一樣開啟。"
        ]
      }
    ]
  },
  admin: {
    entryTitle: "管理員指南",
    entrySubtitle: "成員管理、審批、對外展示頁與帳本設定",
    pageTitle: "管理員操作指南",
    intro: "這裡彙整了後台日常管理的常用操作，方便快速上手團隊與帳本維護。",
    sections: [
      {
        id: "team",
        title: "1. 成員、邀請碼與職位設定",
        steps: [
          "在「管理」→「成員」產生一次性邀請碼發給新成員；使用後即失效，亦可隨時撤銷。",
          "在職位設定中可自訂團隊職位及多語言名稱，並為司機／安全員類別開啟充電與入油報銷權限。",
          "成員離職後可停用或移除帳戶，過往工時與報銷紀錄仍會保留。"
        ]
      },
      {
        id: "approvals",
        title: "2. 工時審批與直接調整",
        steps: [
          "在「審批」查看成員提交的往日修改申請，核對前後變動及附帶的圖片或 PDF 憑證後按批准或駁回。",
          "在「工時」列表點開任何成員的紀錄即可直接修改時間、項目、上載證明附件或長按刪除，所有修改紀錄均會完整保留。"
        ]
      },
      {
        id: "reimbursements",
        title: "3. 報銷審核與財務匯出",
        steps: [
          "點開每筆報銷可預覽全部憑證（最多 10 份，支援圖片放大與直接開啟 PDF），確認無誤後批准並標記已付款。",
          "按日期、成員或項目篩選後可匯出表格，方便對帳與存檔。",
          "在「成員」頂部進入「結算與匯出」可按成員與日期彙總正常和加班工時及分幣種已批准報銷，長按確認結算鎖定紀錄，支援下載 ZIP 歸檔或長按撤銷結算。"
        ]
      },
      {
        id: "shares",
        title: "4. 建立給客戶查看的對外展示頁",
        steps: [
          "在「對外展示」新建唯讀連結，選定成員、日期範圍、有效期，並按需要決定是否顯示各時段的打卡照片。",
          "建立後可隨時複製連結、預覽或更改標題；不再需要時按撤銷，舊連結會立即失效。"
        ]
      },
      {
        id: "ledger",
        title: "5. 項目封存與帳本設定",
        steps: [
          "已完結的項目可設為「封存」，封存後歷史紀錄改為唯讀，成員打卡時不會誤選。",
          "在帳本設定中可調整預設時區與團隊資料；更改時區會影響全員日期切分，建議於月初進行。"
        ]
      }
    ]
  }
};

const EN_GB: GuideLocaleCopy = {
  member: {
    entryTitle: "User guide",
    entrySubtitle: "How to clock in, manage records, and claim expenses",
    pageTitle: "Member user guide",
    intro: "A quick, step-by-step guide to everyday clocking, viewing records, and submitting expenses.",
    sections: [
      {
        id: "clock",
        title: "1. Clocking in and split shifts",
        steps: [
          "Open the Clock tab, pick your project, and tap Clock in. Tap Clock out when you finish that segment.",
          "Working on multiple projects or taking a break? Finish the current segment and tap Add another shift — each segment is tracked separately.",
          "Add proof photos directly to the shift segment when needed. You can select multiple images at once (up to 50 MB each)."
        ]
      },
      {
        id: "records",
        title: "2. Viewing, editing, and deleting records",
        steps: [
          "In Records, browse by this week, this month, or a custom date range. Returning from a record keeps your chosen dates.",
          "Made a mistake? Open the record and press and hold Delete record at the bottom to remove it.",
          "Today's records can be edited directly via Edit record without approval; earlier days use Request edit with a reason for admin approval. Both support up to 10 optional image or PDF attachments (up to 50 MB each).",
          "Open \"Export & settlements\" from My records to preview and hold-to-settle your own hours and approved expenses, download your ZIP archive, or undo settlements you created; admin-created settlements are read-only.",
          "Set your default shift and per-project working hours in Account; unsettled entries beyond your shift can be split into regular and overtime segments in one click."
        ]
      },
      {
        id: "reimbursements",
        title: "3. Submitting expenses with multiple receipts",
        steps: [
          "In Expenses, tap New expense, choose a category, enter the amount and notes, and attach your receipts.",
          "You can upload up to 10 receipts per claim. Common image formats and PDFs are accepted across all categories, including charging and fuel.",
          "Open any submitted claim to check its approval and payment status."
        ]
      },
      {
        id: "account",
        title: "4. Language, theme, and security",
        steps: [
          "Switch language or light/dark theme anytime in Settings.",
          "We recommend enabling a passkey or two-step verification and keeping your recovery codes somewhere safe."
        ]
      },
      {
        id: "install",
        title: "5. Installing on your phone",
        steps: [
          "Use App installation in Settings to add the app to your home screen or download an installer package."
        ]
      }
    ]
  },
  admin: {
    entryTitle: "Admin guide",
    entrySubtitle: "Managing members, approvals, client shares, and ledger settings",
    pageTitle: "Admin user guide",
    intro: "Everything you need for day-to-day team, approval, and client share management.",
    sections: [
      {
        id: "team",
        title: "1. Members, invite codes, and positions",
        steps: [
          "Go to Admin → Members to generate a one-time invite code for new team members. Codes expire once used and can be revoked anytime.",
          "Customise positions and their translations under position settings, and enable charging/fuel expense access for Driver or Safety Operator roles.",
          "Deactivating or removing a former member preserves their past hours and expense records."
        ]
      },
      {
        id: "approvals",
        title: "2. Approving requests and adjusting hours",
        steps: [
          "Review member edit requests for earlier days in Approvals, compare the before-and-after values and attached images or PDFs, then approve or reject.",
          "Open any member's entry under Hours to edit times or projects directly, attach supporting files, or press and hold to delete it. Full edit history is kept automatically."
        ]
      },
      {
        id: "reimbursements",
        title: "3. Reviewing expenses and exporting",
        steps: [
          "Open any expense claim to inspect all attached receipts (up to 10, supporting full-screen images and PDFs), then approve and mark as paid.",
          "Filter by date, member, or project and export spreadsheets for accounting and payroll.",
          "Open \"Settlements & export\" from Members to calculate regular hours, overtime and per-currency approved expenses, hold to settle and lock records, download a ZIP archive, or hold to undo."
        ]
      },
      {
        id: "shares",
        title: "4. Sharing read-only pages with clients",
        steps: [
          "Create a read-only share link under Shares by choosing members, dates, expiry, and whether to display shift photos.",
          "Copy, preview, or rename active links anytime. Revoking a link immediately disables access."
        ]
      },
      {
        id: "ledger",
        title: "5. Archiving projects and ledger settings",
        steps: [
          "Archive finished projects to make their history read-only and keep them out of the active clock-in list.",
          "Adjust the default timezone and team details in Ledger settings; changing timezone affects daily cut-offs for everyone, so do it at the start of a month."
        ]
      }
    ]
  }
};

const HI: GuideLocaleCopy = {
  member: {
    entryTitle: "उपयोग गाइड",
    entrySubtitle: "पंच-इन, रिकॉर्ड देखने और खर्च दावा करने के आसान चरण",
    pageTitle: "सदस्य उपयोग गाइड",
    intro: "रोज़ाना पंच-इन, समय रिकॉर्ड संभालने और खर्च जमा करने के आसान तरीके यहाँ दिए गए हैं।",
    sections: [
      {
        id: "clock",
        title: "1. पंच-इन और एक से अधिक शिफ़्ट",
        steps: [
          "«पंच» टैब खोलें, अपना प्रोजेक्ट चुनें और «काम शुरू करें» दबाएँ। शिफ़्ट पूरी होने पर «काम समाप्त करें» दबाएँ।",
          "एक ही दिन में अलग प्रोजेक्ट या ब्रेक हो, तो एक शिफ़्ट पूरी करके «एक और शिफ़्ट जोड़ें» दबाएँ — हर खंड अलग से गिना जाता है।",
          "ज़रूरत होने पर उसी शिफ़्ट में फ़ोटो जोड़ें; आप एक साथ कई फ़ोटो चुन सकते हैं (अधिकतम 50 MB प्रति फ़ोटो)।"
        ]
      },
      {
        id: "records",
        title: "2. रिकॉर्ड देखना, बदलना और हटाना",
        steps: [
          "«रिकॉर्ड» में इस सप्ताह, इस माह या अपनी चुनी तारीख़ों के घंटे देखें। किसी रिकॉर्ड से वापस आने पर वही तारीख़ें बनी रहती हैं।",
          "गलती होने पर रिकॉर्ड खोलें और नीचे «रिकॉर्ड हटाएँ» को दबाकर रखें।",
          "आज के रिकॉर्ड «रिकॉर्ड बदलें» से बिना अनुमोदन सीधे अपडेट किए जा सकते हैं; पुराने दिनों के लिए कारण सहित «संशोधन अनुरोध» भेजें। दोनों में अधिकतम 10 चित्र या PDF अटैचमेंट (प्रति फ़ाइल ≤ 50 MB) जोड़े जा सकते हैं।",
          "«मेरे रिकॉर्ड» के ऊपर «एक्सपोर्ट व सेटलमेंट» से अपने अनसेटल घंटे व स्वीकृत खर्च देखकर दबाकर सेटल करें और अपना ZIP डाउनलोड करें; अपने बनाए सेटलमेंट रद्द किए जा सकते हैं, एडमिन के सेटलमेंट केवल देखे व डाउनलोड किए जा सकते हैं।",
          "«खाता» में अपनी डिफ़ॉल्ट शिफ्ट और प्रोजेक्ट के अनुसार कार्य समय सेट करें; शिफ्ट से अधिक अनसेटल रिकॉर्ड एक क्लिक में सामान्य और ओवरटाइम में विभाजित किए जा सकते हैं।"
        ]
      },
      {
        id: "reimbursements",
        title: "3. खर्च दावा और कई रसीदें अपलोड करना",
        steps: [
          "«खर्च» में «नया खर्च» दबाएँ, श्रेणी चुनें, राशि व विवरण भरें और रसीदें जोड़ें।",
          "एक दावे में अधिकतम 10 रसीदें अपलोड की जा सकती हैं। चार्जिंग और ईंधन सहित सभी श्रेणियों में सामान्य इमेज और PDF मान्य हैं।",
          "किसी भी दावे को खोलकर उसकी मंज़ूरी और भुगतान स्थिति देखें।"
        ]
      },
      {
        id: "account",
        title: "4. भाषा, थीम और खाता सुरक्षा",
        steps: [
          "«सेटिंग्स» में कभी भी भाषा और डार्क/लाइट थीम बदलें।",
          "पासकी या दो-चरणीय सत्यापन चालू रखें और रिकवरी कोड सुरक्षित स्थान पर संभालकर रखें।"
        ]
      },
      {
        id: "install",
        title: "5. फ़ोन होम स्क्रीन पर इंस्टॉल करें",
        steps: [
          "«सेटिंग्स» के «ऐप इंस्टॉलेशन» से इसे होम स्क्रीन पर जोड़ें या अपने सिस्टम का पैकेज डाउनलोड करें।"
        ]
      }
    ]
  },
  admin: {
    entryTitle: "व्यवस्थापक गाइड",
    entrySubtitle: "सदस्य प्रबंधन, मंज़ूरी, क्लाइंट शेयर लिंक और बही सेटिंग्स",
    pageTitle: "व्यवस्थापक संचालन गाइड",
    intro: "टीम, मंज़ूरी और क्लाइंट शेयर पेज सँभालने के रोज़मर्रा के काम यहाँ एक जगह हैं।",
    sections: [
      {
        id: "team",
        title: "1. सदस्य, आमंत्रण कोड और पद",
        steps: [
          "«प्रबंधन» → «सदस्य» में नए सदस्यों के लिए एक-बार उपयोग होने वाला आमंत्रण कोड बनाएँ; आप इसे कभी भी रद्द कर सकते हैं।",
          "पद सेटिंग्स में टीम के पद और उनके अनुवाद जोड़ें, तथा ड्राइवर/सेफ़्टी ऑपरेटर पदों के लिए चार्जिंग व ईंधन खर्च की अनुमति दें।",
          "सदस्य हटाने या निष्क्रिय करने पर भी उनके पुराने घंटे और खर्च रिकॉर्ड सुरक्षित रहते हैं।"
        ]
      },
      {
        id: "approvals",
        title: "2. अनुरोध मंज़ूर करना और घंटे सुधारना",
        steps: [
          "«मंज़ूरी» में सदस्यों के पुराने दिनों के संशोधन अनुरोध देखें, पहले-बाद के विवरण और संलग्न चित्र या PDF जांचकर मंज़ूर या अस्वीकार करें।",
          "«घंटे» सूची में किसी भी सदस्य का रिकॉर्ड खोलकर सीधे समय/प्रोजेक्ट बदलें, प्रमाण फ़ाइलें जोड़ें या दबाकर हटाएँ; संशोधन इतिहास अपने आप सहेजा जाता है।"
        ]
      },
      {
        id: "reimbursements",
        title: "3. खर्च समीक्षा और एक्सपोर्ट",
        steps: [
          "हर दावे में सभी रसीदें (अधिकतम 10, इमेज ज़ूम और PDF सहित) जाँचें, फिर मंज़ूर कर भुगतान चिह्नित करें।",
          "तारीख़, सदस्य या प्रोजेक्ट से फ़िल्टर कर हिसाब-किताब के लिए शीट एक्सपोर्ट करें।",
          "«सदस्य» से «सेटलमेंट व एक्सपोर्ट» खोलें, सामान्य व ओवरटाइम घंटे और मुद्रा अनुसार स्वीकृत खर्च देखें, दबाकर सेटल व लॉक करें, ZIP डाउनलोड करें या ज़रूरत पर रद्द करें।"
        ]
      },
      {
        id: "shares",
        title: "4. क्लाइंट के लिए रीड-ओनली शेयर पेज",
        steps: [
          "«शेयर पेज» में सदस्य, तारीख़, वैधता और शिफ़्ट फ़ोटो दिखाने का विकल्प चुनकर लिंक बनाएँ।",
          "लिंक कभी भी कॉपी, प्रीव्यू या संपादित करें; रद्द करते ही पुराना लिंक तुरंत बंद हो जाएगा।"
        ]
      },
      {
        id: "ledger",
        title: "5. प्रोजेक्ट आर्काइव और बही सेटिंग्स",
        steps: [
          "पूरे हो चुके प्रोजेक्ट को «आर्काइव» करें ताकि पुराने रिकॉर्ड सुरक्षित रहें और पंच-इन सूची साफ़ रहे।",
          "बही सेटिंग्स में डिफ़ॉल्ट समय-क्षेत्र और टीम जानकारी बदलें; समय-क्षेत्र बदलने का असर पूरे दल की दैनिक गणना पर पड़ता है, इसलिए महीने की शुरुआत में बदलें।"
        ]
      }
    ]
  }
};

const UR: GuideLocaleCopy = {
  member: {
    entryTitle: "استعمال کی رہنمائی",
    entrySubtitle: "حاضری، ریکارڈ دیکھنے اور اخراجات جمع کرنے کا طریقہ",
    pageTitle: "ممبر استعمال کی رہنمائی",
    intro: "روزمرہ حاضری لگانے، ریکارڈ سنبھالنے اور اخراجات کا دعویٰ جمع کرنے کے آسان مراحل یہاں موجود ہیں۔",
    sections: [
      {
        id: "clock",
        title: "1. حاضری اور ایک سے زیادہ شفٹیں",
        steps: [
          "«حاضری» صفحہ کھولیں، اپنا پراجیکٹ منتخب کریں اور «کام شروع کریں» دبائیں۔ شفٹ مکمل ہونے پر «کام ختم کریں» دبائیں۔",
          "ایک ہی دن میں مختلف پراجیکٹ یا وقفہ ہو تو ایک شفٹ ختم کر کے «مزید شفٹ شامل کریں» دبائیں — ہر دورانیہ الگ شمار ہوگا۔",
          "ضرورت ہو تو اسی دورانیے میں ثبوت کی تصاویر شامل کریں؛ ایک ساتھ متعدد تصاویر منتخب کی جا سکتی ہیں (فی تصویر زیادہ سے زیادہ 50 MB)۔"
        ]
      },
      {
        id: "records",
        title: "2. ریکارڈ دیکھنا، ترمیم اور حذف کرنا",
        steps: [
          "«ریکارڈ» میں اس ہفتے، اس ماہ یا اپنی منتخب تاریخوں کے اوقات دیکھیں۔ کسی ریکارڈ سے واپس آنے پر وہی تاریخیں برقرار رہتی ہیں۔",
          "غلطی ہو جائے تو ریکارڈ کھولیں اور نیچے «ریکارڈ حذف کریں» بٹن کو دبا کر رکھیں۔",
          "آج کے ریکارڈ «ریکارڈ ترمیم کریں» کے ذریعے بغیر منظوری براہِ راست تبدیل کیے جا سکتے ہیں؛ پچھلے دنوں کے لیے وجہ کے ساتھ «ترمیم کی درخواست» بھیجیں۔ دونوں میں 10 تک تصاویر یا PDF منسلکات (فی فائل ≤ 50 MB) شامل کیے جا سکتے ہیں۔",
          "«میرے ریکارڈ» سے «ایکسپورٹ اور سیٹلمنٹ» کھول کر اپنے غیر سیٹل گھنٹے اور منظور شدہ اخراجات دیکھ کر دبا کر سیٹل کریں اور اپنی ZIP ڈاؤن لوڈ کریں؛ اپنی بنائی سیٹلمنٹ منسوخ کی جا سکتی ہے، ایڈمن کی سیٹلمنٹ صرف دیکھی اور ڈاؤن لوڈ کی جا سکتی ہے۔",
          "«اکاؤنٹ» میں اپنی بنیادی شفٹ اور منصوبے کے مطابق کام کے اوقات مقرر کریں؛ شفٹ سے زیادہ غیر سیٹل ریکارڈ ایک کلک میں معمول اور اوور ٹائم میں تقسیم کیے جا سکتے ہیں۔"
        ]
      },
      {
        id: "reimbursements",
        title: "3. اخراجات اور متعدد رسیدیں اپلوڈ کرنا",
        steps: [
          "«اخراجات» میں «نیا خرچ» دبائیں، زمرہ منتخب کریں، رقم اور تفصیل لکھیں اور رسیدیں منسلک کریں۔",
          "ایک دعوے میں زیادہ سے زیادہ 10 رسیدیں اپلوڈ کی جا سکتی ہیں۔ چارجنگ اور ایندھن سمیت تمام زمروں میں عام تصاویر اور PDF قبول ہیں۔",
          "کسی بھی جمع شدہ دعوے کو کھول کر منظوری اور ادائیگی کی حالت دیکھیں۔"
        ]
      },
      {
        id: "account",
        title: "4. زبان، تھیم اور اکاؤنٹ کا تحفظ",
        steps: [
          "«ترتیبات» میں کسی بھی وقت زبان اور ڈارک یا لائٹ تھیم تبدیل کریں۔",
          "پاس کی یا دو مرحلہ تصدیق فعال کریں اور ریکوری کوڈ محفوظ جگہ پر رکھیں۔"
        ]
      },
      {
        id: "install",
        title: "5. فون کی ہوم اسکرین پر انسٹال کریں",
        steps: [
          "«ترتیبات» میں «ایپ انسٹالیشن» کے ذریعے اسے ہوم اسکرین پر شامل کریں یا اپنے سسٹم کا پیکج ڈاؤن لوڈ کریں۔"
        ]
      }
    ]
  },
  admin: {
    entryTitle: "منتظم کی رہنمائی",
    entrySubtitle: "اراکین، منظوری، کلائنٹ شیئر لنکس اور لیجر ترتیبات",
    pageTitle: "منتظم کے لیے عملی رہنمائی",
    intro: "ٹیم، منظوریوں اور کلائنٹ شیئر صفحات کے روزمرہ انتظام کے لیے مختصر رہنمائی۔",
    sections: [
      {
        id: "team",
        title: "1. اراکین، دعوتی کوڈ اور عہدے",
        steps: [
          "«انتظام» ← «اراکین» میں نئے اراکین کے لیے ایک مرتبہ استعمال ہونے والا دعوتی کوڈ بنائیں؛ آپ اسے کسی بھی وقت منسوخ کر سکتے ہیں۔",
          "عہدوں کی ترتیبات میں ٹیم کے عہدے اور ان کے تراجم ترتیب دیں، اور ڈرائیور یا سیفٹی آپریٹر کے لیے چارجنگ و ایندھن کے اخراجات کی اجازت فعال کریں۔",
          "کسی رکن کو غیر فعال یا ہٹانے پر بھی اس کا سابقہ وقت اور اخراجات کا ریکارڈ محفوظ رہتا ہے۔"
        ]
      },
      {
        id: "approvals",
        title: "2. درخواستوں کی منظوری اور اوقات کی درستی",
        steps: [
          "«منظوری» میں اراکین کی پچھلے دنوں کی ترمیم کی درخواستیں دیکھیں، پہلے اور بعد کی تفصیل نیز منسلک تصاویر یا PDF جانچ کر منظور یا مسترد کریں۔",
          "«اوقات» کی فہرست میں کسی بھی رکن کا ریکارڈ کھول کر براہِ راست وقت یا پراجیکٹ بدلیں، ثبوت کی فائلیں منسلک کریں یا دبا کر حذف کریں؛ ترمیم کی مکمل تاریخ محفوظ رہتی ہے۔"
        ]
      },
      {
        id: "reimbursements",
        title: "3. اخراجات کی جانچ اور ایکسپورٹ",
        steps: [
          "ہر دعوے میں تمام رسیدیں (زیادہ سے زیادہ 10، تصویر زوم اور PDF سمیت) دیکھیں، پھر منظور کر کے ادا شدہ نشان زد کریں۔",
          "تاریخ، رکن یا پراجیکٹ کے مطابق فلٹر کر کے حساب کتاب کے لیے شیٹ ایکسپورٹ کریں۔",
          "«اراکین» سے «سیٹلمنٹ اور ایکسپورٹ» کھول کر معمول و اوور ٹائم گھنٹے اور الگ الگ کرنسی میں منظور شدہ اخراجات دیکھیں، دبا کر سیٹل و لاک کریں، ZIP ڈاؤن لوڈ کریں یا ضرورت پر منسوخ کریں۔"
        ]
      },
      {
        id: "shares",
        title: "4. کلائنٹ کے لیے صرف پڑھنے والا شیئر صفحہ",
        steps: [
          "«شیئر صفحات» میں اراکین، تاریخ، میعاد اور شفٹ تصاویر دکھانے کا انتخاب کر کے لنک بنائیں۔",
          "لنک کسی بھی وقت کاپی، پیش نظارہ یا ترمیم کریں؛ منسوخ کرتے ہی پرانا لنک فوراً بند ہو جائے گا۔"
        ]
      },
      {
        id: "ledger",
        title: "5. پراجیکٹ آرکائیو اور لیجر ترتیبات",
        steps: [
          "مکمل شدہ پراجیکٹس کو «آرکائیو» کریں تاکہ پرانا ریکارڈ محفوظ رہے اور حاضری کی فہرست صاف رہے۔",
          "لیجر ترتیبات میں بنیادی ٹائم زون اور ٹیم کی معلومات بدلیں؛ ٹائم زون کی تبدیلی پوری ٹیم کے روزانہ حساب پر اثر انداز ہوتی ہے، اس لیے مہینے کے آغاز میں کریں۔"
        ]
      }
    ]
  }
};

export const GUIDE_COPY: Record<Locale, GuideLocaleCopy> = {
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "en-GB": EN_GB,
  hi: HI,
  ur: UR,
};
