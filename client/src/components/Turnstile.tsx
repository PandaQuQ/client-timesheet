import { useEffect, useRef, useState } from "react";
import type { PublicConfig } from "@shared/contract";
import { getConfig } from "../api";
import { loadTurnstileScript, type TurnstileApi } from "./turnstile-loader";
import { resolveSiteKey, type SiteKeyState } from "./turnstile-config";
import { useAuthCopy } from "../auth/copy";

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
  resetSignal?: number;
  /** Test seam; defaults to the cached GET /api/config loader. */
  loadConfig?: () => Promise<PublicConfig>;
}

/**
 * Cloudflare Turnstile widget. Import it ONLY from the login, register and redeem pages: the script is
 * loaded from this component, and only those three HTML entries allow challenges.cloudflare.com in their CSP.
 *
 * The public site key is read at runtime from GET /api/config (cached once per page load), so one image serves
 * every deployment. If the config cannot be loaded, has no key, or the script fails, the widget shows the quiet
 * grey box with TURNSTILE_UNAVAILABLE_TEXT (no red, no toast, not an alert) and reports a null token, so the
 * submit button stays grey. It never falls back to "no verification".
 */
export function Turnstile({ onToken, resetSignal = 0, loadConfig = getConfig }: TurnstileProps) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  const cb = useRef(onToken);
  cb.current = onToken;
  const authCopy = useAuthCopy();
  const [state, setState] = useState<SiteKeyState>({ kind: "loading" });
  const [widgetFailed, setWidgetFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void resolveSiteKey(loadConfig).then((s) => {
      if (cancelled) return;
      if (s.kind === "error") cb.current(null);
      setState(s);
    });
    return () => {
      cancelled = true;
    };
    // loadConfig is fixed for the life of the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const siteKey = state.kind === "ready" ? state.siteKey : "";
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstileScript(document as unknown as Parameters<typeof loadTurnstileScript>[0])
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey,
          size: "flexible",
          callback: (t: string) => cb.current(t),
          "expired-callback": () => cb.current(null),
          "error-callback": () => cb.current(null),
        });
      })
      .catch(() => {
        cb.current(null);
        setWidgetFailed(true);
      });
    return () => {
      cancelled = true;
      if (widget.current !== undefined) window.turnstile?.remove(widget.current);
      widget.current = undefined;
    };
  }, [siteKey]);

  const lastReset = useRef(resetSignal);
  useEffect(() => {
    if (lastReset.current === resetSignal) return;
    lastReset.current = resetSignal;
    if (widget.current !== undefined) window.turnstile?.reset(widget.current);
  }, [resetSignal]);

  if (state.kind === "error" || widgetFailed) {
    return (
      <div className="ts-slot" role="status">
        <span>{authCopy.turnstileUnavailable}</span>
      </div>
    );
  }
  return <div ref={box} className="ts-host" aria-busy={state.kind === "loading"} />;
}
