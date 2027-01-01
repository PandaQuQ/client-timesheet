import { v282Copy } from "./payRatesCopy";
import { useSlidingIndicator } from "../components/useSlidingIndicator";
import { Portal, Show, h, onCleanup, signal, type Child } from "signal-dom";
import type { LatestChangeRequest } from "@shared/contract";
import { Icon } from "../components/Icon";
import { Notice } from "../auth/ui";
import { APP_COPY } from "./copy";
import { prefersReducedMotion } from "./motion";

export { Notice, FieldMessage } from "../auth/ui";

export type Tone = "" | "warn" | "ok" | "bad" | "mute" | "deleted";

/** 12a / 24a record tag, driven ONLY by latestChangeRequest (wireframe SPEC 9.2). Open entries get no tag. */
export function entryTag(lcr: LatestChangeRequest | null): { text: string; tone: Tone } {
  switch (lcr?.status) {
    case "pending":
      return { text: APP_COPY.crPendingTag, tone: "warn" };
    case "approved":
      return { text: APP_COPY.approvedTag, tone: "ok" };
    case "rejected":
      return { text: APP_COPY.rejectedTag, tone: "bad" };
    default:
      return { text: APP_COPY.submitted, tone: "" };
  }
}

export function Tag({ tone = "", children }: { tone?: Tone; children: Child }) {
  return h("span", { class: tone ? "tag " + tone : "tag" }, children);
}

export function Back({ href, children }: { href: string; children: Child }) {
  return h("a", { class: "back", href }, Icon({ name: "back", size: 16 }), children);
}

function Svg({ size = 16, children }: { size?: number; children: Child }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    children,
  );
}
export const Arrow = () => Svg({ children: h("path", { d: "M5 12h14M13 6l6 6-6 6" }) });
export const SplitIcon = () => Svg({ size: 14, children: h("path", { d: "M12 4v7M12 11l-6 4v5M12 11l6 4v5" }) });
export const UndoIcon = () =>
  Svg({ children: [h("path", { d: "M9 14L4 9l5-5" }), h("path", { d: "M4 9h10a6 6 0 010 12h-3" })] });
export const PlusIcon = () => Svg({ children: h("path", { d: "M12 5v14M5 12h14" }) });
export const FileIcon = () =>
  Svg({ size: 22, children: [h("path", { d: "M6 3h8l4 4v14H6z" }), h("path", { d: "M14 3v4h4" })] });

/** Before / after pair (改前删除线, 改后 teal 边). */
export function Diff({
  beforeLabel,
  before,
  afterLabel,
  after,
  correction,
}: {
  beforeLabel: string;
  before: string;
  afterLabel: string;
  after: string;
  correction?: { changed: boolean; typeBefore?: string; typeAfter?: string };
}) {
  const valueClass = correction ? (correction.changed ? "v is-changed" : "v is-unchanged") : "v";
  return h(
    "div",
    { class: correction ? "diff entry-change-diff" : "diff" },
    h("div", { class: "col before" }, h("span", { class: "k" }, beforeLabel), h("span", { class: valueClass }, before)),
    h("div", { class: "ar" }, Arrow()),
    h("div", { class: "col after" }, h("span", { class: "k" }, afterLabel), h("span", { class: valueClass }, after)),
    correction?.typeBefore && correction.typeAfter
      ? h(
          "div",
          { class: "entry-change-type" },
          h("span", { class: "is-unchanged" }, correction.typeBefore),
          h("span", { class: "type-arrow" }, " → "),
          h("span", { class: "is-changed" }, correction.typeAfter),
        )
      : null,
  );
}

/** A page that could not load: the generic sentence (or not-found) plus 重试. */
export function LoadError({ text, onRetry }: { text: Child; onRetry(): void }) {
  return Notice({
    tone: "bad",
    children: [h("b", text), h("button", { type: "button", class: "link", onClick: onRetry }, () => APP_COPY.retry)],
  });
}

/** Quiet, layout-matched static skeleton (no shimmer). Waits 200ms before appearing so fast loads do not flash. */
export function Loading({ variant = "list", delayMs = 200 }: { variant?: "clock" | "list" | "detail"; delayMs?: number } = {}) {
  const shown = signal(delayMs === 0);
  if (delayMs > 0) {
    const t = window.setTimeout(() => shown.set(true), delayMs);
    onCleanup(() => window.clearTimeout(t));
  }

  return h(
    "div",
    { class: "sk-wrap", role: "status", "aria-busy": "true" },
    h("span", { class: "sr-only" }, () => APP_COPY.loading),
    Show({
      when: () => shown(),
      children: () =>
        variant === "clock"
          ? h(
              "div",
              { class: "cols wide-l", "aria-hidden": "true" },
              h(
                "div",
                { class: "stack" },
                h("div", { class: "sk sk-hero" }),
                h("div", { class: "sk-sec" }, h("span", { class: "sk sk-line w-35" }), h("span", { class: "sk sk-bar" })),
              ),
              h(
                "div",
                { class: "stack" },
                h("div", { class: "sk-sec" }, h("span", { class: "sk sk-line w-35" }), h("span", { class: "sk sk-week" })),
              ),
            )
          : variant === "detail"
            ? h(
                "div",
                { class: "sk-sec", "aria-hidden": "true" },
                h("span", { class: "sk sk-line w-60" }),
                h("span", { class: "sk sk-line w-85" }),
                h("span", { class: "sk sk-line w-45" }),
              )
            : h(
                "div",
                { class: "sk-list", "aria-hidden": "true" },
                h("div", { class: "sk-row" }, h("span", { class: "sk sk-line w-55" }), h("span", { class: "sk sk-line w-35" })),
                h("div", { class: "sk-row" }, h("span", { class: "sk sk-line w-70" }), h("span", { class: "sk sk-line w-45" })),
                h("div", { class: "sk-row" }, h("span", { class: "sk sk-line w-50" }), h("span", { class: "sk sk-line w-30" })),
              ),
    }),
  );
}

/**
 * Bottom sheet on phones (slides up + drag-down handle to dismiss), centred dialog on desktop (opacity + scale).
 * Locks background scroll while open, closes on Escape / scrim click / >96px drag down, and restores focus on close.
 */
export function Sheet({
  label,
  onClose,
  children,
  dialogClassName,
}: {
  label: string | (() => string);
  onClose(): void;
  children: Child;
  dialogClassName?: string;
}) {
  const open = signal(false);
  let layerEl: HTMLDivElement | null = null;
  let dialogEl: HTMLDivElement | null = null;
  let scrimEl: HTMLDivElement | null = null;
  const drag = { active: false, startY: 0, dy: 0 };

  const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const raf = window.requestAnimationFrame(() => open.set(true));
  document.body.classList.add("sheet-open");

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") onClose();
  };
  window.addEventListener("keydown", onKey);

  onCleanup(() => {
    window.cancelAnimationFrame(raf);
    window.removeEventListener("keydown", onKey);

    document.body.classList.remove("sheet-open");
    if (prev && document.contains(prev)) prev.focus();
  });

  const onGrabDown = (e: PointerEvent) => {
    drag.active = true;
    drag.startY = e.clientY;
    drag.dy = 0;
    const target = e.currentTarget as HTMLElement | null;
    if (target && typeof target.setPointerCapture === "function") {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointer events in tests may not have an active pointerId
      }
    }
    if (dialogEl) dialogEl.style.transition = "none";
  };

  const onGrabMove = (e: PointerEvent) => {
    if (!drag.active) return;
    const dy = Math.max(0, e.clientY - drag.startY);
    drag.dy = dy;
    if (dialogEl) {
      dialogEl.style.transform = `translateY(${dy}px)`;
      if (scrimEl) {
        const height = dialogEl.offsetHeight || 320;
        scrimEl.style.opacity = String(Math.max(0, 1 - dy / height));
      }
    }
  };

  const onGrabEnd = () => {
    if (!drag.active) return;
    drag.active = false;
    const dy = drag.dy;
    if (dialogEl) dialogEl.style.transition = "";
    if (scrimEl) scrimEl.style.opacity = "";
    if (dy > 96) {
      if (dialogEl) dialogEl.style.transform = "translateY(100%)";
      onClose();
    } else if (dialogEl) {
      dialogEl.style.transform = "";
    }
  };

  return Portal({
    target: document.body,
    children: () => {
      onCleanup(() => {
        const layer = layerEl;
        if (layer && layer.classList.contains("open") && !prefersReducedMotion() && typeof window.matchMedia === "function") {
          const ghost = layer.cloneNode(true) as HTMLElement;
          const mobile = window.matchMedia("(max-width: 719px)").matches;
          ghost.classList.add("sheet-ghost");
          ghost.setAttribute("aria-hidden", "true");
          ghost.setAttribute("inert", "");
          ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
          ghost.querySelectorAll("[role]").forEach((el) => el.removeAttribute("role"));
          const dlg = ghost.querySelector<HTMLElement>(".dialog");
          const src = layer.querySelector<HTMLElement>(".dialog");
          if (dlg && src) {
            if (src.style.transform) dlg.style.transform = src.style.transform;
            dlg.style.transition = "";
          }
          document.body.appendChild(ghost);
          void ghost.offsetWidth;
          ghost.classList.remove("open");
          ghost.classList.add("closing");
          window.setTimeout(() => ghost.remove(), mobile ? 240 : 200);
        }
      });
      return h(
        "div",
        {
          ref: (el) => { layerEl = el as HTMLDivElement; },
          class: () => (open() ? "layer open" : "layer"),
        },
        h("div", {
          ref: (el) => { scrimEl = el as HTMLDivElement; },
          class: "scrim",
          onClick: onClose,
        }),
        h(
          "div",
          {
            ref: (el) => { dialogEl = el as HTMLDivElement; },
            class: dialogClassName ? "dialog " + dialogClassName : "dialog",
            role: "dialog",
            "aria-modal": "true",
            "aria-label": label,
          },
          h("div", {
            class: "grab",
            "data-testid": "sheet-grab",
            onPointerDown: onGrabDown,
            onPointerMove: onGrabMove,
            onPointerUp: onGrabEnd,
            onPointerCancel: onGrabEnd,
          }),
          children,
        ),
      );
    },
  });
}

/** "£8.40". GBP is written with the symbol; other currencies through Intl. */
export function money(minor: number, currency: string): string {
  if (currency === "GBP") return "£" + (minor / 100).toFixed(2);
  try {
    return new Intl.NumberFormat("zh-CN", { style: "currency", currency }).format(minor / 100);
  } catch {
    return currency + " " + (minor / 100).toFixed(2);
  }
}

/** Localized work-type label (v2.3): Regular / Overtime. */
export function workTypeLabel(isOvertime?: boolean): string {
  return isOvertime ? APP_COPY.workTypeOvertime : APP_COPY.workTypeRegular;
}

/** v2.3 two-segment Regular / Overtime toggle reusing .seg (with #133 sliding pill marker). */
export function WorkTypeSeg({
  value,
  onChange,
  disabled,
}: {
  value: () => boolean;
  onChange(isOvertime: boolean): void;
  disabled?: () => boolean;
}) {
  let refEl: HTMLElement | null = null;
  useSlidingIndicator(() => refEl, () => (value() ? 1 : 0));
  return h(
    "div",
    {
      ref: (el) => { refEl = el as HTMLElement; },
      class: "seg",
      role: "radiogroup",
      "aria-label": () => APP_COPY.workType,
    },
    h(
      "button",
      {
        type: "button",
        role: "radio",
        "aria-checked": () => String(!value()),
        class: () => (!value() ? "on" : ""),
        disabled,
        onClick: () => onChange(false),
      },
      () => APP_COPY.workTypeRegular,
    ),
    h(
      "button",
      {
        type: "button",
        role: "radio",
        "aria-checked": () => String(value()),
        class: () => (value() ? "on" : ""),
        disabled,
        onClick: () => onChange(true),
      },
      () => APP_COPY.workTypeOvertime,
    ),
  );
}

/**
 * v2.8.2 settled badge (aligned with Worklog): fine-border capsule matching 已通过,
 * optionally accompanied by a clickable settlement batch link on detail pages.
 */
export function SettledTag({
  settled,
  settlementId,
  withLink = false,
}: {
  settled?: boolean | null;
  settlementId?: string | null;
  withLink?: boolean;
}) {
  if (!settled) return null;
  const tag = Tag({ tone: "ok", children: () => v282Copy().settledTag });
  if (withLink && settlementId) {
    return h(
      "span",
      { class: "tag-row", "data-settled": "true" },
      tag,
      h(
        "a",
        {
          class: "settled-link",
          dir: "ltr",
          href: "#/settlements/" + encodeURIComponent(settlementId),
        },
        "#" + settlementId.slice(0, 8),
      ),
    );
  }
  return tag;
}
