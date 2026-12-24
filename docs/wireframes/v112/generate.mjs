#!/usr/bin/env node
// v1.12 wireframes generator: custom clock time, optional photo proof, permanent share link & optional share photos.
// Writes html/ (one file per screen, plus index.html), html/client.css (copied from client/src/styles.css +
// client/src/app.css + client/src/share/share.css) and screens.json.
// Usage (from the repo root): node docs/wireframes/v112/generate.mjs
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

const head = (title) =>
  '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>' +
  title +
  '</title><link rel="stylesheet" href="client.css"><link rel="stylesheet" href="../v112.css"></head>\n';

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

function clockMain() {
  return (
    '<main class="shell">' +
    '<div class="head"><h1>今天</h1><p class="lede">2026 年 12 月 18 日 星期五</p></div>' +
    '<div class="cols wide-l"><div class="stack">' +
    '<section class="inv clock-hero">' +
    '<div class="clock">' +
    '<div class="clock-top"><span class="k">伦敦时间，2026 年 12 月 18 日 星期五</span><span class="live"><i aria-hidden="true"></i>进行中</span></div>' +
    '<div class="time" aria-label="现在时间">12:42</div>' +
    '<div class="state">从 <b>09:00</b> 开始，已上班 <b>3h 42m</b></div>' +
    '<div class="clock-actions">' +
    '<button type="button" class="btn big">下班打卡</button>' +
    '<div class="void-row"><button type="button" class="textbtn danger">撤销这次上班打卡</button></div>' +
    '<div class="clock-sub-actions">' +
    '<button type="button" class="clock-sub-btn">' + CLOCK + "补记一段工时</button>" +
    '<button type="button" class="clock-sub-btn">自选时间</button>' +
    "</div>" +
    "</div>" +
    "</div>" +
    '<div class="note"><label for="clock-note">备注（可选）</label><input id="clock-note" type="text" placeholder="写一点工作内容" value="上午完成 B2 配电间巡检"></div>' +
    '<div class="photo-block">' +
    '<div class="photo-head"><span class="lab">照片凭证（可选，最多 3 张）</span><span class="count">1 / 3</span></div>' +
    '<div class="photo-strip">' +
    '<div class="photo-tile">' + PHOTO_1 + '<button type="button" class="photo-rm" aria-label="移除照片 1">×</button></div>' +
    '<button type="button" class="photo-add">' + CAM + "添加照片</button>" +
    "</div>" +
    '<p class="photo-hint">支持拍照或从相册选择 JPEG、PNG、WebP，不阻塞直接打卡。</p>' +
    "</div>" +
    "</section>" +
    '<section class="card"><h2 class="sub">今天的时段</h2>' +
    '<div class="tl"><div class="tl-track" role="img" aria-label="今天的时段"><div class="tl-seg live" style="left:37.50%;width:15.42%">3h 42m</div></div>' +
    '<div class="tl-axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>' +
    "</section>" +
    '<p class="hintline">下班时再点一次，工时会按当前时间记下。</p>' +
    "</div>" +
    '<div class="stack">' + weekCard() + "</div>" +
    "</div></main>"
  );
}

// 38a: Clock page with optional photo proof & quiet custom-time entry
function screen38a() {
  return '<body class="has-nav">' + memberHeader("today") + clockMain() + "</body></html>\n";
}

// 38b: Custom time / manual entry sheet (bottom drawer on mobile, centered 0px dialog on desktop)
function screen38b() {
  return (
    '<body class="has-nav sheet-open">' +
    memberHeader("today") +
    clockMain() +
    '<div class="layer open"><div class="scrim"></div>' +
    '<div class="dialog" role="dialog" aria-modal="true" aria-label="补记工时">' +
    '<div class="grab"></div>' +
    '<div class="sheet-title"><h2>补记工时</h2></div>' +
    '<form class="sheet-form share-form" onsubmit="return false">' +
    '<div class="share-form-body">' +
    '<div class="mode-seg" role="tablist" aria-label="录入方式">' +
    '<button type="button" role="tab" aria-selected="false">自选时间上班</button>' +
    '<button type="button" role="tab" aria-selected="true">补记一段工时</button>' +
    "</div>" +
    '<div class="pair">' +
    '<div class="fld"><label for="m-sd">开始日期</label><input id="m-sd" type="date" value="2026-12-17"></div>' +
    '<div class="fld"><label for="m-st">开始时间</label><input id="m-st" type="time" value="09:00"></div>' +
    "</div>" +
    '<div class="pair">' +
    '<div class="fld"><label for="m-ed">结束日期</label><input id="m-ed" type="date" value="2026-12-17"></div>' +
    '<div class="fld"><label for="m-et">结束时间</label><input id="m-et" type="time" value="17:30"></div>' +
    "</div>" +
    '<div class="dur-summary"><span class="lbl">预计时长（允许跨天，单段最长 24 小时）</span><span class="val">共 8h 30m</span></div>' +
    '<p class="hint">可补记近 30 天内的工时，不可选未来时间，不可与已有记录重叠。</p>' +
    '<div class="fld"><label for="m-note">备注（可选）</label><input id="m-note" type="text" placeholder="写一点工作内容" value="B2 配电间线路巡检与接地测试"></div>' +
    '<div class="photo-block">' +
    '<div class="photo-head"><span class="lab">照片凭证（可选，最多 3 张）</span><span class="count">1 / 3</span></div>' +
    '<div class="photo-strip">' +
    '<div class="photo-tile">' + PHOTO_2 + '<button type="button" class="photo-rm" aria-label="移除照片 1">×</button></div>' +
    '<button type="button" class="photo-add">' + CAM + "添加照片</button>" +
    "</div>" +
    "</div>" +
    "</div>" +
    '<div class="actions end">' +
    '<button type="button" class="btn ghost">取消</button>' +
    '<button type="submit" class="btn">保存记录</button>' +
    "</div>" +
    "</form></div></div></body></html>\n"
  );
}

// 38c: Record detail page showing custom-time metadata & 2 crisp photo thumbnails
function screen38c() {
  return (
    '<body class="has-nav">' +
    memberHeader("records") +
    '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "我的记录</a>" +
    '<div class="head row">' +
    '<div class="head"><h1>12 月 17 日 星期四</h1><p class="lede">09:00 – 17:30，共 8h 30m</p>' +
    '<p class="entry-meta"><span>自选时间录入</span><span>提交于 12 月 17 日 18:42</span></p></div>' +
    '<span class="tag ok">已提交</span>' +
    "</div>" +
    '<div class="stack">' +
    '<section class="card"><h2>备注</h2><p>B2 配电间线路巡检与接地测试</p></section>' +
    '<section class="card">' +
    '<div class="sec-head"><h2>照片凭证</h2><span class="muted small">共 2 张，点击查看大图</span></div>' +
    '<div class="photo-gallery">' +
    '<button type="button" class="photo-card"><span class="frame">' + PHOTO_1 + '</span><span class="cap">照片 1</span></button>' +
    '<button type="button" class="photo-card"><span class="frame">' + PHOTO_2 + '</span><span class="cap">照片 2</span></button>' +
    "</div>" +
    '<p class="hintline">仅本人与管理员可见；默认不在对外展示页显示。</p>' +
    "</section>" +
    '<section class="card">' +
    '<p class="hintline">这条记录已提交。如有出入，可以向管理员申请修改时间。</p>' +
    '<div class="actions"><button type="button" class="btn">申请修改时间</button></div>' +
    "</section>" +
    "</div></main></body></html>\n"
  );
}

// 39a: Admin Share Pages list (no one-time link warning; permanent copy/preview; legacy fallback)
function shareListMain() {
  return (
    '<main class="shell mid">' +
    '<a class="back" href="#">' + BACK + "成员</a>" +
    '<div class="head row"><h1>展示页</h1><button type="button" class="btn sm">新建展示页</button></div>' +
    '<p class="lede">创建只读工时链接给外部查看，有效链接可随时复制或预览。</p>' +
    '<div class="chips" role="tablist" aria-label="展示页筛选">' +
    '<button type="button" class="chip on" role="tab" aria-selected="true">全部</button>' +
    '<button type="button" class="chip" role="tab" aria-selected="false">有效</button>' +
    '<button type="button" class="chip" role="tab" aria-selected="false">已过期</button>' +
    '<button type="button" class="chip" role="tab" aria-selected="false">已撤销</button>' +
    "</div>" +
    '<section class="card"><ul class="list">' +
    '<li class="stack-m">' +
    '<div class="main">' +
    '<span class="t">12 月现场工时核对<span class="tag-row"><span class="tag ok">有效</span><span class="tag">含照片</span></span></span>' +
    '<span class="s meta"><span>成员 A、成员 B</span><span>12 月 1 日 至 12 月 14 日</span></span>' +
    '<span class="s meta"><span>有效期至 2027 年 1 月 17 日 18:00 伦敦时间</span><span>上次打开 12 月 18 日 09:15</span></span>' +
    "</div>" +
    '<div class="row-act">' +
    '<button type="button" class="btn ghost sm">' + COPY + "复制链接</button>" +
    '<a class="btn ghost sm" href="#">' + EXT + "打开预览</a>" +
    '<button type="button" class="btn ghost sm">编辑</button>' +
    '<button type="button" class="btn danger sm">撤销</button>' +
    "</div>" +
    "</li>" +
    '<li class="stack-m">' +
    '<div class="main">' +
    '<span class="t">11 月月度对账<span class="tag-row"><span class="tag ok">有效</span></span></span>' +
    '<span class="s meta"><span>成员 A、成员 B、成员 C</span><span>11 月 1 日 至 11 月 30 日</span></span>' +
    '<span class="s meta"><span>永不过期</span><span>从未打开</span></span>' +
    "</div>" +
    '<div class="row-act">' +
    '<button type="button" class="btn ghost sm">' + COPY + "复制链接</button>" +
    '<a class="btn ghost sm" href="#">' + EXT + "打开预览</a>" +
    '<button type="button" class="btn ghost sm">编辑</button>' +
    '<button type="button" class="btn danger sm">撤销</button>' +
    "</div>" +
    "</li>" +
    '<li class="stack-m">' +
    '<div class="main">' +
    '<span class="t">10 月阶段汇报<span class="tag-row"><span class="tag ok">有效</span></span></span>' +
    '<span class="s meta"><span>成员 A</span><span>10 月 1 日 至 10 月 31 日</span></span>' +
    '<span class="s meta"><span>有效期至 2026 年 12 月 31 日 23:59 伦敦时间</span><span>上次打开 11 月 2 日 14:10</span></span>' +
    '<p class="legacy-note">历史链接未留存原文，如需查看可新建</p>' +
    "</div>" +
    '<div class="row-act">' +
    '<button type="button" class="btn ghost sm">编辑</button>' +
    '<button type="button" class="btn danger sm">撤销</button>' +
    "</div>" +
    "</li>" +
    '<li class="stack-m faded">' +
    '<div class="main">' +
    '<span class="t">测试链接<span class="tag-row"><span class="tag mute">已撤销</span></span></span>' +
    '<span class="s meta"><span>成员 B</span><span>12 月 1 日 至 12 月 7 日</span></span>' +
    '<span class="s meta"><span>管理员 撤销于 12 月 10 日 11:20 伦敦时间</span><span>从未打开</span></span>' +
    "</div>" +
    "</li>" +
    "</ul></section></main>"
  );
}

function screen39a() {
  return '<body class="has-nav">' + adminHeader() + shareListMain() + "</body></html>\n";
}

// 39b: Edit Share Page sheet with permanent link box + showPhotos checkbox
function screen39b() {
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
    '<button type="button" role="checkbox" aria-checked="false" class="chk"><span class="box" aria-hidden="true"></span><span>永不过期</span></button>' +
    "</div>" +
    '<div class="fld chk-desc">' +
    '<span class="lab">照片凭证</span>' +
    '<button type="button" role="checkbox" aria-checked="true" class="chk on"><span class="box" aria-hidden="true">' + CHECK + "</span><span>展示打卡照片凭证</span></button>" +
    '<div class="hint">开启后，打开该链接的外部访客可见所选成员在时段内的打卡照片；撤销链接后照片立即失效。</div>' +
    "</div>" +
    "</div>" +
    '<div class="actions end">' +
    '<button type="button" class="btn ghost">取消</button>' +
    '<button type="submit" class="btn">保存修改</button>' +
    "</div>" +
    "</form></div></div></body></html>\n"
  );
}

// 40a: Public /s/<token> share page with showPhotos: true (zero money, zero emails)
function screen40a() {
  const days = [
    { d: "12 月 14 日 星期一", a: "8h", b: "8h", t: "16h", photos: [PHOTO_1, PHOTO_2] },
    { d: "12 月 13 日 星期日", a: "—", b: "—", t: "0h", zero: true, photos: [] },
    { d: "12 月 12 日 星期六", a: "6h", b: "—", t: "6h", photos: [PHOTO_3] },
    { d: "12 月 11 日 星期五", a: "8h", b: "8h", t: "16h", photos: [] },
    { d: "12 月 10 日 星期四", a: "8h", b: "6h 30m", t: "14h 30m", photos: [PHOTO_2] },
  ];
  return (
    "<body>" +
    '<header class="top"><div class="brand">工时账本</div></header>' +
    '<main class="shell share">' +
    '<div class="head"><h1>12 月现场工时核对</h1>' +
    '<p class="meta muted"><span>12 月 1 日 至 12 月 14 日</span><span>伦敦时间</span><span>生成于 12 月 18 日 09:15</span></p></div>' +
    '<div class="tabs" role="tablist" aria-label="查看方式">' +
    '<button type="button" class="tab on" role="tab" aria-selected="true">汇总</button>' +
    '<button type="button" class="tab" role="tab" aria-selected="false">成员 A</button>' +
    '<button type="button" class="tab" role="tab" aria-selected="false">成员 B</button>' +
    "</div>" +
    '<section class="card totals">' +
    '<div class="inv"><span class="lbl">全员总计</span><span class="grand num">82h</span><span class="sub">2 人，12 月 1 日 至 12 月 14 日</span></div>' +
    '<ul class="list people">' +
    '<li><div class="main"><span class="t">成员 A</span></div><div class="end"><span class="hours">46h</span></div><span class="dbar lead full" aria-hidden="true"><i style="--w:100%"></i></span></li>' +
    '<li><div class="main"><span class="t">成员 B</span></div><div class="end"><span class="hours">36h</span></div><span class="dbar full" aria-hidden="true"><i style="--w:78%"></i></span></li>' +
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
          '<div class="' + (r.zero ? "dayrow zero" : "dayrow") + '">' +
          '<span class="dd">' + r.d + "</span>" +
          '<span class="ucs">' +
          '<span class="' + (r.a === "—" ? "uc z" : "uc") + '"><span class="un">成员 A</span> <b>' + r.a + "</b></span>" +
          '<span class="' + (r.b === "—" ? "uc z" : "uc") + '"><span class="un">成员 B</span> <b>' + r.b + "</b></span>" +
          "</span>" +
          '<span class="dt">' + r.t + "</span>" +
          "</div>" +
          (r.photos.length > 0
            ? '<div class="share-photos" aria-label="打卡照片凭证">' +
              r.photos.map((p, idx) => '<button type="button" class="share-thumb" aria-label="查看照片 ' + (idx + 1) + '">' + p + "</button>").join("") +
              '<span class="share-photo-cap">打卡照片 ' + r.photos.length + " 张，点击查看大图</span>" +
              "</div>"
            : "") +
          "</li>"
      )
      .join("") +
    "</ul></div></section></main></body></html>\n"
  );
}

const screens = [
  { id: "v112-38a", label: "打卡页：可选照片凭证与自选时间次入口", sheet: false, html: screen38a() },
  { id: "v112-38b", label: "补记工时弹层（自选时间与照片凭证）", sheet: true, html: screen38b() },
  { id: "v112-38c", label: "记录详情页：自选时间元信息与照片凭证", sheet: false, html: screen38c() },
  { id: "v112-39a", label: "管理员展示页列表：常驻复制预览与旧链接降级", sheet: false, html: screen39a() },
  { id: "v112-39b", label: "编辑展示页弹层：常驻完整链接与照片开关", sheet: true, html: screen39b() },
  { id: "v112-40a", label: "对外公开展示页：开启照片凭证展示", sheet: false, html: screen40a() },
];

for (const s of screens) {
  writeFileSync(join(out, s.id + ".html"), head(s.id + " " + s.label) + s.html);
}
writeFileSync(join(here, "screens.json"), JSON.stringify(screens.map(({ html, ...r }) => r), null, 2) + "\n");
writeFileSync(
  join(out, "index.html"),
  head("v1.12 线框") +
    '<body><main class="shell"><h1>v1.12 线框</h1><ul>' +
    screens.map((s) => '<li><a href="' + s.id + '.html">' + s.id + " " + s.label + "</a></li>").join("") +
    "</ul></main></body></html>\n"
);
console.log("wrote", screens.length, "screens");
