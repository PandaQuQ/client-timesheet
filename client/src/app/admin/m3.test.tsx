import "../../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { U_B } from "../../mock/scenarios";
import { resetRowTitle } from "./m3copy";
import { renderApp } from "../test-support";
import { pendingCount } from "./pending";
import { inviteLink } from "./Codes";
import { tzChangeIanaLine, tzChangeLine } from "./Settings";

afterEach(() => {
  cleanup();
  pendingCount.set(null);
});

const btn = (name: string) => screen.getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");

test("20a: list shows every member, role labels 员工/管理员, two-step states, 已停用, and the bottom entries", async () => {
  renderApp("m3-20a");
  await screen.findByText("成员 E");
  const rows = document.querySelectorAll(".card .list > li.click");
  assert.equal(rows.length, 5);
  const text = (i: number) => rows[i].textContent!;
  assert.match(text(0), /成员 A（你）管理员/);
  assert.match(text(1), /成员 B员工.*两步验证已开启.*加入于 2026-11-08/);
  assert.match(text(2), /没开两步验证/);
  assert.match(text(3), /成员 D管理员.*两步验证待设置/);
  assert.match(text(4), /成员 E员工已停用/);
  assert.ok(rows[4].classList.contains("faded"));
  assert.equal(document.body.textContent!.includes("·"), false);
  assert.ok(screen.getByText("注册码和重置码：生成、查看、撤销。"));
  assert.ok(screen.getByText("账本时区：伦敦"));
});

test("20a: filters, row tap opens hours, 管理 opens the detail", async () => {
  const t = renderApp("m3-20a");
  await screen.findByText("成员 E");
  fireEvent.click(btn("已停用"));
  assert.equal(document.querySelectorAll(".card .list > li.click").length, 1);
  fireEvent.click(btn("管理员"));
  assert.equal(document.querySelectorAll(".card .list > li.click").length, 2);
  fireEvent.click(btn("员工"));
  assert.equal(document.querySelectorAll(".card .list > li.click").length, 2);
  fireEvent.click(document.querySelectorAll(".card .list > li.click")[0]);
  assert.equal(t.hash(), "#/members/" + U_B);
  t.go("#/members");
  await screen.findByText("成员 E");
  assert.equal(screen.getByRole("link", { name: "管理 成员 B" }).getAttribute("href"), "#/members/" + U_B + "/manage");
});

test("20d: header, role, security and status for an employee; 保存 is off until the name changes", async () => {
  renderApp("m3-20d");
  await screen.findByText("登录邮箱 member.b@example.test");
  assert.ok(screen.getByText("加入于 2026-11-08"));
  assert.ok(screen.getByText("升为管理员后，下次登录要先设好两步验证。"));
  assert.ok(screen.getByText("已开启。重置后他要重新设置。"));
  assert.ok(screen.getByText("他忘了密码时用。新码会让旧码作废。"));
  assert.ok((btn("保存") as HTMLButtonElement).disabled);
  fireEvent.change(screen.getByLabelText("显示名"), { target: { value: "成员 B2" } });
  assert.equal((btn("保存") as HTMLButtonElement).disabled, false);
  fireEvent.click(btn("保存"));
  await screen.findByRole("heading", { name: /成员 B2/ });
});

test("20d-name-taken: 409 display_name_taken keeps the input and shows the line under the field", async () => {
  renderApp("m3-20d-name-taken");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.change(screen.getByLabelText("显示名"), { target: { value: "成员 c" } });
  fireEvent.click(btn("保存"));
  await screen.findByText("这个名字已经有人用了，换一个吧");
  assert.equal((screen.getByLabelText("显示名") as HTMLInputElement).value, "成员 c");
});

test("20d: 显示名要 1 到 60 个字 for an empty name, without a request", async () => {
  renderApp("m3-20d");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.change(screen.getByLabelText("显示名"), { target: { value: "  " } });
  fireEvent.click(btn("保存"));
  assert.ok(await screen.findByText("显示名要 1 到 60 个字。"));
});

test("20e-role-promote: primary colour, three lines, then the role tag changes", async () => {
  renderApp("m3-20d");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("设为管理员"));
  const d = dialog();
  assert.match(d.textContent!, /把 成员 B 设为管理员？/);
  assert.match(d.textContent!, /他会在所有设备上退出。下次登录要先设好两步验证。管理员能看到所有成员的工时和修改记录。/);
  const action = within(d).getByRole("button", { name: "设为管理员" });
  assert.equal(action.className, "btn");
  fireEvent.click(action);
  await screen.findByRole("button", { name: "降为员工" });
  assert.ok(!screen.queryByRole("dialog"));
});

test("20e-disable: danger colour, open clock-in notice with 看工时 link", async () => {
  renderApp("m3-20e-disable");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("停用"));
  const d = dialog();
  assert.match(d.textContent!, /停用 成员 B？/);
  assert.match(d.textContent!, /他还有一段进行中的打卡，需要你手动处理。/);
  assert.equal(within(d).getByRole("link", { name: "看工时" }).getAttribute("href"), "#/members/" + U_B);
  const action = within(d).getByRole("button", { name: "停用" });
  assert.equal(action.className, "btn danger");
  fireEvent.click(action);
  await screen.findByText("恢复后他可以重新登录。");
  assert.ok(screen.getByText("先恢复，再改角色。"));
});

test("20e-disable: no open clock-in line when hasOpenEntry is false", async () => {
  renderApp("m3-20d");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("停用"));
  assert.ok(!within(dialog()).queryByText("他还有一段进行中的打卡，需要你手动处理。"));
});

test("20e-signout and mfa-reset on someone else: danger, the page stays", async () => {
  const t = renderApp("m3-20d");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("强制下线"));
  assert.match(dialog().textContent!, /强制 成员 B 下线？他会在所有设备上退出，要重新登录。记录不受影响。/);
  assert.ok(!within(dialog()).queryByText("你会被登出。"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "强制下线" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  fireEvent.click(btn("重置两步验证"));
  assert.match(dialog().textContent!, /重置 成员 B 的两步验证？他现有的两步验证会清掉，他会在所有设备上退出。他可以之后在设置里再开。/);
  fireEvent.click(within(dialog()).getByRole("button", { name: "重置两步验证" }));
  await screen.findByText("没开。");
  assert.ok(screen.getByText("他还没开两步验证。"));
  assert.ok((btn("重置两步验证") as HTMLButtonElement).disabled);
  assert.deepEqual(t.navigations, []);
});

test("20d-self: calm notice, no 生成重置码; 停用你自己 goes straight to /login?reason=signed_out", async () => {
  const t = renderApp("m3-20e-disable-self");
  await screen.findByText("这是你自己的账号。");
  assert.ok(screen.getByText("降为员工、停用、重置两步验证、强制下线，都会让你被登出。"));
  assert.ok(!screen.queryByRole("button", { name: "生成重置码" }));
  fireEvent.click(btn("停用"));
  assert.match(dialog().textContent!, /停用你自己？你会被登出。停用后你不能再登录，要由另一位管理员来恢复。/);
  fireEvent.click(within(dialog()).getByRole("button", { name: "停用" }));
  await waitFor(() => assert.deepEqual(t.navigations, ["/login?reason=signed_out"]));
  assert.ok(t.backend.signedOut);
});

for (const [label, line] of [
  ["强制下线", "他会在所有设备上退出，要重新登录。记录不受影响。"],
  ["降为员工", "你将不能再管理成员和账本设置。你会被登出。"],
] as const) {
  test("20d-self: " + label + " on yourself says 你会被登出。 and signs you out", async () => {
    const t = renderApp("m3-20d-self");
    await screen.findByText("这是你自己的账号。");
    fireEvent.click(btn(label));
    assert.ok(within(dialog()).getAllByText(/你会被登出。/).length >= 1);
    assert.ok(within(dialog()).getByText(line));
    if (label === "降为员工") {
      assert.equal(within(dialog()).getByRole("heading").textContent, "把自己降为员工？");
      const action = within(dialog()).getByRole("button", { name: "降为员工" });
      assert.equal(action.classList.contains("danger"), false);
      assert.ok(within(dialog()).getByRole("button", { name: "取消" }));
      assert.equal(document.querySelectorAll("[role=dialog]").length, 1);
    }
    fireEvent.click(within(dialog()).getByRole("button", { name: label }));
    await waitFor(() => assert.deepEqual(t.navigations, ["/login?reason=signed_out"]));
  });
}

test("20d-last-admin: 降为员工 and 停用 greyed with 至少要留一个管理员", async () => {
  renderApp("m3-20d-last-admin");
  await screen.findByText("这是你自己的账号。");
  assert.ok((btn("降为员工") as HTMLButtonElement).disabled);
  assert.ok((btn("停用") as HTMLButtonElement).disabled);
  assert.equal(screen.getAllByText("至少要留一个管理员").length, 2);
});

test("20b: 409 last_admin gives the calm notice with 刷新 and no logout", async () => {
  const t = renderApp("m3-20b-last-admin-409");
  await screen.findByText("这是你自己的账号。");
  fireEvent.click(btn("降为员工"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "降为员工" }));
  await screen.findByText("没有改成：至少要留一个管理员。");
  assert.ok(btn("刷新"));
  assert.deepEqual(t.navigations, []);
});

test("20d-disabled: no 强制下线, grey reset line, only 恢复 (no confirmation)", async () => {
  renderApp("m3-20d-disabled");
  await screen.findByText("登录邮箱 member.e@example.test");
  assert.ok(!screen.queryByRole("button", { name: "强制下线" }));
  assert.ok(!screen.queryByRole("button", { name: "生成重置码" }));
  assert.ok(screen.getByText("已停用的成员不能重置密码，先恢复。"));
  assert.ok(screen.getByText("先恢复，再改角色。"));
  assert.ok(!screen.queryByRole("button", { name: "设为管理员" }));
  fireEvent.click(btn("恢复"));
  await screen.findByRole("button", { name: "设为管理员" });
  assert.ok(!screen.queryByRole("dialog"));
});

test("20d: unknown member shows the not-found line", async () => {
  renderApp("m3-20d", { hash: "#/members/NOPE/manage" });
  await screen.findByText("找不到这条内容，可能已被删除，或者你没有权限看。");
});

test("20c: generate a reset code; shown once, with the ledger city in the expiry", async () => {
  const t = renderApp("m3-20c-reset-new");
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("生成重置码"));
  assert.match(dialog().textContent!, /给 成员 B 生成重置码他忘了密码时用。生成后，他现有的旧重置码会作废。/);
  fireEvent.click(within(dialog()).getByRole("radio", { name: "48 小时" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成重置码" }));
  await screen.findByText("只显示这一次");
  const d = dialog();
  assert.match(d.textContent!, /成员 B 的重置码/);
  assert.match(d.textContent!, /12-16 00:20 前有效（伦敦时间）/);
  const code = d.querySelector(".codeval")!.textContent!;
  fireEvent.click(within(d).getByRole("button", { name: "复制重置码" }));
  await waitFor(() => assert.deepEqual(t.copied, [code]));
  const resets = t.backend.state.codes.filter((c) => c.kind === "password_reset" && c.targetUserId === U_B);
  assert.equal(resets.filter((c) => !c.revokedAt && !c.usedAt && Date.parse(c.expiresAt) > Date.parse("2026-12-14T00:20:00Z")).length, 1, "new code voids the old one");
});

test("21a/21b: 添加成员 creates a code; the invite link carries it in the # fragment", async () => {
  const t = renderApp("m3-20a");
  await screen.findByText("成员 E");
  fireEvent.click(btn("添加成员"));
  const d = dialog();
  assert.match(d.textContent!, /添加成员：生成注册码把注册码或邀请链接发给对方，对方自己设置邮箱和密码。/);
  assert.equal(within(d).getByRole("radio", { name: "72 小时" }).getAttribute("aria-checked"), "true");
  fireEvent.click(within(d).getByRole("radio", { name: "30 天" }));
  fireEvent.change(within(d).getByLabelText("成员姓名（可选）"), { target: { value: "成员 K" } });
  fireEvent.click(within(d).getByRole("button", { name: "生成注册码" }));
  await screen.findByText("只显示这一次");
  assert.match(dialog().textContent!, /注册码，员工，一次性/);
  assert.match(dialog().textContent!, /01-13 00:20 前有效（伦敦时间）/);
  const code = dialog().querySelector(".codeval")!.textContent!;
  fireEvent.click(within(dialog()).getByRole("button", { name: "复制邀请链接" }));
  await waitFor(() => assert.deepEqual(t.copied, ["https://timesheet.example.test/redeem#code=" + encodeURIComponent(code)]));
  assert.equal(inviteLink("https://x.test", "AB CD"), "https://x.test/redeem#code=AB%20CD");
});

test("21c: a preset name already in use keeps the form and shows the line under the field", async () => {
  renderApp("m3-20a");
  await screen.findByText("成员 E");
  fireEvent.click(btn("添加成员"));
  fireEvent.change(within(dialog()).getByLabelText("成员姓名（可选）"), { target: { value: "成员 E" } });
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成注册码" }));
  await screen.findByText("这个名字已经有人用了，换一个吧");
  assert.equal((within(dialog()).getByLabelText("成员姓名（可选）") as HTMLInputElement).value, "成员 E");
});

test("22a: signup codes with status tags; revoke; 409 code_not_active is an inline notice", async () => {
  renderApp("m3-22a");
  await screen.findByText("成员 F");
  assert.ok(screen.getByText("一次性。用过、过期或撤销后立刻失效。"));
  const rows = () => [...document.querySelectorAll(".card .list > li")].map((li) => li.textContent!);
  assert.match(rows().join("|"), /成员 F员工可用12-16 11:40 前有效（伦敦时间）/);
  assert.match(rows().join("|"), /成员 H员工已过期/);
  const g = screen.getByText("成员 G").closest("li")!;
  fireEvent.click(within(g as HTMLElement).getByRole("button", { name: "撤销" }));
  await screen.findByText("这个码已经用过或失效，不能撤销。");
  const f = screen.getByText("成员 F").closest("li")!;
  fireEvent.click(within(f as HTMLElement).getByRole("button", { name: "撤销" }));
  await waitFor(() => assert.match(screen.getByText("成员 F").closest("li")!.textContent!, /已撤销/));
  fireEvent.click(btn("已撤销"));
  await waitFor(() => assert.equal(document.querySelectorAll(".card .list > li").length, 2));
});

test("22b: reset codes tab, subtitle and 成员 B 的重置码 row", async () => {
  renderApp("m3-22b");
  await screen.findByText("成员 B 的重置码");
  assert.ok(screen.getByText("重置码在成员的管理页生成。同一个成员同时只有一个有效的重置码。"));
  assert.equal(screen.getByRole("tab", { name: "重置码" }).getAttribute("aria-selected"), "true");
});

test("24b: disabled member's hours: tag, open clock-in notice, 还没下班 and 编辑 on the open row", async () => {
  renderApp("m3-24b");
  await screen.findByText("他还有一段进行中的打卡，需要你手动处理。");
  assert.ok(screen.getByText("停用不会自动关掉它。点「编辑」补上下班时间。"));
  assert.match(screen.getByRole("heading", { level: 1 }).textContent!, /成员 E 的工时已停用/);
  assert.ok(screen.getByText(/09:00 至 还没下班/));
  assert.equal(screen.getAllByRole("link", { name: /^编辑/ }).length, 3);
});

test("24a: an active member's running entry still has no 编辑 and no notice", async () => {
  renderApp("24a");
  await screen.findByText(/共 /);
  assert.ok(!screen.queryByText("他还有一段进行中的打卡，需要你手动处理。"));
});

test("29a: current zone, 默认 London first in the picker, city and offset as separate elements", async () => {
  renderApp("m3-29a");
  await screen.findByText("这个时区现在是 12-14 00:20。");
  assert.ok((btn("保存") as HTMLButtonElement).disabled);
  assert.equal(document.body.classList.contains("form-page"), true);
  fireEvent.click(screen.getByRole("button", { name: /时区/ }));
  const d = dialog();
  const first = within(d).getAllByRole("button", { pressed: true })[0];
  assert.match(first.textContent!, /^伦敦UTC\+0默认Europe\/London$/);
  assert.equal(first.querySelector(".l1 b")!.textContent, "伦敦");
  assert.equal(first.querySelector(".off")!.textContent, "UTC+0");
  assert.equal((within(d).getByRole("searchbox") as HTMLInputElement).placeholder, "输入城市名搜索");
  // no separator between city and offset (CLDR's own 「迪蒙·迪维尔」 is a name, not a separator)
  for (const l1 of d.querySelectorAll(".l1")) assert.doesNotMatch(l1.textContent!, /·UTC/);
});

test("29g / 29b / 29c / 29e: search, the example, confirm with the IANA line, then saved", async () => {
  const t = renderApp("m3-29a");
  await screen.findByText("这个时区现在是 12-14 00:20。");
  fireEvent.click(screen.getByRole("button", { name: /时区/ }));
  fireEvent.change(within(dialog()).getByRole("searchbox"), { target: { value: "上海" } });
  const opts = within(dialog()).getAllByRole("button", { pressed: false });
  assert.equal(opts.length, 1);
  fireEvent.click(opts[0]);
  await screen.findByText("换一下会怎样");
  assert.ok(screen.getByText("一段班次：伦敦时间 12-13 18:00 至次日 02:00，8h。"));
  assert.match(document.querySelector(".whatif .diff")!.textContent!, /按伦敦分天12-13 记 6h12-14 记 2h.*按上海分天12-14 记 8h/);
  fireEvent.click(btn("保存"));
  const d = dialog();
  assert.equal(within(d).getByRole("heading").textContent, "改成 上海？");
  assert.equal(d.querySelector("code.iana")!.textContent, "Asia/Shanghai");
  fireEvent.click(within(d).getByRole("button", { name: "确认修改" }));
  await screen.findByText("已保存。账本时区现在是 上海，Asia/Shanghai。");
  assert.equal(t.backend.tz, "Asia/Shanghai");
  assert.ok(screen.getByText("改账本时区"));
  assert.ok(screen.getByText("伦敦 → 上海"));
  assert.ok(screen.getByText("时间按上海时间。"));
});

test("29: an old ICU spelling is shown in the current spelling, and PATCH sends the stored value", async () => {
  const t = renderApp("m3-29a");
  await screen.findByText("这个时区现在是 12-14 00:20。");
  fireEvent.click(screen.getByRole("button", { name: /时区/ }));
  fireEvent.change(within(dialog()).getByRole("searchbox"), { target: { value: "kyiv" } });
  const [kyiv] = within(dialog()).getAllByRole("button", { pressed: false });
  assert.match(kyiv.textContent!, /基辅UTC\+2Europe\/Kyiv/);
  fireEvent.click(kyiv);
  fireEvent.click(btn("保存"));
  assert.equal(dialog().querySelector("code.iana")!.textContent, "Europe/Kyiv");
  fireEvent.click(within(dialog()).getByRole("button", { name: "确认修改" }));
  await screen.findByText(/已保存。账本时区现在是 基辅，Europe\/Kyiv。/);
  assert.ok(["Europe/Kiev", "Europe/Kyiv"].includes(t.backend.tz));
});

test("29d: 422 ledgerTimezone shows 找不到这个时区。 and keeps the choice", async () => {
  renderApp("m3-29d");
  await screen.findByText("这个时区现在是 12-14 00:20。");
  fireEvent.click(screen.getByRole("button", { name: /时区/ }));
  fireEvent.change(within(dialog()).getByRole("searchbox"), { target: { value: "上海" } });
  fireEvent.click(within(dialog()).getAllByRole("button", { pressed: false })[0]);
  fireEvent.click(btn("保存"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "确认修改" }));
  await screen.findByText("找不到这个时区。");
  assert.match(screen.getByRole("button", { name: /时区/ }).textContent!, /上海UTC\+8Asia\/Shanghai/);
});

test("after the change, 伦敦时间 follows the ledger everywhere (clock page label) without a reload", async () => {
  const t = renderApp("m3-29a");
  await screen.findByText("这个时区现在是 12-14 00:20。");
  fireEvent.click(screen.getByRole("button", { name: /时区/ }));
  fireEvent.change(within(dialog()).getByRole("searchbox"), { target: { value: "上海" } });
  fireEvent.click(within(dialog()).getAllByRole("button", { pressed: false })[0]);
  fireEvent.click(btn("保存"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "确认修改" }));
  await screen.findByText("已保存。账本时区现在是 上海，Asia/Shanghai。");
  t.go("#/");
  await screen.findByText(/上海时间，/);
  t.go("#/members");
  await screen.findByText("账本时区：上海");
});

test("tzChangeLine shows old ICU names in the current spelling", () => {
  assert.equal(tzChangeLine({ before: { ledgerTimezone: "Europe/Kiev" }, after: { ledgerTimezone: "Asia/Calcutta" } }), "基辅 → 加尔各答");
  assert.equal(tzChangeLine({ before: null, after: null }), null);
  assert.equal(tzChangeIanaLine({ before: { ledgerTimezone: "Europe/Kiev" }, after: { ledgerTimezone: "Asia/Calcutta" } }), "Europe/Kyiv → Asia/Kolkata");
});

test("review: switching member clears the previous member's name error", async () => {
  const t = renderApp("m3-20d-disabled");
  await screen.findByText("登录邮箱 member.e@example.test");
  fireEvent.change(screen.getByLabelText("显示名"), { target: { value: "成员 B" } });
  fireEvent.click(btn("保存"));
  await screen.findByText(/这个名字已经有人用了/);
  t.go("#/members/" + U_B + "/manage");
  await screen.findByText("登录邮箱 member.b@example.test");
  assert.ok(!screen.queryByText(/这个名字已经有人用了/));
  assert.equal((screen.getByLabelText("显示名") as HTMLInputElement).value, "成员 B");
});

test("review: 最近的修改 failing to load does not fail the settings page", async () => {
  renderApp("m3-29e", { setup: (b) => b.failNext("GET /api/admin/audit-log", { status: 500, code: "internal_error" }) });
  await screen.findByText(/这个时区现在是/);
  assert.ok(screen.getByText("会影响什么"));
  assert.ok(!screen.queryByText("出了点问题，请稍后再试。"));
});

test("review: a reset code whose member name is unknown is titled 重置码", () => {
  assert.equal(resetRowTitle(undefined), "重置码");
  assert.equal(resetRowTitle("成员 B"), "成员 B 的重置码");
});

async function openResetShown() {
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(btn("生成重置码"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成重置码" }));
  await screen.findByText("只显示这一次");
}

test("review: copy shows the tick and 已复制 for 2s, then the label returns", async () => {
  renderApp("m3-20c-reset-new");
  await openResetShown();
  fireEvent.click(within(dialog()).getByRole("button", { name: "复制重置码" }));
  await within(dialog()).findByText("已复制", { selector: "button" });
  const button = within(dialog()).getByRole("button", { name: "已复制" });
  assert.equal(button.getAttribute("role"), null);
  assert.ok(!button.querySelector("[role=status]"));
  assert.ok(button.querySelector("svg"));
  const live = button.parentElement!.querySelector('[role="status"]')!;
  assert.ok(live && live !== button && live.classList.contains("sr-only"));
  assert.equal(live.textContent, "已复制");
  await within(dialog()).findByRole("button", { name: "复制重置码" }, { timeout: 3500 });
});

test("review: a failed copy shows the manual-copy line under the button", async () => {
  renderApp("m3-20c-reset-new", { copyFails: true });
  await openResetShown();
  fireEvent.click(within(dialog()).getByRole("button", { name: "复制重置码" }));
  const line = await within(dialog()).findByText("没复制成功，请手动选中上面的码复制。");
  assert.equal(line.getAttribute("role"), "status");
  assert.ok(within(dialog()).getByRole("button", { name: "复制重置码" }));
});
