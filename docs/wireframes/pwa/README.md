# UKSEV 桌面应用图标与安装引导线框（PWA）

本目录交付 UKSEV × 后现代风格的桌面应用图标套组，以及「添加到桌面」安装引导的 3 个高保真线框（`pwa-41a` 至 `pwa-41c`）。视觉沿用现网 UKSEV 体系：`#0a0c0e` 深炭、`#111417`、`#ede7dc` 骨白、`#f4f4f2`、`#e8913c` 琥珀，`0px` 直角、`1px` 发丝线、`3px` 琥珀边条，本地自托管 `Syne` / `Sora` 字体，无任何外部 CDN。

## 目录结构

- `icons/`：图标矢量源码与 PNG（见下表），`showcase.html` 为图标预览页源码
- `html/`：3 个静态线框、`index.html` 索引与合并后的 `client.css`
- `png/{dark,light}-{mobile,desktop}/`：12 张 Chromium 渲染 PNG（手机 `390×844 @2x`，桌面 `1280×800 @1x`，`en-GB` 24 小时制，`Europe/London`）
- `png/icon-showcase.png`：图标预览（深色与浅色底、iOS 圆角方形、Android 圆形与圆角方形裁切、favicon 32px 与 16px）
- `pwa.css`：本目录增量样式（含 Hallmark 印记）
- `generate.mjs`：从 `client/src` 样式与 `v112-38a`、`v111-37a` 线框组装 HTML 与 `screens.json`
- `render.py`：Playwright + Pillow 离线渲染脚本

重新生成（仓库根目录，先 `npm ci`）：

```
node docs/wireframes/pwa/generate.mjs
uv run --with playwright --with pillow python docs/wireframes/pwa/render.py
```

## 图标套组

图形：深炭底上的骨白建筑方框，四边中点各一刻度，中央琥珀时钟指针（分针指向 12，时针指向 3）与骨白方形轴心。无渐变、无圆角。

| 文件 | 尺寸 | 用途 |
| --- | --- | --- |
| `icons/icon.svg` | 512 × 512 viewBox | 主矢量源码，渲染 `icon-192.png`、`icon-512.png`、`apple-touch-icon-180.png` |
| `icons/icon-maskable.svg` | 512 × 512 viewBox | maskable 矢量源码，图形缩至主图的 62.5%，全部落在以 (256, 256) 为圆心、半径 170px 的 66% 安全区内 |
| `icons/favicon.svg` | 32 × 32 viewBox | 浏览器标签图标，去掉刻度的简化版 |
| `icons/icon-192.png` | 192 × 192 | manifest `any` 图标 |
| `icons/icon-512.png` | 512 × 512 | manifest `any` 图标、启动画面 |
| `icons/icon-512-maskable.png` | 512 × 512 | manifest `maskable` 图标 |
| `icons/apple-touch-icon-180.png` | 180 × 180 | iOS 主屏幕图标，整张不透明 `#0A0C0E`，由 iOS 自行裁圆角 |

所有 PNG 均为 8 位 RGB、无透明通道，四角像素都是 `#0A0C0E`，任何裁切都不会露出白边。

### 前景与背景分层（供 v2.0 原生应用复用）

三个 SVG 都拆成两个带 `id` 的图层：

- `<g id="background">`：整张铺满的 `#0A0C0E` 底色，一直画到四边。
- `<g id="foreground">`：骨白方框、刻度、琥珀指针与轴心组成的图形。

`icon-maskable.svg` 的前景用 `transform="translate(256 256) scale(0.625) translate(-256 -256)"` 居中缩小，图形最远点距圆心约 162.6px，小于 170px 安全半径。v2.0 的 Android 自适应图标可直接把 `background` 作为背景层、`foreground` 作为前景层；HarmonyOS 分层图标同样取这两层，前景层保持在安全区内即可。

## 画面清单

| 编号 | 画面 | 说明 |
| --- | --- | --- |
| `pwa-41a` | 打卡页（今天）：可关闭的安装提示条 | 仅在非独立窗口（非 standalone）显示。基于客户端 `.notice`：无外框，左侧 `3px` 琥珀边条。主文案「添加到桌面，像应用一样打开」，按钮「安装应用」与「不再提示」。不使用全屏遮罩。 |
| `pwa-41b` | WebKit 两步安装引导 | 手机为底部抽屉（带拖动把手，底部导航隐藏），桌面为居中 `0px` 弹层。第 1 步「点底部「分享」按钮」，第 2 步「选择「添加到主屏幕」」，配内联 SVG 分享图标与加号方框图标；下方一行「macOS Safari：菜单栏点「文件」→「添加到程序坞」」；按钮「知道了」。 |
| `pwa-41c` | 个人账号：常驻桌面应用入口 | 与 `v111-37a` 一致，在「偏好设置」的「登录状态超时」下新增「桌面应用」一行，按钮「添加到桌面」。下方附一行说明独立窗口状态：「独立窗口运行时　已作为桌面应用运行」（此时该行不再显示按钮）。 |

## 分平台安装流程

| 平台 | v1.x（没有原生安装包） | v2.0 起（配置了原生安装包下载地址） |
| --- | --- | --- |
| Android | 直接显示 Web 版「添加到桌面」提示（`pwa-41a`），Chromium 点「安装应用」拉起浏览器原生安装框 | 先提示下载原生应用：按钮「下载应用」与「暂不安装」；点「暂不安装」后再显示 Web 版「添加到桌面」提示，可点「不再提示」 |
| HarmonyOS | 直接显示 Web 版「添加到桌面」提示 | 同 Android：先提示下载原生 HAP（「下载应用」与「暂不安装」），拒绝后回落到 Web 版「添加到桌面」提示 |
| iOS / iPadOS | 直接打开两步「添加到主屏幕」引导（`pwa-41b`） | 同 v1.x，默认走 Web App 引导 |
| macOS Safari | 打开 `pwa-41b`，按其中 macOS 一行操作 | 同 v1.x |
| 桌面 Chromium（Chrome / Edge） | 「安装应用」拉起浏览器原生安装框 | 同 v1.x |

补充规则：

- 原生安装包下载地址由配置给出；地址为空时一律按 v1.x 处理，直接显示 Web 版提示。
- 「不再提示」写入本地存储，之后不再出现提示条；「个人账号」里的「桌面应用」入口常驻。
- 以独立窗口运行时（`display-mode: standalone`，iOS 为 `navigator.standalone === true`）不显示提示条，「桌面应用」一行显示「已作为桌面应用运行」。
- Android 或 HarmonyOS 设备上若已安装原生应用，由原生应用自行处理，网页不再提示。

`pwa-41a` 与 `pwa-41c` 画的是 v1.x 的 Web 版提示。v2.0 的原生应用提示沿用同一条提示条样式，只把按钮换成「下载应用」与「暂不安装」。

## 平台识别

- iOS / iPadOS：UA 含 `iPhone`、`iPad`、`iPod`；iPadOS 桌面模式 UA 为 Macintosh 且 `navigator.maxTouchPoints > 1`。所有 iOS 浏览器内核都是 WebKit，统一走 `pwa-41b`。
- macOS Safari：UA 含 `Macintosh` 与 `Safari`，且不含 `Chrome`、`Chromium`、`Edg`。
- Android：UA 含 `Android` 且不含 `HarmonyOS`。
- HarmonyOS：UA 含 `HarmonyOS` 或 `OpenHarmony`。
- Chromium 安装能力：监听 `beforeinstallprompt`，阻止默认小横幅并保存事件，点「安装应用」时调用 `prompt()`。没有该事件且不是 WebKit 时，「安装应用」改为打开浏览器菜单说明。

## manifest.webmanifest

建议放在站点根目录，图标放到 `/icons/`：

```json
{
  "name": "工时账本",
  "short_name": "工时账本",
  "lang": "zh-CN",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "theme_color": "#0a0c0e",
  "background_color": "#0a0c0e",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512-maskable.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

## HTML `<head>`

```html
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" type="image/svg+xml" href="/icons/favicon.svg" />
<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon-180.png" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="工时账本" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#f4f4f2" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#0a0c0e" media="(prefers-color-scheme: dark)" />
```

现有 `client/public/favicon.svg` 仍是旧配色，接入 PWA 时用本目录的 `icons/favicon.svg` 替换。

## 独立窗口安全区

`viewport-fit=cover` 让页面延伸到刘海与底部横条之下，固定的顶栏和底栏需要补安全区：

```css
.top {
  padding-top: env(safe-area-inset-top);
}
.nav {
  padding-bottom: env(safe-area-inset-bottom);
}
.dialog {
  padding-bottom: calc(24px + env(safe-area-inset-bottom));
}
```

左右两侧同理可用 `env(safe-area-inset-left)` 与 `env(safe-area-inset-right)`。非独立窗口中这些值为 `0`，不影响现有布局。状态栏样式用 `black-translucent` 时，顶栏背景需覆盖 `env(safe-area-inset-top)` 区域。

Service Worker 仅用于满足安装条件，不缓存 `/api/*`。
