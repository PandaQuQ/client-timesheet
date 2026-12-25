import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import {
  REIMB_V210_COPY_BY_LOCALE,
  TRANSPORT_MODES,
  formatTripParts,
  type ReimbursementV210,
} from "./reimbursementV210";
import { setActiveLocale } from "../locale";

afterEach(cleanup);

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);

function pickInSlot(slotSelector: string, file: File) {
  const input = document.querySelector(`${slotSelector} input[type=file]`) as HTMLInputElement;
  assert.ok(input, `missing file input in ${slotSelector}`);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

test("v2.10 copy: all 5 locales are complete with zero forbidden tokens (· / 确定 / 二步)", () => {
  const locales = ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const;
  for (const loc of locales) {
    const c = REIMB_V210_COPY_BY_LOCALE[loc];
    assert.ok(c, `missing locale ${loc}`);
    for (const [k, v] of Object.entries(c)) {
      if (typeof v === "string") {
        assert.ok(v.length > 0, `${loc}.${k} empty`);
        assert.ok(!v.includes("·"), `${loc}.${k} contains middle dot`);
        assert.ok(!v.includes("确定"), `${loc}.${k} contains 确定`);
        assert.ok(!v.includes("二步"), `${loc}.${k} contains 二步`);
      }
    }
    for (const m of TRANSPORT_MODES) {
      assert.ok(c.modes[m]?.length > 0, `${loc}.modes.${m} missing`);
    }
  }
  const tripUr = formatTripParts({ transportMode: "train", transportFrom: "London", transportTo: "Birmingham" }, "ur");
  assert.equal(tripUr?.route, "London ← Birmingham");
});

test("v2.10 form: transport expands structured fields & dual receipt slots, preserves draft across category switch, and submits full payload", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });

  // supplies displays as 临时采购 / 办公用品
  const catSelect = screen.getByLabelText("类别") as HTMLSelectElement;
  const suppliesOpt = Array.from(catSelect.options).find((o) => o.value === "supplies");
  assert.equal(suppliesOpt?.textContent, "临时采购 / 办公用品");

  // Pick transport -> subpanel + dual receipt slots appear
  fireEvent.change(catSelect, { target: { value: "transport" } });
  const modeSelect = (await screen.findByLabelText("交通方式")) as HTMLSelectElement;
  const fromInput = screen.getByLabelText("出发地") as HTMLInputElement;
  const toInput = screen.getByLabelText("终点") as HTMLInputElement;

  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "42.50" } });
  fireEvent.change(modeSelect, { target: { value: "train" } });
  fireEvent.input(fromInput, { target: { value: "London Euston" } });
  fireEvent.input(toInput, { target: { value: "Birmingham New Street" } });

  // Short description (< 4 chars) & missing dual receipts are rejected with inline errors
  const reasonInput = screen.getByLabelText("具体原因") as HTMLTextAreaElement;
  fireEvent.input(reasonInput, { target: { value: "出差" } });
  fireEvent.click(screen.getByRole("button", { name: "提交报销" }));
  await screen.findByText("财务要求填写具体原因（至少 4 个字）。");
  await screen.findByText("请上传至少 1 份 Invoice 凭证。");
  await screen.findByText("请上传至少 1 份平台截图。");

  // Upload invoice PDF and platform screenshot PNG
  pickInSlot('[data-receipt-slot="invoice"]', new File([PDF_BYTES], "train-invoice.pdf", { type: "application/pdf" }));
  pickInSlot('[data-receipt-slot="platform_screenshot"]', new File([PNG_BYTES], "uber-trip.png", { type: "image/png" }));
  await screen.findByText("train-invoice.pdf");
  await screen.findByText("uber-trip.png");
  await waitFor(() => assert.equal(screen.getAllByText("1 / 10").length, 2));

  // Switch away to meals and back to transport -> typed fields & uploaded files preserved!
  fireEvent.change(catSelect, { target: { value: "meals" } });
  await waitFor(() => assert.equal(screen.queryByLabelText("交通方式"), null));
  fireEvent.change(catSelect, { target: { value: "transport" } });
  assert.equal(((await screen.findByLabelText("交通方式")) as HTMLSelectElement).value, "train");
  assert.equal((screen.getByLabelText("出发地") as HTMLInputElement).value, "London Euston");
  assert.equal((screen.getByLabelText("终点") as HTMLInputElement).value, "Birmingham New Street");
  await screen.findByText("train-invoice.pdf");
  await screen.findByText("uber-trip.png");

  // Fill valid >= 4 char reason and submit
  fireEvent.input(reasonInput, { target: { value: "前往测试场执行现场联调任务" } });
  fireEvent.click(screen.getByRole("button", { name: "提交报销" }));

  await waitFor(() => assert.match(t.hash(), /^#\/reimbursements\/01JMOCK/));
  // Detail page shows structured trip row and Invoice / 平台截图 prefixes
  await screen.findByText("交通行程");
  await screen.findByText("火车");
  await screen.findByText("London Euston → Birmingham New Street");
  await screen.findByText("Invoice");
  await screen.findByText("平台截图");
});

test("v2.10 review card: shows structured trip line for transport claims and omits it for legacy rows", async () => {
  renderApp("23a", {
    setup: (backend) => {
      const empId = backend.state.users.find((u) => u.role === "employee")!.id;
      const transportClaim: ReimbursementV210 = {
    id: "r_v210_trip",
    userId: empId,
    amountMinor: 1850,
    currency: "GBP",
    expenseDate: "2026-12-25",
    description: "测试场往返火车票",
    category: "transport",
    transportMode: "train",
    transportFrom: "London",
    transportTo: "Coventry",
    receiptFileId: null,
    receipt: null,
    receipts: [],
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-25T10:00:00Z",
  };
  const legacyClaim: ReimbursementV210 = {
    id: "r_legacy_meal",
    userId: empId,
    amountMinor: 900,
    currency: "GBP",
    expenseDate: "2026-12-24",
    description: "加班晚餐",
    category: "meals",
    receiptFileId: null,
    receipt: null,
    receipts: [],
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-24T19:00:00Z",
  };
      backend.state.reimbursements.unshift(transportClaim, legacyClaim);
    },
  });

  const reimbTab = await screen.findByRole("button", { name: /^报销 \(/ });
  fireEvent.click(reimbTab);

  await screen.findByText("London → Coventry");
  const transportCard = document.querySelector('[data-pending-reimb="r_v210_trip"]');
  const legacyCard = document.querySelector('[data-pending-reimb="r_legacy_meal"]');
  assert.ok(transportCard?.querySelector('[data-trip-line="1"]'), "transport card must show trip line");
  assert.equal(legacyCard?.querySelector('[data-trip-line="1"]'), null, "legacy card must omit trip line");

  // Live locale switch to ur flips route arrow
  setActiveLocale("ur");
  await screen.findByText("London ← Coventry");
  setActiveLocale("zh-CN");
});

test("v2.10 xlsx export: RecordsPage and MemberHours render monthly .xlsx export links matching active month", async () => {
  // 1. Employee self export on RecordsPage
  renderApp("12a");
  const meLink = (await waitFor(() => {
    const el = document.querySelector('a[data-export-xlsx="me"]') as HTMLAnchorElement | null;
    assert.ok(el);
    return el;
  })) as HTMLAnchorElement;
  assert.match(meLink.getAttribute("href") ?? "", /^\/api\/me\/exports\/timesheet\.xlsx\?month=\d{4}-\d{2}$/);
  assert.ok(meLink.hasAttribute("download"));

  // Switch to lastMonth -> month query updates
  const lastMonthBtn = screen.getByRole("button", { name: "上月" });
  fireEvent.click(lastMonthBtn);
  await waitFor(() => assert.equal(meLink.getAttribute("href"), "/api/me/exports/timesheet.xlsx?month=2026-11"));
  cleanup();

  // 2. Admin single-employee export on MemberHours
  const tAdmin = renderApp("24a");
  const empId = tAdmin.backend.state.users.find((u) => u.role === "employee")!.id;
  const adminLink = (await waitFor(() => {
    const el = document.querySelector('a[data-export-xlsx="admin"]') as HTMLAnchorElement | null;
    assert.ok(el);
    return el;
  })) as HTMLAnchorElement;
  assert.equal(
    adminLink.getAttribute("href"),
    `/api/admin/exports/employee-timesheet.xlsx?userId=${encodeURIComponent(empId)}&month=2026-12`,
  );
  assert.ok(adminLink.hasAttribute("download"));

  fireEvent.click(screen.getByRole("button", { name: "上月" }));
  await waitFor(() =>
    assert.equal(
      adminLink.getAttribute("href"),
      `/api/admin/exports/employee-timesheet.xlsx?userId=${encodeURIComponent(empId)}&month=2026-11`,
    ),
  );
});

test("v2.10 SettlementDetailPage renders transport trip line, supplies label, and receipt kind prefixes with legacy fallback", async () => {
  const t = renderApp("24a");
  const empId = t.backend.state.users.find((u) => u.role === "employee")!.id;
  t.backend.state.reimbursements.push(
    {
      id: "01JSETTLEV210TRANSPORT0001",
      userId: empId,
      expenseDate: "2026-12-10",
      category: "transport",
      currency: "GBP",
      amountMinor: 4850,
      description: "客户现场安装差旅往返火车票",
      transportMode: "train",
      transportFrom: "London Euston",
      transportTo: "Manchester Piccadilly",
      status: "approved",
      receiptFileId: "f_inv",
      receiptCount: 2,
      receipts: [
        { id: "f_inv", mime: "application/pdf", sizeBytes: 12000, kind: "invoice" } as any,
        { id: "f_plat", mime: "image/png", sizeBytes: 8000, kind: "platform_screenshot" } as any,
      ],
      createdAt: "2026-12-10T10:00:00Z",
      updatedAt: "2026-12-10T10:00:00Z",
    } as any,
    {
      id: "01JSETTLEV210SUPPLIES00002",
      userId: empId,
      expenseDate: "2026-12-11",
      category: "supplies",
      currency: "GBP",
      amountMinor: 1500,
      description: "临时采购现场测试线材",
      status: "approved",
      receiptFileId: "f_legacy",
      receiptCount: 1,
      receipts: [{ id: "f_legacy", mime: "image/jpeg", sizeBytes: 5000 } as any],
      createdAt: "2026-12-11T10:00:00Z",
      updatedAt: "2026-12-11T10:00:00Z",
    } as any,
  );
  const meRes = await t.backend.fetch("/api/auth/me", { method: "GET" });
  const meJson = (await meRes.json()) as { csrfToken?: string };
  const createRes = await t.backend.fetch("/api/admin/settlements", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-csrf-token": meJson.csrfToken ?? "mock-csrf",
      "idempotency-key": "test-v210-settle-1",
    },
    body: JSON.stringify({ from: "2026-12-01", to: "2026-12-31", userIds: [empId] }),
  });
  const created = (await createRes.json()) as { settlement: { id: string } };
  t.go(`#/settlements/${created.settlement.id}`);

  await waitFor(() => {
    const trip = document.querySelector(".settle-detail-trip");
    assert.ok(trip);
    assert.match(trip.textContent ?? "", /火车/);
    assert.match(trip.textContent ?? "", /London Euston → Manchester Piccadilly/);
  });

  const bodyText = document.body.textContent ?? "";
  assert.match(bodyText, /临时采购 \/ 办公用品/);
  assert.match(bodyText, /客户现场安装差旅往返火车票/);
  assert.match(bodyText, /Invoice 已附凭证/);
  assert.match(bodyText, /平台截图/);
});
