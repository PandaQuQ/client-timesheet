import { useEffect, type ReactNode } from "react";
import type { LatestChangeRequest } from "@shared/contract";
import { Icon } from "../components/Icon";
import { Notice } from "../auth/ui";
import { APP_COPY } from "./copy";

export { Notice, FieldMessage } from "../auth/ui";

export type Tone = "" | "warn" | "ok" | "bad" | "mute";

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

/** Before / after pair (改前删除线, 改后绿底). */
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

export function Loading() {
  return (
    <p className="lede loading" aria-busy="true">
      {APP_COPY.loading}
    </p>
  );
}

/** Bottom sheet on phones, centred dialog on desktop. Escape and the scrim close it. */
export function Sheet({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    document.body.classList.add("sheet-open");
    return () => document.body.classList.remove("sheet-open");
  }, []);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="dialog" role="dialog" aria-modal="true" aria-label={label}>
        <div className="grab" />
        {children}
      </div>
    </>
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
