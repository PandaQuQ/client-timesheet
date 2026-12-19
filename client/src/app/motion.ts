import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/** True when the user asked for reduced motion (always false where matchMedia is missing, e.g. jsdom). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function restart(el: Element, cls: string, ms: number) {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), ms);
}

/**
 * Document-wide motion hooks that need no per-page wiring:
 * - a field that turns aria-invalid="true" (or sits in .fld.err) gets the mechanical shake (.is-shake);
 * - a <li> inserted into a list that was already on screen flashes the amber left-border highlight (.is-new).
 */
export function useGlobalMotion() {
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const seenLists = new WeakSet<Element>();
    document.querySelectorAll("ul, ol").forEach((l) => seenLists.add(l));
    const shake = (el: Element | null) => {
      if (!el) return;
      const target = el.closest(".fld") ?? el;
      restart(target, "is-shake", 320);
    };
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") {
          const el = r.target as Element;
          if (r.attributeName === "aria-invalid" && el.getAttribute("aria-invalid") === "true" && r.oldValue !== "true") shake(el);
          if (r.attributeName === "class" && el.classList.contains("err") && el.classList.contains("fld") && !(r.oldValue ?? "").split(/\s+/).includes("err")) {
            shake(el.querySelector("input, textarea, select"));
          }
        } else if (r.type === "childList") {
          r.addedNodes.forEach((n) => {
            if (!(n instanceof Element)) return;
            const lists = [...(n.matches("ul, ol") ? [n] : []), ...n.querySelectorAll("ul, ol")];
            for (const l of lists) seenLists.add(l);
            const rows = [...(n.matches("li") ? [n] : []), ...n.querySelectorAll("li")];
            for (const li of rows) {
              const list = li.parentElement;
              if (!list || !list.matches("ul, ol")) continue;
              if (seenLists.has(list) && !lists.includes(list)) restart(li, "is-new", 650);
              else seenLists.add(list);
            }
            n.querySelectorAll('[aria-invalid="true"]').forEach((el) => shake(el));
          });
        }
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ["aria-invalid", "class"] });
    return () => mo.disconnect();
  }, []);
}

/** Adds `cls` for `ms` whenever `key` changes after the first render (e.g. punch sweep, total roll). */
export function useChangePulse<T>(ref: RefObject<HTMLElement | null>, key: T, cls: string, ms: number) {
  const prev = useRef(key);
  useLayoutEffect(() => {
    if (Object.is(prev.current, key)) return;
    prev.current = key;
    const el = ref.current;
    if (el) restart(el, cls, ms);
  }, [ref, key, cls, ms]);
}
