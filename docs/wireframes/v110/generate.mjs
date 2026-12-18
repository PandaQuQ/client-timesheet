#!/usr/bin/env node
// v1.10 wireframes generator: admin personal 记录 / 报销 entry, and self-void of one's own punch.
// Writes html/ (one file per screen, plus index.html), client.css (a copy of the shipped client's styles.css + app.css)
// and screens.json. v110.css (wireframe-only rules) is kept by hand.
// Usage (from the repo root): node docs/wireframes/v110/generate.mjs
// Sources: contract v1.10 (PM decision 2026-12-18), POST /api/time-entries/:id/self-void, audit time_entry.self_voided.
// Anything the SPEC does not word is listed in README.md under 「UI 补的文案」.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const out = join(here, "html");
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) if (f.endsWith(".html")) unlinkSync(join(out, f));

const clientCss =
  "/* Copied by generate.mjs from client/src/styles.css and client/src/app.css. Do not edit; regenerate. */\n" +
  readFileSync(join(root, "client/src/styles.css"), "utf8") +
  "\n" +
  readFileSync(join(root, "client/src/app.css"), "utf8");
writeFileSync(join(out, "client.css"), clientCss);

// ---------- icons (same glyphs as client/src/components/Icon.tsx) ----------
const svg = (d, size = 16) =>
  '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
const I = {
  back: svg('<path d="M14 6l-6 6 6 6" />'),
  warn: svg('<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />'),
  info: svg('<circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.5" />'),
  chevR: svg('<path d="M10 7l5 5-5 5" />', 18),
  plus: svg('<path d="M12 5v14M5 12h14" />'),
};

// ---------- building blocks ----------
const SAMPLE = '<span class="wf">示例数据</span>';
const NEW = '<span class="wf">新增</span>';
const tag = (text, tone = "") => '<span class="' + (tone ? "tag " + tone : "tag") + '">' + text + "</span>";
const notice = (tone, inner) =>
  '<div class="' + (tone === "warn" ? "notice" : "notice " + tone) + '" role="status">' + (tone === "bad" ? I.warn : I.info) + "<div>" + inner + "</div></div>";
const back = (label, href) => '<a class="back" href="' + href + '">' + I.back + label + "</a>";
const btn = (label, cls = "", attrs = "") => '<button type="button" class="btn' + (cls ? " " + cls : "") + '"' + attrs + ">" + label + "</button>";
const CITY = "伦敦";
const DAY = "12 月 13 日 周日";

const ADMIN_NAV = [["打卡", "v110-34a.html"], ["成员", "#"], ["审批", "#"]];
const EMPLOYEE_NAV = [["今天", "v110-35a.html"], ["记录", "#"], ["报销", "#"]];

function header(role, on) {
  const items = role === "admin" ? ADMIN_NAV : EMPLOYEE_NAV;
  const who = role === "admin" ? "管理员 A" : "成员 B";
  return (
    '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
    '<nav class="nav" aria-label="主导航">' + items.map(([t, h]) => '<a href="' + h + '"' + (t === on ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") + "</nav>" +
    '<div class="who"><span class="nm">' + who + "</span></div></header>"
  );
}

function doc({ id, title, role, on, main, sheet = "" }) {
  const cls = [sheet ? "sheet-open" : "has-nav"].join(" ");
  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">' +
    "<title>" + id + " " + title + "</title>" +
    '<link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../v110.css"></head>\n' +
    '<body class="' + cls + '" data-screen="' + id + '">' +
    header(role, on) +
    main +
    (sheet ? '<div class="scrim"></div><div class="dialog" role="dialog" aria-modal="true" aria-label="' + title + '"><div class="grab"></div>' + sheet + "</div>" : "") +
    "</body></html>\n"
  );
}

function sheetBody({ title, body, actions }) {
  return (
    '<div class="sheet-title"><h2>' + title + "</h2></div>" +
    '<div class="sbody"><p>' + body + "</p></div>" +
    '<div class="actions end">' + actions.map(([t, c]) => btn(t, c)).join("") + "</div>"
  );
}

// ---------- clock page pieces (same markup as client/src/app/ClockPage.tsx) ----------
function timeline(segs) {
  return (
    '<div class="tl"><div class="tl-track" role="img" aria-label="今天的时段">' +
    segs.map((s) => '<div class="tl-seg' + (s.live ? " live" : "") + '" style="left:' + s.left + "%;width:" + s.width + '%">' + (s.label || "") + "</div>").join("") +
    '</div><div class="tl-axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>'
  );
}
function week(days, total) {
  const chars = ["一", "二", "三", "四", "五", "六", "日"];
  return (
    '<div class="card"><div class="sec-head"><h2>本周</h2><span class="muted small">12-07 至 12-13</span></div><div class="week">' +
    days.map((d, i) => {
      const h = d.m > 0 ? Math.max(4, Math.round((Math.min(d.m, 720) / 480) * 62)) : 3;
      return '<div class="d' + (i === 6 ? " now" : "") + '"><span class="v">' + (d.m > 0 ? d.v : "") + '</span><div class="' + (d.m > 0 ? "b" : "b zero") + '" style="height:' + h + 'px"></div><span>' + chars[i] + "</span></div>";
    }).join("") +
    '</div><div class="sumline"><span class="muted">本周已记</span><span class="big">' + total + "</span></div>" + SAMPLE + "</div>"
  );
}
const WEEK_A = [{ m: 480, v: "8h" }, { m: 480, v: "8h" }, { m: 360, v: "6h" }, { m: 120, v: "2h" }, { m: 480, v: "8h" }, { m: 0 }, { m: 0 }];

function clockCard({ now, state, action, extra = "", segs = [], after = "" }) {
  return (
    '<div class="card"><div class="clock"><div class="state">' + CITY + "时间，" + DAY + '</div><div class="time" aria-label="现在时间">' + now + "</div>" +
    '<div class="state">' + state + "</div>" + action + extra + "</div>" +
    '<div class="rule"></div><h2 class="sub">今天的时段</h2>' + timeline(segs) +
    (segs.length ? after : '<p class="hintline">还没有记录。</p>') + SAMPLE + "</div>"
  );
}

// ======================================================================================
// Group A: admin personal 记录 / 报销 entry
// ======================================================================================
const entry = (t, s, href) =>
  '<li><a class="row-link" href="' + href + '"><span class="main"><span class="t">' + t + NEW + '</span><span class="s">' + s + '</span></span><span class="go">' + I.chevR + "</span></a></li>";

function adminClock() {
  const clock = clockCard({
    now: "09:12",
    state: "<b>还没上班打卡。</b>时间由系统记，精确到分钟。",
    action: btn("上班打卡", "big"),
  });
  const mine =
    '<section class="card entries mine" aria-label="我的"><ul class="list">' +
    entry("我的记录", "查看和修改自己的工时", "v110-34b.html") +
    entry("我的报销", "提交和查看自己的报销", "v110-34c.html") +
    "</ul></section>";
  return (
    '<main class="shell"><div class="head"><h1>打卡</h1><p class="lede">' + DAY + "</p></div>" +
    '<div class="cols wide-l"><div class="stack">' + clock +
    notice("info", "<b>管理员改自己的记录，直接改。</b><span>不用发修改申请。每次修改都会写进修改记录。</span>") +
    mine + '</div><div class="stack">' + week(WEEK_A, "32h") + "</div></div></main>"
  );
}

const recRow = (day, range, hours, t = "已提交") =>
  '<li class="click"><a class="row-link" href="#"><div class="main"><span class="t">' + day + '</span><span class="s">' + range + '</span></div>' +
  '<div class="end"><span class="hours">' + hours + "</span>" + (t ? tag(t) : "") + "</div></a></li>";

function adminRecords() {
  return (
    '<main class="shell mid">' + back("打卡", "v110-34a.html") +
    '<div class="head"><h1>我的记录</h1><p class="lede">点任意记录可直接修改或作废。' + NEW + "</p></div>" +
    '<section class="card"><div class="sec-head"><h2>12-07 至 12-13</h2><span class="muted small">共 32h</span></div><ul class="list">' +
    recRow("12-11 周五", "09:00 至 17:00", "8h") +
    recRow("12-10 周四", "09:00 至 11:00", "2h") +
    recRow("12-09 周三", "09:00 至 15:00", "6h") +
    recRow("12-08 周二", "09:00 至 17:00", "8h") +
    recRow("12-07 周一", "09:00 至 17:00", "8h") +
    "</ul>" + SAMPLE + "</section></main>"
  );
}

function adminReimbursement() {
  return (
    '<main class="shell mid">' + back("我的报销", "#") +
    '<div class="head row"><div class="head"><h1>去现场的地铁票，£8.40</h1><p class="lede">交通<span class="gap-sep">12-11</span></p></div>' +
    '<span class="row-act">' + tag("已提交") + "</span></div>" +
    '<section class="card"><ul class="list"><li><span class="t">类别</span><span class="s">交通</span></li>' +
    '<li><span class="t">凭证</span><span class="s">已附凭证（JPG，200 KB）</span></li></ul>' +
    '<p class="hintline">提交后不能自己改。要改，发修改申请，等管理员处理。</p>' + SAMPLE + "</section>" +
    notice("info", "<span>不能审批自己的报销，需由其他管理员处理。</span>") +
    "</main>"
  );
}

// ======================================================================================
// Group B: employee voids an open punch
// ======================================================================================
const VOID_LINK = '<div class="void-row"><button type="button" class="textbtn danger">撤销这次打卡</button>' + NEW + "</div>";

function employeeOpen() {
  return (
    '<main class="shell"><div class="head"><h1>今天</h1><p class="lede">' + DAY + "</p></div>" +
    '<div class="cols wide-l"><div class="stack">' +
    clockCard({
      now: "12:20",
      state: "09:00 开始（" + CITY + "时间），已上班 <b>3h 20m</b>",
      action: btn("下班打卡", "big"),
      extra: VOID_LINK +
        '<div class="fld"><label for="clock-note">备注（可选）</label><input id="clock-note" type="text" placeholder="下班时可以写一句"></div>',
      segs: [{ live: true, left: 37.5, width: 13.9, label: "3h 20m" }],
    }) +
    '<p class="hintline">下班打卡后，这一段就提交了，不能自己改。</p>' +
    '</div><div class="stack">' + week(WEEK_A, "32h") + "</div></div></main>"
  );
}
const openSheet = () =>
  sheetBody({
    title: "撤销这次打卡？",
    body: "09:00 开始的打卡会被作废，不计入工时。之后可以重新上班打卡。",
    actions: [["取消", "ghost"], ["撤销打卡", "danger"]],
  });

function employeeVoided() {
  return (
    '<main class="shell">' + notice("info", "<span>已撤销刚才的打卡。</span>" + NEW) +
    '<div class="head"><h1>今天</h1><p class="lede">' + DAY + "</p></div>" +
    '<div class="cols wide-l"><div class="stack">' +
    clockCard({ now: "12:21", state: "<b>还没上班打卡。</b>时间由系统记，精确到分钟。", action: btn("上班打卡", "big") }) +
    '<p class="hintline">提交后不能自己改。要改，在「记录」里发修改申请。</p>' +
    '</div><div class="stack">' + week(WEEK_A, "32h") + "</div></div></main>"
  );
}

// ======================================================================================
// Group C: employee voids a closed entry within 15 minutes
// ======================================================================================
function recordDetail({ expired = false } = {}) {
  const body = expired
    ? '<p class="hintline">提交后不能自己改。有错的话，发一个修改申请，等管理员处理。</p><div class="actions">' + btn("申请修改") + "</div>"
    : '<p class="hintline">17:15 前可直接撤销（' + CITY + '时间）' + NEW + '</p><div class="actions">' + btn("申请修改") + btn("撤销打卡", "danger") + NEW + "</div>";
  return (
    '<main class="shell mid">' +
    (expired ? notice("warn", "<span>已超过 15 分钟，不能直接撤销。请点「申请修改」提交作废申请。</span>" + NEW) : "") +
    back("我的记录", "#") +
    '<div class="head row"><div class="head"><h1>12-13 周日</h1><p class="lede">09:00 至 17:00（8 小时）' + SAMPLE + '</p></div>' + tag("已提交") + "</div>" +
    '<section class="card" data-state="none">' + body + "</section></main>"
  );
}
const closedSheet = () =>
  sheetBody({
    title: "撤销这条记录？",
    body: "09:00 至 17:00（8 小时）会被作废，不计入工时。撤销后不能恢复。",
    actions: [["取消", "ghost"], ["撤销打卡", "danger"]],
  });

// ---------- screens ----------
const S = [
  ["34a", "管理员打卡页：我的记录、我的报销入口", () => doc({ id: "v110-34a", title: "打卡", role: "admin", on: "打卡", main: adminClock() })],
  ["34b", "管理员：我的记录", () => doc({ id: "v110-34b", title: "我的记录", role: "admin", on: "打卡", main: adminRecords() })],
  ["34c", "管理员：我的报销详情（不能自审）", () => doc({ id: "v110-34c", title: "我的报销", role: "admin", on: "打卡", main: adminReimbursement() })],
  ["35a", "员工今天：进行中，可撤销这次打卡", () => doc({ id: "v110-35a", title: "今天", role: "employee", on: "今天", main: employeeOpen() })],
  ["35b", "撤销这次打卡？（弹层）", () => doc({ id: "v110-35b", title: "撤销这次打卡？", role: "employee", on: "今天", main: employeeOpen(), sheet: openSheet() })],
  ["35c", "已撤销，回到未打卡", () => doc({ id: "v110-35c", title: "今天", role: "employee", on: "今天", main: employeeVoided() })],
  ["36a", "记录详情：下班后 15 分钟内可撤销", () => doc({ id: "v110-36a", title: "记录详情", role: "employee", on: "记录", main: recordDetail() })],
  ["36b", "撤销这条记录？（弹层）", () => doc({ id: "v110-36b", title: "撤销这条记录？", role: "employee", on: "记录", main: recordDetail(), sheet: closedSheet() })],
  ["36c", "超过 15 分钟，不能直接撤销", () => doc({ id: "v110-36c", title: "记录详情", role: "employee", on: "记录", main: recordDetail({ expired: true }) })],
];

const list = [];
for (const [id, label, make] of S) {
  const html = make();
  const body = html.slice(html.indexOf("<body")).replace(/<[^>]*>/g, " "); // visible text only
  if (html.includes("·")) throw new Error("v110-" + id + ": contains a middle dot");
  if (html.includes("二步")) throw new Error("v110-" + id + ": contains 二步");
  if (/\bM[1-5]\b/.test(body)) throw new Error("v110-" + id + ": shows an internal milestone name");
  if (/确定/.test(body)) throw new Error("v110-" + id + ": uses 确定");
  writeFileSync(join(out, "v110-" + id + ".html"), html);
  list.push({ id: "v110-" + id, label, sheet: html.includes('class="dialog"') });
}
writeFileSync(join(here, "screens.json"), JSON.stringify(list, null, 1) + "\n");
writeFileSync(
  join(out, "index.html"),
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>v1.10 线框</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../v110.css"></head><body><main class="shell mid"><h1>v1.10 线框</h1><ul class="list">' +
    list.map((s) => '<li><a class="row-link" href="' + s.id + '.html"><span class="main"><span class="t">' + s.id + '</span><span class="s">' + s.label + "</span></span></a></li>").join("") +
    "</ul></main></body></html>\n",
);
console.log("wrote " + list.length + " screens to " + out);
