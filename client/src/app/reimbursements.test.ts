import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { R } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

const row = (id: string) => document.querySelector('a[href="#/reimbursements/' + id + '"]') as HTMLElement | null;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

function pickFile(file: File) {
  const input = document.querySelector("input[type=file]") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

test("16b: status on the left, 已在审批中 only for a pending change request, void hidden", async () => {
  renderApp("16b");
  await waitFor(() => assert.ok(row(R.tube)));
  assert.match(row(R.tube)!.textContent!, /已提交/);
  assert.match(row(R.dinner)!.textContent!, /已通过/);
  assert.match(row(R.dinner)!.textContent!, /已在审批中/);
  assert.doesNotMatch(row(R.taxi)!.textContent!, /已在审批中/);
  assert.match(row(R.print)!.textContent!, /已驳回/);
  assert.equal(row(R.voided), null);
});

test("15a: submit with a receipt, then the detail page has no edit, only 申请修改", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "12.5" } });
  fireEvent.change(screen.getByLabelText("类别"), { target: { value: "meals" } });
  fireEvent.change(screen.getByLabelText("具体原因"), { target: { value: "现场加班午饭" } });
  const png = new Uint8Array(2048);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  pickFile(new File([png], "receipt.png", { type: "image/png" }));
  await screen.findByText("receipt.png");
  await screen.findByText("1 / 10");
  fireEvent.click(button("提交报销"));
  await waitFor(() => assert.match(t.hash(), /^#\/reimbursements\/01JMOCK/));
  const created = t.backend.state.reimbursements.at(-1)!;
  assert.equal(created.amountMinor, 1250);
  assert.equal(created.description, "现场加班午饭");
  assert.equal(created.category, "meals");
  assert.ok(created.receiptFileId);
  await screen.findByRole("button", { name: "申请修改" });
  assert.ok(screen.getByText("已附凭证（PNG，2 KB）"));
  assert.ok(screen.getAllByText("餐饮").length > 0);
  assert.equal(document.querySelectorAll("form input, form textarea").length, 0);
});

test("15a: a receipt over 50 MiB is refused before upload", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  const before = t.backend.state.files.length;
  const big = new File(["x"], "big.jpg", { type: "image/jpeg" });
  Object.defineProperty(big, "size", { value: 50 * 1024 * 1024 + 1 });
  pickFile(big);
  await screen.findByText("文件超过 50 MB，换一个小点的。");
  assert.equal(t.backend.state.files.length, before);
});

test("15a: an unsupported type is refused, and server 413/415 map to the same lines", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  pickFile(new File(["<svg/>"], "a.svg", { type: "image/svg+xml" }));
  await screen.findByText("只支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 或 PDF。");
  t.backend.failNext("POST /api/files", { status: 415, code: "unsupported_file_type" });
  pickFile(new File(["x"], "a.png", { type: "image/png" }));
  await screen.findByText("只支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 或 PDF。");
  t.backend.failNext("POST /api/files", { status: 413, code: "file_too_large" });
  pickFile(new File(["x"], "a.png", { type: "image/png" }));
  await screen.findByText("文件超过 50 MB，换一个小点的。");
});

test("15a: amount is checked on the client", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "1.234" } });
  const n = t.backend.state.reimbursements.length;
  fireEvent.click(button("提交报销"));
  await screen.findByText("金额要大于 0，最多两位小数。");
  assert.equal(t.backend.state.reimbursements.length, n);
});

test("17a: pending change request shows grey 已在审批中 and withdraw", async () => {
  const t = renderApp("17a");
  await screen.findByRole("button", { name: "撤回申请" });
  assert.equal(button("已在审批中").disabled, true);
  fireEvent.click(button("撤回申请"));
  await screen.findByRole("button", { name: "申请修改" });
  assert.ok(screen.getByText(/撤回了这笔报销的修改申请，报销保持原样。/));
  assert.equal(t.backend.state.changeRequests.find((c) => c.targetId === R.dinner)!.status, "withdrawn");
});

test("17a: rejected change request shows 再发一个申请 and the grey 上次修改申请被驳回 line with updatedAt", async () => {
  renderApp("17a-rejected");
  await screen.findByRole("button", { name: "再发一个申请" });
  assert.ok(screen.getByText(/上次修改申请被驳回/));
  assert.ok(screen.getByText(/12-12 20:05/));
});

test("17a: request a change to a reimbursement; a second pending one is impossible", async () => {
  const t = renderApp("17a", { hash: "#/reimbursements/" + R.tube });
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("金额"), { target: { value: "9.40" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "少算了一程。" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await screen.findByRole("button", { name: "撤回申请" });
  const crs = t.backend.state.changeRequests.filter((c) => c.targetId === R.tube);
  assert.equal(crs.length, 1);
  assert.deepEqual(crs[0].proposedDiff, { amountMinor: 940 });
  assert.equal(screen.queryByRole("button", { name: "申请修改" }), null);
});

test("15a: category and description are required, and the form page has no bottom nav", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  assert.equal(document.body.classList.contains("has-nav"), false);
  assert.equal(document.body.classList.contains("form-page"), true);
  fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(screen.getByLabelText("金额"), { target: { value: "3" } });
  const n = t.backend.state.reimbursements.length;
  fireEvent.click(button("提交报销"));
  await screen.findByText("财务要求填写具体原因（至少 4 个字）。");
  assert.ok(screen.getByText("请选类别。"));
  assert.equal(t.backend.state.reimbursements.length, n);
});

test("16b: the list has the bottom nav; a sheet hides it", async () => {
  renderApp("17a", { hash: "#/reimbursements/" + R.tube });
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  await screen.findByRole("dialog");
  assert.equal(document.body.classList.contains("has-nav"), true);
  assert.equal(document.body.classList.contains("sheet-open"), true);
});

test("17a: receipt meta line and category from v1.5", async () => {
  renderApp("17a", { hash: "#/reimbursements/" + R.tube });
  await screen.findByText("已附凭证（PDF，1.2 MB）");
  assert.ok(screen.getAllByText("交通").length > 0);
});

test("17a: a category change shows 类别 before/after; the request sends category only when changed", async () => {
  const t = renderApp("17a", { hash: "#/reimbursements/" + R.tube });
  fireEvent.click(await screen.findByRole("button", { name: "申请修改" }));
  const sheet = await screen.findByRole("dialog");
  fireEvent.change(within(sheet).getByLabelText("类别"), { target: { value: "meals" } });
  fireEvent.change(within(sheet).getByLabelText("原因（必填）"), { target: { value: "选错了类别" } });
  fireEvent.click(within(sheet).getByRole("button", { name: "提交申请" }));
  await screen.findByRole("button", { name: "撤回申请" });
  const cr = t.backend.state.changeRequests.at(-1)!;
  assert.deepEqual(cr.proposedDiff, { category: "meals" });
  const card = document.querySelector('.card.req[data-state="pending"]') as HTMLElement;
  assert.match(card.textContent!, /类别 改前交通/);
  assert.match(card.textContent!, /类别 改后餐饮/);
  assert.doesNotMatch(card.textContent!, /金额 改前/);
});

test("15a: field errors on the reimbursement form follow a later language change", async () => {
  const { setActiveLocale } = await import("../locale");
  const { APP_COPY_BY_LOCALE: C } = await import("./copy");
  try {
    renderApp("15a");
    await screen.findByRole("heading", { name: "提交报销" });
    fireEvent.click(button("提交报销"));
    await screen.findByText(C["zh-CN"].amountInvalid);
    setActiveLocale("en-GB");
    await screen.findByText(C["en-GB"].amountInvalid);
    assert.equal(screen.queryByText(C["zh-CN"].amountInvalid), null);
    setActiveLocale("zh-HK");
    await screen.findByText(C["zh-HK"].amountInvalid);
    assert.equal(screen.queryByText(C["en-GB"].amountInvalid), null);
  } finally {
    setActiveLocale("zh-CN");
  }
});

test("15a: a receipt refused by the server (413) shows its error in the language switched to afterwards", async () => {
  const { setActiveLocale } = await import("../locale");
  const { APP_COPY_BY_LOCALE: C } = await import("./copy");
  try {
    const t = renderApp("15a");
    await screen.findByRole("heading", { name: "提交报销" });
    t.backend.failNext("POST /api/files", { status: 413, code: "file_too_large" });
    pickFile(new File(["x"], "a.png", { type: "image/png" }));
    await screen.findByText(C["zh-CN"].fileTooLarge);
    setActiveLocale("en-GB");
    await screen.findByText(C["en-GB"].fileTooLarge);
    assert.equal(screen.queryByText(C["zh-CN"].fileTooLarge), null);
    t.backend.failNext("POST /api/files", { status: 415, code: "unsupported_file_type" });
    pickFile(new File(["x"], "a.png", { type: "image/png" }));
    await screen.findByText(C["en-GB"].unsupportedFileType);
    setActiveLocale("hi");
    await screen.findByText(C.hi.unsupportedFileType);
    assert.equal(screen.queryByText(C["en-GB"].unsupportedFileType), null);
  } finally {
    setActiveLocale("zh-CN");
  }
});

test("15a: non-charging/fuel reimbursement accepts .pdf with non-standard PDF MIME, binary/octet-stream, or UTF-8 BOM header", async () => {
  const t = renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  assert.ok(input.accept.includes(".pdf"));

  // 1) application/x-pdf with UTF-8 BOM before %PDF-
  const bomPdf = new Uint8Array([0xef, 0xbb, 0xbf, 0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  pickFile(new File([bomPdf], "invoice.pdf", { type: "application/x-pdf" }));
  await screen.findByText("invoice.pdf");
  await screen.findByText("1 / 10");
  fireEvent.click(screen.getByRole("button", { name: "移除" }));

  // 2) binary/octet-stream with .pdf extension
  const plainPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  pickFile(new File([plainPdf], "statement.PDF", { type: "binary/octet-stream" }));
  await screen.findByText("statement.PDF");
  await screen.findByText("1 / 10");
  fireEvent.click(screen.getByRole("button", { name: "移除" }));

  // 3) Unrelated text file is still rejected client-side
  const beforeFiles = t.backend.state.files.length;
  pickFile(new File(["hello"], "note.txt", { type: "text/plain" }));
  await screen.findByText("只支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF、BMP 或 PDF。");
  assert.equal(t.backend.state.files.length, beforeFiles);
});
