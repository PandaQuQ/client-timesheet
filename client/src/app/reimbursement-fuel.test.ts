import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import { U_B, U_ADMIN } from "../mock/scenarios";
import { REIMB_V210_COPY_BY_LOCALE, TRANSPORT_MODES, formatTripParts, type ReimbursementV210, type TransportMode } from "./reimbursementV210";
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
    description: "现场测试往返加油",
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

async function openForm() {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  fireEvent.change(screen.getByLabelText("类别"), { target: { value: "transport" } });
  await screen.findByLabelText("交通方式");
  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "42.50" } });
  fireEvent.input(screen.getByLabelText("具体原因"), { target: { value: "现场测试往返加油" } });

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  for (const [slot, file] of [
    ["invoice", new File(["%PDF-1.4\n"], "fuel-invoice.pdf", { type: "application/pdf" })],
    ["platform_screenshot", new File([png], "fuel-payment.png", { type: "image/png" })],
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

test("fuel transport: label is present in the app and share page in all five languages", () => {
  const expected = { "zh-CN": "加油费", "zh-HK": "入油費", "en-GB": "Fuel", hi: "ईंधन", ur: "ایندھن" } as const;
  assert.ok(TRANSPORT_MODES.includes("fuel"));
  for (const loc of Object.keys(expected) as (keyof typeof expected)[]) {
    assert.equal(REIMB_V210_COPY_BY_LOCALE[loc].modes.fuel, expected[loc]);
    assert.equal(shareReimbCopy(loc).modes.fuel, expected[loc]);
  }
});

test("fuel transport: selecting fuel hides origin and destination and submits without them", async () => {
  const t = await openForm();
  mode("fuel");
  assert.equal(screen.queryByLabelText("出发地"), null);
  assert.equal(screen.queryByLabelText("终点"), null);
  assert.equal(document.querySelectorAll('[data-transport-panel] input[type="text"]').length, 0);

  submit();
  await waitFor(() => assert.ok(t.backend.state.reimbursements.some((r) => (r as ReimbursementV210).transportMode === "fuel")));
  const created = t.backend.state.reimbursements.find((r) => (r as ReimbursementV210).transportMode === "fuel") as ReimbursementV210;
  assert.equal(created.category, "transport");
  assert.equal(created.transportFrom, null);
  assert.equal(created.transportTo, null);
});

test("fuel transport: switching to fuel clears previous route values and sends null", async () => {
  const t = await openForm();
  mode("train");
  submit();
  await screen.findByText("请填写出发地。");
  fireEvent.input(screen.getByLabelText("出发地"), { target: { value: "London" } });
  fireEvent.input(screen.getByLabelText("终点"), { target: { value: "Oxford" } });

  mode("fuel");
  assert.equal(screen.queryByLabelText("出发地"), null);
  assert.equal(screen.queryByLabelText("终点"), null);

  mode("taxi");
  assert.equal((screen.getByLabelText("出发地") as HTMLInputElement).value, "");
  assert.equal((screen.getByLabelText("终点") as HTMLInputElement).value, "");
  fireEvent.input(screen.getByLabelText("出发地"), { target: { value: "London" } });
  fireEvent.input(screen.getByLabelText("终点"), { target: { value: "Oxford" } });
  mode("fuel");

  submit();
  await waitFor(() => assert.ok(t.backend.state.reimbursements.some((r) => (r as ReimbursementV210).transportMode === "fuel")));
  const created = t.backend.state.reimbursements.find((r) => (r as ReimbursementV210).transportMode === "fuel") as ReimbursementV210;
  assert.equal(created.transportFrom, null);
  assert.equal(created.transportTo, null);
});

test("fuel transport: every other transport mode shows and requires origin and destination", async () => {
  const t = await openForm();
  const before = t.backend.state.reimbursements.length;
  for (const m of TRANSPORT_MODES.filter((x) => x !== "fuel" && x !== "parking")) {
    mode("fuel");
    mode(m);
    assert.ok(screen.getByLabelText("出发地"), m);
    assert.ok(screen.getByLabelText("终点"), m);
    submit();
    await waitFor(() => {
      assert.ok(screen.getByText("请填写出发地。"), m);
      assert.ok(screen.getByText("请填写终点。"), m);
    });
  }
  assert.equal(t.backend.state.reimbursements.length, before);
});

for (const missing of [null, ""] as const) {
  test("fuel transport: list, detail and approval omit routes when places are " + JSON.stringify(missing), async () => {
    const row = claim({ transportFrom: missing, transportTo: missing });
    const t = renderApp("16a", {
      hash: "#/reimbursements",
      setup: (b) => { b.state.reimbursements.unshift(row); },
    });
    const list = await waitFor(() => {
      const el = document.querySelector('[data-reimbursement="' + ID + '"]');
      assert.ok(el);
      return el;
    });
    assert.match(list.textContent ?? "", /现场测试往返加油/);
    assert.doesNotMatch(list.textContent ?? "", /[→←]/);

    t.go("#/reimbursements/" + ID);
    const detail = await waitFor(() => {
      const el = document.querySelector('[data-trip-row="1"]');
      assert.ok(el);
      return el;
    });
    assert.equal(detail.querySelector(".s")?.textContent, "加油费");
    assert.equal(detail.querySelectorAll(".gap-sep").length, 0);
    cleanup();

    renderApp("23a", {
      setup: (b) => {
        assert.ok(b.state.users.some((u) => u.id === U_ADMIN));
        b.state.reimbursements.unshift(row);
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^报销 \(/ }));
    const review = await waitFor(() => {
      const el = document.querySelector('[data-pending-reimb="' + ID + '"] [data-trip-line="1"]');
      assert.ok(el);
      return el;
    });
    assert.equal(review.textContent, "加油费");
    assert.equal(review.childElementCount, 1);
  });
}

test("fuel transport: formatting omits the route when both places are missing and preserves ordinary routes", () => {
  for (const loc of ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const) {
    for (const empty of [null, undefined, "", "  "]) {
      const r = { transportMode: "fuel" as const, transportFrom: empty, transportTo: empty };
      const expected = { mode: REIMB_V210_COPY_BY_LOCALE[loc].modes.fuel, route: null };
      assert.deepEqual(formatTripParts(r, loc), expected);
      assert.deepEqual(shareTripParts(r, loc), expected);
    }
  }
  assert.deepEqual(formatTripParts({ transportMode: "taxi", transportFrom: "London", transportTo: "Oxford" }, "zh-CN"), {
    mode: "打车 / 网约车",
    route: "London → Oxford",
  });
});
