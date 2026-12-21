import { h, onCleanup, signal } from "signal-dom";
import { useLocale, type ResolvedLocale } from "../locale";

const LB_COPY: Record<
  ResolvedLocale,
  { dialog: string; close: string; prev: string; next: string; openOriginal: string; previewUnavailable: string }
> = {
  "zh-CN": {
    dialog: "查看大图",
    close: "关闭",
    prev: "上一张",
    next: "下一张",
    openOriginal: "打开原图",
    previewUnavailable: "当前浏览器无法直接预览此图片格式（如 HEIC），请点击下方按钮打开或下载原图。",
  },
  "zh-HK": {
    dialog: "檢視大圖",
    close: "關閉",
    prev: "上一張",
    next: "下一張",
    openOriginal: "開啟原圖",
    previewUnavailable: "目前瀏覽器無法直接預覽此圖片格式（如 HEIC），請點擊下方按鈕開啟或下載原圖。",
  },
  "en-GB": {
    dialog: "View photo",
    close: "Close",
    prev: "Previous",
    next: "Next",
    openOriginal: "Open original",
    previewUnavailable: "This browser cannot preview this image format directly (such as HEIC). Open or download the original file below.",
  },
  hi: {
    dialog: "बड़ी तस्वीर देखें",
    close: "बंद करें",
    prev: "पिछली",
    next: "अगली",
    openOriginal: "मूल फ़ोटो खोलें",
    previewUnavailable: "यह ब्राउज़र इस इमेज फ़ॉर्मैट (जैसे HEIC) का सीधा प्रीव्यू नहीं दिखा सकता। नीचे से मूल फ़ाइल खोलें या डाउनलोड करें।",
  },
  ur: {
    dialog: "تصویر دیکھیں",
    close: "بند کریں",
    prev: "پچھلی",
    next: "اگلی",
    openOriginal: "اصل تصویر کھولیں",
    previewUnavailable: "یہ براؤزر اس تصویر کی فارمیٹ (جیسے HEIC) براہِ راست نہیں دکھا سکتا۔ نیچے سے اصل فائل کھولیں یا ڈاؤن لوڈ کریں۔",
  },
};

export interface LightboxItem {
  id: string;
  src: string;
  label: string;
  mime?: string;
}

export function photoFormatBadge(mime?: string, fileName?: string): string {
  const m = (mime ?? "").toLowerCase();
  if (m === "image/heic") return "HEIC";
  if (m === "image/heif") return "HEIF";
  if (m === "image/avif") return "AVIF";
  if (m === "image/webp") return "WebP";
  if (m === "image/png") return "PNG";
  if (m === "image/jpeg") return "JPG";
  if (m === "image/gif") return "GIF";
  if (m === "image/bmp") return "BMP";
  const ext = fileName?.split(".").pop()?.toUpperCase();
  if (ext && ["HEIC", "HEIF", "AVIF", "WEBP", "PNG", "JPG", "JPEG", "GIF", "BMP"].includes(ext)) {
    return ext === "JPEG" ? "JPG" : ext;
  }
  return "IMG";
}

/**
 * Fullscreen dark-scrim photo preview for record detail and public /s/<token> share page (v1.12).
 * Supports Escape to close, ArrowLeft/ArrowRight to switch when multiple photos exist, and click-scrim close.
 */
export function PhotoLightbox({
  items,
  initialIndex,
  onClose,
}: {
  items: readonly LightboxItem[];
  initialIndex: number;
  onClose(): void;
}) {
  const total = items.length;
  if (total === 0) return null;
  const index = signal(Math.min(Math.max(0, initialIndex), Math.max(0, total - 1)));
  const failed = signal(false);

  const step = (delta: number) => {
    failed.set(false);
    index.update((i) => (i + delta + total) % total);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowLeft" && total > 1) {
      e.preventDefault();
      step(-1);
    } else if (e.key === "ArrowRight" && total > 1) {
      e.preventDefault();
      step(1);
    }
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));

  const current = () => items[index()];

  return h(
    "div",
    {
      class: "lightbox",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": () => LB_COPY[useLocale()].dialog,
    },
    h("div", { class: "lightbox-scrim", onClick: onClose, "aria-hidden": "true" }),
    h(
      "div",
      { class: "lightbox-box" },
      h(
        "div",
        { class: "lightbox-bar" },
        h("span", { class: "lightbox-cap" }, () => {
          const item = current();
          return item.label + (total > 1 ? ` (${index() + 1} / ${total})` : "");
        }),
        h(
          "div",
          { class: "lightbox-actions" },
          h(
            "a",
            {
              class: "btn ghost sm lightbox-open",
              href: () => current().src,
              target: "_blank",
              rel: "noopener noreferrer",
              download: "",
            },
            () => LB_COPY[useLocale()].openOriginal,
          ),
          h("button", { type: "button", class: "btn ghost sm lightbox-close", onClick: onClose }, () => LB_COPY[useLocale()].close),
        ),
      ),
      h("div", { class: "lightbox-stage" }, () => {
        const item = current();
        const copy = LB_COPY[useLocale()];
        if (failed()) {
          return h(
            "div",
            { class: "lightbox-fallback" },
            h("span", { class: "photo-fallback-badge" }, photoFormatBadge(item.mime)),
            h("p", { class: "lightbox-fallback-msg" }, copy.previewUnavailable),
            h(
              "a",
              {
                class: "btn lightbox-fallback-link",
                href: item.src,
                target: "_blank",
                rel: "noopener noreferrer",
                download: "",
              },
              copy.openOriginal,
            ),
          );
        }
        return h("img", {
          src: item.src,
          alt: item.label,
          onError: () => failed.set(true),
        });
      }),
      total > 1
        ? h(
            "div",
            { class: "lightbox-nav" },
            h("button", { type: "button", class: "btn ghost sm", onClick: () => step(-1) }, () => LB_COPY[useLocale()].prev),
            h("button", { type: "button", class: "btn ghost sm", onClick: () => step(1) }, () => LB_COPY[useLocale()].next),
          )
        : null,
    ),
  );
}
