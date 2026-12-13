import { api, clockApi, serverClock } from "../api";
import { createAuthApi } from "../api/auth";
import { Turnstile } from "../components/Turnstile";
import type { AuthEnv } from "./env";
import { browserWebauthn } from "./webauthn";

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy failed");
}

/** Local file download: a Blob URL clicked once and revoked. Nothing is uploaded. */
function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The real browser environment for the /login, /register and /redeem entries. */
export function createBrowserEnv(): AuthEnv {
  const authApi = createAuthApi(api);
  return {
    auth: authApi,
    Turnstile,
    webauthn: browserWebauthn,
    get location() {
      return { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash };
    },
    navigate: (url) => window.location.assign(url),
    replaceUrl: (url) => window.history.replaceState(null, "", url),
    storage: window.sessionStorage,
    now: () => Date.now(),
    serverNow: () => serverClock.now(),
    timezone: () => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
      } catch {
        return undefined;
      }
    },
    clockIn: () => clockApi.clockIn(),
    ledgerTimezone: () => authApi.me().then((m) => m.ledgerTimezone),
    copyText,
    downloadText,
  };
}
