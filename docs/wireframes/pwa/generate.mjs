#!/usr/bin/env node
// PWA wireframes generator: UKSEV install notice (41a), WebKit 2-step install guide sheet (41b), personal account desktop-app row (41c).
// Reuses the shipped v1.12 clock page (v112-38a) and the v1.11 personal account page (v111-37a) verbatim, adding only the PWA pieces.
// Writes html/ (one file per screen, plus index.html), html/client.css (copied from client/src/styles.css +
// client/src/app.css + client/src/share/share.css) and screens.json.
// Usage (from the repo root): node docs/wireframes/pwa/generate.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const out = join(here, "html");
mkdirSync(out, { recursive: true });

writeFileSync(
  join(out, "client.css"),
  "/* Copied by generate.mjs from client/src/styles.css, client/src/app.css and client/src/share/share.css. Do not edit; regenerate. */\n" +
    readFileSync(join(root, "client/src/styles.css"), "utf8") +
    "\n" +
    readFileSync(join(root, "client/src/app.css"), "utf8") +
    "\n" +
    readFileSync(join(root, "client/src/share/share.css"), "utf8")
);

let extraCss = '';
const head = (title) =>
  '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>' +
  title +
  '</title><link rel="stylesheet" href="client.css">' + extraCss + '<link rel="stylesheet" href="../pwa.css"></head>\n';

const bodyOf = (rel) => {
  const s = readFileSync(join(here, rel), "utf8");
  return s.slice(s.indexOf("<body"));
};
const must = (s, needle) => {
  if (!s.includes(needle)) throw new Error("anchor not found: " + needle);
  return s;
};

const ICON_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const icon = (d, size = 16) => '<svg width="' + size + '" height="' + size + '" ' + ICON_ATTRS + ">" + d + "</svg>";
// small UKSEV app mark (same geometry as icons/favicon.svg)
const MARK =
  '<svg class="pwa-mark" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" fill="#0A0C0E"/><path d="M4.5 4.5H27.5V27.5H4.5Z" fill="none" stroke="#F4F4F2" stroke-width="3"/><path d="M16 16V9.5M16 16H22" fill="none" stroke="#E8913C" stroke-width="3"/><rect x="14.5" y="14.5" width="3" height="3" fill="#F4F4F2"/></svg>';
const DOWNLOAD = icon('<path d="M12 4v11" /><path d="M7.5 10.5L12 15l4.5-4.5" /><path d="M5 19h14" />', 18);
const SHARE = icon('<path d="M12 3.5v11" /><path d="M8.5 7L12 3.5 15.5 7" /><path d="M8 10H5.5v10.5h13V10H16" />', 22);
const PLUS_SQUARE = icon('<rect x="3.5" y="3.5" width="17" height="17" /><path d="M12 8v8M8 12h8" />', 22);

// 41a: clock page with the dismissible install Notice bar (non-standalone only)
function screen41a() {
  let b = bodyOf("../v112/html/v112-38a.html");
  const anchor = '<div class="cols wide-l">';
  must(b, anchor);
  const notice =
    '<aside class="notice pwa-notice" role="region" aria-label="添加到桌面">' +
    MARK +
    '<div class="pwa-notice-txt"><b>添加到桌面，像应用一样打开</b><span>从桌面图标直接进入打卡页，独立窗口显示。</span></div>' +
    '<div class="pwa-notice-act"><button type="button" class="btn sm">安装应用</button><button type="button" class="btn ghost sm">不再提示</button></div>' +
    "</aside>";
  return b.replace(anchor, notice + anchor);
}

// 41b: WebKit (iOS / macOS Safari) 2-step guide sheet over the clock page
function screen41b() {
  const b = bodyOf("../v112/html/v112-38a.html").replace('<body class="has-nav">', '<body class="has-nav sheet-open">');
  const sheet =
    '<div class="layer open"><div class="scrim"></div>' +
    '<div class="dialog pwa-guide" role="dialog" aria-modal="true" aria-labelledby="pwa-guide-h">' +
    '<div class="grab"></div>' +
    '<div class="sheet-title pwa-guide-head">' + MARK.replace('width="28" height="28"', 'width="36" height="36"') + '<h2 id="pwa-guide-h">添加到主屏幕</h2></div>' +
    '<p class="pwa-guide-lede">在 Safari 里分两步，把工时账本放到主屏幕。</p>' +
    '<ol class="pwa-steps">' +
    '<li><span class="pwa-step-ico">' + SHARE + '</span><span class="pwa-step-txt"><span class="pwa-step-n">第 1 步</span>点底部「分享」按钮</span></li>' +
    '<li><span class="pwa-step-ico">' + PLUS_SQUARE + '</span><span class="pwa-step-txt"><span class="pwa-step-n">第 2 步</span>选择「添加到主屏幕」</span></li>' +
    "</ol>" +
    '<p class="pwa-mac">macOS Safari：菜单栏点「文件」→「添加到程序坞」</p>' +
    '<div class="actions end"><button type="button" class="btn">知道了</button></div>' +
    "</div></div>";
  return b.replace("</body>", sheet + "</body>");
}

// 41c: personal account page (v111-37a) with the permanent desktop-app row under preferences
function screen41c() {
  let b = bodyOf("../v111/html/v111-37a.html");
  const anchor = '</section><div class="stack"><section class="card"><h2>登录与安全</h2>';
  // insert before the preferences section closes: find the security card and walk back to the preceding </section>
  const sec = b.indexOf('<section class="card"><h2>登录与安全</h2>');
  if (sec < 0) throw new Error("security card not found");
  const close = b.lastIndexOf("</section>", sec);
  const row =
    '<div class="setrow pwa-row"><div class="txt"><h3>桌面应用</h3>' +
    '<p class="note">把工时账本添加到桌面，像应用一样从桌面图标打开。</p>' +
    '<p class="pwa-standalone"><span class="pwa-standalone-k">独立窗口运行时</span>已作为桌面应用运行</p>' +
    '</div><div class="act"><button type="button" class="btn ghost sm">添加到桌面</button></div></div>';
  b = b.slice(0, close) + row + b.slice(close);
  // carry the v1.11 preference styles, then pwa.css
  return { body: b };
}

const s41c = screen41c().body;
const screens = [
  { id: "pwa-41a", label: "打卡页：可关闭的添加到桌面提示条", sheet: false, html: screen41a() },
  { id: "pwa-41b", label: "WebKit 两步添加到主屏幕引导（iOS 抽屉，桌面弹层）", sheet: true, html: screen41b() },
  { id: "pwa-41c", label: "个人账号：偏好设置下常驻桌面应用入口", sheet: false, html: s41c },
];

for (const s of screens) {
  extraCss = s.id === "pwa-41c" ? '<link rel="stylesheet" href="../../v111/v111.css">' : '<link rel="stylesheet" href="../../v112/v112.css">';
  const html = head(s.id + " " + s.label) + s.html;
  writeFileSync(join(out, s.id + ".html"), html);
}
writeFileSync(join(here, "screens.json"), JSON.stringify(screens.map(({ html, ...r }) => r), null, 2) + "\n");
writeFileSync(
  join(out, "index.html"),
  (extraCss = "", head("PWA 线框")) +
    '<body><main class="shell"><h1>PWA 线框</h1><ul>' +
    screens.map((s) => '<li><a href="' + s.id + '.html">' + s.id + " " + s.label + "</a></li>").join("") +
    "</ul></main></body></html>\n"
);
console.log("wrote", screens.length, "screens");
