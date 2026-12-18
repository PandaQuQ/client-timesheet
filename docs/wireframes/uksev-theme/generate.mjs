#!/usr/bin/env node
// UKSEV theme wireframes generator. Writes html/ (4 screens, a motion demo, index) and screens.json.
// Usage (from the repo root): node docs/wireframes/uksev-theme/generate.mjs
// Copy is taken from the shipped client (04a login, 26a share admin list, 30a share totals) and the v1.10 wireframe
// 34a (admin clock page with 我的记录 / 我的报销). Sample data is labelled 示例数据.
import { writeFileSync, mkdirSync, readdirSync, unlinkSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "html");
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.endsWith(".html") && f.startsWith("uksev-0")) unlinkSync(join(out, f));

const svg = (d, size = 18) =>
  '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' + d + "</svg>";
const I = {
  back: svg('<path d="M14 6l-6 6 6 6" />', 16),
  chevR: svg('<path d="M10 7l5 5-5 5" />', 18),
};
const SAMPLE = '<span class="wf">示例数据</span>';
const NEW = '<span class="wf">新增</span>';

const SCREENS = [
  { id: "uksev-01-login", label: "登录页" },
  { id: "uksev-02-clock", label: "管理员打卡页（进行中）" },
  { id: "uksev-03-share-admin", label: "展示页管理列表" },
  { id: "uksev-04-share-public", label: "甲方展示页，总计" },
];

function header(nav) {
  if (nav === null) return '<header class="top"><div class="brand">工时账本</div></header>';
  if (nav === "login") return '<header class="top"><div class="brand">工时账本<small>团队版</small></div></header>';
  const items = ["打卡", "成员", "审批"];
  return (
    '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
    '<nav class="nav" aria-label="主导航">' + items.map((t) => '<a href="#"' + (t === nav ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") + "</nav>" +
    '<div class="who"><span class="nm">管理员 A</span></div></header>'
  );
}
function bnav(on) {
  return '<nav class="bnav" aria-label="主导航">' + ["打卡", "成员", "审批"].map((t) => '<a href="#"' + (t === on ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") + "</nav>";
}
function doc({ id, title, nav, body, bodyClass = "" }) {
  const cls = [nav && nav !== "login" ? "has-nav" : "", nav === null ? "public" : "", bodyClass].filter(Boolean).join(" ");
  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">' +
    "<title>" + id + " " + title + "</title>" +
    '<link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../theme.css"></head>\n' +
    '<body class="' + cls + '" data-screen="' + id + '">' + header(nav) + body +
    (nav && nav !== "login" ? bnav(nav) : "") +
    '<script src="../motion.js"></script>' +
    "</body></html>\n"
  );
}

// ---------- 01 login ----------
const login = doc({
  id: "uksev-01-login", title: "登录", nav: "login", bodyClass: "login-page",
  body:
    '<main class="login">' +
    '<aside class="panel" aria-hidden="true"><div class="big-mark">工时<br>账本</div>' +
    '<div class="foot"><span>团队版</span><span>伦敦时间</span></div></aside>' +
    '<div class="form-col"><div class="form-wrap">' +
    '<div class="head"><h1>登录</h1><p class="lede">用邮箱和密码登录。</p></div>' +
    '<form class="form" onsubmit="return false">' +
    '<div class="fld"><label for="email">邮箱</label><input id="email" type="email" autocomplete="username"></div>' +
    '<div class="fld"><label for="pw">密码</label><input id="pw" type="password" autocomplete="current-password"></div>' +
    '<div class="ts" role="img" aria-label="人机验证位置"><span>人机验证位置</span><span>Cloudflare Turnstile</span></div>' +
    '<button type="button" class="btn big" data-demo-loading><span>登录</span><i class="spin" aria-hidden="true"></i></button>' +
    "</form>" +
    '<div class="links"><p>忘记密码？找管理员要一个重置码，<a href="#">在这里输入</a>。</p><p>有注册码？<a href="#">去注册</a></p></div>' +
    "</div></div></main>",
});

// ---------- 02 admin clock, running ----------
const week = [["8h", 62], ["8h", 62], ["6h", 47], ["2h", 16], ["8h", 62], ["", 3], ["", 3]];
const wd = ["一", "二", "三", "四", "五", "六", "日"];
const clock = doc({
  id: "uksev-02-clock", title: "打卡", nav: "打卡",
  body:
    '<main class="shell"><div class="head"><h1>打卡</h1><p class="lede">12 月 13 日 周日</p></div>' +
    '<div class="cols"><div class="stack">' +
    '<section class="inv clock" aria-label="打卡">' +
    '<div class="clock-top"><span class="k">伦敦时间，12 月 13 日 周日</span><span class="live"><i aria-hidden="true"></i>进行中</span></div>' +
    '<div class="time" aria-label="现在时间">09:12</div>' +
    '<div class="state">从 <b>09:00</b> 开始，已上班 <b>12m</b></div>' +
    '<div class="clock-actions"><button type="button" class="btn big"><span>下班打卡</span><i class="spin" aria-hidden="true"></i></button>' +
    '<button type="button" class="btn text">撤销这次打卡</button></div>' +
    '<div class="note"><label for="clock-note">备注（可选）</label><input id="clock-note" type="text" placeholder="例如：现场巡检"></div>' +
    "</section>" +
    '<section class="sec"><div class="sec-head"><h2>今天的时段</h2>' + SAMPLE + "</div>" +
    '<div class="tl"><div class="tl-track" role="img" aria-label="今天的时段"><i class="run" style="--x:37.5%;--w:0.83%"></i></div>' +
    '<div class="tl-axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div></section>' +
    '<div class="notice-line" role="status"><b>管理员改自己的记录，直接改。</b><span>不用发修改申请。每次修改都会写进修改记录。</span></div>' +
    '<section class="sec" aria-label="我的"><ul class="rows">' +
    '<li><a class="row-link" href="#"><span class="main"><span class="t">我的记录' + NEW + '</span><span class="s">查看和修改自己的工时</span></span><span class="go">' + I.chevR + "</span></a></li>" +
    '<li><a class="row-link" href="#"><span class="main"><span class="t">我的报销' + NEW + '</span><span class="s">提交和查看自己的报销</span></span><span class="go">' + I.chevR + "</span></a></li>" +
    "</ul></section>" +
    "</div>" +
    '<div class="stack"><section class="sec"><div class="sec-head"><h2>本周</h2><span class="muted small">12-07 至 12-13</span></div>' +
    '<div class="week">' + week.map(([v, h], i) => '<div class="d' + (i === 6 ? " now" : "") + '"><span class="v">' + v + '</span><div class="b' + (v ? "" : " zero") + '" style="height:' + h + 'px"></div><span>' + wd[i] + "</span></div>").join("") + "</div>" +
        '<div class="sumline"><span class="muted">本周已记</span><span class="big">32h</span></div>' + SAMPLE +
    "</section></div></div></main>",
});

// ---------- 03 share admin list ----------
const stamp = (t, tone) => '<span class="stamp ' + tone + '">' + t + "</span>";
const prow = (title, st, l2, l3, acts, faded) =>
  '<li' + (faded ? ' class="faded"' : "") + '><div class="main"><span class="t">' + title + st + "</span>" +
  '<span class="s">' + l2.map((x) => "<span>" + x + "</span>").join("") + "</span>" +
  '<span class="s dim">' + l3.map((x) => "<span>" + x + "</span>").join("") + "</span></div>" +
  (acts ? '<div class="row-act">' + acts + "</div>" : "<div></div>") + "</li>";
const edit = '<button type="button" class="btn ghost sm">编辑</button>';
const revoke = '<button type="button" class="btn danger sm">撤销</button>';
const shareAdmin = doc({
  id: "uksev-03-share-admin", title: "展示页", nav: "成员",
  body:
    '<main class="shell"><a class="back" href="#">' + I.back + "成员</a>" +
    '<div class="head row"><h1>展示页</h1><button type="button" class="btn sm">新建展示页</button></div>' +
    '<p class="lede">链接只在新建时显示一次，丢了就撤销，再新建一个。</p>' +
    '<div class="utabs" role="group" aria-label="筛选"><button type="button" class="on">全部</button><button type="button">有效</button><button type="button">已过期</button><button type="button">已撤销</button><span class="ind" aria-hidden="true"></span></div>' +
    '<section><ul class="plist">' +
    prow("12 月第 2 周工时", stamp("有效", "ok"), ["成员 B、成员 C、成员 D", "12-07 至 12-13"], ["01-12 11:40 前有效（伦敦时间）", "最近打开 12-13 09:12"], edit + revoke) +
    prow("11 月工时", stamp("有效", "ok"), ["成员 B、成员 C", "11-01 至 11-30"], ["永不过期", "最近打开 12-02 16:20"], edit + revoke) +
    prow("10 月工时", stamp("已过期", "warn"), ["成员 B、成员 C、成员 D", "10-01 至 10-31"], ["11-30 11:40 已过期（伦敦时间）", "还没人打开过"], edit) +
    prow("9 月试用期工时", stamp("已撤销", "mute"), ["成员 B、成员 C", "09-01 至 09-30"], ["管理员 A 在 10-05 14:08 撤销（伦敦时间）", "最近打开 10-04 10:15"], "", true) +
    '</ul><p style="margin-top:12px">' + SAMPLE + "</p></section></main>",
});

// ---------- 04 public share page, totals ----------
const people = [["成员 B", "44h 30m", 100], ["成员 C", "21h 30m", 48], ["成员 D", "16h", 36]];
const days = [
  ["12-07 周一", "8h", "8h", "—", "16h"],
  ["12-08 周二", "8h 30m", "6h", "—", "14h 30m"],
  ["12-09 周三", "8h", "—", "8h", "16h"],
  ["12-10 周四", "8h", "4h", "8h", "20h"],
  ["12-11 周五", "10h", "3h 30m", "—", "13h 30m"],
  ["12-12 周六", "2h", "—", "—", "2h"],
  ["12-13 周日", "—", "—", "—", "0h"],
];
const names = ["成员 B", "成员 C", "成员 D"];
const uc = (n, v) => '<span class="uc' + (v === "—" ? " z" : "") + '"><span class="un">' + n + "</span> <b>" + v + "</b></span>";
const sharePublic = doc({
  id: "uksev-04-share-public", title: "展示页：总计", nav: null,
  body:
    '<main class="shell share"><div class="head"><h1>12 月第 2 周工时</h1><p class="meta"><span>12-07 至 12-13</span><span>按伦敦时间</span><span>数据截至 12-13 11:00</span>' + SAMPLE + "</p></div>" +
    '<nav class="utabs noline" aria-label="展示页标签"><a href="#" class="on" aria-current="page">总计</a><a href="#">成员 B</a><a href="#">成员 C</a><a href="#">成员 D</a><span class="ind" aria-hidden="true"></span></nav>' +
    '<section class="totals"><div class="inv"><span class="lbl">全员总计</span><span class="sub">3 人，12-07 至 12-13</span><span class="grand">82h</span></div>' +
    '<ul class="people">' + people.map(([n, h, w], i) => '<li><span class="t">' + n + '</span><span class="hours">' + h + '</span><span class="bar' + (i === 0 ? " lead" : "") + '" aria-hidden="true"><i style="--w:' + w + '%"></i></span></li>').join("") + "</ul></section>" +
    '<section class="sec"><div class="sec-head"><h2>按天明细</h2></div><div class="daytable" style="--n:3">' +
    '<div class="dayhead" aria-hidden="true"><span>日期</span>' + names.map((n) => '<span class="hc">' + n + "</span>").join("") + '<span class="hc">合计</span></div>' +
    '<ul class="dayrows">' + days.map((d) => '<li class="dayrow' + (d[4] === "0h" ? " zero" : "") + '"><span class="dd">' + d[0] + '</span><span class="ucs">' + [1, 2, 3].map((k) => uc(names[k - 1], d[k])).join("") + '</span><span class="dt">' + d[4] + "</span></li>").join("") + "</ul></div></section></main>",
});

for (const [s, html] of [[SCREENS[0], login], [SCREENS[1], clock], [SCREENS[2], shareAdmin], [SCREENS[3], sharePublic]]) {
  writeFileSync(join(out, s.id + ".html"), html);
}
writeFileSync(join(here, "screens.json"), JSON.stringify(SCREENS, null, 2) + "\n");

const banned = [/\u00b7/, /二步/, /\bM[1-5]\b/, /确定/, /\/share\//];
for (const s of SCREENS) {
  const html = readFileSync(join(out, s.id + ".html"), "utf8");
  for (const re of banned) if (re.test(html)) throw new Error(s.id + " contains banned pattern " + re);
}
console.log("wrote " + SCREENS.length + " screens");
