import "../../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor, within } from "../../test-dom";
import { MOCK_APP_ORIGIN } from "../../mock/backend";
import { backendFor, scenario } from "../../mock/scenarios";
import { SharePage } from "../../share/SharePage";
import { renderApp } from "../test-support";
import { pendingCount } from "./pending";

afterEach(() => {
  cleanup();
  pendingCount.set(null);
});

const rows = () => [...document.querySelectorAll(".card .list > li")] as HTMLElement[];

test("v112-39a: active share page has permanent copy/preview + 含照片 tag; legacy page shows fallback note without copy/preview", async () => {
  const t = renderApp("m4-26a", {
    setup: (b) => {
      b.state.shares[0].showPhotos = true;
      b.state.shares[1].legacyNoUrl = true;
    },
  });
  await screen.findByText("12 月第 2 周工时");
  const r = rows();
  assert.ok(within(r[0]).getByText("含照片"));
  const expectedUrl = MOCK_APP_ORIGIN + "/s/" + t.backend.state.shares[0].token;
  const previewLink = within(r[0]).getByRole("link", { name: "打开预览" });
  assert.equal(previewLink.getAttribute("href"), expectedUrl);

  fireEvent.click(within(r[0]).getByRole("button", { name: "复制链接" }));
  await waitFor(() => assert.deepEqual(t.copied, [expectedUrl]));

  // Legacy share page row
  assert.ok(within(r[1]).getByText("历史链接未留存原文，如需查看可新建"));
  assert.equal(within(r[1]).queryByRole("button", { name: "复制链接" }), null);
  assert.equal(within(r[1]).queryByRole("link", { name: "打开预览" }), null);
  assert.ok(within(r[1]).getByRole("button", { name: "编辑" }));
  assert.ok(within(r[1]).getByRole("button", { name: "撤销" }));
  assert.equal(document.body.textContent!.includes("·"), false);
});

test("v112-39b: edit share sheet displays permanent link box and toggles showPhotos", async () => {
  const t = renderApp("m4-26a");
  await screen.findByText("12 月第 2 周工时");
  fireEvent.click(within(rows()[0]).getByRole("button", { name: "编辑" }));
  const dlg = await screen.findByRole("dialog", { name: "编辑展示页" });
  const expectedUrl = MOCK_APP_ORIGIN + "/s/" + t.backend.state.shares[0].token;
  assert.ok(within(dlg).getByText(expectedUrl));

  const photoChk = within(dlg).getByRole("checkbox", { name: "展示打卡照片凭证" });
  assert.equal(photoChk.getAttribute("aria-checked"), "false");
  fireEvent.click(photoChk);
  assert.equal(photoChk.getAttribute("aria-checked"), "true");

  fireEvent.click(within(dlg).getByRole("button", { name: "保存修改" }));
  // Compare a boolean: a failing assert.equal on the DOM node itself makes node:assert inspect the jsdom
  // element tree, which exhausts the heap instead of letting waitFor retry.
  await waitFor(() => assert.equal(screen.queryByRole("dialog") === null, true));
  assert.equal(t.backend.state.shares[0].showPhotos, true);
  await screen.findByText("含照片");
});

test("v112-40a: public /s/<token> renders photo thumbnails & lightbox only when showPhotos is true, preserving privacy", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  const share = backend.state.shares[0];
  const entryWithPhoto = backend.state.entries.find((e) => e.userId === share.userIds[0] && e.status === "closed")!;
  entryWithPhoto.photos = [
    { id: "01JSHPHOTO0000000000000001", mime: "image/jpeg", sizeBytes: 5000 },
    { id: "01JSHPHOTO0000000000000002", mime: "image/png", sizeBytes: 6000 },
  ];

  // 1. Default showPhotos: false -> zero photo thumbnails
  share.showPhotos = false;
  render(() => SharePage({ pathname: "/s/" + share.token, f: backend.fetch }));
  await screen.findByText("按天明细");
  assert.equal(document.querySelectorAll(".share-thumb").length, 0);
  cleanup();

  // 2. showPhotos: true -> thumbnails render with /api/share/:token/photos/:photoId and open lightbox
  share.showPhotos = true;
  render(() => SharePage({ pathname: "/s/" + share.token, f: backend.fetch }));
  await screen.findByText("打卡照片 2 张，点击查看大图");
  const thumbs = [...document.querySelectorAll(".share-thumb img")] as HTMLImageElement[];
  assert.equal(thumbs.length, 2);
  assert.equal(
    thumbs[0].getAttribute("src"),
    "/api/share/" + encodeURIComponent(share.token) + "/photos/01JSHPHOTO0000000000000001",
  );
  assert.ok(screen.getByText("按伦敦时间"));
  assert.doesNotMatch(document.body.textContent ?? "", /£|\$|@|报销|时薪|金额/);

  fireEvent.click(document.querySelector(".share-thumb")!);
  const lb = await screen.findByRole("dialog", { name: "查看大图" });
  assert.ok(within(lb).getByText("照片 1 (1 / 2)"));
  fireEvent.click(within(lb).getByRole("button", { name: "关闭" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "查看大图" }), null));
});
