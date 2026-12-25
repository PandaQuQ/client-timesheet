import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";

afterEach(cleanup);
import type {
  PayRateRequest,
  SettlementPreviewResponse,
  UserProjectPayRate,
} from "@shared/contract";
import { setActiveLocale } from "../locale";
import { renderApp } from "./test-support";
import { v282Copy } from "./payRatesCopy";

test("v2.8.2: 5-language copy covers settled badge, pay rates, review tabs, and settlement totals", () => {
  for (const [loc, settled, total] of [
    ["zh-CN", "已结算", "本次结算合计"],
    ["zh-HK", "已結算", "本次結算合計"],
    ["en-GB", "Settled", "Settlement total"],
    ["hi", "निपटान हो गया", "निपटान कुल राशि"],
    ["ur", "تصفیہ شدہ", "تصفیہ کل رقم"],
  ] as const) {
    setActiveLocale(loc);
    assert.equal(v282Copy().settledTag, settled);
    assert.equal(v282Copy().settlementTotal, total);
  }
  setActiveLocale("zh-CN");
});

test("v2.8.2 item 3 + item 2: SettlementsPage member chips show .chip.on + checkmark and render 4 amount KPI tiles + total card", async () => {
  const customPreview: SettlementPreviewResponse = {
    from: "2026-12-01",
    to: "2026-12-31",
    ledgerTimezone: "Europe/London",
    totals: {
      calendarDays: 2,
      memberCount: 1,
      regularMinutes: 480,
      overtimeMinutes: 120,
      totalMinutes: 600,
      withheldRegularMinutes: 0,
      withheldOvertimeMinutes: 0,
      withheldReimbursementByCurrency: {},
      reimbursementByCurrency: { GBP: 1848 },
      pendingReimbursementByCurrency: { GBP: 1295 },
      regularPayByCurrency: { GBP: 12000 },
      overtimePayByCurrency: { GBP: 4500 },
      totalPayableByCurrency: { GBP: 18348 },
      hasMissingRate: false,
      selectedTimeEntryCount: 2,
      selectedReimbursementCount: 1,
    },
    byUser: [
      {
        userId: "u_emp",
        userDisplayName: "成员 B",
        positionName: null,
        regularMinutes: 480,
        overtimeMinutes: 120,
        totalMinutes: 600,
        reimbursementByCurrency: { GBP: 1848 },
        pendingReimbursementByCurrency: { GBP: 1295 },
        pendingReimbursementCount: 1,
        regularPayByCurrency: { GBP: 12000 },
        overtimePayByCurrency: { GBP: 4500 },
        totalPayableByCurrency: { GBP: 18348 },
        hasMissingRate: false,
        workedDays: 2,
        withheldMinutes: 0,
        settledMinutes: 0,
        includeReimbursements: true,
        reimbursementSelectable: true,
        reimbursementCount: 1,
        withheldReimbursementByCurrency: {},
        settledReimbursementByCurrency: {},
      },
    ],
    pendingChangeRequestCount: 0,
    pendingReimbursementCount: 1,
    openEntryCount: 0,
    byProject: [],
  };

  renderApp("23a", {
    hash: "#/settlements",
    setup: (backend) => {
      const orig = backend.fetch.bind(backend);
      backend.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/admin/settlements/preview")) {
          return new Response(JSON.stringify(customPreview), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return orig(input, init);
      };
    },
  });

  // Top full-width settlement total card & 4 amount tiles
  const totalCard = await screen.findByTestId("settlement-total-card");
  assert.match(totalCard.textContent!, /本次结算合计/);
  assert.match(totalCard.textContent!, /£183\.48/);

  assert.ok(screen.getByText("常规工资"));
  assert.ok(screen.getByText("加班工资"));
  assert.ok(screen.getByText("已通过审核报销"));
  const pendingTile = screen.getByTestId("pending-reimb-tile");
  assert.match(pendingTile.textContent!, /待审核报销（不计）/);
  assert.match(pendingTile.textContent!, /£12\.95/);
  assert.equal(within(pendingTile).getByRole("link", { name: "前往审批" }).getAttribute("href"), "#/review");

  // Switch to 指定成员 and toggle a member chip -> .chip.on + aria-pressed="true" + ✓
  fireEvent.click(screen.getByRole("button", { name: /指定成员/ }));
  const pickBtn = await screen.findByRole("button", { name: "成员 B" });
  assert.equal(pickBtn.getAttribute("aria-pressed"), "false");
  assert.equal(pickBtn.classList.contains("on"), false);

  fireEvent.click(pickBtn);
  await waitFor(() => assert.equal(pickBtn.getAttribute("aria-pressed"), "true"));
  assert.equal(pickBtn.classList.contains("on"), true);
  assert.match(pickBtn.textContent!, /✓/);
});

test("v2.8.2 item 1: ReviewPage 3-in-1 tabs show pending reimbursements & pay-rate requests and approve them", async () => {
  let decidedReimbId: string | null = null;
  let decidedRateId: string | null = null;
  const pendingRate: PayRateRequest = {
    id: "prq_1",
    userId: "u_emp",
    userDisplayName: "成员 B",
    projectId: "p_1",
    projectName: "Site Alpha",
    payType: "hourly",
    dailyRateMinor: null,
    hourlyRateMinor: 2500,
    overtimeHourlyRateMinor: 3750,
    currency: "GBP",
    reason: "Q4 adjustment",
    status: "pending",
    createdAt: "2026-12-24T10:00:00Z",
    decidedAt: null,
    decidedBy: null,
    decidedByDisplayName: null,
    decisionNote: null,
  };

  renderApp("23a", {
    hash: "#/review",
    setup: (backend) => {
      const orig = backend.fetch.bind(backend);
      backend.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (method === "GET" && url.includes("/api/admin/pay-rate-requests")) {
          return new Response(JSON.stringify({ requests: [pendingRate] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (method === "POST" && /\/api\/admin\/reimbursements\/([^/]+)\/decision/.test(url)) {
          decidedReimbId = /\/api\/admin\/reimbursements\/([^/]+)\/decision/.exec(url)![1];
          return new Response(JSON.stringify({ id: decidedReimbId, status: "approved" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (method === "POST" && /\/api\/admin\/pay-rate-requests\/([^/]+)\/decision/.test(url)) {
          decidedRateId = /\/api\/admin\/pay-rate-requests\/([^/]+)\/decision/.exec(url)![1];
          return new Response(JSON.stringify({ request: { ...pendingRate, status: "approved" }, rate: null }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return orig(input, init);
      };
    },
  });

  const tabs = await screen.findByTestId("review-tabs");
  assert.match(tabs.textContent!, /全部 \(7\)/);
  assert.match(tabs.textContent!, /工时变更 \(4\)/);
  assert.match(tabs.textContent!, /报销 \(2\)/);
  assert.match(tabs.textContent!, /费率申请 \(1\)/);

  // Switch to 报销 tab and approve a pending reimbursement
  fireEvent.click(within(tabs).getByRole("button", { name: /报销 \(2\)/ }));
  const reimbCard = document.querySelector("[data-pending-reimb]") as HTMLElement;
  assert.ok(reimbCard, "pending reimbursement card should render");
  fireEvent.click(within(reimbCard).getByRole("button", { name: "通过" }));
  await waitFor(() => assert.ok(decidedReimbId !== null));

  // Switch to 费率申请 tab and approve the pay-rate request
  fireEvent.click(within(screen.getByTestId("review-tabs")).getByRole("button", { name: /费率申请 \(1\)/ }));
  const rateCard = document.querySelector('[data-pending-rate="prq_1"]') as HTMLElement;
  assert.ok(rateCard, "pending pay-rate card should render");
  assert.match(rateCard.textContent!, /Site Alpha/);
  assert.match(rateCard.textContent!, /£25\.00/);
  fireEvent.click(within(rateCard).getByRole("button", { name: "通过" }));
  await waitFor(() => assert.equal(decidedRateId, "prq_1"));
});

test("v2.8.2 item 4: RecordsPage shows 已结算 tag for settled entries", async () => {
  renderApp("23a", {
    hash: "#/records",
    setup: (backend) => {
      for (const e of backend.state.entries) {
        e.settled = true;
        e.settledAt = "2026-12-24T12:00:00Z";
        e.settlementId = "stl_demo_123456";
      }
    },
  });

  const tags = await screen.findAllByText("已结算");
  assert.ok(tags.length > 0, "settled records should display 已结算 badge");
});

test("v2.8.2 item 2: AccountPage renders member PayRatesCard with active rates and pending badge", async () => {
  const activeRate: UserProjectPayRate = {
    userId: "u_emp",
    projectId: "p_1",
    projectName: "Site Alpha",
    payType: "daily",
    dailyRateMinor: 18000,
    hourlyRateMinor: null,
    overtimeHourlyRateMinor: 3000,
    currency: "GBP",
    updatedAt: "2026-12-24T10:00:00Z",
    updatedBy: "u_admin",
    updatedByDisplayName: "管理员",
  };
  renderApp("23a", {
    hash: "#/account",
    setup: (backend) => {
      const orig = backend.fetch.bind(backend);
      backend.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/me/pay-rates")) {
          return new Response(JSON.stringify({ rates: [activeRate], pendingRequests: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return orig(input, init);
      };
    },
  });

  const card = await screen.findByTestId("pay-rates-card");
  await waitFor(() => assert.match(card.textContent!, /Site Alpha/));
  assert.match(card.textContent!, /日薪 £180\.00/);
  assert.match(card.textContent!, /加班时薪 £30\.00/);
});

test("review cards use dedicated flex header classes so name and amount never collide", async () => {
  const css = await import("node:fs").then((fs) => fs.readFileSync(new URL("../app.css", import.meta.url), "utf8"));
  assert.match(css, /\.review-card-head\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*space-between;[^}]*gap:\s*12px;/s);
  assert.match(css, /\.review-card-name\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(css, /\.review-card-amt\s*\{[^}]*flex:\s*none;[^}]*white-space:\s*nowrap;[^}]*font-variant-numeric:\s*tabular-nums;/s);

  const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("./admin/ReviewPage.ts", import.meta.url), "utf8"));
  assert.match(src, /class:\s*"review-card-head"/);
  assert.match(src, /class:\s*"review-card-name"/);
  assert.match(src, /class:\s*"num review-card-amt"/);
  assert.match(src, /class:\s*"review-card-actions"/);
});
