import { useEffect, useRef, useState } from "react";
import { loadTurnstileScript, type TurnstileApi } from "./turnstile-loader";

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "";

/**
 * Cloudflare Turnstile widget. Import it ONLY from the login, register and redeem entries: the script is
 * loaded from this component, and only those three HTML entries allow challenges.cloudflare.com in their CSP.
 * Empty site key renders a dev notice and never loads the script. Fail closed: no token = no submit.
 */
export function Turnstile({ siteKey = TURNSTILE_SITE_KEY, onToken }: { siteKey?: string; onToken: (token: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const [failed, setFailed] = useState(false);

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
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  if (!siteKey) {
    return (
      <p className="notice" role="note">
        开发模式：未配置 VITE_TURNSTILE_SITE_KEY，人机验证组件未加载。
      </p>
    );
  }
  if (failed) return <p className="notice" role="alert">人机验证加载失败，请刷新页面重试。</p>;
  return <div ref={box} />;
}
