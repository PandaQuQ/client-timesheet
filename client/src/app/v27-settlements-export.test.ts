import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { ApiError } from "../api/errors";
import { parseRoute } from "./App";
import { pageErrorText } from "./errors";
import { GUIDE_COPY } from "./guideCopy";
import { settlementCopy } from "./settlementCopy";
import { renderApp } from "./test-support";

afterEach(cleanup);

test("v2.7: parseRoute parses #/settlements and #/settlements?userId=...", () => {
  assert.deepEqual(parseRoute("#/settlements"), { name: "settlements" });
  assert.deepEqual(parseRoute("#/settlements?userId=u_12"), { name: "settlements", userId: "u_12" });
});

test("v2.7: error codes map cleanly without leaking backend messages", () => {
  const err1 = pageErrorText(new ApiError("record_settled", 409, "raw backend msg"));
  const err2 = pageErrorText(new ApiError("settlement_empty", 409, "raw backend msg"));
  const err3 = pageErrorText(new ApiError("settlement_already_undone", 409, "raw backend msg"));
  assert.ok(err1 && !err1.includes("raw backend"));
  assert.ok(err2 && !err2.includes("raw backend"));
  assert.ok(err3 && !err3.includes("raw backend"));
});

test("v2.7: all 5 locales have settlementCopy and guideCopy without dev jargon", () => {
  const locales = ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const;
  for (const loc of locales) {
    const c = settlementCopy(loc);
    assert.ok(c.adminTitle.length > 0);
    assert.ok(c.memberTitle.length > 0);
    assert.ok(!c.adminTitle.includes("不落库"));
    assert.ok(!c.confirmHold.includes("确定"));
    const g = GUIDE_COPY[loc];
    assert.ok(g.member.sections.some((sec) => sec.steps.some((st) => st.includes("ZIP"))));
    assert.ok(g.admin.sections.some((sec) => sec.steps.some((st) => st.includes("ZIP"))));
  }
});

test("v2.7: admin can preview, export ZIP, and see settlement history on #/settlements", async () => {
  const t = renderApp("23a", { hash: "#/settlements" });
  await screen.findByRole("heading", { name: "结算与导出" });
  await screen.findByText("结算汇总");

  // Export ZIP button works
  const exportBtn = await screen.findByRole("button", { name: "导出 ZIP 归档" });
  fireEvent.click(exportBtn);
  await screen.findByText("归档已开始下载。");

  // Seed a settled + undone record and verify undone row is greyed in place without download/undo buttons
  t.backend.state.settlements.push(
    {
      id: "stl_active",
      from: "2026-12-01",
      to: "2026-12-15",
      note: "十二月上半月",
      createdBy: "1",
      createdByDisplayName: "Admin",
      createdAt: "2026-12-16T10:00Z",
      undoneAt: null,
      undoneBy: null,
      undoneByDisplayName: null,
      undoReason: null,
      totals: {
        calendarDays: 15,
        memberCount: 1,
        selectedTimeEntryCount: 3,
        selectedReimbursementCount: 2,
        regularMinutes: 480,
        overtimeMinutes: 60,
        totalMinutes: 540,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        reimbursementByCurrency: { GBP: 2500, CNY: 10000 },
        withheldReimbursementByCurrency: {},
      },
      byUser: [],
      byProject: [],
    },
    {
      id: "stl_undone",
      from: "2026-11-01",
      to: "2026-11-30",
      note: "已作废测试",
      createdBy: "1",
      createdByDisplayName: "Admin",
      createdAt: "2026-12-01T10:00Z",
      undoneAt: "2026-12-02T11:00Z",
      undoneBy: "1",
      undoneByDisplayName: "Admin",
      undoReason: null,
      totals: {
        calendarDays: 30,
        memberCount: 1,
        selectedTimeEntryCount: 1,
        selectedReimbursementCount: 0,
        regularMinutes: 120,
        overtimeMinutes: 0,
        totalMinutes: 120,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        reimbursementByCurrency: {},
        withheldReimbursementByCurrency: {},
      },
      byUser: [],
      byProject: [],
    },
  );
  // Trigger reload by toggling showUndone twice
  const checkbox = document.querySelector(".settle-toggle input[type='checkbox']") as HTMLInputElement;
  assert.ok(checkbox);
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);

  await screen.findByText("2026-12-01 – 2026-12-15");
  await screen.findByText("2026-11-01 – 2026-11-30");
  // Multi-currency GBP and CNY displayed separately
  await waitFor(() => {
    const text = document.body.textContent ?? "";
    assert.ok(text.includes("£25.00"));
    assert.ok(text.includes("¥100.00"));
  });
  const undoneRow = document.querySelector(".settle-row.is-undone");
  assert.ok(undoneRow);
  assert.equal(undoneRow.querySelectorAll("button").length, 0);
});

test("v2.7.1: admin pick-members mode with 0 selected disables confirm and export ZIP", async () => {
  renderApp("23a", { hash: "#/settlements" });
  await screen.findByRole("heading", { name: "结算与导出" });
  await screen.findByText("结算汇总");

  const pickChip = await screen.findByRole("button", { name: "指定成员" });
  fireEvent.click(pickChip);

  await waitFor(() => {
    const hints = screen.getAllByText("请至少选择一位成员。");
    assert.ok(hints.length >= 1);
  });
  const confirmBtn = (await screen.findByRole("button", { name: /长按确认结算/ })) as HTMLButtonElement;
  const exportBtn = (await screen.findByRole("button", { name: "导出 ZIP 归档" })) as HTMLButtonElement;
  assert.equal(confirmBtn.disabled, true);
  assert.equal(exportBtn.disabled, true);
});

test("v2.7.1: employee #/settlements supports self preview/settle/undo (own only), hides member selector, and exports own ZIP", async () => {
  const t = renderApp("12", { hash: "#/settlements" });
  await screen.findByRole("heading", { name: "导出与结算记录" });
  await screen.findByText("结算汇总");
  // Employee never sees admin member selector or per-member breakdown
  assert.equal(screen.queryByRole("button", { name: "全部成员" }), null);
  assert.equal(screen.queryByRole("button", { name: "指定成员" }), null);
  assert.equal(screen.queryByText("按成员明细"), null);

  // Employee sees own hold-to-settle button and export own ZIP button
  await screen.findByRole("button", { name: /长按确认结算/ });
  const exportBtn = await screen.findByRole("button", { name: "导出本人 ZIP 归档" });
  fireEvent.click(exportBtn);
  await screen.findByText("归档已开始下载。");

  // Seed one self-created settlement (canUndo: true) and one admin-created settlement (canUndo: false)
  const me = t.backend.state.users.find((u) => u.role === "employee");
  assert.ok(me);
  t.backend.state.settlements.push(
    {
      id: "stl_self",
      from: "2026-12-01",
      to: "2026-12-10",
      note: "本人自助结算",
      createdBy: me.id,
      createdByDisplayName: me.displayName,
      createdAt: "2026-12-11T10:00Z",
      undoneAt: null,
      undoneBy: null,
      undoneByDisplayName: null,
      undoReason: null,
      totals: {
        calendarDays: 10,
        memberCount: 1,
        selectedTimeEntryCount: 1,
        selectedReimbursementCount: 0,
        regularMinutes: 240,
        overtimeMinutes: 0,
        totalMinutes: 240,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        reimbursementByCurrency: {},
        withheldReimbursementByCurrency: {},
      },
      byUser: [
        {
          userId: me.id,
          userDisplayName: me.displayName,
          positionName: null,
          workedDays: 1,
          regularMinutes: 240,
          overtimeMinutes: 0,
          totalMinutes: 240,
          withheldMinutes: 0,
          settledMinutes: 0,
          includeReimbursements: false,
          reimbursementSelectable: false,
          reimbursementCount: 0,
          reimbursementByCurrency: {},
          withheldReimbursementByCurrency: {},
          settledReimbursementByCurrency: {},
        },
      ],
      byProject: [],
    },
    {
      id: "stl_admin_batch",
      from: "2026-11-01",
      to: "2026-11-30",
      note: "管理员统一结算",
      createdBy: "1",
      createdByDisplayName: "Admin",
      createdAt: "2026-12-01T10:00Z",
      undoneAt: null,
      undoneBy: null,
      undoneByDisplayName: null,
      undoReason: null,
      totals: {
        calendarDays: 30,
        memberCount: 1,
        selectedTimeEntryCount: 2,
        selectedReimbursementCount: 0,
        regularMinutes: 480,
        overtimeMinutes: 0,
        totalMinutes: 480,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        reimbursementByCurrency: {},
        withheldReimbursementByCurrency: {},
      },
      byUser: [
        {
          userId: me.id,
          userDisplayName: me.displayName,
          positionName: null,
          workedDays: 2,
          regularMinutes: 480,
          overtimeMinutes: 0,
          totalMinutes: 480,
          withheldMinutes: 0,
          settledMinutes: 0,
          includeReimbursements: false,
          reimbursementSelectable: false,
          reimbursementCount: 0,
          reimbursementByCurrency: {},
          withheldReimbursementByCurrency: {},
          settledReimbursementByCurrency: {},
        },
      ],
      byProject: [],
    },
  );
  const checkbox = document.querySelector(".settle-toggle input[type='checkbox']") as HTMLInputElement;
  assert.ok(checkbox);
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);

  await screen.findByText("2026-12-01 – 2026-12-10");
  await screen.findByText("2026-11-01 – 2026-11-30");
  // Exactly one undo button (for stl_self only, NOT for stl_admin_batch)
  const undoBtns = screen.getAllByRole("button", { name: /长按撤销/ });
  assert.equal(undoBtns.length, 1);

  // Also verify locked settled entry hides edit buttons on RecordDetail
  const target = t.backend.state.entries.find((e) => e.status === "closed");
  assert.ok(target);
  target.settled = true;
  target.canDirectEdit = true;
  t.go("#/records/" + target.id);
  await screen.findByText("这条记录已结算锁定，如需修改请联系管理员先撤销对应结算。");
  assert.equal(screen.queryByRole("button", { name: "修改记录" }), null);
  assert.equal(screen.queryByRole("button", { name: "申请修改" }), null);
});

test("v2.7: admin EditEntry on a settled entry shows lock notice, disables save, and hides delete HoldButton", async () => {
  const t = renderApp("23a", { hash: "#/members" });
  const target = t.backend.state.entries.find((e) => e.status === "closed");
  assert.ok(target);
  target.settled = true;
  t.go("#/members/" + target.userId + "/entries/" + target.id);

  await screen.findByText("这条记录已结算锁定，如需修改请先在结算记录中撤销对应结算。");
  const saveBtn = (await screen.findByRole("button", { name: "保存修改" })) as HTMLButtonElement;
  assert.equal(saveBtn.disabled, true);
  assert.equal(screen.queryByRole("button", { name: /长按删除/ }), null);
});
