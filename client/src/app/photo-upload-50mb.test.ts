import "../test-dom";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cleanup, fireEvent, screen } from "../test-dom";
import { E } from "../mock/scenarios";
import { renderApp } from "./test-support";
import { MAX_PHOTO_BYTES, PHOTO_MIMES } from "./PhotoProofs";
import { MAX_RECEIPT_BYTES, RECEIPT_TYPES } from "./Reimbursements";
import { IMAGE_FILE_ACCEPT, isAllowedImageReceiptMime } from "./positions";

afterEach(cleanup);

function makeHeicFile(name = "IMG_0001.HEIC", type = "image/heic"): File {
  // ISO-BMFF ftyp box with major brand "heic"
  const bytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x18,
    0x66, 0x74, 0x79, 0x70, // ftyp
    0x68, 0x65, 0x69, 0x63, // heic
    0x00, 0x00, 0x00, 0x00,
    0x6d, 0x69, 0x66, 0x31, // mif1
    0x68, 0x65, 0x69, 0x63, // heic
  ]);
  return new File([bytes], name, { type });
}

test("50 MB size cap and 8-format image allowlist exclude SVG", () => {
  assert.equal(MAX_PHOTO_BYTES, 50 * 1024 * 1024);
  assert.equal(MAX_RECEIPT_BYTES, 50 * 1024 * 1024);
  for (const mime of [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
    "image/gif",
    "image/bmp",
  ]) {
    assert.equal(PHOTO_MIMES.has(mime), true, `PHOTO_MIMES missing ${mime}`);
    assert.equal(isAllowedImageReceiptMime(mime), true, `isAllowedImageReceiptMime missing ${mime}`);
    assert.equal(RECEIPT_TYPES.includes(mime), true, `RECEIPT_TYPES missing ${mime}`);
  }
  assert.equal(PHOTO_MIMES.has("image/svg+xml"), false);
  assert.equal(RECEIPT_TYPES.includes("image/svg+xml"), false);
  assert.equal(RECEIPT_TYPES.includes("application/pdf"), true);
  assert.ok(IMAGE_FILE_ACCEPT.includes(".heic"));
  assert.ok(IMAGE_FILE_ACCEPT.includes(".avif"));
});

test("photo uploader accepts HEIC (including empty browser MIME), rejects SVG and >50 MB", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  const input = document.querySelector("#clock-photo-input") as HTMLInputElement;
  assert.equal(input.accept, IMAGE_FILE_ACCEPT);

  // Reject SVG
  fireEvent.change(input, { target: { files: [new File(["<svg/>"], "x.svg", { type: "image/svg+xml" })] } });
  await screen.findByText("仅支持 JPG、PNG、WebP、HEIC、HEIF、AVIF、GIF 或 BMP 格式的照片。");

  // Reject >50 MB
  const huge = makeHeicFile("huge.heic");
  Object.defineProperty(huge, "size", { value: 50 * 1024 * 1024 + 1 });
  fireEvent.change(input, { target: { files: [huge] } });
  await screen.findByText("照片超过 50 MB 上限，请压缩或换一张后重试。");

  // Accept HEIC even when browser reports empty MIME type
  const before = t.backend.state.files.length;
  fireEvent.change(input, { target: { files: [makeHeicFile("phone.heic", "")] } });
  await screen.findByAltText("照片 1");
  assert.equal(t.backend.state.files.length, before + 1);
  assert.equal(t.backend.state.files.at(-1)?.mime, "image/heic");
});

test("unrenderable HEIC photo degrades gracefully in gallery thumbnail and lightbox with download link", async () => {
  renderApp("13d", {
    setup: (b) => {
      const e = b.state.entries.find((x) => x.id === E.fri)!;
      e.photos = [{ id: "f-heic-1", mime: "image/heic", sizeBytes: 123456 }];
    },
  });

  const thumbImg = (await screen.findByAltText("照片 1")) as HTMLImageElement;
  fireEvent.error(thumbImg);

  // Thumbnail swaps broken <img> to HEIC badge fallback
  await screen.findByText("HEIC");
  const cardBtn = thumbImg.closest("button") ?? (document.querySelector(".photo-card") as HTMLButtonElement);
  assert.ok(cardBtn);
  fireEvent.click(cardBtn);

  // Lightbox opens and also degrades gracefully when <img> cannot decode HEIC
  const dialog = await screen.findByRole("dialog");
  const lbImg = dialog.querySelector(".lightbox-stage img") as HTMLImageElement;
  assert.ok(lbImg);
  fireEvent.error(lbImg);

  await screen.findByText(/当前浏览器无法直接预览此图片格式/);
  const dl = dialog.querySelector("a.lightbox-fallback-link") as HTMLAnchorElement;
  assert.ok(dl);
  assert.equal(dl.getAttribute("href"), "/api/files/f-heic-1");
  assert.equal(dl.hasAttribute("download"), true);
});

test("failed photo upload renders format badge fallback and surfaces HTTP status / 413 reason", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  const input = document.querySelector("#clock-photo-input") as HTMLInputElement;

  // Proxy/gateway 413 maps to size-limit copy
  t.backend.failNext("POST /api/files", { status: 413, code: "http_error" });
  fireEvent.change(input, { target: { files: [makeHeicFile("big.heic", "")] } });
  await screen.findByText("照片超过 50 MB 上限，请压缩或换一张后重试。");
  // Failed tile renders format badge fallback instead of blank black box
  const badge = document.querySelector(".photo-tile-err .photo-fallback-badge");
  assert.equal(badge?.textContent, "HEIC");

  // Retry with HTTP 502 surfaces HTTP status code
  t.backend.failNext("POST /api/files", { status: 502, code: "http_error" });
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await screen.findByText("照片上传失败，可重试或移除后先提交打卡。 (HTTP 502)");
});

test("photo uploader tolerates backend returning mimeType alias without throwing", async () => {
  const t = renderApp("10a");
  await screen.findByRole("button", { name: "上班打卡" });
  const origFetch = t.backend.fetch.bind(t.backend);
  t.backend.fetch = async (url, init) => {
    const res = await origFetch(url, init);
    if (String(url).endsWith("/api/files") && init?.method === "POST" && res.status === 201) {
      const json = (await res.json()) as { id: string; mime: string; sizeBytes: number };
      return new Response(JSON.stringify({ id: json.id, mimeType: json.mime, sizeBytes: json.sizeBytes }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }
    return res;
  };
  const input = document.querySelector("#clock-photo-input") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [makeHeicFile("ios.heic", "")] } });
  await screen.findByAltText("照片 1");
});
