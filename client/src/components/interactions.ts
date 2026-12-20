import { onCleanup } from "signal-dom";

const reduced = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- tap pill glide: one shared marker per .nav and .seg ---------- */

type GlideState = { ind: HTMLElement; index: number; sig: string; placed: boolean };

function glideItems(box: HTMLElement): HTMLElement[] {
  return [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains("glide-ind"));
}

function glideSig(box: HTMLElement, items: HTMLElement[]): string {
  return [document.documentElement.lang, document.documentElement.dir, box.clientWidth, items.map((i) => i.textContent?.trim() ?? "").join("|")].join("#");
}

function placeGlide(box: HTMLElement, st: GlideState, animate: boolean) {
  const items = glideItems(box);
  const index = items.findIndex((i) => i.classList.contains("on"));
  const sig = glideSig(box, items);
  const on = index >= 0 ? items[index] : null;
  if (!on) {
    // Navigation links are replaced on every route change. Keep the last position so the
    // marker can slide from it once the new links are in place.
    if (items.length > 0) st.ind.style.opacity = "0";
    return;
  }
  const slide = animate && st.placed && st.index >= 0 && st.index !== index && st.sig === sig && !reduced();
  if (!slide) st.ind.style.transition = "none";
  const isNav = box.classList.contains("nav");
  const left = isNav ? on.offsetLeft : on.offsetLeft;
  const width = on.offsetWidth;
  st.ind.style.opacity = "1";
  st.ind.style.setProperty("--gx", left + "px");
  st.ind.style.setProperty("--gw", width + "px");
  if (box.classList.contains("seg")) {
    st.ind.style.setProperty("--gy", on.offsetTop + "px");
    st.ind.style.setProperty("--gh", on.offsetHeight + "px");
  }
  if (!slide) {
    void st.ind.offsetWidth;
    st.ind.style.transition = "";
  }
  st.index = index;
  st.sig = sig;
  st.placed = true;
}

/** Gives every .nav and .seg one shared active marker that slides from the old option to the new one. */
export function useGlideMarkers() {
  if (typeof MutationObserver === "undefined") return;
  const states = new Map<HTMLElement, GlideState>();
  // Only width changes of a control itself re-align it. Page height changes during a route
  // change must not cancel the slide.
  const widths = new WeakMap<Element, number>();
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
    for (const e of entries) {
      const w = e.contentRect.width;
      const prev = widths.get(e.target);
      widths.set(e.target, w);
      if (prev !== undefined && prev !== w && e.target instanceof HTMLElement) { const st = states.get(e.target); if (st) placeGlide(e.target, st, false); }
    }
  }) : null;
  const queued = new Set<HTMLElement>();
  let frame = 0;

  const ensure = (box: HTMLElement, animate: boolean) => {
    if (!box.isConnected) {
      states.delete(box);
      return;
    }
    let st = states.get(box);
    if (!st) {
      const ind = document.createElement("span");
      ind.className = "glide-ind";
      ind.setAttribute("aria-hidden", "true");
      box.appendChild(ind);
      box.classList.add("has-glide");
      st = { ind, index: -1, sig: "", placed: false };
      states.set(box, st);
      ro?.observe(box);
    }
    placeGlide(box, st, animate);
  };

  const flush = () => {
    frame = 0;
    const boxes = [...queued];
    queued.clear();
    for (const b of boxes) ensure(b, true);
  };
  const queue = (box: HTMLElement | null) => {
    if (!box) return;
    queued.add(box);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const scan = (root: ParentNode) => {
    if (root instanceof HTMLElement && root.matches("nav.nav, .seg")) ensure(root, false);
    root.querySelectorAll<HTMLElement>("nav.nav, .seg").forEach((b) => {
      if (!states.has(b)) ensure(b, false);
    });
  };

  scan(document);
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "attributes") {
        const el = r.target as HTMLElement;
        if (el === document.documentElement) {
          for (const b of states.keys()) queue(b);
          continue;
        }
        if (el.classList.contains("glide-ind")) continue;
        queue(el.closest<HTMLElement>("nav.nav, .seg"));
      } else {
        const target = r.target as HTMLElement;
        if ([...r.addedNodes].every((n) => n instanceof HTMLElement && n.classList.contains("glide-ind")) && r.removedNodes.length === 0) continue;
        if (target instanceof HTMLElement) queue(target.closest<HTMLElement>("nav.nav, .seg"));
        r.addedNodes.forEach((n) => {
          if (n instanceof HTMLElement && !n.classList.contains("glide-ind")) scan(n);
        });
      }
    }
    for (const b of [...states.keys()]) if (!b.isConnected) { states.delete(b); ro?.unobserve(b); }
  });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "dir"] });

  // Window size or text length changes: align directly, without sliding.
  const snapAll = () => {
    for (const [b, st] of states) if (b.isConnected) placeGlide(b, st, false);
  };
  window.addEventListener("resize", snapAll);
  document.fonts?.ready.then(snapAll).catch(() => undefined);

  onCleanup(() => {
    mo.disconnect();
    ro?.disconnect();
    window.removeEventListener("resize", snapAll);
    if (frame) cancelAnimationFrame(frame);
  });
}

/* ---------- skeleton hand off ---------- */

type SavedSkeleton = { clone: HTMLElement; rect: DOMRect; parent: Node | null };

/**
 * When a visible skeleton is replaced by loaded content, the skeleton stays in place and fades out
 * over 160ms while the content fades in at the same position.
 */
export function useSkeletonHandoff() {
  if (typeof MutationObserver === "undefined") return;
  const saved = new WeakMap<HTMLElement, SavedSkeleton>();
  const remember = () => {
    document.querySelectorAll<HTMLElement>(".sk-wrap:not(.sk-ghost)").forEach((sk) => {
      // Before 200ms the skeleton has not appeared, so there is nothing to hand off.
      if (!sk.querySelector(".sk")) return;
      const rect = sk.getBoundingClientRect();
      if (rect.height <= 0) return;
      saved.set(sk, { clone: sk.cloneNode(true) as HTMLElement, rect, parent: sk.parentNode });
    });
  };
  const track = new MutationObserver(remember);
  track.observe(document.body, { subtree: true, childList: true });
  remember();

  const savedFor = (n: Node): { sk: HTMLElement; info: SavedSkeleton } | null => {
    if (!(n instanceof HTMLElement) || n.classList.contains("sk-ghost")) return null;
    const sk = n.classList.contains("sk-wrap") ? n : n.querySelector<HTMLElement>(".sk-wrap:not(.sk-ghost)");
    if (!sk) return null;
    const info = saved.get(sk);
    return info ? { sk, info } : null;
  };

  const mo = new MutationObserver((records) => {
    if (reduced()) {
      remember();
      return;
    }
    const addedByParent = new Map<Node, HTMLElement[]>();
    for (const r of records) {
      if (r.type !== "childList") continue;
      const list = addedByParent.get(r.target) ?? [];
      for (const n of r.addedNodes) {
        if (n instanceof HTMLElement && !n.classList.contains("sk-ghost") && !savedFor(n) && !n.classList.contains("sk-wrap")) list.push(n);
      }
      addedByParent.set(r.target, list);
    }
    for (const r of records) {
      if (r.type !== "childList") continue;
      const parent = r.target;
      if (!(parent instanceof HTMLElement) || !parent.isConnected) continue;
      let found: { sk: HTMLElement; info: SavedSkeleton } | null = null;
      for (const n of r.removedNodes) {
        found = savedFor(n);
        if (found) break;
      }
      if (!found) continue;
      saved.delete(found.sk);
      const added = (addedByParent.get(parent) ?? []).filter((a) => a.isConnected && a.parentNode === parent);
      if (added.length === 0) continue;
      if (parent.querySelector(":scope > .sk-ghost")) continue;

      const ghost = found.info.clone;
      ghost.classList.add("sk-ghost");
      ghost.removeAttribute("role");
      ghost.removeAttribute("aria-busy");
      ghost.setAttribute("aria-hidden", "true");
      ghost.querySelectorAll(".sr-only").forEach((e) => e.remove());
      const pr = parent.getBoundingClientRect();
      ghost.style.position = "absolute";
      ghost.style.top = found.info.rect.top - pr.top + parent.scrollTop + "px";
      ghost.style.left = found.info.rect.left - pr.left + parent.scrollLeft + "px";
      ghost.style.width = found.info.rect.width + "px";
      ghost.style.height = found.info.rect.height + "px";
      ghost.style.margin = "0";
      ghost.style.pointerEvents = "none";
      ghost.style.zIndex = "1";
      if (getComputedStyle(parent).position === "static") parent.classList.add("sk-host");
      parent.appendChild(ghost);
      for (const a of added) a.classList.add("sk-in");
      window.setTimeout(() => {
        ghost.remove();
        for (const a of added) a.classList.remove("sk-in");
        if (!parent.querySelector(":scope > .sk-ghost")) parent.classList.remove("sk-host");
      }, 170);
    }
    remember();
  });
  mo.observe(document.body, { subtree: true, childList: true });
  onCleanup(() => {
    mo.disconnect();
    track.disconnect();
  });
}

/* ---------- origin aware menu: replay a removed menu briefly so it can shrink back to its origin ---------- */

/** When an open menu is removed on close, a non-interactive copy stays for 120ms and animates back toward the trigger. */
export function useMenuExit() {
  if (typeof MutationObserver === "undefined") return;
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type !== "childList") continue;
      const parent = r.target;
      if (!(parent instanceof HTMLElement) || !parent.isConnected) continue;
      for (const n of r.removedNodes) {
        if (!(n instanceof HTMLElement) || !n.classList.contains("origin-menu") || n.classList.contains("is-closing")) continue;
        if (parent.querySelector(":scope > .origin-menu.is-closing")) continue;
        const ghost = n.cloneNode(true) as HTMLElement;
        ghost.classList.add("is-closing");
        ghost.removeAttribute("id");
        ghost.setAttribute("aria-hidden", "true");
        ghost.setAttribute("inert", "");
        ghost.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
        const next = r.nextSibling;
        if (next && next.parentNode === parent) parent.insertBefore(ghost, next);
        else parent.appendChild(ghost);
        window.setTimeout(() => ghost.remove(), 130);
      }
    }
  });
  mo.observe(document.body, { subtree: true, childList: true });
  onCleanup(() => mo.disconnect());
}

/* ---------- vertical overscroll bounce on touch screens ---------- */

const BOUNCE_MAX = 64;
const BOUNCE_MS = 300;
const SCROLLERS = ".dialog, .tzlist, .tzsel-list, .lightbox-stage, .share-form-body";

function rubber(distance: number): number {
  // Follows the finger at first, then resists, and never passes BOUNCE_MAX.
  return BOUNCE_MAX * (1 - Math.exp(-Math.abs(distance) / (BOUNCE_MAX * 1.6))) * Math.sign(distance);
}

function isScrollable(el: HTMLElement): boolean {
  const oy = getComputedStyle(el).overflowY;
  return (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1;
}

function findScroller(target: EventTarget | null): HTMLElement | null {
  let el = target instanceof Element ? (target as HTMLElement) : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.matches(SCROLLERS) && isScrollable(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function pageAtEdge(dir: number): boolean {
  const doc = document.scrollingElement ?? document.documentElement;
  if (dir > 0) return doc.scrollTop <= 0;
  return doc.scrollTop + window.innerHeight >= doc.scrollHeight - 1;
}

/**
 * On touch screens, pulling past the top or bottom moves the content with the finger (at most 64px)
 * and springs it back in about 300ms without overshooting. Mouse wheel and trackpad scrolling keep
 * the system behaviour. Reduced motion disables the movement.
 */
export function useOverscrollBounce() {
  if (typeof window === "undefined") return;
  let startY = 0;
  let active = false;
  let tracking = false;
  let dir = 0;
  let scroller: HTMLElement | null = null;
  let targets: HTMLElement[] = [];
  let offset = 0;
  let springTimer = 0;

  const pageTarget = () => document.querySelector<HTMLElement>("main") ?? document.getElementById("root") ?? document.body;

  const apply = (px: number, transition: string) => {
    for (const t of targets) {
      t.style.transition = transition;
      t.style.translate = px === 0 && transition === "none" ? "" : `0 ${px.toFixed(2)}px`;
    }
  };
  const clear = () => {
    for (const t of targets) {
      t.style.transition = "";
      t.style.translate = "";
    }
  };

  const onStart = (e: TouchEvent) => {
    if (e.touches.length !== 1 || reduced()) return;
    const target = e.target;
    if (target instanceof Element && target.closest(".grab")) return;
    window.clearTimeout(springTimer);
    if (active) clear();
    startY = e.touches[0].clientY;
    scroller = findScroller(target);
    tracking = true;
    active = false;
    dir = 0;
    offset = 0;
  };

  const onMove = (e: TouchEvent) => {
    if (!tracking || e.touches.length !== 1) return;
    const dy = e.touches[0].clientY - startY;
    if (!active) {
      if (Math.abs(dy) < 2) return;
      const pull = dy > 0 ? 1 : -1;
      const atEdge = scroller
        ? pull > 0
          ? scroller.scrollTop <= 0
          : scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
        : pageAtEdge(pull);
      if (!atEdge) {
        tracking = false;
        return;
      }
      dir = pull;
      active = true;
      targets = scroller ? ([...scroller.children].filter((c): c is HTMLElement => c instanceof HTMLElement)) : [pageTarget()];
      if (scroller && targets.length === 0) targets = [scroller];
    }
    // Moving back toward the content ends the pull.
    const pullDistance = dy * dir;
    if (pullDistance <= 0) {
      offset = 0;
      apply(0, "none");
      return;
    }
    if (e.cancelable) e.preventDefault();
    offset = rubber(dy);
    apply(offset, "none");
  };

  const onEnd = () => {
    tracking = false;
    if (!active) return;
    active = false;
    if (offset !== 0) {
      apply(0, `translate ${BOUNCE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`);
      springTimer = window.setTimeout(clear, BOUNCE_MS + 20);
    } else {
      clear();
    }
  };

  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: false });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", onEnd, { passive: true });
  onCleanup(() => {
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", onEnd);
    document.removeEventListener("touchcancel", onEnd);
    window.clearTimeout(springTimer);
  });
}
