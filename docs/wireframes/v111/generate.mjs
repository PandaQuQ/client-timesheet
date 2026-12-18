#!/usr/bin/env node
// v1.11 wireframes generator: personal account page with preferences (interface language + session timeout), and the
// language switcher on signed-out pages. Writes html/ (one file per screen, plus index.html), html/client.css
// (a copy of the shipped client/src/styles.css + client/src/app.css) and screens.json.
// Usage (from the repo root): node docs/wireframes/v111/generate.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const out = join(here, "html");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "client.css"),
  "/* Copied by generate.mjs from client/src/styles.css and client/src/app.css. Do not edit; regenerate. */\n" +
  readFileSync(join(root, "client/src/styles.css"), "utf8") + "\n" + readFileSync(join(root, "client/src/app.css"), "utf8"));

const icon = (d, size = 16) => '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
const INFO = icon('<circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.5" />');
const CHEV = icon('<path d="M7 10l5 5 5-5" />', 16);
const BACK = icon('<path d="M14 6l-6 6 6 6" />', 16);

const head = (title) => '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>' + title + '</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../v111.css"></head>\n';

const appHeader = () => '<header class="top"><div class="brand">工时账本<small>团队版</small></div><nav class="nav" aria-label="主导航"><a href="#">今天</a><a href="#">记录</a><a href="#">报销</a></nav><div class="who"><a class="nm on" href="#" aria-current="page">成员 B</a></div></header>';

const LANGS = [["auto", "自动"], ["zh-CN", "简体中文"], ["zh-HK", "繁體中文"], ["en-GB", "English"], ["hi", "हिन्दी"]];
const langChips = (sel) => '<div class="opts" role="radiogroup" aria-label="界面语言">' + LANGS.map(([k, l]) =>
  '<button type="button" role="radio" aria-checked="' + (k === sel) + '"' + (k === "hi" ? ' lang="hi"' : k === "zh-HK" ? ' lang="zh-HK"' : "") + ">" + l + "</button>").join("") + "</div>";

const EFFECT = "无操作超过该时长后需重新登录。新登录立即生效；已登录会话在下次操作时按新时长校验。";

function account({ notice, timeout }) {
  return '<body class="has-nav">' + appHeader() + '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "返回</a>" +
    (notice ? '<div class="notice-curtain"><div class="notice-curtain-inner"><div class="notice info" role="status">' + INFO + "<div><b>" + notice + "</b></div></div></div></div>" : "") +
    '<div class="head"><h1>个人账号</h1><p class="acct-meta"><span>成员 B</span><span>员工</span><span>登录邮箱 b@example.com</span></p></div>' +
    '<div class="stack">' +
    '<section class="card"><h2>资料</h2><div class="setrow"><div class="txt"><h3>显示名</h3><p>成员 B</p></div><div class="act"><button type="button" class="btn ghost sm">修改</button></div></div></section>' +
    '<section class="card"><h2>偏好设置</h2>' +
    '<div class="pref"><h3 id="lang-h">界面语言</h3>' + langChips("auto") + '<p class="note">跟随浏览器语言（当前：简体中文），保存后在所有设备生效。</p></div>' +
    '<div class="setrow"><div class="txt"><h3>登录状态超时</h3><p class="val">' + timeout + '</p><p class="note">' + EFFECT + '</p></div><div class="act"><button type="button" class="btn ghost sm" aria-haspopup="dialog">修改</button></div></div>' +
    "</section></div>" +
    '<div class="stack"><section class="card"><h2>登录与安全</h2>' +
    '<div class="setrow"><div class="txt"><h3>密码</h3><p>修改后，其他设备都要重新登录。</p></div><div class="act"><button type="button" class="btn ghost sm">修改密码</button></div></div>' +
    '<div class="setrow"><div class="txt"><h3>两步验证</h3><p>没开两步验证</p></div><div class="act"><button type="button" class="btn ghost sm">开启两步验证</button></div></div>' +
    '<div class="setrow"><div class="txt"><h3>退出登录</h3><p>退出这台设备。</p></div><div class="act"><button type="button" class="btn ghost sm">退出登录</button></div></div>' +
    '<div class="setrow"><div class="txt"><h3>退出所有设备</h3><p>所有设备都要重新登录。</p></div><div class="act"><button type="button" class="btn ghost sm">退出所有设备</button></div></div>' +
    "</section></div></main></body></html>\n";
}

function sheet() {
  const presets = ["4 小时", "12 小时", "24 小时", "7 天", "30 天"];
  return '<body class="has-nav sheet-open">' + appHeader() + '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "返回</a>" +
    '<div class="head"><h1>个人账号</h1><p class="acct-meta"><span>成员 B</span><span>员工</span><span>登录邮箱 b@example.com</span></p></div>' +
    '<div class="stack"><section class="card"><h2>资料</h2><div class="setrow"><div class="txt"><h3>显示名</h3><p>成员 B</p></div></div></section>' +
    '<section class="card"><h2>偏好设置</h2><div class="pref"><h3>界面语言</h3>' + langChips("auto") + "</div></section></div></main>" +
    '<div class="layer open"><div class="scrim"></div><div class="dialog" role="dialog" aria-modal="true" aria-label="修改登录状态超时"><div class="grab"></div>' +
    '<div class="sheet-title"><h2>修改登录状态超时</h2></div>' +
    '<div class="dur-group"><span class="lab" id="pre-lab">常用时长</span><div class="opts" role="group" aria-labelledby="pre-lab">' +
    presets.map((p) => '<button type="button" aria-pressed="false">' + p + "</button>").join("") + "</div></div>" +
    '<div class="dur-group"><label class="lab" for="dur-n" style="font-size:13px;font-weight:500;color:var(--ink-2)">自定义</label><div class="custom"><input id="dur-n" type="text" inputmode="numeric" value="6" aria-describedby="dur-hint"><div class="seg" role="radiogroup" aria-label="单位"><button type="button" role="radio" aria-checked="true" class="on">小时</button><button type="button" role="radio" aria-checked="false">天</button></div></div><p class="effect" id="dur-hint">可填 1 小时至 30 天的整数。</p></div>' +
    '<p class="effect">' + EFFECT + "</p>" +
    '<div class="actions end"><button type="button" class="btn ghost">取消</button><button type="button" class="btn">保存设置</button></div>' +
    "</div></div></body></html>\n";
}

function login() {
  const items = LANGS.map(([k, l]) => {
    const sub = k === "auto" ? "<small>跟随浏览器（当前：简体中文）</small>" : "";
    const lang = k === "hi" ? ' lang="hi"' : k === "zh-HK" ? ' lang="zh-HK"' : "";
    return '<button type="button" role="menuitemradio" aria-checked="' + (k === "auto") + '"' + lang + "><span>" + l + "</span>" + sub + "</button>";
  }).join("");
  return '<body class="login-page"><header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
    '<div class="lang"><button type="button" class="langbtn" aria-haspopup="menu" aria-expanded="true" aria-label="界面语言：自动"><span>简体中文</span>' + CHEV + "</button>" +
    '<div class="langmenu" role="menu" aria-label="界面语言">' + items + "</div></div></header>" +
    '<main class="login"><aside class="panel" aria-hidden="true"><div class="big-mark">工时<br>账本</div><div class="foot"><span>团队版</span><span>伦敦时间</span></div></aside>' +
    '<div class="form-col"><div class="form-wrap"><div class="head"><h1>登录</h1><p class="lede">用邮箱和密码登录。</p></div><form class="form" onsubmit="return false">' +
    '<div class="fld"><label for="email">邮箱</label><input id="email" type="email" autocomplete="username"></div>' +
    '<div class="fld"><label for="pw">密码</label><input id="pw" type="password" autocomplete="current-password"></div>' +
    '<div class="ts-slot" role="img" aria-label="人机验证位置"><span>人机验证位置</span><span>Cloudflare Turnstile</span></div>' +
    '<button type="button" class="btn big block">登录</button>' +
    '<p class="hintline">忘记密码？找管理员要一个重置码，<a href="#">在这里输入</a>。</p><p class="hintline">有注册码？<a href="#">去注册</a></p>' +
    "</form></div></div></main></body></html>\n";
}

const screens = [
  { id: "v111-37a", label: "个人账号页：偏好设置（界面语言、登录状态超时）", sheet: false, html: account({ timeout: "7 天（默认）" }) },
  { id: "v111-37b", label: "修改登录状态超时（弹层，自定义 6 小时）", sheet: true, html: sheet() },
  { id: "v111-37c", label: "保存成功：已更新登录状态超时时长", sheet: false, html: account({ notice: "已更新登录状态超时时长。", timeout: "6 小时" }) },
  { id: "v111-37d", label: "登录页：顶栏语言切换（展开）", sheet: false, html: login() },
];
for (const s of screens) writeFileSync(join(out, s.id + ".html"), head(s.id + " " + s.label) + s.html);
writeFileSync(join(here, "screens.json"), JSON.stringify(screens.map(({ html, ...r }) => r), null, 2) + "\n");
writeFileSync(join(out, "index.html"), head("v1.11 线框") + "<body><main class=\"shell\"><h1>v1.11 线框</h1><ul>" + screens.map((s) => '<li><a href="' + s.id + '.html">' + s.id + " " + s.label + "</a></li>").join("") + "</ul></main></body></html>\n");
console.log("wrote", screens.length, "screens");
