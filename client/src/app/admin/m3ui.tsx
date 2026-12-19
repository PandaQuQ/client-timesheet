import { useSlidingIndicator } from "../../components/useSlidingIndicator";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Notice, Sheet, Tag } from "../ui";
import { M3_COPY } from "./m3copy";

function SheetTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="sheet-title">
      <h2>{title}</h2>
      {sub && <code className="iana">{sub}</code>}
    </div>
  );
}

/** Lines of a confirmation body (20e, 29c). */
export function Lines({ lines }: { lines: readonly string[] }) {
  return (
    <div className="sbody">
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
    </div>
  );
}

/** 20e / 29c: 「取消」 plus one action. Danger colour only for 停用, 强制下线 and 重置两步验证 (SPEC §12.3). */
export function ConfirmSheet({
  title,
  sub,
  children,
  action,
  danger,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  /** Small grey line under the title (29c: the IANA name). */
  sub?: string;
  children?: ReactNode;
  action: string;
  danger?: boolean;
  busy?: boolean;
  error?: ReactNode;
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <Sheet label={title} onClose={onClose}>
      <SheetTitle title={title} sub={sub} />
      {children}
      {error}
      <div className="actions end">
        <button type="button" className="btn ghost" onClick={onClose}>
          {M3_COPY.cancel}
        </button>
        <button type="button" className={danger ? "btn danger" : "btn"} disabled={busy} onClick={onConfirm}>
          {action}
        </button>
      </div>
    </Sheet>
  );
}

/** A sheet with a title and free content (20c and 21b once the code exists). */
export function PanelSheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <Sheet label={title} onClose={onClose}>
      <SheetTitle title={title} />
      {children}
    </Sheet>
  );
}

/** 20c / 21b: 「只显示这一次」 notice, then the code box. */
export function OnceCode({ body, kind, code, until }: { body: string; kind: string; code: string; until: string }) {
  return (
    <>
      <Notice icon="info">
        <b>{M3_COPY.onlyOnce}</b>
        <span>{body}</span>
      </Notice>
      <div className="codebox">
        <span className="small muted">{kind}</span>
        <span className="codeval big-code">{code}</span>
        <span className="cd">{until}</span>
      </div>
    </>
  );
}

/** Copy button; after copying it shows a tick (no extra wording). */
export function CopyButton({ label, text, copy, primary }: { label: string; text: string; copy(t: string): Promise<void>; primary?: boolean }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return (
    <span className="copywrap">
      <button
        type="button"
        className={(primary ? "btn" : "btn ghost") + (state === "done" ? " is-copied" : "")}
        onClick={() => {
          void copy(text).then(
            () => {
              setState("done");
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => setState("idle"), 1500);
            },
            () => setState("failed"),
          );
        }}
      >
        {state === "done" && <Svg d="M5 12.5l4.5 4.5L19 7.5" />}
        {state === "done" ? M3_COPY.copied : label}
      </button>
      {/* Screen readers hear 「已复制」 from this hidden live region; the button itself stays a normal button. */}
      <span className="sr-only" role="status">
        {state === "done" ? M3_COPY.copied : ""}
      </span>
      {state === "failed" && (
        <span className="small muted copyfail" role="status">
          {M3_COPY.copyFailed}
        </span>
      )}
    </span>
  );
}

export function Svg({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
export const ChevR = () => <Svg d="M10 7l5 5-5 5" size={18} />;
export const ChevD = () => <Svg d="M7 10l5 5 5-5" size={18} />;
export const Check = () => <Svg d="M5 12.5l4.5 4.5L19 7.5" size={18} />;
export const SearchIcon = () => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6" />
    <path d="M20 20l-4.5-4.5" />
  </svg>
);

/** Time zone: city and offset as two separate elements (no separator), IANA name below in small grey (29a, 29f). */
export function TzLines({ city, offset, iana, isDefault }: { city: string; offset: string; iana: string; isDefault?: boolean }) {
  return (
    <>
      <span className="l1">
        <b>{city}</b>
        <span className="off">{offset}</span>
        {isDefault && <Tag tone="mute">{M3_COPY.defaultTag}</Tag>}
      </span>
      <code className="iana">{iana}</code>
    </>
  );
}

/** A labelled group of underline filter tabs with a sliding 3px active indicator. */
export function Chips<T extends string | number>({ label, value, options, onChange }: { label: string; value: NoInfer<T>; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useSlidingIndicator(ref, value);
  return (
    <div ref={ref} className="chips utabs" role="group" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={String(k)} type="button" className={value === k ? "chip on" : "chip"} aria-pressed={value === k} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
      <span className="ind" aria-hidden="true" />
    </div>
  );
}

/** Segmented single choice (21a role and expiry, 20c expiry). */
export function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: NoInfer<T>; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={String(k)} type="button" role="radio" aria-checked={value === k} className={value === k ? "on" : undefined} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}
