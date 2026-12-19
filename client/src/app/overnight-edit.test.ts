import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { entry, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

// Mock server clock is 2026-12-13 (Europe/London, GMT), so the overnight 25 h entry sits on 12-03 -> 12-04.
const NIGHT = "01JENTRYNIGHT0000000000025";
const seedNight = (b: { state: { entries: ReturnType<typeof entry>[] } }) => {
  b.state.entries.push(entry(NIGHT, U_B, "2026-12-03T10:31:00Z", "2026-12-04T11:31:00Z"));
};
const val = (label: string, root: HTMLElement | Document = document) =>
  ((root === document ? screen : within(root as HTMLElement)).getByLabelText(label) as HTMLInputElement).value;
const set = (label: string, value: string, root?: HTMLElement) =>
  fireEvent.change(root ? within(root).getByLabelText(label) : screen.getByLabelText(label), { target: { value } });
const diffText = (root: ParentNode = document) => (root.querySelector(".diff") as HTMLElement).textContent ?? "";

test("admin 改工时: overnight 25 h entry pre-fills both dates and shows 25 时, not 1 时", async () => {
  renderApp("25a", { hash: "#/members/" + U_B + "/entries/" + NIGHT, setup: seedNight });
  await screen.findByRole("heading", { name: "改工时" }).catch(() => null);
  await waitFor(() => assert.equal(val("上班"), "10:31"));
  assert.equal(val("开始日期"), "2026-12-03");
  assert.equal(val("结束日期"), "2026-12-04");
  assert.equal(val("下班"), "11:31");
  assert.match(diffText(), /25 时/);
  assert.doesNotMatch(diffText().split("改后")[1] ?? "", /^1 时$/);
  assert.equal(document.querySelectorAll(".dt-row").length, 2);
});

test("admin 改工时: moving the end across days submits the exact ISO start and end", async () => {
  const t = renderApp("25a", { hash: "#/members/" + U_B + "/entries/" + NIGHT, setup: seedNight });
  await waitFor(() => assert.equal(val("下班"), "11:31"));
  set("结束日期", "2026-12-05");
  set("下班", "12:01");
  assert.match(diffText(), /49 时 30 分/);
  set("修改说明（必填）", "跨夜补记。");
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByText("已保存，记进了修改记录。");
  const e = t.backend.state.entries.find((x) => x.id === NIGHT)!;
  assert.equal(e.startedAt, "2026-12-03T10:31:00Z");
  assert.equal(e.endedAt, "2026-12-05T12:01:00Z");
});

test("admin 改工时: end on or before start shows the inline error and disables save", async () => {
  const t = renderApp("25a", { hash: "#/members/" + U_B + "/entries/" + NIGHT, setup: seedNight });
  await waitFor(() => assert.equal(val("下班"), "11:31"));
  set("结束日期", "2026-12-03");
  set("下班", "09:00");
  set("修改说明（必填）", "x");
  await screen.findByText("下班时间要晚于上班时间。");
  const save = screen.getByRole("button", { name: "保存修改" }) as HTMLButtonElement;
  assert.equal(save.disabled, true);
  fireEvent.submit(save.closest("form")!);
  assert.equal(t.backend.state.entries.find((x) => x.id === NIGHT)!.endedAt, "2026-12-04T11:31:00Z");
  set("下班", "10:31");
  assert.ok(screen.getByText("下班时间要晚于上班时间。"));
  set("结束日期", "2026-12-04");

  await waitFor(() => assert.equal(screen.queryByText("下班时间要晚于上班时间。"), null));
  assert.equal(save.disabled, false);
});

async function openRequest() {
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  return screen.findByRole("dialog");
}

test("employee 申请修改: overnight 25 h entry pre-fills both dates and shows 25 时", async () => {
  renderApp("13d", { hash: "#/records/" + NIGHT, setup: seedNight });
  const sheet = await openRequest();
  assert.equal(val("开始日期", sheet), "2026-12-03");
  assert.equal(val("上班", sheet), "10:31");
  assert.equal(val("结束日期", sheet), "2026-12-04");
  assert.equal(val("下班", sheet), "11:31");
  assert.match(diffText(sheet), /25 时/);
  assert.equal(sheet.querySelectorAll(".dt-row").length, 2);
});

test("employee 申请修改: editing start date and end across midnight submits exact ISO strings", async () => {
  const t = renderApp("13d", { hash: "#/records/" + NIGHT, setup: seedNight });
  const sheet = await openRequest();
  set("开始日期", "2026-12-02", sheet);
  set("上班", "22:00", sheet);
  set("结束日期", "2026-12-04", sheet);
  set("下班", "10:00", sheet);
  set("原因（必填）", "前一晚就开始了。", sheet);
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await waitFor(() => assert.equal(t.backend.state.changeRequests.filter((c) => c.targetId === NIGHT).length, 1));
  const cr = t.backend.state.changeRequests.find((c) => c.targetId === NIGHT)!;
  assert.deepEqual(cr.proposedDiff, { startedAt: "2026-12-02T22:00:00Z", endedAt: "2026-12-04T10:00:00Z" });
});

test("employee 申请修改: end on or before start shows the inline error and blocks submission", async () => {
  const t = renderApp("13d", { hash: "#/records/" + NIGHT, setup: seedNight });
  const sheet = await openRequest();
  set("结束日期", "2026-12-03", sheet);
  set("下班", "10:31", sheet);
  set("原因（必填）", "x", sheet);
  await within(sheet).findByText("下班时间要晚于上班时间。");
  const submit = within(sheet).getByRole("button", { name: "提交申请" }) as HTMLButtonElement;
  assert.equal(submit.disabled, true);
  fireEvent.submit(submit.closest("form")!);
  assert.equal(t.backend.state.changeRequests.filter((c) => c.targetId === NIGHT).length, 0);
  set("下班", "10:32", sheet);
  await waitFor(() => assert.equal(within(sheet).queryByText("下班时间要晚于上班时间。"), null));
  assert.equal(submit.disabled, false);
});
