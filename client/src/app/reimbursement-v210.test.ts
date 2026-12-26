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

test("v2.10 non-share export guard: RecordsPage and MemberHours omit no-money .xlsx template buttons and keep pay-calculated settlement links", async () => {
  // 1. Employee RecordsPage: no no-money .xlsx button, keeps pay-calculated settlement link
  renderApp("12a");
  const meSettle = (await waitFor(() => {
    const el = document.querySelector("a.settle-quick-link") as HTMLAnchorElement | null;
    assert.ok(el);
    return el;
  })) as HTMLAnchorElement;
  assert.equal(meSettle.getAttribute("href"), "#/settlements");
  assert.equal(document.querySelector('a[data-export-xlsx="me"]'), null);
  assert.equal(document.querySelector('a[href*="/api/me/exports/timesheet.xlsx"]'), null);
  cleanup();

  // 2. Admin MemberHours: no no-money .xlsx button, keeps pay-calculated settlement link for that employee
  const tAdmin = renderApp("24a");
  const empId = tAdmin.backend.state.users.find((u) => u.role === "employee")!.id;
  const adminSettle = (await waitFor(() => {
    const el = document.querySelector("a.settle-quick-link") as HTMLAnchorElement | null;
    assert.ok(el);
    return el;
  })) as HTMLAnchorElement;
  assert.equal(adminSettle.getAttribute("href"), `#/settlements?userId=${encodeURIComponent(empId)}`);
  assert.equal(document.querySelector('a[data-export-xlsx="admin"]'), null);
  assert.equal(document.querySelector('a[href*="/api/admin/exports/employee-timesheet.xlsx"]'), null);
});

test("regression: RecordDetail 15s tick never remounts EntryChangeSheet or wipes user input", async () => {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const intervals = new Map<number, () => void>();
  let nextId = 1;
  (globalThis as unknown as { setInterval: typeof setInterval }).setInterval = ((fn: () => void, ms?: number) => {
    if (ms === 15000) {
      const id = 900000 + nextId++;
      intervals.set(id, fn);
      return id as unknown as ReturnType<typeof setInterval>;
    }
    return realSetInterval(fn, ms);
  }) as typeof setInterval;
  (globalThis as unknown as { clearInterval: typeof clearInterval }).clearInterval = ((id: ReturnType<typeof setInterval>) => {
    if (typeof id === "number" && intervals.has(id)) {
      intervals.delete(id);
      return;
    }
    realClearInterval(id);
  }) as typeof clearInterval;

  try {
    renderApp("13a");
    const reqBtn = await screen.findByRole("button", { name: "申请修改" });
    fireEvent.click(reqBtn);

    const formBefore = (await waitFor(() => {
      const f = document.querySelector("form.sheet-form") as HTMLFormElement | null;
      assert.ok(f);
      return f;
    })) as HTMLFormElement;
    const reasonBefore = formBefore.querySelector("textarea") as HTMLTextAreaElement;
    assert.ok(reasonBefore);
    fireEvent.input(reasonBefore, { target: { value: "忘记下班打卡，实际工作到 18:30" } });
    assert.equal(reasonBefore.value, "忘记下班打卡，实际工作到 18:30");

    // Fire all registered interval callbacks 3 times (simulating 45 seconds of ticks)
    assert.ok(intervals.size >= 1, "expected 15s tick interval to be registered");
    for (let i = 0; i < 3; i++) {
      for (const cb of [...intervals.values()]) cb();
    }

    const formAfter = document.querySelector("form.sheet-form") as HTMLFormElement | null;
    const reasonAfter = formAfter?.querySelector("textarea") as HTMLTextAreaElement | null;
    assert.equal(formAfter, formBefore, "EntryChangeSheet form must not remount on tick");
    assert.equal(reasonAfter, reasonBefore, "textarea DOM node must stay identical across ticks");
    assert.equal(reasonAfter?.value, "忘记下班打卡，实际工作到 18:30", "typed reason must not be wiped");
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
});

test("regression: admin EditEntry changing project dropdown never remounts form or loses typed reason", async () => {
  const t = renderApp("25a");
  t.backend.state.projects.push({
    id: "01JPROJTESTREG000000000001",
    name: "Project Alpha",
    description: null,
    memberIds: [],
    createdBy: t.backend.state.users[0].id,
    status: "active",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  });
  const formBefore = (await waitFor(() => {
    const f = document.querySelector("form.sheet-form") as HTMLFormElement | null;
    assert.ok(f);
    return f;
  })) as HTMLFormElement;

  const reasonBefore = formBefore.querySelector("textarea") as HTMLTextAreaElement;
  const selectBefore = formBefore.querySelector("select") as HTMLSelectElement;
  assert.ok(reasonBefore);
  assert.ok(selectBefore);

  fireEvent.input(reasonBefore, { target: { value: "调整项目归属" } });
  fireEvent.change(selectBefore, { target: { value: "01JPROJTESTREG000000000001" } });

  const formAfter = document.querySelector("form.sheet-form") as HTMLFormElement | null;
  const reasonAfter = formAfter?.querySelector("textarea") as HTMLTextAreaElement | null;
  assert.equal(formAfter, formBefore, "EditEntry form must not remount when projectId changes");
  assert.equal(reasonAfter, reasonBefore, "textarea DOM node must remain identical");
  assert.equal(reasonAfter?.value, "调整项目归属", "typed reason must remain intact");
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
