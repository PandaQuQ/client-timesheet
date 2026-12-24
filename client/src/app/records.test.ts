import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { E, entry, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

const row = (id: string) => document.querySelector('a[href="#/records/' + id + '"]') as HTMLElement | null;
const fieldOf = (label: string) => (screen.getByLabelText(label) as HTMLElement).closest(".fld") as HTMLElement;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("12a: tags follow latestChangeRequest, void and other people's records are hidden, midnight split shown", async () => {
  renderApp("12a", {
    setup: (b) => {
      b.state.entries.push({ ...entry("01JENTRYVOID00000000000000", U_B, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z"), status: "void" });
      b.state.entries.push(entry("01JENTRYOPEN00000000000000", U_B, "2026-12-13T08:00:00Z", null));
    },
  });
  await screen.findByRole("heading", { name: "我的记录" });
  await waitFor(() => assert.ok(row(E.mon)));
  assert.match(row(E.mon)!.textContent!, /已驳回/);
  assert.match(row(E.tue)!.textContent!, /已批/);
  assert.match(row(E.wed)!.textContent!, /修改申请中/);
  assert.match(row(E.fri)!.textContent!, /已提交/);
  assert.equal(row("01JENTRYVOID00000000000000"), null);
  const open = row("01JENTRYOPEN00000000000000");
  if (open) assert.doesNotMatch(open.textContent!, /已提交|修改申请中|已批|已驳回/);
  assert.ok(screen.getByText(/按伦敦时间，12-09 记 6 时，12-10 记 2 时/));
});

test("13d -> 13a -> 13b: request a change, only one pending request, then withdraw (13f)", async () => {
  const t = renderApp("13d");
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "17:30" } });
  assert.match(sheet.textContent!, /8 时/);
  assert.match(sheet.textContent!, /8 时 30 分/);
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await screen.findByText("请写一下原因。");
  assert.equal(t.backend.state.changeRequests.filter((c) => c.targetId === E.fri).length, 0);
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "开会拖到 17:30。" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await screen.findByRole("button", { name: "撤回申请" });
  assert.equal(button("已在审批中").disabled, true);
  assert.equal(screen.queryByRole("button", { name: "申请修改" }), null);
  const crs = t.backend.state.changeRequests.filter((c) => c.targetId === E.fri);
  assert.equal(crs.length, 1);
  assert.deepEqual(crs[0].proposedDiff, { endedAt: "2026-12-11T17:30:00Z" });

  fireEvent.click(button("撤回申请"));
  await screen.findByRole("button", { name: "申请修改" });
  assert.ok(screen.getByText(/撤回了这条记录的修改申请，记录保持原样。/));
  assert.equal(crs[0].status, "withdrawn");
  t.go("#/records");
  await waitFor(() => assert.match(row(E.fri)?.textContent ?? "", /已提交/));
});

test("13b: pending shows the grey in-review button and withdraw", async () => {
  renderApp("13b");
  await screen.findByRole("button", { name: "撤回申请" });
  assert.equal(button("已在审批中").disabled, true);
});

test("13b: a request that was already decided elsewhere shows the refresh line, not the backend message", async () => {
  const t = renderApp("13b");
  await screen.findByRole("button", { name: "撤回申请" });
  t.backend.failNext("POST /api/change-requests/01JCR00000000000000000C209/withdraw", { status: 409, code: "change_request_not_pending" });
  fireEvent.click(button("撤回申请"));
  await screen.findByText("这条申请已经处理过了，请刷新。");
});

test("13c: rejected shows the reason and 再发一个申请", async () => {
  renderApp("13c");
  await screen.findByRole("button", { name: "再发一个申请" });
  assert.ok(screen.getByText("管理员驳回了这条申请"));
  assert.ok(screen.getByText(/现场签到表上是 09:00。/));
});

test("13e: overlap error sits under the end-time field", async () => {
  renderApp("13e");
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "17:30" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "开会。" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await waitFor(() => assert.match(fieldOf("下班").textContent!, /和 17:15–18:00 那条记录重叠。/));
  assert.equal(within(sheet).getByLabelText("下班").getAttribute("aria-invalid"), "true");
});

test("13e: overlap with a still-open entry (G2, endedAt null) from the server", async () => {
  const t = renderApp("13e-open");
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  t.backend.failNext("POST /api/change-requests", {
    status: 409,
    code: "entry_overlap",
    details: { conflicting: { id: E.today, startedAt: "2026-12-13T09:00:00Z", endedAt: null } },
  });
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "08:45" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "晚走了。" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await waitFor(() => assert.match(fieldOf("下班").textContent!, /和 09:00 开始、还在进行的那条记录重叠。/));
});

test("13a: a time later than the server's current minute is refused under the field (G2)", async () => {
  const t = renderApp("13e-open", { deviceSkewMs: -3 * 3600_000 });
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "10:30" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "x" } });
  const n = t.backend.state.changeRequests.length;
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await waitFor(() => assert.match(fieldOf("下班").textContent!, /不能晚于现在。/));
  assert.equal(t.backend.state.changeRequests.length, n);
});

test("13a: a server 422 {field:'endedAt'} lands under 下班 without the backend message", async () => {
  const t = renderApp("13d");
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  t.backend.failNext("POST /api/change-requests", { status: 422, code: "validation_failed", details: { field: "endedAt" } });
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "17:30" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "x" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await waitFor(() => assert.equal(within(sheet).getByLabelText("下班").getAttribute("aria-invalid"), "true"));
  assert.doesNotMatch(document.body.textContent ?? "", /mock|req_/);
});

test("13a: 422 copy comes from details.reason (v1.5), not from the device clock", async () => {
  const t = renderApp("13d");
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("下班"), { target: { value: "17:30" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "x" } });
  t.backend.failNext("POST /api/change-requests", { status: 422, code: "validation_failed", details: { field: "endedAt", reason: "after_now" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await within(sheet).findByText("不能晚于现在。");
  t.backend.failNext("POST /api/change-requests", { status: 422, code: "validation_failed", details: { field: "endedAt", reason: "before_start" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await within(sheet).findByText("下班时间要晚于上班时间。");
});

test("13f: withdrawn request puts the tag back to 已提交 and shows the withdrawn line", async () => {
  renderApp("13f");
  await screen.findByRole("button", { name: "申请修改" });
  assert.ok(screen.getByText("你在 12-12 18:40 撤回了这条记录的修改申请，记录保持原样。"));
  assert.ok(screen.getAllByText("已提交").length >= 1);
});

test("records list: an overtime entry renders exactly one 加班 tag inside a single tag-row", async () => {
  let targetId = "";
  renderApp("12a", {
    setup: (b) => {
      const target = b.state.entries.find((e) => e.status === "closed");
      assert.ok(target);
      target.isOvertime = true;
      targetId = target.id;
    },
  });
  await screen.findByText("加班");
  const row = document.querySelector(`li[data-entry="${targetId}"]`);
  assert.ok(row instanceof HTMLElement);
  assert.equal(within(row).getAllByText("加班").length, 1);
  assert.equal(row.querySelectorAll(".tag-row").length, 1);
});
