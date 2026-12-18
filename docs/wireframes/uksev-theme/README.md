# UKSEV 主题：视觉规范、4 屏视觉稿、交互与动效规范

线 B「UKSEV 视觉 + 交互与动效重构」的设计稿。只动 docs/wireframes/uksev-theme/，不改 client/、server/、契约和任何文案规则。方向来自 Panda 的两句话：「参考 uksev 的官网风格」「尽量符合 uksev 风格和后现代主义」，以及「动画，交互什么的也太 ai 刻板了」。

做法：取 https://uksev.co.uk 的真实色值、字体和线条，排版上借后现代主义的结构感（外露的发丝线网格、不对称分割、超大数字、反色整块），不做拼贴、不做花哨装饰。现在 client 的暖米白底、大圆角卡片、浮岛胶囊底栏、粉彩标签全部去掉。

## 从 uksev.co.uk 抽到的真实 token

来源：首页 HTML、/_next/static/css/1820b24df8589491.css（Tailwind v4.3.3）、/_next/static/css/6f3bd62b30a9d35f.css（字体声明）、两个 /_next/static/media/*.woff2，2026-12-18 用 curl 抓取，并用 Playwright 以 1280px 和 390px 渲染核对。

官网只有深色一套，:root 里的值：

| 官网变量 | 值 | 用途 |
|---|---|---|
| --ground | #0a0c0e | 页面底色 |
| --ground-2 | #101317 | 次级底色 |
| --surface | #12161a | 面板 |
| --ink | #ede7dc | 主文字（暖骨白） |
| --ink-2 | #9ea5a8 | 次文字 |
| --muted | #6c7378 | 弱文字 |
| --amber | #e8913c | 强调色，标题里的重点词、悬停 |
| --teal | #2e6b72 | 第二强调色 |
| --teal-ink | #7fbcc3 | 深底上的 teal 文字 |
| --hair | #ede7dc21 | 发丝线（骨白 13%） |
| --hair-2 | #ede7dc33 | 较重的发丝线（骨白 20%） |
| --photo-ground | #f4f4f2 | 照片底（骨白） |
| --logo-blue / --logo-green | #1e93ca / #219559 | 只在 logo 里 |

字体和形状：
- 标题 Syne（--font-syne，可变字重 600 到 800），正文和界面 Sora（--font-sora，可变字重 400 到 600）。
- 标题 font-bold，letter-spacing: -0.03em，line-height: 1.1，字号 clamp(28px, 3.6vw, 52px) 一级；超大字标到 clamp(72px, 18vw, 220px)。
- 顶栏固定，高 60px（桌面 68px），底部 1px 发丝线 border-hair，底色 bg-ground-72 加背景模糊。导航链接 10.5px。
- 圆角：按钮是 rounded-full 胶囊，图片 rounded-[18px]。表格行之间是 1px 发丝线，行首是 Syne 粗体。
- 主按钮：骨白实底、深色字；次按钮：透明底加 1px 发丝线边。

取舍：官网按钮是胶囊。这里按后现代主义方向和 PM 定的「2 到 6px 利落小圆角」改成 0px 直角，颜色、字体、发丝线照官网。官网导航 10.5px 太小，应用里导航保持 14px。

## 浅色和深色映射

深色直接用官网 :root。官网没有浅色，浅色是同一套色翻过来：官网的 --photo-ground #f4f4f2 当底，官网的 --ground #0a0c0e 当字。左边一列是 client 现有的 token 名（client/src/styles.css），前端换肤时按名替换 :root 和深色块即可。

| client token | 浅色 | 深色 | 说明 |
|---|---|---|---|
| --paper | #f4f4f2 | #0a0c0e | 页面底 |
| --card | #f4f4f2 | #0a0c0e | 不再有单独的卡片面，区块直接落在底上 |
| --surface（新） | #ffffff | #12161a | 输入框、弹层 |
| --soft | #ebebe8（推导） | #1b2024（推导） | 骨架屏、时间轴底槽 |
| --ink | #0a0c0e | #ede7dc | 主文字，对比度 17.8:1 / 15.9:1 |
| --ink-2（新） | #3d4347（推导） | #9ea5a8 | 次文字 |
| --muted | #5c6366（推导） | #8a9195（推导） | 弱文字，5.6:1 / 6.1:1。官网的 #6c7378 在 #0a0c0e 上只有 4.1:1，小字不到 AA，所以深色调亮一档 |
| --line | #0a0c0e29（推导） | #ede7dc29 | 行间发丝线 |
| --line-strong（新） | #0a0c0e | #ede7dc | 结构线：顶栏下、区块上、列表首尾 |
| --navy / --on-navy | #0a0c0e / #f4f4f2 | #ede7dc / #0a0c0e | 主按钮：浅色实心炭黑，深色实心骨白 |
| --amber（新） | #e8913c | #e8913c | 只做色块和 3px 边条，浅色上不当小字用 |
| --amber-text（新） | #9a5a12（推导） | #e8913c | 琥珀文字，5.0:1 / 8.0:1 |
| --teal / --teal-ink | #2e6b72 | #7fbcc3 | 信息提示左边条、有效状态、最长的占比条 |
| --danger | #a8322a（推导） | #ea918b | 撤销类按钮，6.0:1 / 8.3:1 |
| --shadow | none | none | 不用阴影 |
| --u-inv-bg / --u-inv-ink | #0a0c0e / #ede7dc | #ede7dc / #0a0c0e | 反色焦点块：浅色页上是炭黑块，深色页上是骨白块 |

圆角：--u-radius: 0px，小件最多 --u-radius-sm: 2px。线宽：--u-hair: 1px，结构色条 --u-edge: 3px。

字体：--display 为 Syne，后面接 Noto Sans CJK SC，用于标题、大数字、品牌字；--font 为 Sora，后面接 Noto Sans CJK SC，用于正文、标签、按钮、表格。数字一律 tabular-nums。Syne 和 Sora 没有中文字形，中文落到 Noto Sans CJK SC，和任何拉丁 webfont 一样。

自托管和 CSP（PM 硬要求）：前端实现时在 client/ 装 @fontsource-variable/syne 和 @fontsource-variable/sora（或把 woff2 放进 client/），用 @font-face 引本地文件，不连 Google Fonts 等外部 CDN，/s/ 展示页不发出站请求。本目录不提交字体文件。render.py 只用本机字体文件渲染（默认 /usr/share/fonts/truetype/sand-box/google/{Syne,Sora}/*-VariableFont_wght.ttf，可用 UKSEV_FONT_DIR 指定别处），加载不到 Syne 或 Sora 会直接报错。

## 形状、线条和导航的改动

| 现在 | UKSEV 主题 |
|---|---|
| 暖米白 #f3eee4，卡片 #fffcf7，阴影 | 骨白 #f4f4f2，无卡片面，无阴影，靠 1px 线分区 |
| 圆角 10 到 18px | 0px，最多 2px |
| 粉彩状态标签 | 方角描边印章：有效 teal，已过期琥珀，已撤销灰 |
| 胶囊筛选、胶囊标签条 | 下划线标签，选中项下有 3px 实线指示条，切换时滑动 |
| 手机浮岛胶囊底栏 | 贴底直线栏，顶部 1px 实线，三项等分，中间有 1px 竖线，选中项顶部 3px 实线 |
| 桌面胶囊导航 | 直线顶栏，底部 1px 实线，导航项之间 1px 竖线，选中项底部 3px 实线 |
| 圆角进度条 | 方形横条，最长一项用 teal |

后现代结构：
- 反色焦点块：打卡页进行中的打卡区、展示页的「全员总计」，整块反色，左侧 3px 琥珀边条。
- 超大数字：打卡时间手机 72px、桌面 104px；全员总计手机 64px、桌面 96px；Syne 700，tabular-nums，紧字距。
- 不对称分割：桌面登录页左侧 5 份反色大字标，右侧 7 份表单；打卡页左 7 右 5。
- 登录页桌面左侧大字「工时账本」是品牌字标，只在桌面出现。

## 4 屏

| 屏 | 内容 |
|---|---|
| uksev-01-login | 登录页。文案同 04a。直角输入框 1px 炭黑边，Turnstile 占位，实心炭黑「登录」（深色为骨白）。桌面左右不对称分割 |
| uksev-02-clock | 管理员打卡页，进行中。反色块里是大号时间和「进行中」标记，「下班打卡」，下面「撤销这次打卡」（v1.10）。再往下是今天的时段、管理员提示、分组入口「我的记录」「我的报销」（v1.10 34a），右侧本周。手机贴底直线栏 |
| uksev-03-share-admin | 展示页管理列表，内容同 26a：筛选、4 条记录（含「最近打开 …」「还没人打开过」）、编辑和撤销、已撤销行变灰 |
| uksev-04-share-public | 甲方展示页总计，内容同 30a：反色总计块、每人合计横条、按天明细表。没有金额，没有邮箱 |

每屏浅色、深色 × 手机 390px（2 倍图）、桌面 1280px，共 16 张，在 png/。sheets/uksev-theme-light.png、sheets/uksev-theme-dark.png 每行一屏，左手机右桌面。

## 交互与动效规范

原则：像精密仪器和印刷版面，动作短、准、有重量。统一一条减速曲线，不回弹，不漂浮。所有动效只改 transform、opacity、clip-path 和颜色，不改 width、height、top、left。滑动指示条的 width 过渡是唯一例外，只发生在 3px 高的指示条上。

### 时间与曲线

| token | 值 | 用在 |
|---|---|---|
| --ease-out | cubic-bezier(0.22, 1, 0.36, 1) | 所有进入、移动、切换 |
| --ease-in | cubic-bezier(0.64, 0, 0.78, 0) | 退出（弹层下滑关闭） |
| --dur-press | 120ms | 按下和松开 |
| --dur-fast | 180ms | 颜色切换、小状态 |
| --dur-panel | 260ms | 弹层、对话框、提示条、指示条滑动 |
| --dur-cross | 160ms | 骨架屏到内容的交叉淡入 |

prefers-reduced-motion: reduce 时，所有过渡和动画时长压到 0.01ms，按下不缩放，进行中标记不呼吸，弹层只做淡入淡出。

### 按压与按钮

- 按下：transform: scale(0.985)，同时颜色反转（实心按钮变成底色加描边，描边按钮变成实心），120ms。松开同样 120ms 回原样。
- 加载：按钮宽度锁住。文字留在排版流里只设 visibility: hidden，中间叠一个 16px 细圈转动，按钮宽度不变，旁边元素不跳。加 aria-busy="true"。
- 禁止：卡片悬停上浮（translateY(-4px) 一类）、悬停放大、悬停阴影。悬停最多改颜色。

### 打卡状态

- 未打卡、进行中、已下班三种状态共用同一个反色块，切换时块不换位置，只换里面的内容：旧内容 180ms 淡出，新内容 180ms 淡入，按钮文字同节奏替换。
- 进行中标记：「进行中」文字前一个 8px 方块，琥珀色，2.4s 一个来回的低频明暗（opacity 1 到 0.35）。用方块不用圆点。
- 计时数字：tabular-nums，每分钟跳一次，不做滚动翻牌，不做逐位动画，数字宽度不变所以不抖。
- 今天的时段：进行中的一段用琥珀色，宽度随时间增长，每分钟更新一次，180ms 过渡。

### 弹层与对话框

- 手机底部弹层：从底部滑入 translateY(100%) 到 0，260ms，曲线 --ease-out；遮罩同步从 0 淡到 1，同一时长同一曲线。关闭反向，用 --ease-in。
- 抓手可下拉关闭：按住抓手向下拖，弹层跟手（拖动时不加过渡），遮罩透明度随拖动距离下降。松手时下拉超过 96px 就关闭，否则弹回原位。
- 桌面对话框：opacity 0 到 1，同时 scale(0.97) 到 1，260ms。
- 弹层打开时锁定背景滚动，焦点进弹层，Esc 和点遮罩关闭，关闭后焦点回到触发按钮。

### 导航、筛选和标签

- 筛选条和展示页成员标签：选中态是下划线 3px 实线，切换时指示条滑到新位置并变到新宽度（transform: translateX 加 width，260ms），不瞬移。文字颜色 180ms 过渡。
- 底栏和桌面顶栏：切换页面时选中项的 3px 实线直接出现在新项上，页面本身用 160ms 淡入。
- 按下导航项：文字颜色变主文字色，120ms。

### 提示条

- 平静的 Notice 出现和消失用帘幕展开：外层 grid-template-rows 从 0fr 到 1fr，内层 clip-path 从 inset(0 0 100% 0) 到 inset(0)，260ms。不用 toast。
- 错误提示同样在页面里出现，不用抖动、不用红色闪烁。

### 加载

- 不用「加载中…」文字。用和最终布局同形状的骨架块：平涂 --soft，低对比，没有扫光。
- 数据到了以后骨架淡出、内容淡入，160ms。加载不到 200ms 就不显示骨架，避免闪一下。

### 演示

html/uksev-motion.html 在浏览器里打开可以试：按压和宽度锁定的加载、滑动指示条、底部弹层（抓手下拉关闭）、桌面对话框、提示条帘幕、骨架屏。逻辑在 motion.js。截图不依赖它。

## 目录

- tokens.css：浅色和深色 token、字体、圆角、动效 token。
- theme.css：4 屏和演示页的布局与组件样式，含减少动态效果的回退。
- motion.js：演示页和标签指示条的交互。
- generate.mjs：生成 4 屏 HTML 和 screens.json，检查「·」「二步」、里程碑名、「确定」。
- render.py：截图、压缩、拼总览。
- html/：4 屏、uksev-motion.html 演示页、index.html 目录。
- png/{light,dark}-{mobile,desktop}/、sheets/。

## 重新生成

在仓库根目录：

    node docs/wireframes/uksev-theme/generate.mjs
    uv run --with playwright --with pillow python docs/wireframes/uksev-theme/render.py

截图时 Chromium 用 LANG=en_GB.UTF-8、locale="en-GB" 启动，关掉过渡、动画、焦点框和悬停，进行中方块定在完全不透明。PNG 压成 256 色。

## 约定

- 虚线琥珀边的「示例数据」「新增」小标签是线框注释，不是界面文案。人名、日期都是示例数据。
- 文案全部沿用已上线 client 和 v1.10 线框，没有新写界面文案。展示页总计块下的「3 人，12-07 至 12-13」是人数加日期区间。
- 时间 24 小时制，时区写「伦敦时间」。
- 管理员导航仍是「打卡 / 成员 / 审批」。
