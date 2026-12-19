// v1.15 wireframes generator: expired/revoked code regenerate & delete, code-to-account disabled/deleted linkage.
// Usage (from the repo root): node docs/wireframes/v115/generate.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const out = join(here, "html");
mkdirSync(out, { recursive: true });

writeFileSync(
  join(out, "client.css"),
  "/* Copied by generate.mjs from client/src/styles.css and client/src/app.css. Do not edit; regenerate. */\n" +
    readFileSync(join(root, "client/src/styles.css"), "utf8") +
    "\n" +
    readFileSync(join(root, "client/src/app.css"), "utf8")
);

const icon = (d, size = 16) =>
  '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
const BACK = icon('<path d="M14 6l-6 6 6 6" />', 16);
const CHEVR = icon('<path d="M10 6l6 6-6 6" />', 16);
const COPY = icon('<rect x="9" y="9" width="11" height="11" /><path d="M5 15H4V4h11v1" />', 14);

const adminHeader = () =>
  '<header class="top"><div class="brand">工时账本<small>团队版</small></div>' +
  '<nav class="nav" aria-label="主导航">' +
  '<a href="#">打卡</a>' +
  '<a href="#" class="on" aria-current="page">成员</a>' +
  '<a href="#">审批</a>' +
  '</nav><div class="who"><a class="nm" href="#">管理员</a></div></header>';

function docShell({ title, body, sheetOpen = false, sheet = "" }) {
  return (
    '<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta name="description" content="工时账本 v1.15 注册码与重置码过期处理及账号管理联动高保真线框稿。">' +
    "<title>" + title + "</title>" +
    '<link rel="stylesheet" href="client.css">' +
    '<link rel="stylesheet" href="../v115.css">' +
    "</head>\n" +
    '<body class="' + (sheetOpen ? "has-nav sheet-open" : "has-nav") + '">' +
    adminHeader() +
    body +
    sheet +
    "</body></html>\n"
  );
}

function utabs(items, active, label) {
  return (
    '<div class="chips utabs" role="tablist" aria-label="' + label + '">' +
    items.map(([id, text]) => '<button type="button" class="chip' + (id === active ? " on" : "") + '" role="tab" aria-selected="' + (id === active ? "true" : "false") + '">' + text + "</button>").join("") +
    "</div>"
  );
}

// 45a: Registration codes list with expired/revoked regenerate & delete + account disabled/deleted linkage
const body45a =
  '<main class="shell mid">' +
  '<a class="back" href="#">' + BACK + "成员</a>" +
  '<div class="head row"><div class="head"><h1>注册码</h1><p class="lede">一次性。用过、过期或撤销后立刻失效。</p></div>' +
  '<button type="button" class="btn sm">生成注册码</button></div>' +
  '<div class="seg" role="tablist">' +
  '<button type="button" role="tab" aria-selected="true" class="on">注册码</button>' +
  '<button type="button" role="tab" aria-selected="false">重置码</button>' +
  "</div>" +
  utabs([["all", "全部"], ["active", "可用"], ["used", "已用"], ["expired", "已过期"], ["revoked", "已撤销"]], "all", "状态筛选") +
  '<div class="code-list">' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">Tony</span><span class="tag">管理员</span><span class="tag mute">已过期</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">重新生成</button>' +
  '<button type="button" class="btn ghost danger sm">删除</button>' +
  '</div></div><div class="code-meta">12-18 14:00 已过期，尚未被注册使用</div></div>' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">陈明</span><span class="tag mute">成员</span><span class="tag ok">可用</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost danger sm">撤销</button>' +
  '</div></div><div class="code-meta">有效期至 12-20 10:30</div></div>' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">王磊</span><span class="tag mute">成员</span><span class="tag mute">已用</span><span class="tag warn">账号已停用</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">去成员页</button>' +
  '<button type="button" class="btn ghost sm">启用账号</button>' +
  '</div></div><div class="code-meta">12-10 09:12 已注册，关联账号当前处于停用状态</div></div>' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name deleted">赵敏</span><span class="tag mute">成员</span><span class="tag mute">已用</span><span class="tag deleted">账号已删除</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">重新生成</button>' +
  '<button type="button" class="btn ghost danger sm">删除</button>' +
  '</div></div><div class="code-meta">原账号已删除，历史工时仍保留，审计日志不受影响</div></div>' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">林浩</span><span class="tag mute">成员</span><span class="tag mute">已撤销</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">重新生成</button>' +
  '<button type="button" class="btn ghost danger sm">删除</button>' +
  '</div></div><div class="code-meta">12-17 18:10 已撤销</div></div>' +
  "</div></main>";

// 45b: Reset codes list with inline delete confirmation & disabled/deleted linkage
const body45b =
  '<main class="shell mid">' +
  '<a class="back" href="#">' + BACK + "成员</a>" +
  '<div class="head row"><div class="head"><h1>重置码</h1><p class="lede">一次性。仅用于协助成员重新设置登录密码。</p></div>' +
  '<button type="button" class="btn sm">生成重置码</button></div>' +
  '<div class="seg" role="tablist">' +
  '<button type="button" role="tab" aria-selected="false">注册码</button>' +
  '<button type="button" role="tab" aria-selected="true" class="on">重置码</button>' +
  "</div>" +
  utabs([["all", "全部"], ["active", "可用"], ["used", "已用"], ["expired", "已过期"], ["revoked", "已撤销"]], "all", "状态筛选") +
  '<div class="code-list">' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">张伟</span><span class="tag mute">成员</span><span class="tag mute">已过期</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">重新生成</button>' +
  '</div></div><div class="code-meta">12-18 16:00 已过期</div>' +
  '<div class="inline-confirm" role="region" aria-label="确认删除">' +
  "<p>确认删除这条已过期的重置码记录？删除后仅从列表移除，审计日志仍会保留。</p>" +
  '<div class="confirm-btns"><button type="button" class="btn ghost sm">取消</button><button type="button" class="btn danger sm">确认删除</button></div>' +
  "</div></div>" +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name">王磊</span><span class="tag mute">成员</span><span class="tag ok">可用</span><span class="tag warn">账号已停用</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">启用账号</button>' +
  '<button type="button" class="btn ghost danger sm">撤销</button>' +
  '</div></div><div class="code-meta">有效期至 12-20 09:00，账号停用期间无法凭此码登录</div></div>' +
  '<div class="code-row"><div class="code-top"><div class="code-id">' +
  '<span class="code-name deleted">赵敏</span><span class="tag mute">成员</span><span class="tag mute">已过期</span><span class="tag deleted">账号已删除</span>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost danger sm">删除</button>' +
  '</div></div><div class="code-meta">关联账号已删除，无法重新生成重置码</div></div>' +
  "</div></main>";

// 46a: Members list with disabled & deleted status filters and linked actions
const body46a =
  '<main class="shell mid">' +
  '<div class="head row"><h1>成员</h1><button type="button" class="btn sm">添加成员</button></div>' +
  utabs([["all", "全部"], ["employee", "成员"], ["admin", "管理员"], ["disabled", "已停用"], ["deleted", "已删除"]], "all", "成员筛选") +
  '<div class="code-list">' +
  '<div class="member-row"><div class="member-main"><div class="member-left">' +
  '<div class="member-head"><span class="code-name">张伟</span><span class="tag mute">成员</span></div>' +
  '<div class="member-sub">两步验证已开启，2026-10-08 加入</div>' +
  '</div><div class="code-actions"><button type="button" class="btn ghost sm">管理</button></div></div></div>' +
  '<div class="member-row"><div class="member-main"><div class="member-left">' +
  '<div class="member-head"><span class="code-name">王磊</span><span class="tag mute">成员</span><span class="tag warn">已停用</span></div>' +
  '<div class="member-sub">已停用，无法登录与打卡，1 条关联重置码已受限</div>' +
  '</div><div class="code-actions">' +
  '<button type="button" class="btn ghost sm">重新启用</button>' +
  '<button type="button" class="btn ghost danger sm">删除账号</button>' +
  '<button type="button" class="btn ghost sm">管理</button>' +
  "</div></div></div>" +
  '<div class="member-row is-deleted"><div class="member-main"><div class="member-left">' +
  '<div class="member-head"><span class="code-name deleted">赵敏</span><span class="tag mute">成员</span><span class="tag deleted">已删除</span></div>' +
  '<div class="member-sub">账号已删除，历史工时与审计归属仍保留</div>' +
  '</div><div class="code-actions"><button type="button" class="btn ghost sm">查看工时</button></div></div></div>' +
  "</div>" +
  '<div class="entry-group">' +
  '<a href="#" class="entry-link"><span>注册码与重置码</span><span class="entry-sub">2 条已过期</span>' + CHEVR + "</a>" +
  '<a href="#" class="entry-link"><span>项目管理</span><span class="entry-sub">3 个启用中</span>' + CHEVR + "</a>" +
  '<a href="#" class="entry-link"><span>展示页</span><span class="entry-sub">2 个有效</span>' + CHEVR + "</a>" +
  '<a href="#" class="entry-link"><span>账本设置</span><span class="entry-sub">欧洲/伦敦</span>' + CHEVR + "</a>" +
  "</div></main>";

// 46b: Regenerated code one-time sheet (mobile bottom drawer / desktop modal, no bottom nav)
const sheet46b =
  '<div class="layer open"><div class="scrim"></div>' +
  '<div class="dialog" role="dialog" aria-modal="true" aria-label="已重新生成注册码">' +
  '<div class="grab"></div>' +
  '<div class="sheet-title"><h2>已重新生成注册码</h2></div>' +
  '<div class="sheet-form">' +
  '<p class="sheet-lede">已沿用原备注与角色（Tony，管理员），有效期 24 小时，原已过期记录已替换为新码。</p>' +
  '<div class="once-box">' +
  '<span class="once-k">一次性注册码（24 小时内有效）</span>' +
  '<code class="once-val">8k4m-29pq-7x2r</code>' +
  '<div class="once-btns">' +
  '<button type="button" class="btn pri">' + COPY + "<span>复制邀请链接</span></button>" +
  '<button type="button" class="btn">' + COPY + "<span>复制注册码</span></button>" +
  "</div></div>" +
  '<p class="sheet-note">只显示这一次。关闭后无法再次查看原文，如对方过期可随时在列表中重新生成。</p>' +
  '<div class="sheet-foot"><button type="button" class="btn">我已保存</button></div>' +
  "</div></div></div>";

const screens = [
  { id: "v115-45a", title: "注册码列表（过期重发/删除与账号联动）", html: docShell({ title: "v115-45a 注册码列表", body: body45a }), sheet: false },
  { id: "v115-45b", title: "重置码列表（内联删除确认与账号状态）", html: docShell({ title: "v115-45b 重置码列表", body: body45b }), sheet: false },
  { id: "v115-46a", title: "成员列表（已停用/已删除筛选与联动）", html: docShell({ title: "v115-46a 成员列表", body: body46a }), sheet: false },
  { id: "v115-46b", title: "重新生成注册码一次性弹层", html: docShell({ title: "v115-46b 重新生成注册码", body: body45a, sheetOpen: true, sheet: sheet46b }), sheet: true },
];

for (const s of screens) writeFileSync(join(out, s.id + ".html"), s.html);
writeFileSync(join(here, "screens.json"), JSON.stringify(screens.map(({ id, title, sheet }) => ({ id, title, sheet })), null, 2) + "\n");

const indexHtml =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>v1.15 线框索引</title></head><body><h1>v1.15 线框索引</h1><ul>' +
  screens.map((s) => '<li><a href="./' + s.id + '.html">' + s.id + " " + s.title + "</a></li>").join("") +
  "</ul></body></html>";
writeFileSync(join(out, "index.html"), indexHtml);
console.log("generated", screens.length, "screens");
