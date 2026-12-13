#!/usr/bin/env node
// M3 wireframes generator. Writes html/ (one file per screen, plus index.html), client.css (a copy of the shipped
// client's styles.css + app.css) and keeps m3.css (wireframe-only rules, tokens from the client only).
// Usage (from the repo root): node docs/wireframes/m3/generate.mjs
// Copy is verbatim from docs/SPEC.md §12.3. Values marked 示例数据 are examples.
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
  chevD: svg('<path d="M7 10l5 5 5-5" />', 18),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6" />'),
  search: svg('<circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" />', 18),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5" />', 18),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 012-2h9" />'),
};

// ---------- building blocks ----------
const SAMPLE = '<span class="wf">示例数据</span>';
const tag = (text, tone = "") => '<span class="' + (tone ? "tag " + tone : "tag") + '">' + text + "</span>";
const roleTag = (r) => (r === "admin" ? tag("管理员") : tag("员工", "mute"));
const notice = (tone, inner, icon) =>
  '<div class="' + (tone === "warn" ? "notice" : "notice " + tone) + '" role="status">' + (icon || (tone === "bad" ? I.warn : I.info)) + "<div>" + inner + "</div></div>";
const back = (label, href = "m3-20a.html") => '<a class="back" href="' + href + '">' + I.back + label + "</a>";
const btn = (label, cls = "", attrs = "") => '<button type="button" class="btn' + (cls ? " " + cls : "") + '"' + attrs + ">" + label + "</button>";
const off = ' disabled aria-disabled="true"';
const chips = (items, on) => '<div class="chips" role="group">' + items.map((t) => '<button type="button" class="chip' + (t === on ? " on" : "") + '">' + t + "</button>").join("") + "</div>";
const seg = (items, on, label) => '<div class="seg" role="group" aria-label="' + label + '">' + items.map((t) => '<span class="' + (t === on ? "on" : "") + '">' + t + "</span>").join("") + "</div>";
const fieldMsg = (t) => '<div class="msg">' + I.warn14 + t + "</div>";

function header(nav) {
  const items = [
    ["打卡", "#"],
    ["成员", "m3-20a.html"],
    ["审批", "#"],
  ];
  return (
    '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
    (nav
      ? '<nav class="nav" aria-label="主导航">' + items.map(([t, h]) => '<a href="' + h + '"' + (t === nav ? ' class="on" aria-current="page"' : "") + ">" + t + "</a>").join("") + "</nav>"
      : "") +
    '<div class="who"><span class="nm">管理员 A</span></div></header>'
  );
}

function doc({ id, title, main, nav = "成员", form = false, sheet = "" }) {
  const cls = [nav && !form ? "has-nav" : "", form ? "form-page" : "", sheet ? "sheet-open" : ""].filter(Boolean).join(" ");
  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>" + id + " " + title + "</title>" +
    '<link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../m3.css"></head>\n' +
    '<body class="' + cls + '" data-screen="' + id + '">' +
    header(nav) +
    main +
    (sheet ? '<div class="scrim"></div><div class="dialog" role="dialog" aria-modal="true" aria-label="' + title + '"><div class="grab"></div>' + sheet + "</div>" : "") +
    "</body></html>\n"
  );
}

function sheetBody({ title, sub = "", body = "", actions }) {
  return (
    '<div class="sheet-title"><h2>' + title + "</h2>" + (sub ? '<code class="iana">' + sub + "</code>" : "") + "</div>" +
    body +
    '<div class="actions end">' + actions.map(([t, c]) => btn(t, c)).join("") + "</div>"
  );
}
const ps = (...lines) => '<div class="sbody">' + lines.map((l) => "<p>" + l + "</p>").join("") + "</div>";

// ---------- members ----------
const MEMBERS = {
  A: { name: "管理员 A", email: "a@example.test", role: "admin", mfa: "on", joined: "2026-11-01" },
  B: { name: "成员 B", email: "b@example.test", role: "employee", mfa: "on", joined: "2026-11-08" },
  C: { name: "成员 C", email: "c@example.test", role: "employee", mfa: "off", joined: "2026-11-20" },
  D: { name: "成员 D", email: "d@example.test", role: "admin", mfa: "pending", joined: "2026-12-10" },
  E: { name: "成员 E", email: "e@example.test", role: "employee", mfa: "off", joined: "2026-11-12", disabled: true },
};
const MFA_LIST = { on: "两步验证已开启", off: "没开两步验证", pending: "两步验证待设置" };
const MFA_DETAIL = { on: "已开启。重置后他要重新设置。", off: "没开。", pending: "待设置。他下次登录要先设好。" };

function membersPage() {
  const row = (k, sample) => {
    const m = MEMBERS[k];
    const self = k === "A";
    return (
      '<li class="' + (m.disabled ? "faded" : "") + '"><div class="main"><span class="t">' + m.name + (self ? '<span class="you">（你）</span>' : "") + roleTag(m.role) + (m.disabled ? tag("已停用", "warn") : "") + "</span>" +
      '<span class="s meta"><span>' + MFA_LIST[m.mfa] + "</span><span>加入于 " + m.joined + "</span>" + (sample ? SAMPLE : "") + "</span></div>" +
      '<div class="end"><a class="btn ghost sm" href="m3-20d.html">管理</a></div></li>'
    );
  };
  return (
    '<main class="shell mid">' +
    '<div class="head row"><h1>成员</h1>' + btn("添加成员", "sm") + "</div>" +
    chips(["全部", "员工", "管理员", "已停用"], "全部") +
    '<section class="card"><ul class="list">' + row("A", true) + row("B") + row("C") + row("D") + row("E") + "</ul></section>" +
    '<section class="card entries"><ul class="list">' +
    '<li><a class="row-link" href="m3-22a.html"><span class="main"><span class="t">注册码</span><span class="s">注册码和重置码：生成、查看、撤销。</span></span><span class="go">' + I.chevR + "</span></a></li>" +
    '<li><a class="row-link" href="m3-29a.html"><span class="main"><span class="t">账本设置</span><span class="s">账本时区：Europe/London</span></span><span class="go">' + I.chevR + "</span></a></li>" +
    "</ul></section></main>"
  );
}

function memberDetail(k, o = {}) {
  const m = MEMBERS[k];
  const self = !!o.self;
  const dis = !!m.disabled;
  const lastAdmin = !!o.lastAdmin;
  const top = o.top || (self ? notice("info", "<b>这是你自己的账号。</b><span>降为员工、停用、重置两步验证、强制下线，都会让你被登出。</span>") : "");
  const nameField =
    '<div class="fld' + (o.nameTaken ? " err" : "") + '"><label for="dn">显示名</label><input id="dn" value="' + (o.nameTaken ? "成员 C" : m.name) + '">' +
    (o.nameTaken ? fieldMsg("这个名字已经有人用了，换一个吧") : '<div class="hint">在所有成员里不能重名，已停用的也算。</div>') + "</div>";
  const profile = '<section class="card"><h2>资料</h2>' + nameField + '<div class="actions">' + btn("保存", "sm", o.nameTaken ? "" : off) + "</div></section>";
  let roleBody;
  if (dis) roleBody = '<p class="muted">先恢复，再改角色。</p>';
  else if (m.role === "admin")
    roleBody = "<p>管理员能看到所有成员的工时和修改记录。</p>" + '<div class="actions">' + btn("降为员工", "ghost sm", lastAdmin ? off : "") + (lastAdmin ? '<span class="aside">至少要留一个管理员</span>' : "") + "</div>";
  else roleBody = "<p>升为管理员后，下次登录要先设好两步验证。</p>" + '<div class="actions">' + btn("设为管理员", "ghost sm") + "</div>";
  const role = '<section class="card"><h2>角色</h2>' + roleBody + "</section>";
  const setrow = (h, p, act) => '<div class="setrow"><div class="txt"><h3>' + h + "</h3>" + p + "</div>" + act + "</div>";
  const mfaAct = m.mfa === "off" ? '<div class="act">' + btn("重置两步验证", "danger sm", off) + '<span class="aside">他还没开两步验证。</span></div>' : '<div class="act">' + btn("重置两步验证", "danger sm") + "</div>";
  const security =
    '<section class="card"><h2>登录和安全</h2>' +
    setrow("两步验证", "<p>" + MFA_DETAIL[m.mfa] + "</p>", mfaAct) +
    (dis ? "" : setrow("强制下线", "<p>他会在所有设备上退出。</p>", '<div class="act">' + btn("强制下线", "danger sm") + "</div>")) +
    (self ? "" : dis ? setrow("重置码", '<p class="muted">已停用的成员不能重置密码，先恢复。</p>', "") : setrow("重置码", "<p>他忘了密码时用。新码会让旧码作废。</p>", '<div class="act">' + btn("生成重置码", "ghost sm") + "</div>")) +
    "</section>";
  const status =
    '<section class="card"><h2>账号状态</h2>' +
    (dis
      ? "<p>恢复后他可以重新登录。</p>" + '<div class="actions">' + btn("恢复", "sm") + "</div>"
      : "<p>停用后他不能登录，已有的记录都保留。</p>" + '<div class="actions">' + btn("停用", "danger sm", lastAdmin ? off : "") + (lastAdmin ? '<span class="aside">至少要留一个管理员</span>' : "") + "</div>") +
    "</section>";
  return (
    '<main class="shell mid' + (dis ? " is-disabled" : "") + '">' + back("成员") + top +
    '<div class="head"><h1 class="title-tags">' + m.name + (self ? '<span class="you">（你）</span>' : "") + roleTag(m.role) + (dis ? tag("已停用", "warn") : "") + "</h1>" +
    '<p class="meta muted"><span>登录邮箱 ' + m.email + "</span><span>加入于 " + m.joined + "</span>" + SAMPLE + "</p>" +
    '<p><a class="link" href="m3-24b.html">看工时</a></p></div>' +
    '<div class="cols"><div class="stack">' + profile + role + '</div><div class="stack">' + security + status + "</div></div></main>"
  );
}

// ---------- codes ----------
function addMemberSheet(nameTaken) {
  return sheetBody({
    title: "添加成员：生成注册码",
    body:
      '<p class="muted">把注册码或邀请链接发给对方，对方自己设置邮箱和密码。</p>' +
      '<div class="fld"><span class="lab">加入后的角色</span>' + seg(["员工", "管理员"], "员工", "加入后的角色") + '<div class="hint">管理员注册后要先开两步验证。</div></div>' +
      '<div class="fld' + (nameTaken ? " err" : "") + '"><label for="pn">成员姓名（可选）</label><input id="pn" value="' + (nameTaken ? "成员 B" : "") + '">' +
      (nameTaken ? fieldMsg("这个名字已经有人用了，换一个吧") : '<div class="hint">对方注册时可以改。</div>') + "</div>" +
      '<div class="fld"><span class="lab">有效期</span>' + seg(["24 小时", "48 小时", "72 小时", "30 天"], "72 小时", "有效期") + "</div>" +
      '<div class="fld"><label for="nt">备注（可选，只有管理员看得到）</label><textarea id="nt" rows="2"></textarea></div>',
    actions: [["取消", "ghost"], ["生成注册码", ""]],
  });
}
function codeShownSheet() {
  return sheetBody({
    title: "添加成员：生成注册码",
    body:
      notice("warn", "<b>只显示这一次</b><span>关掉后看不到完整的码。现在复制，或直接复制邀请链接。</span>") +
      '<div class="codebox"><span class="small muted">注册码，员工，一次性</span><span class="codeval big-code">K7PM-3XQD-W9RT</span><span class="cd">12-16 11:40 前有效（伦敦时间）</span>' + SAMPLE + "</div>",
    actions: [["复制注册码", ""], ["复制邀请链接", "ghost"], ["完成", "ghost"]],
  });
}
function resetNewSheet() {
  return sheetBody({
    title: "给 成员 B 生成重置码",
    body: '<p class="muted">他忘了密码时用。生成后，他现有的旧重置码会作废。</p>' + '<div class="fld"><span class="lab">有效期</span>' + seg(["24 小时", "48 小时", "72 小时"], "24 小时", "有效期") + "</div>",
    actions: [["取消", "ghost"], ["生成重置码", ""]],
  });
}
function resetShownSheet() {
  return sheetBody({
    title: "成员 B 的重置码",
    body:
      notice("warn", "<b>只显示这一次</b><span>关掉后看不到完整的码。现在复制，发给他。</span>") +
      '<div class="codebox"><span class="small muted">重置码，一次性</span><span class="codeval big-code">R4HN-8VKC-2MXP</span><span class="cd">12-14 16:40 前有效（伦敦时间）</span>' + SAMPLE + "</div>" +
      '<p class="muted">他输入这个码，再设一个新密码。设好后他在所有设备上退出，要重新登录。</p>',
    actions: [["复制重置码", ""], ["完成", "ghost"]],
  });
}
function codesPage(kind) {
  const signup = kind === "signup";
  const row = (title, tags, sub, revoke, extra = "") =>
    '<li class="stack-m"><div class="main"><span class="t">' + title + tags + "</span>" + (sub ? '<span class="s">' + sub + "</span>" : "") + "</div>" +
    (revoke ? '<div class="row-act">' + btn("撤销", "ghost sm") + "</div>" : "") + extra + "</li>";
  const inline = '<div class="full">' + notice("warn", "<span>这个码已经用过或失效，不能撤销。</span>") + "</div>";
  const rows = signup
    ? row("成员 F", roleTag("employee") + tag("可用", "ok"), "12-16 11:40 前有效（伦敦时间）" + SAMPLE, true) +
      row("成员 G", roleTag("admin") + tag("可用", "ok"), "12-15 09:00 前有效（伦敦时间）", true, inline) +
      row("成员 B", roleTag("employee") + tag("已用", "mute"), "", false) +
      row("成员 H", roleTag("employee") + tag("已过期", "mute"), "", false) +
      row("成员 J", roleTag("employee") + tag("已撤销", "mute"), "", false)
    : row("成员 B 的重置码", tag("可用", "ok"), "12-14 16:40 前有效（伦敦时间）" + SAMPLE, true) +
      row("成员 C 的重置码", tag("已用", "mute"), "", false) +
      row("成员 E 的重置码", tag("已撤销", "mute"), "", false);
  return (
    '<main class="shell mid">' + back("成员") +
    '<div class="head row"><div class="head"><h1>注册码</h1><p class="lede">一次性。用过、过期或撤销后立刻失效。</p></div>' + btn("生成注册码", "sm") + "</div>" +
    seg(["注册码", "重置码"], signup ? "注册码" : "重置码", "码的类型") +
    (signup ? "" : '<p class="lede">重置码在成员的管理页生成。同一个成员同时只有一个有效的重置码。</p>') +
    chips(["全部", "可用", "已用", "已过期", "已撤销"], "全部") +
    '<section class="card"><ul class="list">' + rows + "</ul></section></main>"
  );
}

// ---------- 24b ----------
function hoursPage() {
  const li = (day, tg, s, edit = true) =>
    '<li class="stack-m"><div class="main"><span class="t">' + day + tg + '</span><span class="s">' + s + "</span></div>" + (edit ? '<div class="row-act">' + btn("编辑", "ghost sm") + "</div>" : "") + "</li>";
  return (
    '<main class="shell mid">' + back("成员") +
    '<div class="head"><h1 class="title-tags">成员 E 的工时' + tag("已停用", "warn") + '</h1><p class="lede">直接改会留下修改记录，只有管理员看得到。</p></div>' +
    notice("warn", "<b>他还有一段进行中的打卡，需要你手动处理。</b><span>停用不会自动关掉它。点「编辑」补上下班时间。</span>", I.warn) +
    chips(["本周", "上周", "本月"], "本周") +
    '<section class="card"><div class="sec-head"><h2>12-07 至 12-13</h2><span class="muted small">共 16h</span></div>' + SAMPLE +
    '<ul class="list">' +
    li("12-11 周五", tag("进行中", "warn"), "09:00 至 还没下班") +
    li("12-10 周四", tag("已提交"), "09:00 至 17:00，8h") +
    li("12-09 周三", tag("已批", "ok"), "09:00 至 17:00，8h") +
    "</ul></section></main>"
  );
}

// ---------- ledger settings ----------
const TZ = {
  London: { city: "伦敦", off: "UTC+0", iana: "Europe/London", now: "12-14 00:20" },
  Shanghai: { city: "上海", off: "UTC+8", iana: "Asia/Shanghai", now: "12-14 08:20" },
};
const tzOption = (t, { pinned = false, on = false } = {}) =>
  '<li class="tz' + (on ? " on" : "") + '"><span class="l1"><b>' + t.city + '</b><span class="off">' + t.off + "</span>" + (pinned ? tag("默认", "mute") : "") + "</span>" +
  '<code class="iana">' + t.iana + "</code>" + (on ? '<span class="tick">' + I.check + "</span>" : "") + "</li>";
const tzField = (t, err) =>
  '<div class="fld' + (err ? " err" : "") + '"><span class="lab">时区</span>' +
  '<button type="button" class="field-like tz-field"><span class="l1"><b>' + t.city + '</b><span class="off">' + t.off + '</span></span><code class="iana">' + t.iana + "</code>" + '<span class="go">' + I.chevD + "</span></button>" +
  (err ? fieldMsg("找不到这个时区。") : '<div class="hint">这个时区现在是 ' + t.now + "。" + SAMPLE + "</div>") + "</div>";
const affects =
  '<section class="card"><h2>会影响什么</h2><dl class="affects">' +
  [
    ["每一天从几点算起", "按这个时区的 0 点分天，周和月跟着变。"],
    ["跨午夜的班次", "在这个时区的 0 点拆成两天，总时长不变。"],
    ["总计、按天明细、展示页", "全都按这个时区重新算。"],
    ["不变的", "每条记录的上班、下班时刻不变。"],
  ]
    .map(([a, b]) => "<div><dt>" + a + "</dt><dd>" + b + "</dd></div>")
    .join("") +
  "</dl></section>";
const whatIf =
  '<div class="whatif"><div class="sec-head"><h3>换一下会怎样</h3>' + tag("示例数据", "mute") + "</div>" +
  '<p class="small muted">一段班次：伦敦时间 12-09 18:00 至次日 02:00，8h。</p>' +
  '<div class="diff"><div class="col before"><span class="k">按伦敦分天</span><span class="v">12-09 记 6h<br>12-10 记 2h</span></div><div class="ar">' + I.arrow +
  '</div><div class="col after"><span class="k">按上海分天</span><span class="v">12-10 记 8h</span></div></div></div>';

function settingsPage({ tz = TZ.London, changed = false, err = false, saved = false } = {}) {
  const recent =
    '<section class="card"><div class="sec-head"><h2>最近的修改</h2>' + tag("仅管理员可见", "mute") + "</div>" +
    '<ul class="audit"><li><span class="when"><span>12-14 08:18</span><span>管理员 A</span>' + SAMPLE + "</span>" +
    '<span class="ch">改账本时区</span><code class="iana">Europe/London → Asia/Shanghai</code></li></ul>' +
    '<p class="hintline">时间按上海时间。</p></section>';
  return (
    '<main class="shell mid">' + back("成员") +
    (saved ? notice("info", "<span>已保存。账本时区现在是 上海，Asia/Shanghai。</span>") : "") +
    '<div class="head"><h1 class="title-tags">账本设置' + tag("仅管理员可改", "mute") + '</h1><p class="lede">整本账共用一个时区，所有的天、周汇总都按它算。</p></div>' +
    '<div class="cols wide-l"><div class="stack"><section class="card"><h2>账本时区</h2>' + tzField(tz, err) +
    (changed ? whatIf : "") +
    '<div class="actions">' + btn("保存", "", changed ? "" : off) + "</div></section>" +
    (saved ? recent : "") + '</div><div class="stack">' + affects + "</div></div></main>"
  );
}
function pickerSheet(query) {
  const opts = query
    ? tzOption(TZ.Shanghai)
    : tzOption(TZ.London, { pinned: true, on: true }) +
      [
        ["纽约", "UTC-5", "America/New_York"],
        ["加尔各答", "UTC+5:30", "Asia/Kolkata"],
        ["上海", "UTC+8", "Asia/Shanghai"],
        ["东京", "UTC+9", "Asia/Tokyo"],
        ["基辅", "UTC+2", "Europe/Kyiv"],
        ["巴黎", "UTC+1", "Europe/Paris"],
      ]
        .map(([city, o, iana]) => tzOption({ city, off: o, iana }))
        .join("");
  return (
    '<div class="sheet-title"><h2>选账本时区</h2></div>' +
    '<label class="search">' + I.search + '<input type="search" placeholder="输入城市名搜索" value="' + (query || "") + '"></label>' +
    '<ul class="tzlist">' + opts + "</ul>" + (query ? "" : SAMPLE)
  );
}

// ---------- screens ----------
const disableBody = ps("停用后他不能登录，他会在所有设备上退出。已有的记录都保留。") + notice("warn", '<b>他还有一段进行中的打卡，需要你手动处理。</b><a href="m3-24b.html">看工时</a>', I.warn);
const S = [
  ["20a", "成员列表", () => doc({ id: "m3-20a", title: "成员", main: membersPage() })],
  ["20d", "成员管理", () => doc({ id: "m3-20d", title: "成员 B", main: memberDetail("B") })],
  ["20d-self", "自己的账号", () => doc({ id: "m3-20d-self", title: "管理员 A", main: memberDetail("A", { self: true }) })],
  ["20d-last-admin", "最后一个管理员", () => doc({ id: "m3-20d-last-admin", title: "管理员 A", main: memberDetail("A", { self: true, lastAdmin: true }) })],
  ["20d-disabled", "已停用的成员", () => doc({ id: "m3-20d-disabled", title: "成员 E", main: memberDetail("E") })],
  ["20d-name-taken", "显示名重名", () => doc({ id: "m3-20d-name-taken", title: "成员 B", main: memberDetail("B", { nameTaken: true }) })],
  ["20b-last-admin-409", "409 last_admin 兜底", () => doc({ id: "m3-20b-last-admin-409", title: "管理员 A", main: memberDetail("A", { self: true, top: notice("warn", '<b>没有改成：至少要留一个管理员。</b><button type="button" class="link">刷新</button>', I.warn) }) })],
  ["20e-disable", "停用确认（有进行中的打卡）", () => doc({ id: "m3-20e-disable", title: "停用 成员 B？", main: memberDetail("B"), sheet: sheetBody({ title: "停用 成员 B？", body: disableBody, actions: [["取消", "ghost"], ["停用", "danger"]] }) })],
  ["20e-disable-self", "停用自己", () => doc({ id: "m3-20e-disable-self", title: "停用你自己？", main: memberDetail("A", { self: true }), sheet: sheetBody({ title: "停用你自己？", body: ps("你会被登出。", "停用后你不能再登录，要由另一位管理员来恢复。"), actions: [["取消", "ghost"], ["停用", "danger"]] }) })],
  ["20e-signout", "强制下线确认", () => doc({ id: "m3-20e-signout", title: "强制 成员 B 下线？", main: memberDetail("B"), sheet: sheetBody({ title: "强制 成员 B 下线？", body: ps("他会在所有设备上退出，要重新登录。记录不受影响。"), actions: [["取消", "ghost"], ["强制下线", "danger"]] }) })],
  ["20e-mfa-reset", "重置两步验证确认", () => doc({ id: "m3-20e-mfa-reset", title: "重置 成员 B 的两步验证？", main: memberDetail("B"), sheet: sheetBody({ title: "重置 成员 B 的两步验证？", body: ps("他现有的两步验证会清掉，他会在所有设备上退出。", "他可以之后在设置里再开。"), actions: [["取消", "ghost"], ["重置两步验证", "danger"]] }) })],
  ["20e-role-promote", "设为管理员确认", () => doc({ id: "m3-20e-role-promote", title: "把 成员 B 设为管理员？", main: memberDetail("B"), sheet: sheetBody({ title: "把 成员 B 设为管理员？", body: ps("他会在所有设备上退出。", "下次登录要先设好两步验证。", "管理员能看到所有成员的工时和修改记录。"), actions: [["取消", "ghost"], ["设为管理员", ""]] }) })],
  ["20c-reset-new", "生成重置码", () => doc({ id: "m3-20c-reset-new", title: "给 成员 B 生成重置码", main: memberDetail("B"), sheet: resetNewSheet() })],
  ["20c-reset-shown", "重置码已生成", () => doc({ id: "m3-20c-reset-shown", title: "成员 B 的重置码", main: memberDetail("B"), sheet: resetShownSheet() })],
  ["21a", "生成注册码", () => doc({ id: "m3-21a", title: "添加成员：生成注册码", main: membersPage(), sheet: addMemberSheet(false) })],
  ["21c", "生成注册码：姓名重名", () => doc({ id: "m3-21c", title: "添加成员：生成注册码", main: membersPage(), sheet: addMemberSheet(true) })],
  ["21b", "注册码已生成", () => doc({ id: "m3-21b", title: "添加成员：生成注册码", main: membersPage(), sheet: codeShownSheet() })],
  ["22a", "注册码列表", () => doc({ id: "m3-22a", title: "注册码", main: codesPage("signup") })],
  ["22b", "重置码列表", () => doc({ id: "m3-22b", title: "注册码", main: codesPage("reset") })],
  ["24b", "已停用成员的工时（进行中的打卡）", () => doc({ id: "m3-24b", title: "成员 E 的工时", main: hoursPage() })],
  ["29a", "账本设置", () => doc({ id: "m3-29a", title: "账本设置", form: true, main: settingsPage() })],
  ["29b", "选了新时区", () => doc({ id: "m3-29b", title: "账本设置", form: true, main: settingsPage({ tz: TZ.Shanghai, changed: true }) })],
  ["29c", "确认改账本时区", () => doc({ id: "m3-29c", title: "改成 上海？", form: true, main: settingsPage({ tz: TZ.Shanghai, changed: true }), sheet: sheetBody({ title: "改成 上海？", sub: "Asia/Shanghai", body: ps("会按新时区重新计算所有历史汇总，已经分享出去的展示页也会跟着变。"), actions: [["取消", "ghost"], ["确认修改", ""]] }) })],
  ["29d", "时区无效（422）", () => doc({ id: "m3-29d", title: "账本设置", form: true, main: settingsPage({ tz: TZ.Shanghai, changed: true, err: true }) })],
  ["29e", "已保存", () => doc({ id: "m3-29e", title: "账本设置", form: true, main: settingsPage({ tz: TZ.Shanghai, saved: true }) })],
  ["29f", "选账本时区", () => doc({ id: "m3-29f", title: "选账本时区", form: true, main: settingsPage(), sheet: pickerSheet("") })],
  ["29g", "按城市名搜索", () => doc({ id: "m3-29g", title: "选账本时区", form: true, main: settingsPage(), sheet: pickerSheet("上") })],
];

const list = [];
for (const [id, label, make] of S) {
  const html = make();
  if (html.includes("·")) throw new Error("m3-" + id + ": contains a middle dot");
  if (html.includes("二步")) throw new Error("m3-" + id + ": contains 二步");
  writeFileSync(join(out, "m3-" + id + ".html"), html);
  list.push({ id: "m3-" + id, label, sheet: html.includes('class="dialog"') });
}
writeFileSync(join(here, "screens.json"), JSON.stringify(list, null, 1) + "\n");
writeFileSync(
  join(out, "index.html"),
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>M3 线框</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../m3.css"></head><body><main class="shell mid"><h1>M3 线框</h1><ul class="list">' +
    list.map((s) => '<li><a class="row-link" href="' + s.id + '.html"><span class="main"><span class="t">' + s.id + '</span><span class="s">' + s.label + "</span></span></a></li>").join("") +
    "</ul></main></body></html>\n",
);
console.log("wrote " + list.length + " screens to " + out);
