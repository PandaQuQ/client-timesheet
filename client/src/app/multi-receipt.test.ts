import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";

afterEach(cleanup);

const makeJpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, { type: "image/jpeg" });
const makePdf = (name: string) => new File([new TextEncoder().encode("%PDF-1.4\n%test")], name, { type: "application/pdf" });

test("multi-select uploads images and PDF together, submits receiptFileIds, and renders all receipts on detail", async () => {
  const t = renderApp("14a", { hash: "#/reimbursements/new" });
  const input = (await waitFor(() => {
    const el = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    assert.ok(el);
    return el;
  })) as HTMLInputElement;
  assert.equal(input.multiple, true);

  fireEvent.change(input, { target: { files: [makeJpeg("a.jpg"), makePdf("b.pdf")] } });
  await screen.findByText("a.jpg");
  await screen.findByText("b.pdf");
  await waitFor(() => assert.ok(screen.getByText("2 / 10")));

  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "25.00" } });
  fireEvent.change(screen.getByLabelText("类别"), { target: { value: "transport" } });
  fireEvent.change(screen.getByLabelText("说明"), { target: { value: "多凭证测试" } });
  fireEvent.click(screen.getByRole("button", { name: "提交报销" }));

  await waitFor(() => assert.match(t.hash(), /^#\/reimbursements\/01JMOCK/));
  const created = t.backend.state.reimbursements.find((r) => r.description === "多凭证测试");
  assert.ok(created);
  assert.equal((created as unknown as { receiptFileIds?: string[] }).receiptFileIds?.length, 2);
});

test("multi-select isolates a bad file error without blocking valid files in the same batch", async () => {
  renderApp("14a", { hash: "#/reimbursements/new" });
  const input = (await waitFor(() => {
    const el = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    assert.ok(el);
    return el;
  })) as HTMLInputElement;

  const bad = new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" });
  fireEvent.change(input, { target: { files: [bad, makePdf("ok.pdf")] } });
  await screen.findByText("ok.pdf");
  await screen.findByText("bad.svg");
  await waitFor(() => assert.ok(screen.getByText("1 / 10")));
  assert.ok(document.querySelector(".receipt.is-err"));
});

test("selecting more than 10 files truncates to 10 and displays a calm notice", async () => {
  renderApp("14a", { hash: "#/reimbursements/new" });
  const input = (await waitFor(() => {
    const el = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    assert.ok(el);
    return el;
  })) as HTMLInputElement;

  const twelve = Array.from({ length: 12 }, (_, i) => makeJpeg(`r${i + 1}.jpg`));
  fireEvent.change(input, { target: { files: twelve } });
  await waitFor(() => assert.ok(screen.getByText("10 / 10")));
  await screen.findByText(/最多上传 10 份凭证/);
});
