import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon } from "../components/Icon";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { useLocalLocale, useLocale } from "../locale";
import { stepOfThree, useAuthCopy } from "./copy";

/** Header with the brand only (no navigation). When split is set (login), desktop renders the UKSEV 5/7 poster split. */
export function AuthShell({ split, children }: { split?: boolean; children: ReactNode }) {
  const [locale, chooseLocale] = useLocalLocale();
  const c = useAuthCopy();
  return (
    <>
      <header className="top">
        <div className="brand">
          {c.brand}<small>{c.brandSub}</small>
        </div>
        <LanguageSwitcher locale={locale} onChoose={chooseLocale} />
      </header>
      {split ? (
        <main className="login">
          <aside className="panel" aria-hidden="true">
            <div className="big-mark">
              {c.posterTop}
              <br />
              {c.posterBottom}
            </div>
            <div className="foot">
              <span>{c.brandSub}</span>
              <span>{c.londonTime}</span>
            </div>
          </aside>
          <div className="form-col">
            <div className="form-wrap">{children}</div>
          </div>
        </main>
      ) : (
        <main className="shell narrow">{children}</main>
      )}
    </>
  );
}

export function Steps({ step, label }: { step: 1 | 2 | 3; label: string }) {
  const active = useLocale();
  return (
    <div className="steps">
      <div className="bars" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <i key={n} className={n <= step ? "on" : ""} />
        ))}
      </div>
      <div className="lab">
        <span>{stepOfThree(step, active)}</span>
        <b>{label}</b>
      </div>
    </div>
  );
}

export function Head({ title, lede }: { title: string; lede?: string }) {
  return (
    <div className="head">
      <h1>{title}</h1>
      {lede && <p className="lede">{lede}</p>}
    </div>
  );
}

/** warn = amber-edged default, info = teal-edged, bad = danger-edged. Smooth curtain reveal without page jump. */
export function Notice({ tone = "warn", icon, children }: { tone?: "warn" | "info" | "bad"; icon?: "info" | "warn"; children: ReactNode }) {
  const glyph = icon ?? (tone === "bad" ? "warn" : "info");
  return (
    <div className="notice-curtain">
      <div className="notice-curtain-inner">
        <div className={tone === "warn" ? "notice" : "notice " + tone} role={tone === "bad" ? "alert" : "status"}>
          <Icon name={glyph} size={16} />
          <div>{children}</div>
        </div>
      </div>
    </div>
  );
}

export function FieldMessage({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="msg" id={id}>
      <Icon name="warn" size={14} />
      {children}
    </div>
  );
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> {
  label: string;
  value: string;
  onChange(value: string): void;
  hint?: string;
  /** Red message under the field; replaces the hint. */
  error?: ReactNode;
  /** Extra trailing content inside the error line (the rate-limit countdown). */
  errorExtra?: ReactNode;
}

export function TextField({ label, value, onChange, hint, error, errorExtra, ...rest }: TextFieldProps) {
  const id = useId();
  const noteId = id + "-note";
  return (
    <div className={error ? "fld err" : "fld"}>
      <label htmlFor={id}>{label}</label>
      <input {...rest} id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={noteId} />
      {error ? (
        <FieldMessage id={noteId}>
          {error}
          {errorExtra}
        </FieldMessage>
      ) : (
        <div className="hint" id={noteId}>
          {hint}
        </div>
      )}
    </div>
  );
}

/** Six digit boxes drawn over one real input, so paste, autofill (one-time-code) and the phone keypad all work. */
export function OtpField({
  value,
  onChange,
  label,
  error,
  autoFocus,
}: {
  value: string;
  onChange(v: string): void;
  label?: string;
  error?: ReactNode;
  autoFocus?: boolean;
}) {
  const c = useAuthCopy(); const resolvedLabel = label ?? c.otpLabel;
  const id = useId();
  return (
    <div className={error ? "fld err" : "fld"}>
      <div className="otp">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={i === value.length ? "cur" : ""} aria-hidden="true">
            {value[i] ?? " "}
          </i>
        ))}
        <input
          className="otp-in"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          aria-label={resolvedLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id : undefined}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </div>
      {error && <FieldMessage id={id}>{error}</FieldMessage>}
    </div>
  );
}
