import { effect, onCleanup } from "signal-dom";

/**
 * Positions the 3px sliding underline indicator (.ind) beneath the active (.on) item inside a .utabs bar.
 * Uses CSS transform (translateX + scaleX) via --ix and --is so the bar slides smoothly without layout thrash.
 */
export function useSlidingIndicator(getContainer: () => HTMLElement | null, activeKey: () => string | number) {
  let placed = false;

  const place = (animate: boolean) => {
    const container = getContainer();
    if (!container) return;
    const ind = container.querySelector<HTMLElement>(".ind");
    const on = container.querySelector<HTMLElement>(".on");
    if (!ind || !on) return;
    if (!animate) ind.style.transition = "none";
    const cs = typeof window !== "undefined" && window.getComputedStyle ? window.getComputedStyle(on) : null;
    const padL = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
    const padR = cs ? parseFloat(cs.paddingRight) || 0 : 0;
    const w = Math.max(0, on.offsetWidth - padL - padR);
    container.style.setProperty("--ix", on.offsetLeft + padL + "px");
    container.style.setProperty("--is", (w / 100).toFixed(4));
    if (!animate) {
      void ind.offsetWidth;
      ind.style.transition = "";
    }
  };

  effect(() => {
    activeKey();
    const animate = placed;
    placed = true;
    // Defer so child .on class effects flush before measuring the active tab.
    queueMicrotask(() => place(animate));
  });

  const onResize = () => place(false);
  window.addEventListener("resize", onResize);
  onCleanup(() => window.removeEventListener("resize", onResize));
}
