import { useEffect, useId, useRef, useState } from "react";
import type { UserLocale } from "@shared/contract";
import { USER_LOCALES } from "../locale";
import { LOCALE_NAMES, browserLocale, optionLang, resolveLocale } from "../locale";

/**
 * v1.11 wireframe 37d: lightweight language switcher in the top bar of signed-out pages
 * (/login, /register, /redeem, /s/). The choice is kept in this browser only.
 */
export function LanguageSwitcher({ locale, onChoose }: { locale: UserLocale; onChoose(l: UserLocale): void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const browser = browserLocale();
  const current = LOCALE_NAMES[resolveLocale(locale)];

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
        aria-label={"界面语言：" + LOCALE_NAMES[locale]}
        onClick={() => setOpen((o) => !o)}
      >
        <span lang={resolveLocale(locale)}>{current}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="langmenu" role="menu" aria-label="界面语言" id={menuId}>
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
              <span>{LOCALE_NAMES[l]}</span>
              {l === "auto" && <small>跟随浏览器（当前：{LOCALE_NAMES[browser]}）</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
