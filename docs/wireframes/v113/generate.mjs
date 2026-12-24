// v1.13 wireframes generator: projects, project assignment, project filter on records and share pages.
// Writes html/ (one file per screen, plus index.html), html/client.css (copied from client/src/styles.css +
// client/src/app.css + client/src/share/share.css) and screens.json.
// Usage (from the repo root): node docs/wireframes/v113/generate.mjs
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

const icon = (d, size = 16) =>
  '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
const BACK = icon('<path d="M14 6l-6 6 6 6" />', 16);
const CAM = icon('<path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13.5" r="3.2" />', 16);
const CHECK = icon('<path d="M5 12.5l4.5 4.5L19 7.5" />', 14);
const EXT = icon('<path d="M14 5h5v5" /><path d="M10 14L19 5" /><path d="M19 13v6H5V5h6" />', 14);
const COPY = icon('<rect x="9" y="9" width="11" height="11" /><path d="M5 15H4V4h11v1" />', 14);
const CLOCK = icon('<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />', 15);

// Crisp inline architectural/site-inspection placeholder thumbnails (no external URLs)
const PHOTO_1 =
  '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="现场配电间巡检照片">' +
  '<rect width="120" height="120" fill="#232a31"/>' +
  '<rect x="0" y="76" width="120" height="44" fill="#171c21"/>' +
  '<rect x="14" y="18" width="44" height="68" fill="#d8cfc0" stroke="#0a0c0e" stroke-width="2"/>' +
  '<rect x="22" y="26" width="28" height="18" fill="#2f3943"/>' +
  '<rect x="26" y="30" width="8" height="10" fill="#e8913c"/>' +
  '<rect x="38" y="30" width="8" height="10" fill="#5e6b77"/>' +
  '<line x1="22" y1="54" x2="50" y2="54" stroke="#0a0c0e" stroke-width="2"/>' +
  '<line x1="22" y1="62" x2="50" y2="62" stroke="#0a0c0e" stroke-width="2"/>' +
  '<rect x="68" y="26" width="38" height="60" fill="#3a4550" stroke="#0a0c0e" stroke-width="2"/>' +
  '<line x1="68" y1="46" x2="106" y2="46" stroke="#d8cfc0" stroke-width="1.5"/>' +
  '<line x1="68" y1="66" x2="106" y2="66" stroke="#d8cfc0" stroke-width="1.5"/>' +
  '<rect x="10" y="96" width="42" height="14" fill="#0a0c0e"/>' +
  '<text x="15" y="106" fill="#ede7dc" font-family="monospace" font-size="9">09:04 B2</text>' +
  "</svg>";

const PHOTO_2 =
  '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="现场完工验收照片">' +
  '<rect width="120" height="120" fill="#cfc7b9"/>' +
  '<polygon points="0,84 120,72 120,120 0,120" fill="#303840"/>' +
  '<rect x="16" y="16" width="88" height="58" fill="#ede7dc" stroke="#181d22" stroke-width="2"/>' +
  '<line x1="16" y1="36" x2="104" y2="36" stroke="#99a3ad" stroke-width="1.5"/>' +
  '<line x1="46" y1="16" x2="46" y2="74" stroke="#99a3ad" stroke-width="1.5"/>' +
  '<line x1="76" y1="16" x2="76" y2="74" stroke="#99a3ad" stroke-width="1.5"/>' +
  '<rect x="24" y="44" width="16" height="22" fill="#e8913c"/>' +
  '<rect x="52" y="24" width="18" height="42" fill="#232a31"/>' +
  '<rect x="10" y="96" width="46" height="14" fill="#0a0c0e"/>' +
  '<text x="15" y="106" fill="#ede7dc" font-family="monospace" font-size="9">17:26 验收</text>' +
  "</svg>";

const PHOTO_3 =
  '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="现场入口打卡照片">' +
  '<rect width="120" height="120" fill="#2b333c"/>' +
  '<rect x="0" y="82" width="120" height="38" fill="#181d22"/>' +
  '<rect x="22" y="18" width="76" height="64" fill="#ede7dc" stroke="#0a0c0e" stroke-width="2"/>' +
  '<rect x="30" y="26" width="60" height="12" fill="#e8913c"/>' +
  '<rect x="30" y="44" width="26" height="38" fill="#3a4550"/>' +
  '<rect x="64" y="44" width="26" height="26" fill="#b7afa1"/>' +
  '<rect x="10" y="96" width="42" height="14" fill="#0a0c0e"/>' +
  '<text x="15" y="106" fill="#ede7dc" font-family="monospace" font-size="9">08:58 北门</text>' +
  "</svg>";

const SWAP = icon('<path d="M7 4L3 8l4 4" /><path d="M3 8h14" /><path d="M17 12l4 4-4 4" /><path d="M21 16H7" />', 14);
const head = (title) =>
  '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>' +
  title +
  '</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../v113.css"></head>\n';

const memberHeader = (active) =>
  '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
  '<nav class="nav" aria-label="主导航">' +
  '<a href="#"' + (active === "today" ? ' class="on" aria-current="page"' : "") + ">今天</a>" +
  '<a href="#"' + (active === "records" ? ' class="on" aria-current="page"' : "") + ">记录</a>" +
  '<a href="#">报销</a>' +
  '</nav><div class="who"><a class="nm" href="#">成员 B</a></div></header>';

const adminHeader = () =>
  '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
  '<nav class="nav" aria-label="主导航">' +
  '<a href="#">打卡</a>' +
  '<a href="#">审批</a>' +
  '<a href="#" class="on" aria-current="page">成员</a>' +
  '</nav><div class="who"><a class="nm" href="#">管理员</a></div></header>';

function weekCard() {
  const days = [
    ["一", "8h", 62, false],
    ["二", "8.5h", 66, false],
    ["三", "7.5h", 58, false],
    ["四", "8.5h", 66, false],
    ["五", "3.7h", 29, true],
    ["六", "0", 3, false],
    ["日", "0", 3, false],
  ];
  return (
    '<section class="card"><div class="sec-head"><h2>本周</h2><span class="muted small">12-14 至 12-20</span></div>' +
    '<div class="week">' +
    days
      .map(
        ([ch, v, h, now]) =>
          '<div class="' + (now ? "d now" : "d") + '"><span class="v">' + v + '</span><div class="' + (h <= 3 ? "b zero" : "b") + '" style="height:' + h + 'px"></div><span>' + ch + "</span></div>"
      )
      .join("") +
    '</div><div class="sumline"><span class="muted">本周已记</span><span class="big">36h 12m</span></div></section>'
  );
}

const P1 = "伦敦 A303 站点巡检";
const P2 = "伯明翰变电站维护";
const P3 = "曼彻斯特机房改造";

// ---------- 42a: clock page with project selector ----------
// 42a shows the clock page before clock-in, so the project selector (with switcher) sits above 上班打卡.
function clockIdle() {
  return (
    '<main class="shell">' +
    '<div class="head"><h1>今天</h1><p class="lede">2026 年 12 月 18 日 星期五</p></div>' +
    '<div class="cols wide-l"><div class="stack">' +
    '<section class="inv clock-hero">' +
    '<div class="clock">' +
    '<div class="clock-top"><span class="k">伦敦时间，2026 年 12 月 18 日 星期五</span></div>' +
    '<div class="time" aria-label="现在时间">08:52</div>' +
    '<div class="state">今天还没有上班打卡</div>' +
    '<div class="clock-actions">' +
    '<div class="proj-row" aria-label="当前项目">' +
    '<div class="proj-main"><span class="proj-k">当前项目</span><span class="proj-v">' + P1 + '</span><span class="proj-auto">已自动选中上次使用的项目</span></div>' +
    '<button type="button" class="proj-switch">' + SWAP + "切换项目</button>" +
    "</div>" +
    '<button type="button" class="btn big">上班打卡</button>' +
    '<div class="clock-sub-actions">' +
    '<button type="button" class="clock-sub-btn">' + CLOCK + "补记一段工时</button>" +
    '<button type="button" class="clock-sub-btn">自选时间</button>' +
    "</div>" +
    "</div>" +
    "</div>" +
    '<div class="note"><label for="clock-note">备注（可选）</label><input id="clock-note" type="text" placeholder="写一点工作内容"></div>' +
    '<div class="photo-block">' +
    '<div class="photo-head"><span class="lab">照片凭证（可选，最多 3 张）</span><span class="count">0 / 3</span></div>' +
    '<div class="photo-strip">' +
    '<button type="button" class="photo-add">' + CAM + "添加照片</button>" +
    "</div>" +
    '<p class="photo-hint">支持拍照或从相册选择 JPEG、PNG、WebP，不阻塞直接打卡。</p>' +
    "</div>" +
    "</section>" +
    "</div>" +
    '<div class="stack">' + weekCard() + "</div>" +
    "</div></main>"
  );
}

function screen42a() {
  return '<body class="has-nav">' + memberHeader("today") + clockIdle() + "</body></html>\n";
}

// ---------- 42b: records page with date range + project filter ----------
const chip = (text, on, role) =>
  '<button type="button" class="' + (on ? "fchip on" : "fchip") + '"' + (role === "tab" ? ' role="tab" aria-selected="' + on + '"' : ' aria-pressed="' + on + '"') + ">" + text + "</button>";

function screen42b() {
  const rows = [
    { d: "12 月 18 日 星期五", t: "09:00 – 进行中", h: "3h 42m", p: P1, open: true },
    { d: "12 月 17 日 星期四", t: "09:00 – 17:30", h: "8h 30m", p: P1, tag: "已提交" },
    { d: "12 月 16 日 星期三", t: "08:45 – 17:15", h: "8h 30m", p: P2, tag: "已提交" },
    { d: "12 月 15 日 星期二", t: "09:00 – 18:00", h: "9h", p: P1, tag: "已提交" },
    { d: "12 月 14 日 星期一", t: "08:30 – 16:30", h: "8h", p: null, tag: "已提交" },
  ];
  return (
    '<body class="has-nav">' +
    memberHeader("records") +
    '<main class="shell mid">' +
    '<div class="head"><h1>我的记录</h1><p class="lede">按周查看自己的工时，可以按日期和项目筛选。</p></div>' +
    '<div class="filters">' +
    '<div class="frow"><span class="flab" id="fl-date">日期</span><div class="fchips" role="group" aria-labelledby="fl-date">' +
    chip("本周", true) + chip("上周", false) + chip("本月", false) + chip("上月", false) + chip("自定义", false) +
    "</div></div>" +
    '<div class="frow"><span class="flab" id="fl-proj">项目</span><div class="fchips" role="group" aria-labelledby="fl-proj">' +
    chip("全部项目", true) + chip(P1, false) + chip(P2, false) + chip("无项目记录", false) +
    "</div></div>" +
    "</div>" +
    '<section class="card">' +
    '<div class="sec-head"><h2>12-14 至 12-20</h2><span class="muted small">共 37h 42m</span></div>' +
    '<ul class="list">' +
    rows
      .map(
        (r) =>
          '<li class="click"><a class="row-link" href="#">' +
          '<div class="main">' +
          '<span class="t">' + r.d + "</span>" +
          '<span class="s">' + r.t + "</span>" +
          '<span class="proj-badges">' + (r.p ? '<span class="ptag">' + r.p + "</span>" : '<span class="ptag none">无项目记录</span>') + "</span>" +
          "</div>" +
          '<div class="end"><span class="hours">' + r.h + "</span>" + (r.tag ? '<span class="tag ok">' + r.tag + "</span>" : "") + "</div>" +
          "</a></li>"
      )
      .join("") +
    "</ul></section>" +
    '<p class="hintline">不筛选项目时，显示自己的全部历史记录，包括没有项目的记录。</p>' +
    "</main></body></html>\n"
  );
}

// ---------- 43a: admin project management ----------
function projectsMain() {
  const active = [
    { n: P1, c: "4 名成员", d: "A303 沿线站点巡检与设备记录" },
    { n: P2, c: "3 名成员", d: "变电站例行维护与接地测试" },
    { n: P3, c: "2 名成员", d: "机房搬迁与布线改造" },
  ];
  return (
    '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "成员</a>" +
    '<div class="head row"><h1>项目管理</h1><button type="button" class="btn sm">新建项目</button></div>' +
    '<p class="lede">新建项目并指派成员。项目不删除，只归档，可以随时恢复。</p>' +
    '<div class="chips utabs" role="tablist" aria-label="项目状态">' +
    '<button type="button" class="chip on" role="tab" aria-selected="true">启用中</button>' +
    '<button type="button" class="chip" role="tab" aria-selected="false">已归档</button>' +
    "</div>" +
    '<section class="card"><ul class="list">' +
    active
      .map(
        (p) =>
          '<li class="stack-m">' +
          '<div class="main">' +
          '<span class="t">' + p.n + '<span class="tag-row"><span class="tag ok">启用中</span></span></span>' +
          '<span class="s meta"><span>' + p.c + "</span><span>" + p.d + "</span></span>" +
          "</div>" +
          '<div class="row-act">' +
          '<button type="button" class="btn ghost sm">指派成员</button>' +
          '<button type="button" class="btn ghost sm">编辑</button>' +
          '<button type="button" class="btn ghost sm">归档</button>' +
          "</div>" +
          "</li>"
      )
      .join("") +
    "</ul></section>" +
    '<section class="card archived-peek">' +
    '<div class="sec-head"><h2>已归档</h2><span class="muted small">1 个项目</span></div>' +
    '<ul class="list">' +
    '<li class="stack-m faded">' +
    '<div class="main">' +
    '<span class="t">利兹仓库搬迁<span class="tag-row"><span class="tag mute">已归档</span></span></span>' +
    '<span class="s meta"><span>1 名成员</span><span>历史工时保留，不能再用于打卡</span></span>' +
    "</div>" +
    '<div class="row-act"><button type="button" class="btn ghost sm">恢复</button></div>' +
    "</li>" +
    "</ul></section>" +
    "</main>"
  );
}

function screen43a() {
  return '<body class="has-nav">' + adminHeader() + projectsMain() + "</body></html>\n";
}

// ---------- 43b: edit project & assign members sheet ----------
function screen43b() {
  const people = [
    ["管理员", "管理员，可指派给自己", true],
    ["成员 A", "成员", true],
    ["成员 B", "成员", true],
    ["成员 C", "成员", true],
    ["成员 D", "成员", false],
  ];
  return (
    '<body class="has-nav sheet-open">' +
    adminHeader() +
    projectsMain() +
    '<div class="layer open"><div class="scrim"></div>' +
    '<div class="dialog" role="dialog" aria-modal="true" aria-label="编辑项目">' +
    '<div class="grab"></div>' +
    '<div class="sheet-title"><h2>编辑项目</h2></div>' +
    '<form class="sheet-form share-form" onsubmit="return false">' +
    '<div class="share-form-body">' +
    '<div class="fld"><label for="pj-name">项目名称</label><input id="pj-name" value="' + P1 + '">' +
    '<div class="hint">项目名称在全部项目中唯一，已归档的项目也算。</div></div>' +
    '<div class="fld"><label for="pj-desc">项目说明（可选）</label><input id="pj-desc" value="A303 沿线站点巡检与设备记录"></div>' +
    '<div class="fld">' +
    '<div class="photo-head"><span class="lab">指派成员</span><span class="count">已选 4 人</span></div>' +
    '<div class="chklist" role="group" aria-label="指派成员">' +
    people
      .map(
        ([n, role, on]) =>
          '<button type="button" role="checkbox" aria-checked="' + on + '" class="' + (on ? "chk on" : "chk") + '"><span class="box" aria-hidden="true">' + (on ? CHECK : "") + '</span><span>' + n + '</span><span class="role-note">' + role + "</span></button>"
      )
      .join("") +
    "</div>" +
    '<div class="hint">成员打卡和筛选工时时，仅可见被指派的启用项目。</div>' +
    "</div>" +
    "</div>" +
    '<div class="actions end">' +
    '<button type="button" class="btn ghost">取消</button>' +
    '<button type="submit" class="btn">保存项目</button>' +
    "</div>" +
    "</form></div></div></body></html>\n"
  );
}

// ---------- 44a: edit share page with project filter ----------
function shareListMain() {
  return (
    '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "成员</a>" +
    '<div class="head row"><h1>展示页</h1><button type="button" class="btn sm">新建展示页</button></div>' +
    '<p class="lede">创建只读工时链接给外部查看，有效链接可随时复制或预览。</p>' +
    '<section class="card"><ul class="list">' +
    '<li class="stack-m"><div class="main">' +
    '<span class="t">12 月现场工时核对<span class="tag-row"><span class="tag ok">有效</span><span class="tag">含照片</span></span></span>' +
    '<span class="s meta"><span>成员 A、成员 B</span><span>12 月 1 日 至 12 月 14 日</span></span>' +
    '<span class="s meta"><span>项目：' + P1 + "</span><span>有效期至 2027 年 1 月 17 日 18:00 伦敦时间</span></span>" +
    "</div>" +
    '<div class="row-act"><button type="button" class="btn ghost sm">' + COPY + '复制链接</button><button type="button" class="btn ghost sm">编辑</button><button type="button" class="btn danger sm">撤销</button></div>' +
    "</li>" +
    "</ul></section></main>"
  );
}

function screen44a() {
  return (
    '<body class="has-nav sheet-open">' +
    adminHeader() +
    shareListMain() +
    '<div class="layer open"><div class="scrim"></div>' +
    '<div class="dialog" role="dialog" aria-modal="true" aria-label="编辑展示页">' +
    '<div class="grab"></div>' +
    '<div class="sheet-title"><h2>编辑展示页</h2></div>' +
    '<form class="sheet-form share-form" onsubmit="return false">' +
    '<div class="share-form-body">' +
    '<div class="fld">' +
    '<span class="lab">展示页链接</span>' +
    '<div class="url-panel">' +
    '<span class="url-text" aria-label="完整链接">https://timesheet.example.com/s/k8mN3pQ7vR2x9Lw4</span>' +
    '<button type="button" class="btn sm">' + COPY + "复制链接</button>" +
    "</div>" +
    "</div>" +
    '<div class="fld"><label for="se-title">标题</label><input id="se-title" value="12 月现场工时核对"></div>' +
    '<div class="fld">' +
    '<span class="lab">有效期至</span>' +
    '<div class="pair"><input id="se-date" type="date" aria-label="有效期日期" value="2027-01-17"><input id="se-time" type="time" aria-label="有效期时间" value="18:00"></div>' +
    '<div class="hint">现在是 有效期至 2027 年 1 月 17 日 18:00 伦敦时间。</div>' +
    "</div>" +
    '<div class="fld chk-desc">' +
    '<span class="lab">照片凭证</span>' +
    '<button type="button" role="checkbox" aria-checked="true" class="chk on"><span class="box" aria-hidden="true">' + CHECK + "</span><span>展示打卡照片凭证</span></button>" +
    "</div>" +
    '<div class="fld">' +
    '<span class="lab" id="se-proj">按项目筛选（可选）</span>' +
    '<div class="fchips" role="group" aria-labelledby="se-proj">' +
    '<button type="button" class="fchip on" aria-pressed="true"><span class="fchip-box" aria-hidden="true">' + CHECK + "</span>" + P1 + "</button>" +
    '<button type="button" class="fchip" aria-pressed="false"><span class="fchip-box" aria-hidden="true"></span>' + P2 + "</button>" +
    '<button type="button" class="fchip" aria-pressed="false"><span class="fchip-box" aria-hidden="true"></span>' + P3 + "</button>" +
    "</div>" +
    '<div class="hint">不选表示包含全部项目</div>' +
    "</div>" +
    "</div>" +
    '<div class="actions end">' +
    '<button type="button" class="btn ghost">取消</button>' +
    '<button type="submit" class="btn">保存修改</button>' +
    "</div>" +
    "</form></div></div></body></html>\n"
  );
}

// ---------- 44b: public share page filtered by project ----------
function screen44b() {
  const days = [
    { d: "12 月 14 日 星期一", a: "8h", b: "8h", t: "16h", photos: [] },
    { d: "12 月 12 日 星期六", a: "6h", b: "—", t: "6h", photos: [] },
    { d: "12 月 11 日 星期五", a: "8h", b: "8h", t: "16h", photos: [] },
    { d: "12 月 10 日 星期四", a: "8h", b: "—", t: "8h", photos: [] },
  ];
  return (
    "<body>" +
    '<header class="top"><div class="brand">工时账本</div></header>' +
    '<main class="shell share">' +
    '<div class="head"><h1>12 月现场工时核对</h1>' +
    '<p class="meta muted"><span>12 月 1 日 至 12 月 14 日</span><span>伦敦时间</span><span>生成于 12 月 18 日 09:15</span></p>' +
    '<p class="share-projects"><span class="sp-k">项目</span><span class="ptag">' + P1 + "</span></p></div>" +
    '<div class="tabs" role="tablist" aria-label="查看方式">' +
    '<button type="button" class="tab on" role="tab" aria-selected="true">汇总</button>' +
    '<button type="button" class="tab" role="tab" aria-selected="false">成员 A</button>' +
    '<button type="button" class="tab" role="tab" aria-selected="false">成员 B</button>' +
    "</div>" +
    '<section class="card totals">' +
    '<div class="inv"><span class="lbl">全员总计</span><span class="grand num">46h</span><span class="sub">2 人，12 月 1 日 至 12 月 14 日</span></div>' +
    '<ul class="list people">' +
    '<li><div class="main"><span class="t">成员 A</span></div><div class="end"><span class="hours">30h</span></div><span class="dbar lead full" aria-hidden="true"><i style="--w:100%"></i></span></li>' +
    '<li><div class="main"><span class="t">成员 B</span></div><div class="end"><span class="hours">16h</span></div><span class="dbar full" aria-hidden="true"><i style="--w:53%"></i></span></li>' +
    "</ul></section>" +
    '<section class="card">' +
    "<h2>按天明细</h2>" +
    '<div class="daytable" style="--n:2">' +
    '<div class="dayhead" aria-hidden="true"><span>日期</span><span class="hc">成员 A</span><span class="hc">成员 B</span><span class="hc">合计</span></div>' +
    '<ul class="dayrows">' +
    days
      .map(
        (r) =>
          '<li class="day-block">' +
          '<div class="dayrow">' +
          '<span class="dd">' + r.d + "</span>" +
          '<span class="ucs">' +
          '<span class="uc"><span class="un">成员 A</span> <b>' + r.a + "</b></span>" +
          '<span class="' + (r.b === "—" ? "uc z" : "uc") + '"><span class="un">成员 B</span> <b>' + r.b + "</b></span>" +
          "</span>" +
          '<span class="dt">' + r.t + "</span>" +
          "</div>" +
          '<div class="day-proj"><span class="ptag">' + P1 + "</span></div>" +
          "</li>"
      )
      .join("") +
    "</ul></div></section></main></body></html>\n"
  );
}

const screens = [
  { id: "v113-42a", label: "打卡页：当前项目选择行", sheet: false, html: screen42a() },
  { id: "v113-42b", label: "记录页：日期与项目筛选、项目标签", sheet: false, html: screen42b() },
  { id: "v113-43a", label: "管理员项目管理", sheet: false, html: screen43a() },
  { id: "v113-43b", label: "编辑项目与指派成员弹层", sheet: true, html: screen43b() },
  { id: "v113-44a", label: "编辑展示页：按项目筛选", sheet: true, html: screen44a() },
  { id: "v113-44b", label: "对外公开展示页：按项目筛选", sheet: false, html: screen44b() },
];

for (const s of screens) {
  writeFileSync(join(out, s.id + ".html"), head(s.id + " " + s.label) + s.html);
}
writeFileSync(join(here, "screens.json"), JSON.stringify(screens.map(({ html, ...r }) => r), null, 2) + "\n");
writeFileSync(
  join(out, "index.html"),
  head("v1.13 线框") +
    '<body><main class="shell"><h1>v1.13 线框</h1><ul>' +
    screens.map((s) => '<li><a href="' + s.id + '.html">' + s.id + " " + s.label + "</a></li>").join("") +
    "</ul></main></body></html>\n"
);
console.log("wrote", screens.length, "screens");
