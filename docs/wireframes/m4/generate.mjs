#!/usr/bin/env node
// M4 wireframes generator (share page, 展示页). Writes html/ (one file per screen, plus index.html), client.css (a copy of
// the shipped client's styles.css + app.css) and screens.json. m4.css (wireframe-only rules) is kept by hand.
// Usage (from the repo root): node docs/wireframes/m4/generate.mjs
// Sources: docs/contract.md §6.1 and §6.2 (v1.8), shared/contract.ts, docs/SPEC.md §5, §12.1, §12.3. Anything the SPEC
// does not word is listed in README.md under 「SPEC 没写死、由 UI 补的文案」.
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
  warn14: svg('<path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" />', 14),
  info: svg('<circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.5" />'),
  chevR: svg('<path d="M10 7l5 5-5 5" />', 18),
  tick: svg('<path d="M5 12.5l4.5 4.5L19 7.5" />'),
  tick14: svg('<path d="M5 12.5l4.5 4.5L19 7.5" />', 14),
};

// ---------- building blocks ----------
const SAMPLE = '<span class="wf">示例数据</span>';
const NEW = '<span class="wf">新增</span>';
const tag = (text, tone = "") => '<span class="' + (tone ? "tag " + tone : "tag") + '">' + text + "</span>";
const roleTag = (r) => (r === "admin" ? tag("管理员") : tag("员工", "mute"));
const notice = (tone, inner, icon) =>
  '<div class="' + (tone === "warn" ? "notice" : "notice " + tone) + '" role="status">' + (icon || (tone === "bad" ? I.warn : I.info)) + "<div>" + inner + "</div></div>";
const back = (label, href = "m4-20a.html") => '<a class="back" href="' + href + '">' + I.back + label + "</a>";
const btn = (label, cls = "", attrs = "") => '<button type="button" class="btn' + (cls ? " " + cls : "") + '"' + attrs + ">" + label + "</button>";
const chips = (items, on) => '<div class="chips" role="group">' + items.map((t) => '<button type="button" class="chip' + (t === on ? " on" : "") + '">' + t + "</button>").join("") + "</div>";
const seg = (items, on, label) => '<div class="seg" role="group" aria-label="' + label + '">' + items.map((t) => '<span class="' + (t === on ? "on" : "") + '">' + t + "</span>").join("") + "</div>";
const fieldMsg = (t) => '<div class="msg">' + I.warn14 + t + "</div>";
const ps = (...lines) => '<div class="sbody">' + lines.map((l) => "<p>" + l + "</p>").join("") + "</div>";

// ---------- time helpers (same output as client/src/app/time.ts) ----------
const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const md = (d) => d.slice(5);
const dayLabel = (d) => md(d) + " " + WD[new Date(d + "T00:00:00Z").getUTCDay()];
const fmt = (m) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return r === 0 ? "0h" : r + "m";
  return r === 0 ? h + "h" : h + "h " + r + "m";
};
const toMin = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const addDay = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

// ---------- admin frame ----------
function header(nav) {
  if (nav === null)
    return '<header class="top"><div class="brand">工时账本</div></header>';
  const items = [
    ["打卡", "#"],
    ["成员", "m4-20a.html"],
    ["审批", "#"],
  ];
  return (
    '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
    '<nav class="nav" aria-label="主导航">' + items.map(([t, h]) => '<a href="' + h + '"' + (t === nav ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") + "</nav>" +
    '<div class="who"><span class="nm">管理员 A</span></div></header>'
  );
}

function doc({ id, title, main, nav = "成员", form = false, sheet = "" }) {
  const cls = [nav && !form ? "has-nav" : "", form ? "form-page" : "", sheet ? "sheet-open" : "", nav === null ? "public" : ""].filter(Boolean).join(" ");
  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">' +
    "<title>" + id + " " + title + "</title>" +
    '<link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../m4.css"></head>\n' +
    '<body class="' + cls + '" data-screen="' + id + '">' +
    header(nav) +
    main +
    (sheet ? '<div class="scrim"></div><div class="dialog" role="dialog" aria-modal="true" aria-label="' + title + '"><div class="grab"></div>' + sheet + "</div>" : "") +
    "</body></html>\n"
  );
}

function sheetBody({ title, body = "", actions }) {
  return (
    '<div class="sheet-title"><h2>' + title + "</h2></div>" +
    body +
    '<div class="actions end">' + (typeof actions === "string" ? actions : actions.map(([t, c]) => btn(t, c)).join("")) + "</div>"
  );
}

// ======================================================================================
// Anonymous share page (contract §6.2). Data below is example data shaped like ShareResponse.
// ======================================================================================
const CITY = "伦敦"; // tzDisplayName(page.timezone).city, page.timezone = "Europe/London"
const FROM = "2026-12-07";
const TO = "2026-12-13";
const RANGE = [0, 1, 2, 3, 4, 5, 6].map((n) => addDay(FROM, n));

// slice = [start, end, flags]; end "24:00" means the next local midnight.
function userData(name, byDate) {
  const days = [];
  for (const d of Object.keys(byDate).sort()) {
    const slices = byDate[d].map(([s, e, f = ""]) => ({ s, e, minutes: toMin(e) - toMin(s), prev: f === "prev", next: f === "next" }));
    days.push({ date: d, minutes: slices.reduce((a, x) => a + x.minutes, 0), slices });
  }
  return { name, days, total: days.reduce((a, d) => a + d.minutes, 0) };
}
function pageData(users, range = RANGE) {
  const perDay = range.map((date) => {
    const byUser = users.map((u) => u.days.find((d) => d.date === date)?.minutes ?? 0);
    return { date, byUser, total: byUser.reduce((a, b) => a + b, 0) };
  });
  const grand = users.reduce((a, u) => a + u.total, 0);
  if (grand !== perDay.reduce((a, d) => a + d.total, 0)) throw new Error("totals do not add up");
  return { users, perDay, grand };
}
const B = userData("成员 B", {
  "2026-12-07": [["09:00", "17:00"]],
  "2026-12-08": [["09:00", "17:30"]],
  "2026-12-09": [["09:00", "13:00"], ["14:00", "18:00"]],
  "2026-12-10": [["09:00", "17:00"]],
  "2026-12-11": [["09:00", "17:00"], ["22:00", "24:00", "next"]],
  "2026-12-12": [["00:00", "02:00", "prev"]],
});
const C = userData("成员 C", {
  "2026-12-07": [["09:00", "17:00"]],
  "2026-12-08": [["10:00", "16:00"]],
  "2026-12-10": [["09:00", "13:00"]],
  "2026-12-11": [["09:00", "12:30"]],
});
const D = userData("成员 D", {
  "2026-12-09": [["09:00", "17:00"]],
  "2026-12-10": [["09:00", "17:00"]],
});
const DATA = pageData([B, C, D]);

// nine people, to show how the tab strip and the day table cope
const LETTERS = ["B", "C", "D", "E", "F", "G", "H", "J", "K"];
const MANY = pageData(
  LETTERS.map((L, i) => {
    const by = {};
    RANGE.slice(0, 5).forEach((d, k) => {
      if ((i + k) % 4 === 3) return;
      const start = 9 + ((i + k) % 3 === 0 ? 1 : 0);
      by[d] = [[String(start).padStart(2, "0") + ":00", String(start + 8).padStart(2, "0") + ":" + ((i * 15 + k * 30) % 60 === 0 ? "00" : "30")]];
    });
    return userData("成员 " + L, by);
  }),
);
const EMPTY = pageData([userData("成员 B", {}), userData("成员 C", {}), userData("成员 D", {})]);

const shareHead = (title, from, to) =>
  '<div class="head"><h1>' + title + '</h1><p class="meta muted"><span>' + md(from) + " 至 " + md(to) + "</span><span>按" + CITY + "时间</span><span>数据截至 12-13 11:00</span>" + SAMPLE + "</p></div>";

function ptabs(data, active) {
  const items = [["总计", "m4-30a.html"], ...data.users.map((u) => [u.name, u.name === "成员 B" ? "m4-31a.html" : u.name === "成员 D" ? "m4-32b.html" : "#"])];
  return (
    '<nav class="ptabs" aria-label="展示页标签">' +
    items.map(([t, h]) => '<a href="' + h + '"' + (t === active ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") +
    "</nav>"
  );
}

const dbar = (pct) => '<span class="dbar full" aria-hidden="true"><i style="--w:' + pct + '%"></i></span>';

function totalsCards(data) {
  const max = Math.max(...data.users.map((u) => u.total), 1);
  const per =
    '<section class="card"><h2>每人合计</h2><ul class="list">' +
    data.users.map((u) => '<li><div class="main"><span class="t">' + u.name + '</span></div><div class="end"><span class="hours">' + fmt(u.total) + "</span></div>" + dbar(Math.round((u.total / max) * 100)) + "</li>").join("") +
    '</ul><div class="sumline grand"><span>全员总计</span><span class="big">' + fmt(data.grand) + "</span></div></section>";
  const n = data.users.length;
  const head =
    '<div class="dayhead" aria-hidden="true"><span>日期</span>' + data.users.map((u) => '<span class="hc">' + u.name + "</span>").join("") + '<span class="hc">合计</span></div>';
  const rows = data.perDay
    .map((d) => {
      const cells = data.users.map((u, i) => '<span class="uc' + (d.byUser[i] === 0 ? " z" : "") + '"><span class="un">' + u.name + "</span> <b>" + (d.byUser[i] === 0 ? "—" : fmt(d.byUser[i])) + "</b></span>").join("");
      return '<li class="dayrow' + (d.total === 0 ? " zero" : "") + '"><span class="dd">' + dayLabel(d.date) + '</span><span class="ucs">' + cells + '</span><span class="dt">' + fmt(d.total) + "</span></li>";
    })
    .join("");
  const days = '<section class="card"><h2>按天明细</h2><div class="daytable" style="--n:' + n + '">' + head + '<ul class="dayrows">' + rows + "</ul></div></section>";
  return per + days;
}

function memberCard(u) {
  if (u.days.length === 0) return '<section class="card"><div class="empty"><h2>这段时间没有记录</h2></div></section>';
  const max = Math.max(...u.days.map((d) => d.minutes));
  const hasSplit = u.days.some((d) => d.slices.some((s) => s.prev || s.next));
  const rows = u.days
    .map((d) => {
      const sl = d.slices
        .map((s) => {
          const end = s.e === "24:00" ? "次日 00:00" : s.e;
          const t = s.s + " 至" + (end.startsWith("次日") ? end : " " + end);
          return "<span>" + t + (s.next ? " " + tag("接下一天", "mute") : "") + (s.prev ? " " + tag("接上一天", "mute") : "") + "</span>";
        })
        .join("");
      return '<li><div class="main"><span class="t">' + dayLabel(d.date) + '</span><span class="s meta">' + sl + '</span></div><div class="end"><span class="hours">' + fmt(d.minutes) + "</span></div>" + dbar(Math.round((d.minutes / max) * 100)) + "</li>";
    })
    .join("");
  return (
    '<section class="card"><div class="sumline"><span>合计</span><span class="big">' + fmt(u.total) + '</span></div><ul class="list">' + rows + "</ul>" +
    (hasSplit ? '<div class="split-note">' + I.info + "<span>跨过午夜，按" + CITY + "时间拆到两天。</span></div>" : "") +
    "</section>"
  );
}

function sharePage({ data, active, title = "12 月第 2 周工时", empty = false, member = null }) {
  let body;
  if (empty) body = '<section class="card"><div class="empty"><h2>这段时间还没有工时记录</h2><p class="muted">有了记录，这里会出现合计和每天的明细。</p></div></section>';
  else if (member !== null) body = memberCard(data.users[member]);
  else body = totalsCards(data);
  return '<main class="shell share">' + shareHead(title, FROM, TO) + ptabs(data, active) + body + "</main>";
}

function closedPage(text, sub) {
  return '<main class="shell narrow"><section class="card calm"><h1>' + text + "</h1>" + (sub ? '<p class="muted">' + sub + "</p>" : "") + "</section></main>";
}

// ======================================================================================
// Admin side (contract §6.1)
// ======================================================================================
const TOKEN = "Q7mK2xV9dL4rTn8YbH3uZc0WfA6sPjE1oGiXeNtRyUk";
if (TOKEN.length !== 43) throw new Error("sample token must be 43 chars (256 bits, base64url)");
const URL_SAMPLE = "https://log.uksev.co.uk/s/" + TOKEN;

const MEM = {
  A: { name: "管理员 A", role: "admin", mfa: "两步验证已开启", joined: "2026-11-01" },
  B: { name: "成员 B", role: "employee", mfa: "两步验证已开启", joined: "2026-11-08" },
  C: { name: "成员 C", role: "employee", mfa: "没开两步验证", joined: "2026-11-20" },
};
function membersPage() {
  const row = (k) => {
    const m = MEM[k];
    return (
      '<li><div class="main"><span class="t">' + m.name + (k === "A" ? '<span class="you">（你）</span>' : "") + roleTag(m.role) + "</span>" +
      '<span class="s meta"><span>' + m.mfa + "</span><span>加入于 " + m.joined + "</span>" + (k === "A" ? SAMPLE : "") + "</span></div>" +
      '<div class="end"><a class="btn ghost sm" href="#">管理</a></div></li>'
    );
  };
  const entry = (t, s, href, extra = "") =>
    '<li><a class="row-link" href="' + href + '"><span class="main"><span class="t">' + t + extra + '</span><span class="s">' + s + '</span></span><span class="go">' + I.chevR + "</span></a></li>";
  return (
    '<main class="shell mid"><div class="head row"><h1>成员</h1>' + btn("添加成员", "sm") + "</div>" +
    chips(["全部", "员工", "管理员", "已停用"], "全部") +
    '<section class="card"><ul class="list">' + row("A") + row("B") + row("C") + "</ul></section>" +
    '<section class="card entries"><ul class="list">' +
    entry("注册码", "注册码和重置码：生成、查看、撤销。", "#") +
    entry("账本设置", "账本时区：" + CITY, "#") +
    entry("展示页", "给甲方看的只读链接：新建、查看、撤销。", "m4-26a.html", NEW) +
    "</ul></section></main>"
  );
}

const COPY = {
  once: "<b>只显示这一次</b><span>关掉后看不到完整的链接。现在复制，发给甲方。</span>",
  copied: "已复制",
  failed: "没复制成功，请手动选中上面的链接复制。",
};

const status = (s) => (s === "active" ? tag("有效", "ok") : s === "expired" ? tag("已过期", "warn") : tag("已撤销", "mute"));
function shareRow({ title, st, names, range, expiry, access, actions = "", faded = false }) {
  return (
    '<li class="stack-m' + (faded ? " faded" : "") + '"><div class="main"><span class="t">' + title + status(st) + "</span>" +
    '<span class="s meta"><span>' + names + "</span><span>" + range + "</span></span>" +
    '<span class="s meta"><span>' + expiry + "</span><span>" + access + "</span></span></div>" +
    (actions ? '<div class="row-act">' + actions + "</div>" : "") + "</li>"
  );
}
const act = {
  edit: btn("编辑", "ghost sm"),
  revoke: btn("撤销", "danger sm"),
};
const ROWS = {
  week: { title: "12 月第 2 周工时", names: "成员 B、成员 C、成员 D", range: "12-07 至 12-13", expiry: "01-12 11:40 前有效（" + CITY + "时间）", access: "已打开 7 次，最近 12-13 09:12" },
  nov: { title: "11 月工时", names: "成员 B、成员 C", range: "11-01 至 11-30", expiry: "永不过期", access: "已打开 3 次，最近 12-02 16:20" },
  oct: { title: "10 月工时", names: "成员 B、成员 C、成员 D", range: "10-01 至 10-31", expiry: "11-30 11:40 已过期（" + CITY + "时间）", access: "还没人打开过" },
  sep: { title: "9 月试用期工时", names: "成员 B、成员 C", range: "09-01 至 09-30", expiry: "管理员 A 在 10-05 14:08 撤销（" + CITY + "时间）", access: "已打开 2 次，最近 10-04 10:15" },
};
const listHead = (extra = "") =>
  back("成员") + extra +
  '<div class="head row"><h1>展示页</h1>' + btn("新建展示页", "sm") + "</div>" +
  '<p class="lede">链接只在新建时显示一次，丢了就撤销，再新建一个。</p>' +
  chips(["全部", "有效", "已过期", "已撤销"], "全部");
function sharesPage({ revokedNow = false } = {}) {
  const rows = [
    shareRow({ ...ROWS.week, st: revokedNow ? "revoked" : "active", actions: revokedNow ? "" : act.edit + act.revoke, faded: revokedNow, ...(revokedNow ? { expiry: "管理员 A 在 12-13 18:40 撤销（" + CITY + "时间）" } : {}) }),
    shareRow({ ...ROWS.nov, st: "active", actions: act.edit + act.revoke }),
    shareRow({ ...ROWS.oct, st: "expired", actions: act.edit }),
    shareRow({ ...ROWS.sep, st: "revoked", faded: true }),
  ].join("");
  return (
    '<main class="shell mid">' +
    listHead(revokedNow ? notice("info", "<span>已撤销。这个链接现在打不开了。</span>") : "") +
    '<section class="card"><ul class="list">' + rows + "</ul>" + SAMPLE + "</section></main>"
  );
}
function sharesEmpty() {
  return (
    '<main class="shell mid">' + back("成员") +
    '<div class="head"><h1>展示页</h1></div><p class="lede">链接只在新建时显示一次，丢了就撤销，再新建一个。</p>' +
    '<section class="card"><div class="empty"><h2>还没有展示页</h2><p class="muted">新建一个，把链接发给甲方。</p>' + btn("新建展示页") + "</div></section></main>"
  );
}

const chk = (name, on, extra = "") =>
  '<span class="chk' + (on ? " on" : "") + '" role="checkbox" aria-checked="' + (on ? "true" : "false") + '"><span class="box">' + (on ? I.tick14 : "") + "</span><span>" + name + "</span>" + extra + "</span>";
const dateInput = (id, label, value, err) =>
  '<div class="fld' + (err ? " err" : "") + '"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="date" value="' + value + '">' + (err ? fieldMsg(err) : "") + "</div>";

function createSheet({ rangeError = false } = {}) {
  return sheetBody({
    title: "新建展示页",
    body:
      '<div class="fld"><label for="st">标题</label><input id="st" value="12 月第 2 周工时"><div class="hint">甲方打开页面时看到的标题。</div></div>' +
      '<div class="fld"><span class="lab">成员</span><div class="chklist" role="group" aria-label="成员">' +
      chk("管理员 A", false) + chk("成员 B", true) + chk("成员 C", true) + chk("成员 D", true) + chk("成员 E", false, tag("已停用", "warn")) +
      '</div><div class="hint">标签页按列表里的顺序排。新建后不能再改成员和日期，只能改标题和有效期。</div></div>' +
      '<div class="pair">' + dateInput("sf", "从", rangeError ? "2026-12-13" : "2026-12-07") + dateInput("sto", "到", rangeError ? "2026-12-07" : "2026-12-13", rangeError ? "结束日期不能早于开始日期，最长 366 天。" : "") + "</div>" +
      (rangeError ? "" : '<div class="hint">含首尾两天，按' + CITY + "时间分天，最长 366 天。</div>") +
      '<div class="fld"><span class="lab">有效期</span>' + seg(["7 天", "30 天", "90 天", "永不过期"], "30 天", "有效期") + '<div class="hint">01-12 11:40 前有效（' + CITY + "时间）。" + SAMPLE + "</div></div>",
    actions: [["取消", "ghost"], ["生成链接", ""]],
  });
}
function createdSheet(state) {
  const copyBtn =
    '<span class="copywrap"><button type="button" class="btn">' + (state === "copied" ? I.tick + COPY.copied : "复制链接") + "</button>" +
    '<span class="sr-only" role="status">' + (state === "copied" ? COPY.copied : "") + "</span>" +
    (state === "failed" ? '<span class="small muted copyfail" role="status">' + COPY.failed + "</span>" : "") + "</span>";
  return sheetBody({
    title: "新建展示页",
    body:
      notice("warn", COPY.once) +
      '<div class="codebox"><span class="small muted">展示链接，只读</span><span class="codeval url-code">' + URL_SAMPLE + '</span><span class="cd">01-12 11:40 前有效（' + CITY + "时间）</span>" + SAMPLE + "</div>",
    actions: copyBtn + btn("完成", "ghost"),
  });
}
function editSheet() {
  return sheetBody({
    title: "编辑展示页",
    body:
      '<div class="fld"><label for="et">标题</label><input id="et" value="12 月第 2 周工时"></div>' +
      '<div class="fld"><label for="ee">有效至</label><input id="ee" type="date" value="2027-01-12"><div class="hint">现在是 01-12 11:40 前有效（' + CITY + "时间）。" + SAMPLE + "</div>" + chk("永不过期", false) + "</div>" +
      '<p class="muted">要换成员或日期，就新建一个，再撤销这个。</p>',
    actions: [["取消", "ghost"], ["保存", ""]],
  });
}
function revokeSheet() {
  return sheetBody({
    title: "撤销 12 月第 2 周工时？",
    body: ps("撤销后这个链接马上打不开，已经发出去的也一样。", "撤销不能恢复。要再给甲方看，就新建一个。"),
    actions: [["取消", "ghost"], ["撤销", "danger"]],
  });
}

// ---------- screens ----------
const listPage = (extra = {}) => ({ nav: "成员", title: "展示页", main: sharesPage(extra) });
const S = [
  ["30a", "展示页：总计", () => doc({ id: "m4-30a", title: "展示页：总计", nav: null, main: sharePage({ data: DATA, active: "总计" }) })],
  ["30b", "展示页：总计，成员较多", () => doc({ id: "m4-30b", title: "展示页：总计，成员较多", nav: null, main: sharePage({ data: MANY, active: "总计" }) })],
  ["31a", "展示页：成员标签（有跨午夜的班次）", () => doc({ id: "m4-31a", title: "展示页：成员 B", nav: null, main: sharePage({ data: DATA, active: "成员 B", member: 0 }) })],
  ["32a", "展示页：这段时间没有记录", () => doc({ id: "m4-32a", title: "展示页：无记录", nav: null, main: sharePage({ data: EMPTY, active: "总计", empty: true }) })],
  ["32b", "展示页：成员标签，这个人没有记录", () => doc({ id: "m4-32b", title: "展示页：成员 D", nav: null, main: sharePage({ data: { ...DATA, users: [DATA.users[0], DATA.users[1], userData("成员 D", {})] }, active: "成员 D", member: 2 }) })],
  ["33a", "链接无效或已撤销（404，三种情况同一页）", () => doc({ id: "m4-33a", title: "链接无效或已撤销", nav: null, main: closedPage("链接无效或已撤销", "请向发给你链接的人确认，或请他重新发一个。") })],
  ["33b", "限频（429）", () => doc({ id: "m4-33b", title: "尝试太频繁", nav: null, main: closedPage("尝试太频繁，请 10 分钟后再试。", "时间到了，刷新这个页面就行。") })],
  ["20a", "成员页：多了「展示页」入口", () => doc({ id: "m4-20a", title: "成员", main: membersPage() })],
  ["26a", "展示页列表（管理员）", () => doc({ id: "m4-26a", ...listPage() })],
  ["26b", "展示页列表：还没有", () => doc({ id: "m4-26b", title: "展示页", main: sharesEmpty() })],
  ["27a", "新建展示页（弹层）", () => doc({ id: "m4-27a", title: "新建展示页", main: sharesPage(), sheet: createSheet() })],
  ["27b", "新建展示页：日期区间不对（400）（弹层）", () => doc({ id: "m4-27b", title: "新建展示页", main: sharesPage(), sheet: createSheet({ rangeError: true }) })],
  ["27c", "链接已生成（弹层）", () => doc({ id: "m4-27c", title: "新建展示页", main: sharesPage(), sheet: createdSheet("idle") })],
  ["27d", "链接已生成：复制成功（弹层）", () => doc({ id: "m4-27d", title: "新建展示页", main: sharesPage(), sheet: createdSheet("copied") })],
  ["27e", "链接已生成：复制失败（弹层）", () => doc({ id: "m4-27e", title: "新建展示页", main: sharesPage(), sheet: createdSheet("failed") })],
  ["27f", "编辑展示页：标题和有效期（弹层）", () => doc({ id: "m4-27f", title: "编辑展示页", main: sharesPage(), sheet: editSheet() })],
  ["28a", "撤销确认（弹层）", () => doc({ id: "m4-28a", title: "撤销 12 月第 2 周工时？", main: sharesPage(), sheet: revokeSheet() })],
  ["28b", "已撤销", () => doc({ id: "m4-28b", ...listPage({ revokedNow: true }) })],
];

const MONEY = /[¥￥$€£]|金额|时薪|费率|工资|薪|报销|邮箱|@|\bamount\b|\brate\b/;
const list = [];
for (const [id, label, make] of S) {
  const html = make();
  const body = html.slice(html.indexOf("<body")).replace(/<[^>]*>/g, " "); // visible text only
  if (html.includes("·")) throw new Error("m4-" + id + ": contains a middle dot");
  if (html.includes("二步")) throw new Error("m4-" + id + ": contains 二步");
  if (/\bM[1-5]\b/.test(body)) throw new Error("m4-" + id + ": shows an internal milestone name");
  if (MONEY.test(body)) throw new Error("m4-" + id + ": mentions money or email: " + body.match(MONEY)[0]);
  if (html.includes("/share/")) throw new Error("m4-" + id + ": share links are /s/<token>");
  if (/确定/.test(body)) throw new Error("m4-" + id + ": uses 确定");
  writeFileSync(join(out, "m4-" + id + ".html"), html);
  list.push({ id: "m4-" + id, label, sheet: html.includes('class="dialog"') });
}
writeFileSync(join(here, "screens.json"), JSON.stringify(list, null, 1) + "\n");
writeFileSync(
  join(out, "index.html"),
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>展示页线框</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../m4.css"></head><body><main class="shell mid"><h1>展示页线框</h1><ul class="list">' +
    list.map((s) => '<li><a class="row-link" href="' + s.id + '.html"><span class="main"><span class="t">' + s.id + '</span><span class="s">' + s.label + "</span></span></a></li>").join("") +
    "</ul></main></body></html>\n",
);
console.log("wrote " + list.length + " screens to " + out);
