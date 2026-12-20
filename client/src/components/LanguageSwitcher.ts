import { Show, effect, h, signal, type ReadonlySignal } from "signal-dom";
import type { UserLocale } from "@shared/contract";
import { browserLocale, localeChoiceLabel, LOCALE_NAMES, optionLang, resolveLocale, useLocale, USER_LOCALES, type ResolvedLocale } from "../locale";

const SWITCHER_COPY: Record<ResolvedLocale, { label: string; aria(cur: string): string; follow(b: string): string }> = {
  "zh-CN": {
    label: "界面语言",
    aria: (cur) => "界面语言：" + cur,
    follow: (b) => "跟随浏览器（当前：" + b + "）",
  },
  "zh-HK": {
    label: "介面語言",
    aria: (cur) => "介面語言：" + cur,
    follow: (b) => "跟隨瀏覽器（目前：" + b + "）",
  },
  "en-GB": {
    label: "Language",
    aria: (cur) => "Language: " + cur,
    follow: (b) => "Follow browser (current: " + b + ")",
  },
  hi: {
    label: "भाषा",
    aria: (cur) => "भाषा: " + cur,
    follow: (b) => "ब्राउज़र के अनुसार (अभी: " + b + ")",
  },
  ur: {
    label: "زبان",
    aria: (cur) => "زبان: " + cur,
    follow: (b) => "براؤزر کے مطابق (فی الحال: " + b + ")",
  },
};

let seq = 0;

/**
 * v1.11 + v1.14 wireframe 37d: lightweight language switcher in the top bar of signed-out pages
 * (/login, /register, /redeem, /s/). The choice is kept in this browser only and switches UI copy immediately.
 */
export function LanguageSwitcher({
  locale,
  onChoose,
}: {
  locale: UserLocale | ReadonlySignal<UserLocale>;
  onChoose(l: UserLocale): void;
}) {
  const getLocale = typeof locale === "function" ? locale : () => locale;
  const open = signal(false);
  let wrapEl: HTMLDivElement | null = null;
  let btnEl: HTMLButtonElement | null = null;
  const menuId = "lang-menu-" + ++seq;
  const browser = browserLocale();

  effect(() => {
    if (!open()) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapEl && e.target instanceof Node && !wrapEl.contains(e.target)) open.set(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        open.set(false);
        btnEl?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  return h(
    "div",
    { class: "lang", ref: (el) => { wrapEl = el as HTMLDivElement; } },
    h(
      "button",
      {
        ref: (el) => { btnEl = el as HTMLButtonElement; },
        type: "button",
        class: "langbtn",
        "aria-haspopup": "menu",
        "aria-expanded": () => String(open()),
        "aria-controls": () => (open() ? menuId : null),
        "aria-label": () => {
          const active = useLocale();
          return SWITCHER_COPY[active].aria(localeChoiceLabel(getLocale(), active));
        },
        onClick: () => open.update((o) => !o),
      },
      h(
        "span",
        { lang: () => resolveLocale(getLocale()) },
        () => LOCALE_NAMES[resolveLocale(getLocale())],
      ),
      h(
        "svg",
        {
          width: 14,
          height: 14,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        },
        h("path", { d: "M6 9l6 6 6-6" }),
      ),
    ),
    Show({
      when: () => open(),
      children: () =>
        h(
          "div",
          {
            class: "langmenu origin-menu",
            role: "menu",
            "aria-label": () => SWITCHER_COPY[useLocale()].label,
            id: menuId,
          },
          USER_LOCALES.map((l) =>
            h(
              "button",
              {
                type: "button",
                role: "menuitemradio",
                "aria-checked": () => String(l === getLocale()),
                lang: optionLang(l),
                onClick: () => {
                  open.set(false);
                  if (l !== getLocale()) onChoose(l);
                },
              },
              h("span", () => localeChoiceLabel(l, useLocale())),
              l === "auto" ? h("small", () => SWITCHER_COPY[useLocale()].follow(LOCALE_NAMES[browser])) : null,
            ),
          ),
        ),
    }),
  );
}
