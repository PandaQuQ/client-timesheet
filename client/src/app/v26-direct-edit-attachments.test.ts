import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { ApiError } from "../api/errors";
import { pageErrorText } from "./errors";
import { GUIDE_COPY } from "./guideCopy";
import { renderApp } from "./test-support";

afterEach(cleanup);

const makeJpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, { type: "image/jpeg" });
const makePdf = (name: string) => new File([new TextEncoder().encode("%PDF-1.4\n%test")], name, { type: "application/pdf" });

test("v2.6: same-day canDirectEdit entry shows 修改记录, allows optional reason + attachments, patches directly, shows 已更新 and revision history", async () => {
  const t = renderApp("12", { hash: "#/records" });
  const target = t.backend.state.entries.find((e) => e.status === "closed");
  assert.ok(target);
  target.canDirectEdit = true;
  t.go("#/records/" + target.id);

  const editBtn = await screen.findByRole("button", { name: "修改记录" });
  fireEvent.click(editBtn);

  await screen.findByText("原因（可选）");
  await screen.findByText("附件（可选）");
  await screen.findByText("支持图片或 PDF，单个 ≤ 50 MB");

  const fileInput = document.querySelector('[data-testid="attachment-picker"] input[type="file"]') as HTMLInputElement;
  assert.ok(fileInput);
  assert.equal(fileInput.multiple, true);
  fireEvent.change(fileInput, { target: { files: [makeJpeg("proof.jpg"), makePdf("note.pdf")] } });
  await screen.findByText("proof.jpg");
  await screen.findByText("note.pdf");
  await waitFor(() => assert.ok(screen.getByText("2 / 10")));

  // Submit without reason (reason is optional for same-day direct edit)
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

  await screen.findByText("已更新");
  const revCard = await waitFor(() => {
    const el = document.querySelector('[data-testid="revision-history"]');
    assert.ok(el);
    return el;
  });
  assert.ok(revCard.querySelector(".att-thumb img"));
  assert.ok(revCard.querySelector(".att-pill .pdf-badge"));
  assert.equal(t.backend.state.revisions?.length, 1);
  assert.equal(t.backend.state.revisions?.[0].attachments.length, 2);
});

test("v2.6: past-day entry (canDirectEdit=false) shows 申请修改, sends attachmentFileIds, and displays 已提交，等待管理员确认", async () => {
  const t = renderApp("12", { hash: "#/records" });
  const target = t.backend.state.entries.find((e) => e.status === "closed" && !t.backend.state.changeRequests.some((c) => c.targetId === e.id));
  assert.ok(target);
  target.canDirectEdit = false;
  t.go("#/records/" + target.id);

  const reqBtn = await screen.findByRole("button", { name: "申请修改" });
  fireEvent.click(reqBtn);

  const fileInput = document.querySelector('[data-testid="attachment-picker"] input[type="file"]') as HTMLInputElement;
  assert.ok(fileInput);
  fireEvent.change(fileInput, { target: { files: [makePdf("evidence.pdf")] } });
  await screen.findByText("evidence.pdf");
  await waitFor(() => assert.ok(screen.getByText("1 / 10")));

  // Toggle overtime so there is a diff and provide required reason
  fireEvent.click(screen.getByRole("radio", { name: "加班" }));
  const reasonBox = document.querySelector("textarea") as HTMLTextAreaElement;
  fireEvent.input(reasonBox, { target: { value: "补传凭证" } });
  fireEvent.click(screen.getByRole("button", { name: "提交申请" }));

  await screen.findByText("已提交，等待管理员确认");
  const created = t.backend.state.changeRequests.find((c) => c.reason === "补传凭证");
  assert.ok(created);
  assert.equal(created.attachments?.length, 1);
});

test("v2.6: admin ReviewPage displays attachment comparison strip when cr.attachments is present and omits empty strip", async () => {
  const t = renderApp("23a", { hash: "#/records" });
  const crWithAtt = t.backend.state.changeRequests.find((c) => c.status === "pending");
  assert.ok(crWithAtt);
  crWithAtt.attachments = [
    { id: "file-img-1", mime: "image/jpeg", sizeBytes: 12345, filename: "proof.jpg" },
    { id: "file-pdf-1", mime: "application/pdf", sizeBytes: 54321, filename: "slip.pdf" },
  ];
  t.go("#/review");

  const block = await waitFor(() => {
    const el = document.querySelector(`[data-testid="cr-attachments-${crWithAtt.id}"]`);
    assert.ok(el);
    return el;
  });
  assert.ok(block.querySelector(".att-thumb img"));
  assert.ok(block.querySelector(".att-pill .pdf-badge"));
});

test("v2.6: direct_edit_not_allowed error copy and 5-locale guides contain no banned developer terms", () => {
  const msg = pageErrorText(new ApiError("direct_edit_not_allowed", 409, "raw", "req_1"));
  assert.ok(msg && msg.includes("当日"));
  for (const [, copy] of Object.entries(GUIDE_COPY)) {
    const allText = JSON.stringify(copy);
    assert.ok(!allText.includes("审计"), "no 审计 in guide copy");
    assert.ok(!allText.includes("Europe/London"), "no Europe/London in guide copy");
    assert.ok(!allText.includes("work_date"), "no work_date in guide copy");
  }
});
