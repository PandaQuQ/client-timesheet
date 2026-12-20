import { Show, effect, h, onCleanup, signal, type Child, type ReadonlySignal } from "signal-dom";
import { useLocale, type ResolvedLocale } from "../../locale";
import { prefersReducedMotion } from "../motion";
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
  hold,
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
  /** Hold to confirm: the action only runs after the button is held for 1.2 seconds. Used for deletions. */
  hold?: boolean;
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
        hold
          ? HoldButton({ label: action, danger, disabled: isBusy, onConfirm })
          : h(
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

export const HOLD_MS = 1200;

const HOLD_COPY: Record<ResolvedLocale, { hint: string; remaining(s: string): string }> = {
  "zh-CN": { hint: "按住 1.2 秒以确认", remaining: (s) => "继续按住 " + s + " 秒" },
  "zh-HK": { hint: "按住 1.2 秒以確認", remaining: (s) => "繼續按住 " + s + " 秒" },
  "en-GB": { hint: "Press and hold for 1.2 seconds to confirm", remaining: (s) => "Keep holding, " + s + " s" },
  hi: { hint: "पुष्टि के लिए 1.2 सेकंड तक दबाकर रखें", remaining: (s) => "दबाए रखें, " + s + " सेकंड" },
  ur: { hint: "تصدیق کے لیے 1.2 سیکنڈ تک دبائے رکھیں", remaining: (s) => "دبائے رکھیں، " + s + " سیکنڈ" },
};

let holdSeq = 0;

/** Danger confirmation that runs only after the button has been held for HOLD_MS. Releasing early cancels. */
export function HoldButton({
  label,
  danger,
  disabled,
  onConfirm,
}: {
  label: string | (() => string);
  danger?: boolean;
  disabled: () => boolean;
  onConfirm(): void;
}) {
  const hintId = "hold-hint-" + ++holdSeq;
  const progress = signal(0);
  const holding = signal(false);
  const releasing = signal(false);
  const reduce = signal(prefersReducedMotion());
  let start = 0;
  let raf = 0;
  let releaseTimer = 0;
  let done = false;
  let key: string | null = null;

  const stopFrames = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const tick = () => {
    const elapsed = performance.now() - start;
    if (elapsed >= HOLD_MS) {
      stopFrames();
      holding.set(false);
      progress.set(1);
      if (!done) {
        done = true;
        onConfirm();
        queueMicrotask(() => {
          if (done && !disabled()) {
            done = false;
            progress.set(0);
          }
        });
      }
      return;
    }
    progress.set(elapsed / HOLD_MS);
    raf = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (holding() || done || disabled()) return;
    window.clearTimeout(releaseTimer);
    releasing.set(false);
    reduce.set(prefersReducedMotion());
    holding.set(true);
    progress.set(0);
    start = performance.now();
    stopFrames();
    raf = requestAnimationFrame(tick);
  };
  const cancel = () => {
    key = null;
    if (!holding()) return;
    stopFrames();
    holding.set(false);
    if (done) return;
    releasing.set(true);
    progress.set(0);
    releaseTimer = window.setTimeout(() => releasing.set(false), 160);
  };
  effect(() => {
    if (!disabled() && done) {
      done = false;
      holding.set(false);
      releasing.set(false);
      progress.set(0);
    }
  });
  onCleanup(() => {
    stopFrames();
    window.clearTimeout(releaseTimer);
  });

  const text = () => {
    const base = typeof label === "function" ? label() : label;
    if (reduce() && holding()) {
      const left = Math.max(0, HOLD_MS * (1 - progress())) / 1000;
      return HOLD_COPY[useLocale()].remaining(left.toFixed(1));
    }
    return base;
  };

  return [
    h(
      "button",
      {
        type: "button",
        class: () =>
          ["btn", danger ? "danger" : "", "hold", holding() ? "is-holding" : "", releasing() ? "is-releasing" : "", reduce() ? "is-reduced" : ""]
            .filter(Boolean)
            .join(" "),
        disabled,
        "aria-describedby": hintId,
        style: () => "--hold: " + progress().toFixed(4),
        onPointerDown: (e: PointerEvent) => {
          if (e.button !== 0) return;
          const el = e.currentTarget as HTMLElement;
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* pointer capture is optional */
          }
          begin();
        },
        onPointerUp: () => cancel(),
        onPointerCancel: () => cancel(),
        onPointerLeave: (e: PointerEvent) => {
          if (!(e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) cancel();
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== " " && e.key !== "Enter") return;
          e.preventDefault();
          if (e.repeat) return;
          key = e.key;
          begin();
        },
        onKeyUp: (e: KeyboardEvent) => {
          if (e.key !== " " && e.key !== "Enter") return;
          e.preventDefault();
          if (key === e.key || holding()) cancel();
        },
        onBlur: () => cancel(),
        onClick: (e: MouseEvent) => {
          // A click (including assistive technology activation) must not confirm without the full hold.
          e.preventDefault();
        },
        onContextMenu: (e: Event) => e.preventDefault(),
      },
      h("span", { class: "hold-fill", "aria-hidden": "true" }),
      h("span", { class: "hold-label" }, text),
      h(
        "span",
        { class: "hold-label hold-label-over", "aria-hidden": "true" },
        h("span", { class: "hold-label-over-text" }, text),
      ),
    ),
    h("span", { id: hintId, class: "sr-only" }, () => HOLD_COPY[useLocale()].hint),
  ];
}
