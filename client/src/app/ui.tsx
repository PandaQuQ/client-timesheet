import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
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

export function Tag({ tone = "", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={tone ? "tag " + tone : "tag"}>{children}</span>;
}

export function Back({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="back" href={href}>
      <Icon name="back" size={16} />
      {children}
    </a>
  );
}

function Svg({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
export const Arrow = () => (
  <Svg>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Svg>
);
export const SplitIcon = () => (
  <Svg size={14}>
    <path d="M12 4v7M12 11l-6 4v5M12 11l6 4v5" />
  </Svg>
);
export const UndoIcon = () => (
  <Svg>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a6 6 0 010 12h-3" />
  </Svg>
);
export const PlusIcon = () => (
  <Svg>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const FileIcon = () => (
  <Svg size={22}>
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4" />
  </Svg>
);

/** Before / after pair (改前删除线, 改后 teal 边). */
export function Diff({ beforeLabel, before, afterLabel, after }: { beforeLabel: string; before: string; afterLabel: string; after: string }) {
  return (
    <div className="diff">
      <div className="col before">
        <span className="k">{beforeLabel}</span>
        <span className="v">{before}</span>
      </div>
      <div className="ar">
        <Arrow />
      </div>
      <div className="col after">
        <span className="k">{afterLabel}</span>
        <span className="v">{after}</span>
      </div>
    </div>
  );
}

/** A page that could not load: the generic sentence (or not-found) plus 重试. */
export function LoadError({ text, onRetry }: { text: string; onRetry(): void }) {
  return (
    <Notice tone="bad">
      <b>{text}</b>
      <button type="button" className="link" onClick={onRetry}>
        {APP_COPY.retry}
      </button>
    </Notice>
  );
}

/** Quiet, layout-matched static skeleton (no shimmer). Waits 200ms before appearing so fast loads do not flash. */
export function Loading({ variant = "list", delayMs = 200 }: { variant?: "clock" | "list" | "detail"; delayMs?: number }) {
  const [shown, setShown] = useState(delayMs === 0);
  useEffect(() => {
    if (delayMs === 0) return;
    const t = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(t);
  }, [delayMs]);

  return (
    <div className="sk-wrap" role="status" aria-busy="true">
      <span className="sr-only">{APP_COPY.loading}</span>
      {shown &&
        (variant === "clock" ? (
          <div className="cols wide-l" aria-hidden="true">
            <div className="stack">
              <div className="sk sk-hero" />
              <div className="sk-sec">
                <span className="sk sk-line w-35" />
                <span className="sk sk-bar" />
              </div>
            </div>
            <div className="stack">
              <div className="sk-sec">
                <span className="sk sk-line w-35" />
                <span className="sk sk-week" />
              </div>
            </div>
          </div>
        ) : variant === "detail" ? (
          <div className="sk-sec" aria-hidden="true">
            <span className="sk sk-line w-60" />
            <span className="sk sk-line w-85" />
            <span className="sk sk-line w-45" />
          </div>
        ) : (
          <div className="sk-list" aria-hidden="true">
            <div className="sk-row">
              <span className="sk sk-line w-55" />
              <span className="sk sk-line w-35" />
            </div>
            <div className="sk-row">
              <span className="sk sk-line w-70" />
              <span className="sk sk-line w-45" />
            </div>
            <div className="sk-row">
              <span className="sk sk-line w-50" />
              <span className="sk sk-line w-30" />
            </div>
          </div>
        ))}
    </div>
  );
}

/**
 * Bottom sheet on phones (slides up + drag-down handle to dismiss), centred dialog on desktop (opacity + scale).
 * Locks background scroll while open, closes on Escape / scrim click / >96px drag down, and restores focus on close.
 */
export function Sheet({ label, onClose, children, dialogClassName }: { label: string; onClose(): void; children: ReactNode; dialogClassName?: string }) {
  const [open, setOpen] = useState(false);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef({ active: false, startY: 0, dy: 0 });

  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = window.requestAnimationFrame(() => setOpen(true));
    document.body.classList.add("sheet-open");
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.classList.remove("sheet-open");
      if (prev && document.contains(prev)) prev.focus();
    };
  }, []);

  // Exit animation when the sheet leaves the tree. Parents unmount <Sheet> directly (and existing tests expect the
  // dialog to be gone and onClose to fire synchronously), so the leaving layer is cloned into a non-interactive,
  // aria-hidden ghost that plays the exit transition and removes itself afterwards. React.StrictMode's dry-run
  // unmount happens before the enter frame, while the layer is not yet .open, so it never leaves a ghost.
  useLayoutEffect(() => {
    const layer = layerRef.current;
    return () => {
      if (!layer || !layer.isConnected || !layer.classList.contains("open")) return;
      if (prefersReducedMotion() || typeof window.matchMedia !== "function") return;
      const ghost = layer.cloneNode(true) as HTMLElement;
      const mobile = window.matchMedia("(max-width: 719px)").matches;
      // keep .open on the clone until it is in the document and styled, so the exit transition starts from the open state
      ghost.classList.add("sheet-ghost");
      ghost.setAttribute("aria-hidden", "true");
      ghost.setAttribute("inert", "");
      ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      ghost.querySelectorAll("[role]").forEach((el) => el.removeAttribute("role"));
      const dlg = ghost.querySelector<HTMLElement>(".dialog");
      const src = layer.querySelector<HTMLElement>(".dialog");
      if (dlg && src) {
        // continue from a drag-down position instead of jumping back up
        if (src.style.transform) dlg.style.transform = src.style.transform;
        dlg.style.transition = "";
      }
      document.body.appendChild(ghost);
      void ghost.offsetWidth;
      ghost.classList.remove("open");
      ghost.classList.add("closing");
      window.setTimeout(() => ghost.remove(), mobile ? 240 : 200);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { active: true, startY: e.clientY, dy: 0 };
    if (typeof e.currentTarget.setPointerCapture === "function") {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointer events in tests may not have an active pointerId
      }
    }
    if (dialogRef.current) dialogRef.current.style.transition = "none";
  };

  const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current.active) return;
    const dy = Math.max(0, e.clientY - drag.current.startY);
    drag.current.dy = dy;
    const dlg = dialogRef.current;
    if (dlg) {
      dlg.style.transform = `translateY(${dy}px)`;
      if (scrimRef.current) {
        const h = dlg.offsetHeight || 320;
        scrimRef.current.style.opacity = String(Math.max(0, 1 - dy / h));
      }
    }
  };

  const onGrabEnd = () => {
    if (!drag.current.active) return;
    drag.current.active = false;
    const dy = drag.current.dy;
    const dlg = dialogRef.current;
    if (dlg) dlg.style.transition = "";
    if (scrimRef.current) scrimRef.current.style.opacity = "";
    if (dy > 96) {
      if (dlg) dlg.style.transform = "translateY(100%)";
      onClose();
    } else if (dlg) {
      dlg.style.transform = "";
    }
  };

  // Render into <body>: the route entrance animation (uksev-route-in, fill both) leaves a transform on <main>,
  // which would make it the containing block for the fixed layer, so the sheet would follow page scroll and be clipped.
  return createPortal(
    <div ref={layerRef} className={open ? "layer open" : "layer"}>
      <div ref={scrimRef} className="scrim" onClick={onClose} />
      <div ref={dialogRef} className={dialogClassName ? "dialog " + dialogClassName : "dialog"} role="dialog" aria-modal="true" aria-label={label}>
        <div
          className="grab"
          data-testid="sheet-grab"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabEnd}
          onPointerCancel={onGrabEnd}
        />
        {children}
      </div>
    </div>,
    document.body,
  );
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
