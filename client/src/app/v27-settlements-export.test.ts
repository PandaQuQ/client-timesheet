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

test("v2.7.2: parseRoute parses #/settlements/:id and #/settlements?from=...&to=...", () => {
  assert.deepEqual(parseRoute("#/settlements/stl_42"), { name: "settlementDetail", id: "stl_42" });
  assert.deepEqual(parseRoute("#/settlements?from=2026-11-01&to=2026-11-30"), {
    name: "settlements",
    from: "2026-11-01",
    to: "2026-11-30",
  });
});

test("v2.7.2: SettlementsPage preserves selected date range across detail navigation (返回所选时间)", async () => {
  window.sessionStorage.clear();
  const t = renderApp("23a", { hash: "#/settlements" });
  await screen.findByRole("heading", { name: "结算与导出" });

  // Switch to last month ("上月") so the range differs from default "本月"
  const lastMonthBtn = await screen.findByRole("button", { name: "上月" });
  fireEvent.click(lastMonthBtn);
  assert.equal(lastMonthBtn.getAttribute("aria-pressed"), "true");

  // Navigate to a settlement detail page and back to #/settlements
  t.go("#/settlements/stl_missing");
  await screen.findByText("找不到这条结算记录，或你无权查看。");
  t.go("#/settlements");
  await screen.findByRole("heading", { name: "结算与导出" });

  const lastMonthBtnAfter = await screen.findByRole("button", { name: "上月" });
  assert.equal(lastMonthBtnAfter.getAttribute("aria-pressed"), "true");
  window.sessionStorage.clear();
});

test("v2.7.2: SettlementDetailPage renders breakdown, entries, multi-PDF receipts, and respects role undo boundary", async () => {
  window.sessionStorage.clear();
  const t = renderApp("23a", { hash: "#/settlements" });
  await screen.findByRole("heading", { name: "结算与导出" });
  const me = t.backend.state.users.find((u) => u.role === "employee");
  assert.ok(me);

  // Seed a settlement linked to an existing closed entry + a reimbursement with 2 PDF receipts
  const te = t.backend.state.entries.find((e) => e.status === "closed");
  assert.ok(te);
  te.settlementId = "stl_detail_1";
  te.settled = true;

  t.backend.state.reimbursements.push({
    id: "rb_detail_1",
    userId: me.id,
    expenseDate: "2026-12-03",
    category: "transport",
    currency: "GBP",
    amountMinor: 3680,
    description: "打车三次",
    status: "approved",
    decisionNote: null,
    decidedAt: "2026-12-04T09:00Z",
    decidedBy: "1",
    createdAt: "2026-12-03T18:00Z",
    receiptFileId: "rb_detail_1_f1",
    version: 1,
    latestChangeRequest: null,
    receipt: { mime: "application/pdf", sizeBytes: 12000 },
    receipts: [
      { id: "rb_detail_1_f1", mime: "application/pdf", sizeBytes: 12000 },
      { id: "rb_detail_1_f2", mime: "application/pdf", sizeBytes: 15000 },
    ],
    settled: true,
    settledAt: "2026-12-10T10:00Z",
    settlementId: "stl_detail_1",
  });

  t.backend.state.settlements.push({
    id: "stl_detail_1",
    from: "2026-12-01",
    to: "2026-12-10",
    note: "十二月上旬结算",
    createdBy: "1",
    createdByDisplayName: "Admin",
    createdAt: "2026-12-10T10:00Z",
    undoneAt: null,
    undoneBy: null,
    undoneByDisplayName: null,
    undoReason: null,
    totals: {
      calendarDays: 10,
      memberCount: 1,
      selectedTimeEntryCount: 1,
      selectedReimbursementCount: 1,
      regularMinutes: 240,
      overtimeMinutes: 60,
      totalMinutes: 300,
      withheldRegularMinutes: 0,
      withheldOvertimeMinutes: 0,
      reimbursementByCurrency: { GBP: 3680 },
      withheldReimbursementByCurrency: {},
    },
    byUser: [
      {
        userId: me.id,
        userDisplayName: me.displayName,
        positionName: null,
        workedDays: 1,
        regularMinutes: 240,
        overtimeMinutes: 60,
        totalMinutes: 300,
        withheldMinutes: 0,
        settledMinutes: 0,
        includeReimbursements: true,
        reimbursementSelectable: true,
        reimbursementCount: 1,
        reimbursementByCurrency: { GBP: 3680 },
        withheldReimbursementByCurrency: {},
        settledReimbursementByCurrency: {},
      },
    ],
    byProject: [
      {
        userId: me.id,
        userDisplayName: me.displayName,
        projectId: null,
        projectName: "HCT",
        includeRegular: true,
        includeOvertime: true,
        regularSelectable: true,
        overtimeSelectable: true,
        entryCount: 1,
        workedDays: 1,
        regularMinutes: 240,
        overtimeMinutes: 60,
        totalMinutes: 300,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        settledRegularMinutes: 0,
        settledOvertimeMinutes: 0,
      },
    ],
  });

  t.go("#/settlements/stl_detail_1");
  await screen.findByRole("heading", { name: "2026-12-01 – 2026-12-10" });
  await screen.findByText("按项目汇总");
  await screen.findByText("按成员明细");
  await screen.findByText("工时明细 (1)");
  await screen.findByText("报销明细 (1)");
  await screen.findByText("打车三次");
  // Multi-PDF receipt links point to /api/files/:id
  const receiptLinks = document.querySelectorAll("a.settle-receipt-chip");
  assert.equal(receiptLinks.length, 2);
  assert.ok(receiptLinks[0].getAttribute("href")?.startsWith("/api/files/"));
  // Admin sees undo HoldButton and jump-to-period link
  await screen.findByRole("button", { name: /长按撤销/ });
  const jumpLink = await screen.findByRole("link", { name: "查看此时段" });
  assert.equal(jumpLink.getAttribute("href"), "#/settlements?from=2026-12-01&to=2026-12-10");
});
