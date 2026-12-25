import "../../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../../test-dom";
import { MOCK_APP_ORIGIN } from "../../mock/backend";
import { U_B, U_C } from "../../mock/scenarios";
import { renderApp } from "../test-support";
import { pendingCount } from "./pending";
import { deleteCancel, SHARE_COPY_BY_LOCALE } from "../../share/copy";
import { dedupeIds, expiresAtOk, expiryAfterDays, titleOk, userIdsOk } from "./shareRules";

async function holdFor(el: Element, ms: number) {
  fireEvent.pointerDown(el, { button: 0, pointerId: 1 });
  await new Promise((r) => setTimeout(r, ms));
  fireEvent.pointerUp(el, { button: 0, pointerId: 1 });
}


afterEach(() => {
  cleanup();
  pendingCount.set(null);
});

const btn = (name: string) => screen.getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const rows = () => [...document.querySelectorAll(".card .list > li")] as HTMLElement[];

test("20a: the members page ends with a 「展示页」 entry and the bottom nav stays at three items", async () => {
  renderApp("m4-20a");
  await screen.findByText("给甲方看的只读链接：新建、查看、撤销。");
  const link = screen.getByRole("link", { name: /展示页/ });
  assert.equal(link.getAttribute("href"), "#/share-pages");
  assert.equal(document.querySelectorAll("nav.nav a").length, 3);
  assert.deepEqual([...document.querySelectorAll(".entries .t")].map((e) => e.textContent), ["注册码", "账本设置", "结算与导出", "项目管理", "职位管理", "展示页"]);
});

test("26a: list rows show status, members, range, expiry and opens; every row including revoked has 删除, expired has 编辑 and 删除", async () => {
  renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  const r = rows();
  assert.equal(r.length, 4);
  assert.match(r[0].textContent!, /12 月第 2 周工时有效成员 B、成员 C、成员 D12-07 至 12-1301-12 11:40 前有效（伦敦时间）最近打开 12-13 09:12复制链接打开预览编辑撤销删除/);
  assert.match(r[1].textContent!, /11 月工时有效.*永不过期最近打开 12-02 16:20复制链接打开预览编辑撤销删除/);
  assert.match(r[2].textContent!, /10 月工时已过期.*11-30 11:40 已过期（伦敦时间）还没人打开过编辑删除$/);
  assert.match(r[3].textContent!, /9 月试用期工时已撤销.*成员 A 在 10-05 15:08 撤销（伦敦时间）最近打开 10-04 11:15删除$/);
  assert.ok(r[3].classList.contains("faded"));
  assert.deepEqual([...r[3].querySelectorAll("button")].map((b) => b.textContent), ["删除"]);
  assert.equal(document.body.textContent!.includes("·"), false);
  assert.doesNotMatch(document.body.textContent!, /tokentok|log\.uksev|已打开 \d+ 次/);
});

test("26a: filters ask the server by status; 26b: an empty list says so", async () => {
  renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(btn("已撤销"));
  await waitFor(() => assert.equal(rows().length, 1));
  fireEvent.click(btn("已过期"));
  await waitFor(() => assert.match(rows()[0].textContent!, /10 月工时/));
  cleanup();
  renderApp("m4-26b");
  await screen.findByText("还没有展示页");
  assert.ok(!screen.queryByRole("button", { name: "已撤销" }), "no filters on an empty list");
  assert.ok(screen.getByRole("button", { name: "新建展示页" }));
  assert.ok(screen.getByText("新建一个，把链接发给甲方。"));
});

async function openCreate(t: ReturnType<typeof renderApp>) {
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(btn("新建展示页"));
  await screen.findByRole("dialog");
  return t;
}
const pick = (name: string) => fireEvent.click(within(dialog()).getByRole("checkbox", { name: new RegExp(name) }));
const setField = (label: string, value: string) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });

test("27a: members include disabled ones with a tag; defaults are the 30 day expiry", async () => {
  await openCreate(renderApp("m4-26a"));
  assert.equal(within(dialog()).getAllByRole("checkbox").length, 7);
  assert.ok(within(dialog()).getByRole("checkbox", { name: /成员 E已停用/ }));
  assert.equal(within(dialog()).getByRole("radio", { name: "30 天" }).getAttribute("aria-checked"), "true");
  assert.ok(within(dialog()).getByText("含首尾两天，按伦敦时间分天，最长 366 天。"));
  assert.ok(within(dialog()).getByText("01-12 11:00 前有效（伦敦时间）。"));
});

test("27a: validation on the form, nothing is sent until it passes", async () => {
  const t = await openCreate(renderApp("m4-26a"));
  const before = t.backend.state.shares.length;
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await within(dialog()).findByText("标题需 1–80 个字。"));
  assert.ok(within(dialog()).getByText("至少选 1 个成员，最多 200 个。"));
  setField("标题", "  " + "字".repeat(81) + "  ");
  pick("成员 B");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await within(dialog()).findByText("标题需 1–80 个字。"));
  assert.equal(t.backend.state.shares.length, before);
});

test("27b: an end date before the start date is refused on the form and by the server (range_invalid)", async () => {
  const t = await openCreate(renderApp("m4-26a"));
  setField("标题", "12 月第 3 周工时");
  pick("成员 B");
  setField("从", "2026-12-13");
  setField("到", "2026-12-07");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await within(dialog()).findByText("结束日期不能早于开始日期，最长 366 天。"));
  setField("从", "2025-01-01");
  setField("到", "2026-12-13");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await within(dialog()).findByText("结束日期不能早于开始日期，最长 366 天。"));
  assert.equal(t.backend.state.shares.length, 4);
});

test("27c / 27d: create sends trimmed title, de-duplicated userIds and no expiresAt for 30 days; the link is shown once and copied", async () => {
  const t = await openCreate(renderApp("m4-26a"));
  setField("标题", "  12 月第 3 周工时  ");
  pick("成员 B");
  pick("成员 C");
  setField("从", "2026-12-14");
  setField("到", "2026-12-20");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await screen.findByText("链接已生成"));
  const made = t.backend.state.shares[0];
  assert.equal(made.title, "12 月第 3 周工时");
  assert.deepEqual(made.userIds, [U_B, U_C]);
  assert.equal(made.expiresAt, "2027-01-12T11:00:00Z");
  const link = MOCK_APP_ORIGIN + "/s/" + made.token;
  assert.ok(within(dialog()).getByText(link));
  assert.ok(within(dialog()).getByText("展示链接，只读"));
  assert.ok(within(dialog()).getByText("01-12 11:00 前有效（伦敦时间）"));
  fireEvent.click(within(dialog()).getByRole("button", { name: "复制链接" }));
  await waitFor(() => assert.deepEqual(t.copied, [link]));
  await waitFor(() => assert.ok(within(dialog()).getByRole("button", { name: "已复制" })));
  assert.equal(dialog().querySelector(".sr-only[role=status]")!.textContent, "已复制");
  assert.equal(within(dialog()).getByRole("button", { name: "已复制" }).getAttribute("role"), null);
  fireEvent.click(within(dialog()).getByRole("button", { name: "完成" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  await screen.findByText("12 月第 3 周工时");
  assert.equal(document.body.textContent!.includes(made.token), false);
});

test("27e: when copying fails the button stays and a line says so", async () => {
  await openCreate(renderApp("m4-26a", { copyFails: true }));
  setField("标题", "x");
  pick("成员 D");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  await screen.findByText("链接已生成");
  fireEvent.click(within(dialog()).getByRole("button", { name: "复制链接" }));
  assert.ok(await within(dialog()).findByText("没复制成功，请手动选中上面的链接复制。"));
  assert.ok(within(dialog()).getByRole("button", { name: "复制链接" }));
});

test("expiry choices: 永不过期 sends null, 7 days sends a whole-minute instant", async () => {
  const t = await openCreate(renderApp("m4-26a"));
  setField("标题", "永久");
  pick("成员 B");
  fireEvent.click(within(dialog()).getByRole("radio", { name: "永不过期" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  await screen.findByText("链接已生成");
  assert.equal(t.backend.state.shares[0].expiresAt, null);
  assert.ok(within(dialog()).getByText("永不过期", { selector: ".cd" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "完成" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  fireEvent.click(btn("新建展示页"));
  await screen.findByRole("dialog");
  setField("标题", "一周");
  pick("成员 B");
  fireEvent.click(within(dialog()).getByRole("radio", { name: "7 天" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  await screen.findByText("链接已生成");
  assert.equal(t.backend.state.shares[0].expiresAt, "2026-12-20T11:00:00Z");
});

test("28a: revoke asks first, then the row turns revoked with only 删除 and a calm notice; repeat revoke is 204", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "撤销" }));
  const d = await screen.findByRole("dialog");
  assert.ok(within(d).getByText("撤销 12 月第 2 周工时？"));
  assert.ok(within(d).getByText("撤销后这个链接马上打不开，已经发出去的也一样。"));
  assert.ok(within(d).getByText("撤销不能恢复。要再给甲方看，就新建一个。"));
  fireEvent.click(within(d).getByRole("button", { name: "取消" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.equal(t.backend.state.shares[0].revokedAt, null);
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "撤销" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "撤销" }));
  await screen.findByText("已撤销。这个链接现在打不开了。");
  await waitFor(() => assert.ok(rows()[0].classList.contains("faded")));
  assert.deepEqual([...rows()[0].querySelectorAll("button")].map((b) => b.textContent), ["删除"]);
  const first = t.backend.state.shares[0].revokedAt;
  const res = await t.backend.fetch("/api/share-pages/" + t.backend.state.shares[0].id + "/revoke", { method: "POST" });
  assert.equal(res.status, 204);
  assert.equal(t.backend.state.shares[0].revokedAt, first);
  assert.equal(t.backend.state.audit.filter((a) => a.action === "share.revoked").length, 1);
});

test("27f: edit changes title and expiry only; extending an expired page makes it valid again", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("10 月工时");
  fireEvent.click(within(rows()[2]).getByRole("button", { name: "编辑" }));
  const d = await screen.findByRole("dialog");
  assert.ok(within(d).getByText("编辑展示页"));
  assert.ok(within(d).getByText("要换成员或日期，就新建一个，再撤销这个。"));
  assert.ok(!within(d).queryByLabelText("从"));
  assert.ok(within(d).getByText("现在是 11-30 11:40 已过期（伦敦时间）。"));
  fireEvent.change(within(d).getAllByLabelText("有效至")[0], { target: { value: "2027-02-01" } });
  fireEvent.click(within(d).getByRole("button", { name: "保存修改" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  const page = t.backend.state.shares[2];
  assert.equal(page.expiresAt, "2027-02-01T11:40:00Z");
  await waitFor(() => assert.match(rows()[2].textContent!, /10 月工时有效/));
  assert.deepEqual(t.backend.state.audit.map((a) => a.action), ["share.updated"]);
});

test("27f: 永不过期 clears the expiry; a past time is refused on the form", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "编辑" }));
  let d = await screen.findByRole("dialog");
  fireEvent.change(within(d).getAllByLabelText("有效至")[0], { target: { value: "2026-12-01" } });
  fireEvent.click(within(d).getByRole("button", { name: "保存修改" }));
  assert.ok(await within(d).findByText("有效期要是将来的时间。"));
  fireEvent.click(within(d).getByRole("checkbox", { name: "永不过期" }));
  fireEvent.click(within(d).getByRole("button", { name: "保存修改" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  assert.equal(t.backend.state.shares[0].expiresAt, null);
  d = undefined as never;
});

test("a failed load or save shows the generic line, never the server message", async () => {
  renderApp("m4-26a", { setup: (b) => b.failNext("GET /api/share-pages", { status: 500, code: "internal_error" }) });
  await screen.findByText("出了点问题，请稍后再试。");
  assert.doesNotMatch(document.body.textContent!, /mock|req-mock/);
});

test("form rules mirror contract v1.9", () => {
  assert.ok(titleOk(" a ") && !titleOk("   ") && titleOk("字".repeat(80)) && !titleOk("字".repeat(81)));
  assert.ok(titleOk("😀".repeat(80)), "counted in code points");
  assert.deepEqual(dedupeIds(["a", "b", "a"]), ["a", "b"]);
  assert.ok(userIdsOk(["a", "a"]) && !userIdsOk([]));
  assert.ok(userIdsOk(Array.from({ length: 200 }, (_, i) => "u" + i)) && !userIdsOk(Array.from({ length: 201 }, (_, i) => "u" + i)));
  const now = Date.parse("2026-12-13T11:00:30Z");
  assert.ok(expiresAtOk(null, now) && expiresAtOk("2026-12-13T11:01:00Z", now));
  assert.ok(!expiresAtOk("2026-12-13T11:00:00Z", now) && !expiresAtOk("2026-12-13T11:01:30Z", now) && !expiresAtOk("nope", now));
  assert.equal(expiryAfterDays(now, 30), "2027-01-12T11:00:00Z");
});

test("v2.2: deleting a revoked share page asks for confirmation, calls DELETE and removes it from the list", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("9 月试用期工时");
  const revoked = rows()[3];
  fireEvent.click(within(revoked).getByRole("button", { name: "删除" }));
  const d = dialog();
  assert.ok(within(d).getByText("删除 9 月试用期工时？"));
  assert.ok(within(d).getByText("删除后这条展示页会从列表中移除，原来的链接马上打不开。"));
  assert.ok(within(d).getByText("删除后不能恢复。"));
  assert.equal(within(d).queryByRole("button", { name: "确定" }), null);
  const before = t.backend.state.shares.length;
  await holdFor(within(d).getByRole("button", { name: "删除" }), 1300);
  await waitFor(() => assert.equal(screen.queryByText("9 月试用期工时"), null));
  assert.equal(t.backend.state.shares.length, before - 1);
  assert.equal(rows().length, 3);
  assert.equal(screen.queryByRole("dialog"), null);
});

test("v2.2: cancelling the delete confirmation keeps the share page", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  const before = t.backend.state.shares.length;
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "删除" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "取消" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  assert.equal(t.backend.state.shares.length, before);
  assert.ok(screen.getByText("12 月第 2 周工时"));
});

test("v2.2: the list delete button uses the neutral ghost style, while the confirmation delete button stays red", async () => {
  renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  for (const row of rows()) {
    const del = within(row).getByRole("button", { name: "删除" });
    assert.equal(del.className, "btn ghost sm");
  }
  const revoke = within(rows()[0]).getByRole("button", { name: "撤销" });
  assert.equal(revoke.className, "btn danger sm");
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "删除" }));
  assert.equal(within(dialog()).getByRole("button", { name: "删除" }).className, "btn danger hold");
});

test("v2.2: the Hindi delete confirmation cancel button reads वापस जाएँ, not रद्द करें", () => {
  assert.equal(deleteCancel("hi"), "वापस जाएँ");
  assert.equal(deleteCancel("zh-CN"), "取消");
  assert.equal(deleteCancel("zh-HK"), "取消");
  assert.equal(deleteCancel("en-GB"), "Cancel");
  assert.equal(deleteCancel("ur"), "منسوخ");
  assert.equal(SHARE_COPY_BY_LOCALE.hi.revoke, "रद्द करें");
});

test("hold to confirm: a click or a hold shorter than 1.2 seconds does not delete the share page", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("9 月试用期工时");
  fireEvent.click(within(rows()[3]).getByRole("button", { name: "删除" }));
  const d = dialog();
  const confirm = within(d).getByRole("button", { name: "删除" });
  const before = t.backend.state.shares.length;
  const hint = document.getElementById(confirm.getAttribute("aria-describedby")!);
  assert.equal(hint?.textContent, "按住 1.2 秒以确认");
  fireEvent.click(confirm);
  await holdFor(confirm, 400);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(t.backend.state.shares.length, before);
  assert.ok(screen.getByText("9 月试用期工时"));
  assert.ok(screen.getByRole("dialog"));

  fireEvent.keyDown(confirm, { key: " " });
  await new Promise((r) => setTimeout(r, 300));
  fireEvent.keyUp(confirm, { key: " " });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(t.backend.state.shares.length, before);

  fireEvent.keyDown(confirm, { key: "Enter" });
  await new Promise((r) => setTimeout(r, 1300));
  fireEvent.keyUp(confirm, { key: "Enter" });
  await waitFor(() => assert.equal(screen.queryByText("9 月试用期工时"), null));
  assert.equal(t.backend.state.shares.length, before - 1);
});

test("hold to confirm: revoking a share page still confirms with a single click", async () => {
  renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "撤销" }));
  const confirm = within(dialog()).getByRole("button", { name: "撤销" });
  assert.equal(confirm.classList.contains("hold"), false);
});

test("hold to confirm: resets after a failed delete so the user can hold again to retry", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("9 月试用期工时");
  const target = t.backend.state.shares.find((x) => x.title === "9 月试用期工时")!;
  t.backend.failNext(`DELETE /api/share-pages/${target.id}`, { status: 500, code: "internal_error" });
  fireEvent.click(within(rows()[3]).getByRole("button", { name: "删除" }));
  const confirm = within(dialog()).getByRole("button", { name: "删除" });
  await holdFor(confirm, 1300);
  await waitFor(() => assert.equal((confirm as HTMLButtonElement).disabled, false));
  assert.ok(screen.getByRole("dialog"));
  await waitFor(() => assert.equal(confirm.getAttribute("style"), "--hold: 0.0000"));
  await holdFor(confirm, 1300);
  await waitFor(() => assert.equal(screen.queryByText("9 月试用期工时"), null));
});

test("v2.9 admin: create with optional password and allowExport toggle, list shows tags, edit changes and clears password", async () => {
  const t = await openCreate(renderApp("m4-26a"));
  setField("标题", "加密导出测试");
  pick("成员 B");
  setField("从", "2026-12-14");
  setField("到", "2026-12-20");

  // Short password (<4 chars) rejected on client before request
  setField("访问密码（可选）", "123");
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  assert.ok(await within(dialog()).findByText("访问密码需为 4–128 个字符。"));
  assert.equal(t.backend.state.shares.length, 4);

  // Valid password + turn off allowExport
  setField("访问密码（可选）", "pass2026");
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "允许导出 Excel（含凭证 ZIP）" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "生成链接" }));
  await screen.findByText("链接已生成");
  fireEvent.click(within(dialog()).getByRole("button", { name: "完成" }));

  // List row shows 已加密 and 禁导出 tags, never leaks plaintext password
  await waitFor(() => assert.match(rows()[0].textContent!, /加密导出测试有效已加密禁导出/));
  assert.doesNotMatch(document.body.textContent!, /pass2026/);

  // Edit: re-enable export and clear password
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "编辑" }));
  await screen.findByRole("dialog");
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "允许导出 Excel（含凭证 ZIP）" }));
  fireEvent.click(within(dialog()).getByRole("checkbox", { name: "清除访问密码" }));
  fireEvent.click(within(dialog()).getByRole("button", { name: "保存修改" }));

  await waitFor(() => {
    const txt = rows()[0].textContent!;
    assert.match(txt, /加密导出测试有效/);
    assert.doesNotMatch(txt, /已加密|禁导出/);
  });
  assert.equal(t.backend.state.shares[0].password, null);
  assert.equal(t.backend.state.shares[0].allowExport, true);
});
