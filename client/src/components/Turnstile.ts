import { Show, effect, h, onCleanup, signal, untrack, type ReadonlySignal } from "signal-dom";
import type { PublicConfig } from "@shared/contract";
import { getConfig } from "../api";
import { loadTurnstileScript, type TurnstileApi } from "./turnstile-loader";
import { resolveSiteKey, type SiteKeyState } from "./turnstile-config";
import { COPY as AUTH_COPY } from "../auth/copy";

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Shown when GET /api/config fails, has no site key, or the Turnstile script cannot load. Exact copy from the UI spec. */
export const TURNSTILE_UNAVAILABLE_TEXT = "人机验证暂时不可用，请稍后刷新再试。";

export interface TurnstileProps {
  /** A fresh single-use token, or null when there is none (not solved yet, expired, failed, unavailable). */
  onToken: (token: string | null) => void;
  /** Bump to ask Turnstile for a new token; tokens are single use, so pages bump this after every submit. */
  resetSignal?: number | ReadonlySignal<number>;
  /** Test seam; defaults to the cached GET /api/config loader. */
  loadConfig?: () => Promise<PublicConfig>;
}

/**
 * Cloudflare Turnstile widget. Import it ONLY from the login, register and redeem pages: the script is
 * loaded from this component, and only those three HTML entries allow challenges.cloudflare.com in their CSP.
 */
export function Turnstile({ onToken, resetSignal = 0, loadConfig = getConfig }: TurnstileProps) {
  let boxEl: HTMLDivElement | null = null;
  let widgetId: string | undefined;
  const state = signal<SiteKeyState>({ kind: "loading" });
  const widgetFailed = signal(false);
  const getReset = typeof resetSignal === "function" ? resetSignal : () => resetSignal;

  let disposed = false;
  onCleanup(() => {
    disposed = true;
    if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    widgetId = undefined;
  });

  void resolveSiteKey(loadConfig).then((s) => {
    if (disposed) return;
    if (s.kind === "error") onToken(null);
    state.set(s);
  });

  effect(() => {
    const s = state();
    if (s.kind !== "ready" || !s.siteKey) return;
    const siteKey = s.siteKey;
    let cancelled = false;
    loadTurnstileScript(document as unknown as Parameters<typeof loadTurnstileScript>[0])
      .then(() => {
        if (cancelled || disposed || !boxEl || !window.turnstile) return;
        widgetId = window.turnstile.render(boxEl, {
          sitekey: siteKey,
          size: "flexible",
          callback: (t: string) => onToken(t),
          "expired-callback": () => onToken(null),
          "error-callback": () => onToken(null),
        });
      })
      .catch(() => {
        if (cancelled || disposed) return;
        onToken(null);
        widgetFailed.set(true);
      });
    return () => {
      cancelled = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
      widgetId = undefined;
    };
  });

  // Read the initial value without subscribing. This component is created while the
  // login page's children function is running, so a tracked read would make that
  // function depend on resetSignal. Every submit bumps resetSignal, which would then
  // rebuild the credentials form and discard the error message and the entered email.
  let lastReset = untrack(getReset);
  effect(() => {
    const next = getReset();
    if (lastReset === next) return;
    lastReset = next;
    if (widgetId !== undefined) window.turnstile?.reset(widgetId);
  });

  return Show({
    when: () => state().kind === "error" || widgetFailed(),
    children: () =>
      h("div", { class: "ts-slot", role: "status" }, h("span", () => AUTH_COPY.turnstileUnavailable)),
    fallback: () =>
      h("div", {
        ref: (el) => { boxEl = el as HTMLDivElement; },
        class: "ts-host",
        "aria-busy": () => String(state().kind === "loading"),
      }),
  });
}
