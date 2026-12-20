import { Show, h, onCleanup, signal, type Child, type ReadonlySignal } from "signal-dom";
import { useSlidingIndicator } from "../../components/useSlidingIndicator";
import { Notice, Sheet, Tag } from "../ui";
import { M3_COPY } from "./m3copy";

function SheetTitle({ title, sub }: { title: string | (() => string); sub?: string }) {
  return h("div", { class: "sheet-title" }, h("h2", title), sub ? h("code", { class: "iana" }, sub) : null);
}

/** Lines of a confirmation body (20e, 29c). */
export function Lines({ lines }: { lines: readonly string[] | (() => readonly string[]) }) {
  const getLines = typeof lines === "function" ? lines : () => lines;
  return h("div", { class: "sbody" }, () => getLines().map((l) => h("p", l)));
}

/** 20e / 29c: 「取消」 plus one action. Danger colour only for 停用, 强制下线 and 重置两步验证 (SPEC §12.3). */
export function ConfirmSheet({
  title,
  sub,
  children,
  action,
  cancel,
  danger,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string | (() => string);
  sub?: string;
  children?: Child;
  action: string | (() => string);
  /** Label of the cancel button. Defaults to the shared "cancel" copy. */
  cancel?: string | (() => string);
  danger?: boolean;
  busy?: boolean | ReadonlySignal<boolean> | (() => boolean);
  error?: Child;
  onConfirm(): void;
  onClose(): void;
}) {
  const isBusy = typeof busy === "function" ? busy : () => Boolean(busy);
  return Sheet({
    label: title,
    onClose,
    children: [
      SheetTitle({ title, sub }),
      children ?? null,
      error ?? null,
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () =>
          cancel === undefined ? M3_COPY.cancel : typeof cancel === "function" ? cancel() : cancel,
        ),
        h(
          "button",
          { type: "button", class: danger ? "btn danger" : "btn", disabled: isBusy, onClick: onConfirm },
          action,
        ),
      ),
    ],
  });
}

/** A sheet with a title and free content (20c and 21b once the code exists). */
export function PanelSheet({ title, onClose, children }: { title: string | (() => string); onClose(): void; children: Child }) {
  return Sheet({
    label: title,
    onClose,
    children: [SheetTitle({ title }), children],
  });
}

/** 20c / 21b: 「只显示这一次」 notice, then the code box. */
export function OnceCode({ body, kind, code, until }: { body: string | (() => string); kind: string | (() => string); code: string; until: string | (() => string) }) {
  return [
    Notice({
      icon: "info",
      children: [h("b", () => M3_COPY.onlyOnce), h("span", body)],
    }),
    h(
      "div",
      { class: "codebox" },
      h("span", { class: "small muted" }, kind),
      h("span", { class: "codeval big-code" }, code),
      h("span", { class: "cd" }, until),
    ),
  ];
}

/** Copy button; after copying it shows a tick (no extra wording). */
export function CopyButton({
  label,
  text,
  copy,
  primary,
}: {
  label: string | (() => string);
  text: string;
  copy(t: string): Promise<void>;
  primary?: boolean;
}) {
  const state = signal<"idle" | "done" | "failed">("idle");
  let timer: ReturnType<typeof setTimeout> | null = null;
  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });
  return h(
    "span",
    { class: "copywrap" },
    h(
      "button",
      {
        type: "button",
        class: () => (primary ? "btn" : "btn ghost") + (state() === "done" ? " is-copied" : ""),
        onClick: () => {
          void copy(text).then(
            () => {
              state.set("done");
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => state.set("idle"), 1500);
            },
            () => state.set("failed"),
          );
        },
      },
      Show({ when: () => state() === "done", children: () => Svg({ d: "M5 12.5l4.5 4.5L19 7.5" }) }),
      () => (state() === "done" ? M3_COPY.copied : typeof label === "function" ? label() : label),
    ),
    h("span", { class: "sr-only", role: "status" }, () => (state() === "done" ? M3_COPY.copied : "")),
    Show({
      when: () => state() === "failed",
      children: () => h("span", { class: "small muted copyfail", role: "status" }, () => M3_COPY.copyFailed),
    }),
  );
}

export function Svg({ d, size = 16 }: { d: string; size?: number }) {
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
    h("path", { d }),
  );
}
export const ChevR = () => Svg({ d: "M10 7l5 5-5 5", size: 18 });
export const ChevD = () => Svg({ d: "M7 10l5 5 5-5", size: 18 });
export const Check = () => Svg({ d: "M5 12.5l4.5 4.5L19 7.5", size: 18 });
export const SearchIcon = () =>
  h(
    "svg",
    {
      width: 18,
      height: 18,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("circle", { cx: "11", cy: "11", r: "6" }),
    h("path", { d: "M20 20l-4.5-4.5" }),
  );

/** Time zone: city and offset as two separate elements (no separator), IANA name below in small grey (29a, 29f). */
export function TzLines({ city, offset, iana, isDefault }: { city: string; offset: string; iana: string; isDefault?: boolean }) {
  return [
    h(
      "span",
      { class: "l1" },
      h("b", city),
      h("span", { class: "off" }, offset),
      isDefault ? Tag({ tone: "mute", children: () => M3_COPY.defaultTag }) : null,
    ),
    h("code", { class: "iana" }, iana),
  ];
}

/** A labelled group of underline filter tabs with a sliding 3px active indicator. */
export function Chips<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string | (() => string);
  value: NoInfer<T> | ReadonlySignal<NoInfer<T>> | (() => NoInfer<T>);
  options: readonly (readonly [T, string])[] | (() => readonly (readonly [T, string])[]);
  onChange(v: T): void;
}) {
  const getVal = typeof value === "function" ? (value as () => T) : () => value;
  const getOpts = typeof options === "function" ? options : () => options;
  let refEl: HTMLDivElement | null = null;
  const node = h(
    "div",
    {
      ref: (el) => { refEl = el as HTMLDivElement; },
      class: "chips utabs",
      role: "group",
      "aria-label": label,
    },
    () =>
      getOpts().map(([k, text]) =>
        h(
          "button",
          {
            type: "button",
            class: () => (getVal() === k ? "chip on" : "chip"),
            "aria-pressed": () => String(getVal() === k),
            onClick: () => onChange(k),
          },
          text,
        ),
      ),
    h("span", { class: "ind", "aria-hidden": "true" }),
  );
  useSlidingIndicator(() => refEl, getVal);
  return node;
}

/** Segmented single choice (21a role and expiry, 20c expiry). */
export function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string | (() => string);
  value: NoInfer<T> | ReadonlySignal<NoInfer<T>> | (() => NoInfer<T>);
  options: readonly (readonly [T, string])[] | (() => readonly (readonly [T, string])[]);
  onChange(v: T): void;
}) {
  const getVal = typeof value === "function" ? (value as () => T) : () => value;
  const getOpts = typeof options === "function" ? options : () => options;
  return h(
    "div",
    { class: "seg", role: "radiogroup", "aria-label": label },
    () =>
      getOpts().map(([k, text]) =>
        h(
          "button",
          {
            type: "button",
            role: "radio",
            "aria-checked": () => String(getVal() === k),
            class: () => (getVal() === k ? "on" : ""),
            onClick: () => onChange(k),
          },
          text,
        ),
      ),
  );
}
