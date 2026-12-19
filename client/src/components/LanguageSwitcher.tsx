import { useEffect, useId, useRef, useState } from "react";
import type { ResolvedLocale, UserLocale } from "@shared/contract";
import { LOCALE_NAMES, USER_LOCALES, browserLocale, localeChoiceLabel, optionLang, resolveLocale, useLocale } from "../locale";

const SWITCHER_COPY: Record<ResolvedLocale, { label: string; aria: (cur: string) => string; follow: (b: string) => string }> = {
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
};

/**
 * v1.11 + v1.14 wireframe 37d: lightweight language switcher in the top bar of signed-out pages
 * (/login, /register, /redeem, /s/). The choice is kept in this browser only and switches UI copy immediately.
 */
export function LanguageSwitcher({ locale, onChoose }: { locale: UserLocale; onChoose(l: UserLocale): void }) {
  const active = useLocale();
  const copy = SWITCHER_COPY[active];
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const browser = browserLocale();
  const resolved = resolveLocale(locale);
  const current = LOCALE_NAMES[resolved];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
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
  }, [open]);

  return (
    <div className="lang" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="langbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={copy.aria(localeChoiceLabel(locale, active))}
        onClick={() => setOpen((o) => !o)}
      >
        <span lang={resolved}>{current}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="langmenu" role="menu" aria-label={copy.label} id={menuId}>
          {USER_LOCALES.map((l) => (
            <button
              key={l}
              type="button"
              role="menuitemradio"
              aria-checked={l === locale}
              lang={optionLang(l)}
              onClick={() => {
                setOpen(false);
                if (l !== locale) onChoose(l);
              }}
            >
              <span>{localeChoiceLabel(l, active)}</span>
              {l === "auto" && <small>{copy.follow(LOCALE_NAMES[browser])}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
