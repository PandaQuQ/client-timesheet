import { useEffect, useRef, useState } from "react";
import { getConfig } from "../api";
import { loadTurnstileScript, type TurnstileApi } from "./turnstile-loader";
import { resolveSiteKey, type SiteKeyState } from "./turnstile-config";

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/**
 * Cloudflare Turnstile widget. Import it ONLY from the login, register and redeem entries: the script is
 * loaded from this component, and only those three HTML entries allow challenges.cloudflare.com in their CSP.
 *
 * The public site key is read at runtime from GET /api/config (cached once per page load), so one image serves
 * every deployment. If the config cannot be loaded or has no key, the widget shows an explicit error and reports
 * a null token: it never falls back to "no verification". No token = no submit.
 */
export function Turnstile({ onToken }: { onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const [state, setState] = useState<SiteKeyState>({ kind: "loading" });
  const [widgetFailed, setWidgetFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void resolveSiteKey(getConfig).then((s) => {
      if (cancelled) return;
      if (s.kind === "error") cb.current(null);
      setState(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const siteKey = state.kind === "ready" ? state.siteKey : "";
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    let widgetId: string | undefined;
    loadTurnstileScript(document as unknown as Parameters<typeof loadTurnstileScript>[0])
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widgetId = window.turnstile.render(box.current, {
          sitekey: siteKey,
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
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  if (state.kind === "loading") return <div aria-busy="true" />;
  if (state.kind === "error" || widgetFailed) {
    return (
      <p className="notice" role="alert">
        人机验证暂时不可用，请稍后刷新页面重试。
      </p>
    );
  }
  return <div ref={box} />;
}
