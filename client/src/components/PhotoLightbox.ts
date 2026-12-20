import { h, onCleanup, signal } from "signal-dom";
import { useLocale, type ResolvedLocale } from "../locale";

const LB_COPY: Record<ResolvedLocale, { dialog: string; close: string; prev: string; next: string }> = {
  "zh-CN": { dialog: "查看大图", close: "关闭", prev: "上一张", next: "下一张" },
  "zh-HK": { dialog: "檢視大圖", close: "關閉", prev: "上一張", next: "下一張" },
  "en-GB": { dialog: "View photo", close: "Close", prev: "Previous", next: "Next" },
  hi: { dialog: "बड़ी तस्वीर देखें", close: "बंद करें", prev: "पिछली", next: "अगली" },
  ur: { dialog: "تصویر دیکھیں", close: "بند کریں", prev: "پچھلی", next: "اگلی" },
};

export interface LightboxItem {
  id: string;
  src: string;
  label: string;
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

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowLeft" && total > 1) {
      e.preventDefault();
      index.update((i) => (i - 1 + total) % total);
    } else if (e.key === "ArrowRight" && total > 1) {
      e.preventDefault();
      index.update((i) => (i + 1) % total);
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
        h("button", { type: "button", class: "btn ghost sm lightbox-close", onClick: onClose }, () => LB_COPY[useLocale()].close),
      ),
      h(
        "div",
        { class: "lightbox-stage" },
        h("img", { src: () => current().src, alt: () => current().label }),
      ),
      total > 1
        ? h(
            "div",
            { class: "lightbox-nav" },
            h(
              "button",
              { type: "button", class: "btn ghost sm", onClick: () => index.update((i) => (i - 1 + total) % total) },
              () => LB_COPY[useLocale()].prev,
            ),
            h(
              "button",
              { type: "button", class: "btn ghost sm", onClick: () => index.update((i) => (i + 1) % total) },
              () => LB_COPY[useLocale()].next,
            ),
          )
        : null,
    ),
  );
}
