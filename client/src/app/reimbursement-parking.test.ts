import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import { U_B } from "../mock/scenarios";
import { REIMB_V210_COPY_BY_LOCALE, formatTripParts, type ReimbursementV210, type TransportMode } from "./reimbursementV210";
import { shareReimbCopy, shareTripParts } from "../share/reimbursementsCopy";

afterEach(cleanup);

const ID = "01JFUELEMPLOYEE00000000001";

function claim(overrides: Partial<ReimbursementV210> = {}): ReimbursementV210 {
  return {
    id: ID,
    userId: U_B,
    amountMinor: 4250,
    currency: "GBP",
    expenseDate: "2026-12-11",
    description: "现场测试",
    category: "transport",
    transportMode: "fuel",
    transportFrom: null,
    transportTo: null,
    receiptFileId: null,
    receipt: null,
    receipts: [],
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-11T10:00:00Z",
    ...overrides,
  };
}

async function openForm(payloads?: Record<string, unknown>[]) {
  const t = renderApp("15a", {
    setup: (backend) => {
      if (!payloads) return;
      const original = backend.fetch;
      backend.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith("/api/reimbursements") && init?.method === "POST") {
          payloads.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        }
        return original(input, init);
      }) as typeof backend.fetch;
    },
  });
  await screen.findByRole("heading", { name: "提交报销" });
  fireEvent.change(screen.getByLabelText("类别"), { target: { value: "transport" } });
  await screen.findByLabelText("交通方式");
  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "42.50" } });
  fireEvent.input(screen.getByLabelText("具体原因"), { target: { value: "现场测试往返加油" } });

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  for (const [slot, file] of [
    ["invoice", new File(["%PDF-1.4\n"], "parking-invoice.pdf", { type: "application/pdf" })],
    ["platform_screenshot", new File([png], "parking-payment.png", { type: "image/png" })],
  ] as const) {
    const input = document.querySelector('[data-receipt-slot="' + slot + '"] input[type=file]') as HTMLInputElement;
    assert.ok(input);
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    fireEvent.change(input);
  }
  await waitFor(() => assert.equal(screen.getAllByText("1 / 10").length, 2));
  return t;
}

const mode = (m: TransportMode) => fireEvent.change(screen.getByLabelText("交通方式"), { target: { value: m } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: "提交报销" }));

test("parking: location label exists in the app and share page in all five languages", () => {
  const expected = { "zh-CN": "停车地点", "zh-HK": "泊車地點", "en-GB": "Parking location", hi: "पार्किंग का स्थान", ur: "پارکنگ کی جگہ" } as const;
  for (const loc of Object.keys(expected) as (keyof typeof expected)[]) {
    assert.equal(REIMB_V210_COPY_BY_LOCALE[loc].parkingLocationLabel, expected[loc]);
    assert.equal(shareReimbCopy(loc).parkingLocationLabel, expected[loc]);
  }
});

test("parking: form has one required location field and sends it with a null destination", async () => {
  const payloads: Record<string, unknown>[] = [];
  const t = await openForm(payloads);

  mode("parking");
  const location = screen.getByLabelText("停车地点") as HTMLInputElement;
  assert.equal(location.required, true);
  assert.equal(location.getAttribute("aria-required"), "true");
  assert.equal(location.closest(".pair"), null);
  assert.equal(document.querySelectorAll('[data-transport-panel] input[type="text"]').length, 1);
  assert.equal(screen.queryByLabelText("出发地"), null);
  assert.equal(screen.queryByLabelText("终点"), null);

  submit();
  await screen.findByText("请填写停车地点。");
  fireEvent.input(location, { target: { value: "   " } });
  submit();
  assert.equal(payloads.length, 0);

  fireEvent.input(location, { target: { value: "  NCP Euston  " } });
  submit();
  await waitFor(() => assert.match(t.hash(), /#\/reimbursements\/01JMOCK/));
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].transportMode, "parking");
  assert.equal(payloads[0].transportFrom, "NCP Euston");
  assert.equal(payloads[0].transportTo, null);
  await screen.findByText("停车费：NCP Euston");
});

test("parking: switching into or out of parking or fuel clears route values and errors", async () => {
  await openForm();
  const inputs = () => Array.from(document.querySelectorAll('[data-transport-panel] input[type="text"]')) as HTMLInputElement[];
  const fill = () => {
    for (const input of inputs()) fireEvent.input(input, { target: { value: "Previous location" } });
  };
  const pairs: [TransportMode, TransportMode][] = [
    ["train", "parking"],
    ["parking", "train"],
    ["parking", "fuel"],
    ["fuel", "parking"],
    ["train", "fuel"],
    ["fuel", "train"],
  ];
  for (const [from, to] of pairs) {
    mode(from);
    fill();
    mode(to);
    for (const input of inputs()) assert.equal(input.value, "", from + " to " + to);
  }

  mode("train");
  submit();
  await screen.findByText("请填写出发地。");
  mode("parking");
  assert.equal(screen.queryByText("请填写出发地。"), null);
  submit();
  await screen.findByText("请填写停车地点。");
  mode("train");
  assert.equal(screen.queryByText("请填写停车地点。"), null);
  assert.equal((screen.getByLabelText("出发地") as HTMLInputElement).value, "");

  fill();
  mode("taxi");
  assert.deepEqual(inputs().map((i) => i.value), ["Previous location", "Previous location"]);
});

test("parking: display formats single locations, preserves historical routes, and leaves fuel unchanged", () => {
  const single = { transportMode: "parking" as const, transportFrom: "NCP Euston", transportTo: null };
  const historical = { transportMode: "parking" as const, transportFrom: "London", transportTo: "Oxford" };
  const fuel = { transportMode: "fuel" as const, transportFrom: null, transportTo: null };
  const expected = {
    "zh-CN": "停车费：NCP Euston",
    "zh-HK": "泊車費：NCP Euston",
    "en-GB": "Parking: NCP Euston",
    hi: "पार्किंग: NCP Euston",
    ur: "پارکنگ: NCP Euston",
  } as const;
  for (const formatter of [formatTripParts, shareTripParts]) {
    for (const loc of Object.keys(expected) as (keyof typeof expected)[]) {
      assert.deepEqual(formatter(single, loc), { mode: expected[loc], route: null });
      assert.deepEqual(formatter({ ...single, transportTo: "" }, loc), { mode: expected[loc], route: null });
    }
    assert.deepEqual(formatter(historical, "zh-CN"), { mode: "停车费", route: "London → Oxford" });
    assert.deepEqual(formatter(fuel, "zh-CN"), { mode: "加油费", route: null });
  }
});

test("parking: detail and approval views show the location without changing historical records", async () => {
  const row = claim({ category: "transport", transportMode: "parking", transportFrom: "NCP Euston", transportTo: null });
  const old = claim({ id: "01JPARKINGHISTORICAL000001", transportMode: "parking", transportFrom: "London", transportTo: "Oxford" });

  const t = renderApp("16a", {
    hash: "#/reimbursements/" + ID,
    setup: (b) => { b.state.reimbursements.unshift(row, old); },
  });
  await screen.findByText("停车费：NCP Euston");
  assert.equal(document.querySelector('[data-trip-row="1"] .s')?.textContent, "停车费：NCP Euston");
  t.go("#/reimbursements/" + old.id);
  await waitFor(() => assert.match(document.querySelector('[data-trip-row="1"] .s')?.textContent ?? "", /London → Oxford/));
  cleanup();

  renderApp("23a", { setup: (b) => { b.state.reimbursements.unshift(row, old); } });
  fireEvent.click(await screen.findByRole("button", { name: /^报销 \(/ }));
  await waitFor(() => {
    assert.equal(document.querySelector('[data-pending-reimb="' + ID + '"] [data-trip-line="1"]')?.textContent, "停车费：NCP Euston");
    assert.equal(document.querySelector('[data-pending-reimb="' + old.id + '"] [data-trip-line="1"]')?.textContent, "停车费London → Oxford");
  });
});

