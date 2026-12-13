import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderApp } from "./test-support";

afterEach(cleanup);

const state = () => screen.getByTestId("clock-state").textContent ?? "";
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("10a: idle page shows London time, the clock-in button and no time picker", async () => {
  renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  assert.equal(screen.getByLabelText("现在时间").textContent, "09:12");
  assert.match(state(), /还没上班打卡。/);
  assert.equal(document.querySelectorAll("input[type=time], input[type=datetime-local]").length, 0);
  assert.ok(screen.getByRole("img", { name: "今天的时段" }));
  assert.ok(screen.getByText("本周已记"));
});

test("10b: the running timer uses serverNow, not a phone clock that is 5 hours off", async () => {
  const t = renderApp("10b", { deviceSkewMs: -5 * 3600_000 });
  await screen.findByRole("button", { name: "下班打卡" });
  assert.equal(screen.getByLabelText("现在时间").textContent, "12:22");
  assert.match(state(), /从 09:02 开始，已上班 3h 20m/);
  assert.ok(screen.getByLabelText("备注（可选）"));
  assert.equal(screen.queryByRole("button", { name: "申请修改" }), null);
  // device clock moves 2 minutes; the page follows on its next tick
  t.device.ms += 120_000;
  await waitFor(() => assert.match(state(), /已上班 3h 22m/), { timeout: 2500 });
  assert.equal(screen.getByLabelText("现在时间").textContent, "12:24");
});

test("10a -> 10b -> 10c: clock in, clock out with a note, then clock another segment", async () => {
  const t = renderApp("10a");
  fireEvent.click(await screen.findByRole("button", { name: "上班打卡" }));
  await screen.findByRole("button", { name: "下班打卡" });
  assert.match(state(), /从 09:12 开始/);
  t.device.ms += 2 * 3600_000;
  fireEvent.change(screen.getByLabelText("备注（可选）"), { target: { value: " 现场巡检 " } });
  fireEvent.click(button("下班打卡"));
  await screen.findByRole("button", { name: "再打一段" });
  assert.match(state(), /今天已下班。09:12 至 11:12，共 2h，已提交。/);
  const closed = t.backend.state.entries.find((e) => e.startedAt === "2026-12-13T09:12:00Z")!;
  assert.equal(closed.note, "现场巡检");
  t.device.ms += 60_000;
  fireEvent.click(button("再打一段"));
  await screen.findByRole("button", { name: "下班打卡" });
  assert.match(state(), /从 11:13 开始/);
});

test("10d: under a minute shows the toast and the shift keeps running", async () => {
  const t = renderApp("10d");
  fireEvent.click(await screen.findByRole("button", { name: "下班打卡" }));
  await screen.findByText("不到 1 分钟，没有记录。");
  assert.ok(button("下班打卡"));
  assert.match(state(), /从 09:03 开始，已上班 不到 1 分钟/);
  assert.equal(t.backend.state.entries.find((e) => e.startedAt === "2026-12-13T09:03:00Z")!.status, "open");
});

test("punch: 500 and network failures show the generic line, never message or requestId", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  t.backend.failNext("POST /api/clock/in", { status: 500, code: "internal_error" });
  fireEvent.click(button("上班打卡"));
  await screen.findByText("出了点问题，请稍后再试。");
  assert.doesNotMatch(document.body.textContent ?? "", /req_|mock /);
  t.backend.failNext("POST /api/clock/in", { status: 0, code: "network", network: true });
  fireEvent.click(button("上班打卡"));
  await screen.findByText("出了点问题，请稍后再试。");
});

test("punch: 429 locks the button with a Retry-After countdown", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  t.backend.failNext("POST /api/clock/in", { status: 429, code: "too_many_attempts", details: { retryAfterSeconds: 90 }, headers: { "Retry-After": "90" } });
  fireEvent.click(button("上班打卡"));
  await waitFor(() => assert.equal(button("上班打卡").disabled, true));
  assert.match(document.body.textContent ?? "", /1:30/);
  await act(async () => {
    t.device.ms += 91_000;
  });
  await waitFor(() => assert.equal(button("上班打卡").disabled, false), { timeout: 2500 });
});

test("punch: a 401 that is not unauthenticated does not redirect", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  t.backend.failNext("POST /api/clock/in", { status: 401, code: "invalid_credentials" });
  fireEvent.click(button("上班打卡"));
  await waitFor(() => assert.equal(button("上班打卡").disabled, false));
  assert.deepEqual(t.navigations, []);
});

test("punch: 401 unauthenticated goes to login", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  t.backend.failNext("POST /api/clock/in", { status: 401, code: "unauthenticated" });
  fireEvent.click(button("上班打卡"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/login?reason=expired"]));
});

test("10e: the admin's own punch page says edits apply directly", async () => {
  renderApp("10e");
  await screen.findByRole("button", { name: "上班打卡" });
  assert.equal(screen.getByRole("heading", { level: 1 }).textContent, "打卡");
  assert.ok(screen.getByText("管理员改自己的记录，直接改。"));
  assert.ok(screen.getByText("不用发修改申请。每次修改都会写进修改记录。"));
});
