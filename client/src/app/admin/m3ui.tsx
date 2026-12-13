import { useState, type ReactNode } from "react";
import { Sheet, Tag } from "../ui";
import { M3_COPY } from "./m3copy";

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
      <div className="sheet-form confirm">
        <div className="sheet-head">
          <h2>{title}</h2>
          {sub && <p className="iana">{sub}</p>}
        </div>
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
      </div>
    </Sheet>
  );
}

/** 20c / 21b: the plaintext code, shown once, with copy buttons that tick after copying (no extra wording). */
export function OnceCode({ code }: { code: string }) {
  return (
    <div className="once-code">
      <Tag tone="warn">{M3_COPY.onlyOnce}</Tag>
      <code className="code">{code}</code>
    </div>
  );
}

export function CopyButton({ label, text, copy, primary }: { label: string; text: string; copy(t: string): Promise<void>; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={(primary ? "btn" : "btn ghost") + (done ? " copied" : "")}
      onClick={() => {
        void copy(text).then(
          () => setDone(true),
          () => setDone(false),
        );
      }}
    >
      {done && <Tick />}
      {label}
    </button>
  );
}

function Tick() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Option row for a time zone (29a, 29f): city and offset as two separate elements, IANA name below in small grey. */
export function TzLabel({ city, offset, iana, isDefault }: { city: string; offset: string; iana: string; isDefault?: boolean }) {
  return (
    <span className="tz-opt">
      <span className="tz-l1">
        <span className="tz-city">{city}</span>
        <span className="tz-off">{offset}</span>
        {isDefault && <Tag tone="mute">{M3_COPY.defaultTag}</Tag>}
      </span>
      <span className="iana">{iana}</span>
    </span>
  );
}

/** A labelled group of chips (filters, expiry choices). */
export function Chips<T extends string | number>({ label, value, options, onChange }: { label: string; value: NoInfer<T>; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={String(k)} type="button" className={value === k ? "chip on" : "chip"} aria-pressed={value === k} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A sheet with a title and free content (20c and 21b once the code exists). */
export function PanelSheet({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  return (
    <Sheet label={title} onClose={onClose}>
      <div className="sheet-form confirm">
        <div className="sheet-head">
          <h2>{title}</h2>
        </div>
        {children}
      </div>
    </Sheet>
  );
}
