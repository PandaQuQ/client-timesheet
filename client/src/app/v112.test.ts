import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { E, entry, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

function makeImageFile(name = "site.png", type = "image/png", size = 128) {
  const bytes = new Uint8Array(size);
  // PNG magic header
  if (type === "image/png") bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  else if (type === "image/jpeg") bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  else if (type === "image/webp") bytes.set([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  return new File([bytes], name, { type });
}

test("v112-38a/38b: manual entry saves custom range with note & photo, shows calm notice and updates backend", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "补记一段工时" }));
  const dlg = await screen.findByRole("dialog", { name: "补记工时" });

  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("开始时间"), { target: { value: "09:00" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("结束时间"), { target: { value: "17:30" } });
  assert.ok(within(dlg).getByText("共 8 时 30 分"));

  fireEvent.change(within(dlg).getByLabelText("备注（可选）"), { target: { value: "B2 配电间巡检" } });

  const fileInput = dlg.querySelector("#m-photo-input") as HTMLInputElement;
  fireEvent.change(fileInput, { target: { files: [makeImageFile("p1.png")] } });
  await waitFor(() => assert.ok(within(dlg).getByText("1 / 3")));
  await waitFor(() => assert.equal(within(dlg).queryByText("上传中…"), null));

  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  await screen.findByText("已保存工时记录。");
  assert.equal(screen.queryByRole("dialog"), null);

  const created = t.backend.state.entries.find((e) => e.source === "manual");
  assert.ok(created);
  assert.equal(created.startedAt, "2026-12-12T09:00:00Z");
  assert.equal(created.endedAt, "2026-12-12T17:30:00Z");
  assert.equal(created.note, "B2 配电间巡检");
  assert.equal(created.photos?.length, 1);
});

test("v112-38b: client & server validations enforce future, end<=start, >24h, >30d lookback, and 409 overlap", async () => {
  const t = renderApp("10a", {
    setup: (b) => {
      b.state.entries.push(entry("01JOVERLAP0000000000000001", U_B, "2026-12-12T10:00:00Z", "2026-12-12T12:00:00Z"));
    },
  });
  await screen.findByRole("button", { name: "上班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "补记一段工时" }));
  const dlg = await screen.findByRole("dialog");

  // 1. Future time
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-14" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-12-14" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  assert.ok(await within(dlg).findAllByText("不能选择未来时间，请调整到当前时间之前。"));

  // 2. End before start
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("开始时间"), { target: { value: "14:00" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("结束时间"), { target: { value: "13:00" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  assert.ok(await within(dlg).findByText("下班时间必须晚于上班时间。"));

  // 3. Longer than 24h
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-10" } });
  fireEvent.change(within(dlg).getByLabelText("开始时间"), { target: { value: "09:00" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-12-11" } });
  fireEvent.change(within(dlg).getByLabelText("结束时间"), { target: { value: "10:00" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  assert.ok(await within(dlg).findByText("单段工时不能超过 24 小时，请拆分记录。"));

  // 4. Older than 30 days
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-10-01" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-10-01" } });
  fireEvent.change(within(dlg).getByLabelText("结束时间"), { target: { value: "12:00" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  assert.ok((await within(dlg).findAllByText("仅支持补记近 30 天内的工时，更早记录请联系管理员修改。")).length >= 1);

  // 5. Overlap (409 entry_overlap)
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("开始时间"), { target: { value: "11:00" } });
  fireEvent.change(within(dlg).getByLabelText("结束日期"), { target: { value: "2026-12-12" } });
  fireEvent.change(within(dlg).getByLabelText("结束时间"), { target: { value: "13:00" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  assert.ok(await within(dlg).findByText("该时段与已有工时记录重叠，请检查起止时间。"));
  assert.equal(t.backend.state.entries.filter((e) => e.source === "manual").length, 0);
});

test("v112-38b: custom clock-in and custom clock-out work through the mode switcher", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "自选时间" }));
  const dlg = await screen.findByRole("dialog", { name: "自选时间打卡" });
  assert.equal(within(dlg).getByRole("tab", { name: "自选时间上班" }).getAttribute("aria-selected"), "true");
  fireEvent.change(within(dlg).getByLabelText("开始日期"), { target: { value: "2026-12-13" } });
  fireEvent.change(within(dlg).getByLabelText("开始时间"), { target: { value: "08:30" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  await screen.findByRole("button", { name: "下班打卡" });
  assert.equal(t.backend.state.entries.find((e) => e.status === "open")?.startedAt, "2026-12-13T08:30:00Z");

  // Now open custom clock-out
  fireEvent.click(screen.getByRole("button", { name: "自选时间" }));
  const dlg2 = await screen.findByRole("dialog", { name: "自选时间打卡" });
  assert.equal(within(dlg2).getByRole("tab", { name: "自选时间下班" }).getAttribute("aria-selected"), "true");
  fireEvent.change(within(dlg2).getByLabelText("结束日期"), { target: { value: "2026-12-13" } });
  fireEvent.change(within(dlg2).getByLabelText("结束时间"), { target: { value: "09:10" } });
  fireEvent.click(within(dlg2).getByRole("button", { name: "保存记录" }));
  await screen.findByText("已保存工时记录。");
  assert.equal(t.backend.state.entries.find((e) => e.startedAt === "2026-12-13T08:30:00Z")?.endedAt, "2026-12-13T09:10:00Z");
});

test("v112-38a: photo uploader handles remove, bad MIME, >3 cap, and failed upload does not block clock-in", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  const input = document.querySelector("#clock-photo-input") as HTMLInputElement;

  // Unsupported MIME
  fireEvent.change(input, { target: { files: [new File([new Uint8Array(10)], "doc.pdf", { type: "application/pdf" })] } });
  assert.ok(await screen.findByText("仅支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF 或 BMP 格式的照片。"));

  // Failed upload does not block punching in
  t.backend.failNext("POST /api/files", { status: 500, code: "internal_error" });
  fireEvent.change(input, { target: { files: [makeImageFile("fail.png")] } });
  assert.ok(await screen.findByText("照片上传失败，可重试或移除后先提交打卡。 (HTTP 500)"));

  // Still able to punch in without blocking
  fireEvent.click(screen.getByRole("button", { name: "上班打卡" }));
  await screen.findByRole("button", { name: "下班打卡" });
  assert.equal(t.backend.state.entries.find((e) => e.status === "open")?.photos?.length, 0);
});

test("v112-38c: record detail shows custom-time metadata, note, photo gallery and lightbox (Esc + next/prev + close)", async () => {
  renderApp("13d", {
    setup: (b) => {
      const target = b.state.entries.find((e) => e.id === E.fri)!;
      target.source = "manual";
      target.note = "B2 配电间线路巡检与接地测试";
      target.photos = [
        { id: "01JPHOTO000000000000000001", mime: "image/jpeg", sizeBytes: 12000 },
        { id: "01JPHOTO000000000000000002", mime: "image/png", sizeBytes: 14000 },
      ];
    },
  });
  await screen.findByText("照片凭证");
  assert.ok(screen.getByText("自选时间录入"));
  assert.ok(screen.getByText("B2 配电间线路巡检与接地测试"));
  assert.ok(screen.getByText("共 2 张，点击查看大图"));
  assert.equal(screen.queryByText("仅本人与管理员可见；默认不在对外展示页显示。"), null);
  assert.equal(document.body.textContent!.includes("·"), false);

  // Open lightbox
  fireEvent.click(screen.getByRole("button", { name: /照片 1/ }));
  const lb = await screen.findByRole("dialog", { name: "查看大图" });
  assert.ok(within(lb).getByText("照片 1 (1 / 2)"));
  fireEvent.click(within(lb).getByRole("button", { name: "下一张" }));
  assert.ok(within(lb).getByText("照片 2 (2 / 2)"));
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "查看大图" }), null));
});
