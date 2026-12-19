import { Show, h, type Child, type ReadonlySignal } from "signal-dom";
import { Icon } from "../components/Icon";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { useLocalLocale, useLocale } from "../locale";
import { COPY as AUTH_COPY, stepOfThree } from "./copy";

let idSeq = 0;
const nextId = (prefix: string) => prefix + "-" + ++idSeq;

type MaybeFn<T> = T | (() => T);
const resolve = <T,>(v: MaybeFn<T>): T => (typeof v === "function" ? (v as () => T)() : v);

/** Header with the brand only (no navigation). When split is set (login), desktop renders the UKSEV 5/7 poster split. */
export function AuthShell({ split, children }: { split?: boolean | (() => boolean); children: Child }) {
  const [locale, chooseLocale] = useLocalLocale();
  const isSplit = typeof split === "function" ? split : () => Boolean(split);

  return [
    h(
      "header",
      { class: "top" },
      h("div", { class: "brand" }, () => AUTH_COPY.brand, h("small", () => AUTH_COPY.brandSub)),
      LanguageSwitcher({ locale, onChoose: chooseLocale }),
    ),
    Show({
      when: isSplit,
      children: () =>
        h(
          "main",
          { class: "login" },
          h(
            "aside",
            { class: "panel", "aria-hidden": "true" },
            h(
              "div",
              { class: "big-mark" },
              () => AUTH_COPY.posterTop,
              h("br"),
              () => AUTH_COPY.posterBottom,
            ),
            h("div", { class: "foot" }, h("span", () => AUTH_COPY.brandSub), h("span", () => AUTH_COPY.londonTime)),
          ),
          h("div", { class: "form-col" }, h("div", { class: "form-wrap" }, children)),
        ),
      fallback: () => h("main", { class: "shell narrow" }, children),
    }),
  ];
}

export function Steps({ step, label }: { step: 1 | 2 | 3; label: MaybeFn<string> }) {
  return h(
    "div",
    { class: "steps" },
    h(
      "div",
      { class: "bars", "aria-hidden": "true" },
      [1, 2, 3].map((n) => h("i", { class: n <= step ? "on" : "" })),
    ),
    h("div", { class: "lab" }, h("span", () => stepOfThree(step, useLocale())), h("b", label)),
  );
}

export function Head({ title, lede }: { title: MaybeFn<string>; lede?: MaybeFn<string | undefined> }) {
  return h(
    "div",
    { class: "head" },
    h("h1", title),
    lede !== undefined
      ? Show({
          when: () => resolve(lede),
          // Re-read the lede inside the branch: Show keeps the branch while `when` stays truthy,
          // so the captured `l` would freeze the language the page first rendered in.
          children: () => h("p", { class: "lede" }, () => resolve(lede)),
        })
      : null,
  );
}

/** warn = amber-edged default, info = teal-edged, bad = danger-edged. Smooth curtain reveal without page jump. */
export function Notice({
  tone = "warn",
  icon,
  children,
}: {
  tone?: "warn" | "info" | "bad";
  icon?: "info" | "warn";
  children: Child;
}) {
  const glyph = icon ?? (tone === "bad" ? "warn" : "info");
  return h(
    "div",
    { class: "notice-curtain" },
    h(
      "div",
      { class: "notice-curtain-inner" },
      h(
        "div",
        { class: tone === "warn" ? "notice" : "notice " + tone, role: tone === "bad" ? "alert" : "status" },
        Icon({ name: glyph, size: 16 }),
        h("div", children),
      ),
    ),
  );
}

export function FieldMessage({ id, children }: { id: string; children: Child }) {
  return h("div", { class: "msg", id }, Icon({ name: "warn", size: 14 }), children);
}

export interface TextFieldProps {
  label: MaybeFn<string>;
  value: string | ReadonlySignal<string> | (() => string);
  onChange(value: string): void;
  type?: string;
  className?: string;
  autoComplete?: string;
  autoCapitalize?: string;
  spellCheck?: boolean;
  placeholder?: MaybeFn<string | undefined>;
  inputMode?: string;
  disabled?: boolean | (() => boolean);
  hint?: MaybeFn<string | undefined>;
  error?: MaybeFn<Child>;
  errorExtra?: MaybeFn<Child>;
}

export function TextField({
  label,
  value,
  onChange,
  type = "text",
  className,
  autoComplete,
  autoCapitalize,
  spellCheck,
  placeholder,
  inputMode,
  disabled,
  hint,
  error,
  errorExtra,
}: TextFieldProps) {
  const id = nextId("fld");
  const noteId = id + "-note";
  const getVal = typeof value === "function" ? value : () => value;
  const getErr = () => (error !== undefined ? resolve(error) : null);

  const handle = (e: Event) => onChange((e.target as HTMLInputElement).value);

  return h(
    "div",
    { class: () => (getErr() ? "fld err" : "fld") },
    h("label", { for: id }, label),
    h("input", {
      id,
      type,
      class: className,
      autocomplete: autoComplete,
      autocapitalize: autoCapitalize,
      spellcheck: spellCheck !== undefined ? String(spellCheck) : undefined,
      placeholder: placeholder !== undefined ? () => resolve(placeholder) ?? null : undefined,
      inputmode: inputMode,
      disabled,
      value: getVal,
      onInput: handle,
      onChange: handle,
      "aria-invalid": () => (getErr() ? "true" : null),
      "aria-describedby": noteId,
    }),
    () => {
      const err = getErr();
      if (err) {
        return FieldMessage({ id: noteId, children: [err, errorExtra !== undefined ? resolve(errorExtra) : null] });
      }
      return h("div", { class: "hint", id: noteId }, hint !== undefined ? () => resolve(hint) ?? "" : "");
    },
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
  value: string | ReadonlySignal<string> | (() => string);
  onChange(v: string): void;
  label?: MaybeFn<string>;
  error?: MaybeFn<Child>;
  autoFocus?: boolean;
}) {
  const id = nextId("otp");
  const getVal = typeof value === "function" ? value : () => value;
  const getErr = () => (error !== undefined ? resolve(error) : null);
  const handle = (e: Event) => {
    const clean = (e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 6);
    onChange(clean);
  };

  return h(
    "div",
    { class: () => (getErr() ? "fld err" : "fld") },
    h(
      "div",
      { class: "otp" },
      [0, 1, 2, 3, 4, 5].map((i) =>
        h(
          "i",
          {
            class: () => (i === getVal().length ? "cur" : ""),
            "aria-hidden": "true",
          },
          () => getVal()[i] ?? "\u00A0",
        ),
      ),
      h("input", {
        class: "otp-in",
        type: "text",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        pattern: "[0-9]*",
        maxlength: "6",
        "aria-label": () => (label !== undefined ? resolve(label) : AUTH_COPY.otpLabel),
        "aria-invalid": () => (getErr() ? "true" : null),
        "aria-describedby": () => (getErr() ? id : null),
        autofocus: autoFocus || undefined,
        value: getVal,
        onInput: handle,
        onChange: handle,
      }),
    ),
    () => {
      const err = getErr();
      return err ? FieldMessage({ id, children: err }) : null;
    },
  );
}
