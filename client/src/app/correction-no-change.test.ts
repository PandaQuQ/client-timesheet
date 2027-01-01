import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { entry, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";

const ID = "01JENTRYCORRECTION00000001";
let sheet: HTMLStyleElement | null = null;

afterEach(() => {
  cleanup();
  sheet?.remove();
  sheet = null;
});

async function open(overtime = false, startedAt = "2026-12-05T08:00:00Z", endedAt = "2026-12-05T18:30:00Z") {
  const t = renderApp("12", {
    hash: "#/records/" + ID,
    setup: (b) => {
      b.state.entries.push({ ...entry(ID, U_B, startedAt, endedAt), isOvertime: overtime, canDirectEdit: false });
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  await screen.findByRole("button", { name: "提交申请" });
  sheet = document.createElement("style");
  sheet.textContent =
    fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/@import[^;]+;/g, "") +
    fs.readFileSync(new URL("../app.css", import.meta.url), "utf8");
  document.head.appendChild(sheet);
  return t;
}

const submitButton = () => screen.getByRole("button", { name: "提交申请" }) as HTMLButtonElement;
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const radio = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));
const reason = () => fireEvent.input(document.querySelector("textarea")!, { target: { value: "修正工时记录" } });
const value = (side: "before" | "after") => document.querySelector(".entry-change-diff .col." + side + " .v") as HTMLElement;
const requests = (t: Awaited<ReturnType<typeof open>>) => t.backend.state.changeRequests.filter((c) => c.targetId === ID);

async function addAttachment() {
  const input = document.querySelector('[data-testid="attachment-picker"] input[type="file"]') as HTMLInputElement;
  const file = new File(["%PDF-1.4\n%test"], "evidence.pdf", { type: "application/pdf" });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => assert.ok(screen.getByText("1 / 10")));
}

async function submitted(t: Awaited<ReturnType<typeof open>>) {
  assert.equal(submitButton().disabled, false);
  assert.equal(screen.queryByText("没有改动"), null);
  reason();
  fireEvent.click(submitButton());
  await screen.findByText("已提交，等待管理员确认");
  const list = requests(t);
  assert.equal(list.length, 1);
  return list[0];
}

test("correction: changing only regular hours to overtime with the same duration can be submitted", async () => {
  const t = await open();
  radio("加班");
  assert.equal(value("before").textContent, "10 时 30 分");
  assert.equal(value("after").textContent, "10 时 30 分");
  const cr = await submitted(t);
  assert.deepEqual(cr.proposedDiff, { isOvertime: true });
});

test("correction: unchanged record stays blocked even when a reason is entered", async () => {
  const t = await open();
  reason();
  assert.equal(submitButton().disabled, true);
  fireEvent.submit(submitButton().closest("form")!);
  assert.ok(await screen.findByText("没有改动"));
  assert.equal(requests(t).length, 0);
});

test("correction: adding only an attachment can be submitted", async () => {
  const t = await open();
  await addAttachment();
  const cr = await submitted(t);
  assert.deepEqual(cr.proposedDiff, {});
  assert.equal(cr.attachments?.length, 1);
});

test("correction: shifting both times while keeping the duration can be submitted", async () => {
  const t = await open();
  set("上班", "08:30");
  set("下班", "19:00");
  assert.equal(value("after").textContent, "10 时 30 分");
  const cr = await submitted(t);
  assert.deepEqual(cr.proposedDiff, { startedAt: "2026-12-05T08:30:00Z", endedAt: "2026-12-05T19:00:00Z" });
});

test("correction: changing only the date counts as a change", async () => {
  await open();
  set("开始日期", "2026-12-04");
  assert.equal(submitButton().disabled, false);
  set("开始日期", "2026-12-05");
  assert.equal(submitButton().disabled, true);
  set("结束日期", "2026-12-06");
  assert.equal(submitButton().disabled, false);
});

test("correction: type comparison shows the actual types with changed and unchanged colours", async () => {
  await open();
  radio("加班");
  const line = document.querySelector(".entry-change-type") as HTMLElement;
  assert.equal(line.textContent, "正常 → 加班");
  const oldType = line.querySelector(".is-unchanged")!;
  const newType = line.querySelector(".is-changed")!;
  assert.equal(getComputedStyle(value("before")).color, "rgb(92, 99, 102)");
  assert.equal(getComputedStyle(value("after")).color, "rgb(92, 99, 102)");
  assert.equal(getComputedStyle(line).color, "rgb(92, 99, 102)");
  assert.equal(oldType.classList.contains("is-changed"), false);
  assert.equal(getComputedStyle(newType).color, "rgb(10, 12, 14)");

  set("下班", "19:00");
  assert.equal(document.querySelector(".entry-change-type"), null);
  assert.equal(getComputedStyle(value("before")).color, "rgb(92, 99, 102)");
  assert.equal(getComputedStyle(value("after")).color, "rgb(10, 12, 14)");
});

test("correction: reverse type change shows overtime to regular", async () => {
  await open(true);
  radio("正常");
  assert.equal(document.querySelector(".entry-change-type")?.textContent, "加班 → 正常");
});

test("correction: no-change message and disabled submit appear up front and follow every edit", async () => {
  await open();
  assert.ok(screen.getByText("没有改动"));
  assert.equal(submitButton().disabled, true);

  radio("加班");
  assert.equal(screen.queryByText("没有改动"), null);
  assert.equal(submitButton().disabled, false);
  radio("正常");
  assert.ok(screen.getByText("没有改动"));
  assert.equal(submitButton().disabled, true);

  set("上班", "08:30");
  assert.equal(submitButton().disabled, false);
  set("上班", "08:00");
  assert.equal(submitButton().disabled, true);

  await addAttachment();
  assert.equal(screen.queryByText("没有改动"), null);
  assert.equal(submitButton().disabled, false);
  const remove = document.querySelector('[data-testid="attachment-picker"] .receipt-list button.push') as HTMLButtonElement;
  fireEvent.click(remove);
  assert.ok(screen.getByText("没有改动"));
  assert.equal(submitButton().disabled, true);
});

test("correction: previous duration is struck through only when the duration changes", async () => {
  await open();
  const decoration = () => getComputedStyle(value("before")).textDecoration;
  assert.equal(decoration(), "none");

  radio("加班");
  assert.equal(decoration(), "none");

  set("上班", "08:30");
  set("下班", "19:00");
  assert.equal(decoration(), "none");

  set("下班", "19:30");
  assert.match(decoration(), /line-through/);

  set("上班", "08:00");
  set("下班", "18:30");
  assert.equal(decoration(), "none");

  set("下班", "");
  assert.equal(value("after").textContent, "—");
  assert.equal(decoration(), "none");
});

test("correction: untouched times in the repeated DST hour remain unchanged", async () => {
  await open(false, "2026-10-25T01:10:00Z", "2026-10-25T01:40:00Z");
  assert.ok(screen.getByText("没有改动"));
  assert.equal(submitButton().disabled, true);
});

test("correction: type-only and duration changes mark secondary and emphasised values with explicit classes", async () => {
  await open();
  const muted = "rgb(92, 99, 102)";
  const body = "rgb(10, 12, 14)";
  const assertDurationState = (changed: boolean) => {
    const state = changed ? "is-changed" : "is-unchanged";
    const other = changed ? "is-unchanged" : "is-changed";
    for (const side of ["before", "after"] as const) {
      assert.equal(value(side).classList.contains(state), true);
      assert.equal(value(side).classList.contains(other), false);
    }
    assert.equal(getComputedStyle(value("before")).color, muted);
    assert.equal(getComputedStyle(value("after")).color, changed ? body : muted);
  };

  radio("加班");
  assertDurationState(false);
  const line = document.querySelector(".entry-change-type")!;
  const oldType = line.querySelector(".is-unchanged")!;
  const arrow = line.querySelector(".type-arrow")!;
  const newType = line.querySelector(".is-changed")!;
  assert.equal(line.textContent, "正常 → 加班");
  assert.deepEqual([oldType.textContent, arrow.textContent?.trim(), newType.textContent], ["正常", "→", "加班"]);
  assert.equal(getComputedStyle(oldType).color, muted);
  assert.equal(getComputedStyle(arrow).color, muted);
  assert.equal(getComputedStyle(newType).color, body);

  set("下班", "19:30");
  assertDurationState(true);
  assert.equal(document.querySelector(".entry-change-type"), null);

  set("下班", "18:30");
  assertDurationState(false);
  assert.equal(document.querySelector(".entry-change-type")?.textContent, "正常 → 加班");
});
