/**
 * Screenshot build only (VITE_TIMESHEET_MOCK=1). Picks the scenario from ?mock=<screen id>, routes window.fetch for
 * /api to the in-memory backend and sets the start hash. Never part of the default build.
 */
import { backendFor, scenario } from "./scenarios";

export function installMockBackend(): void {
  const id = new URLSearchParams(window.location.search).get("mock") ?? "10a";
  const sc = scenario(id);
  const backend = backendFor(sc);
  // Screenshot helper: ?lang=ur seeds the signed-in user's saved locale (the app follows /api/me preferences).
  const lang = new URLSearchParams(window.location.search).get("lang");
  if (lang === "zh-CN" || lang === "zh-HK" || lang === "en-GB" || lang === "hi" || lang === "ur") {
    backend.setPreferences(sc.meId, { sessionTimeoutHours: null, locale: lang });
  }
  const real = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("/api/") || url.startsWith(window.location.origin + "/api/")) return backend.fetch(url.replace(window.location.origin, ""), init);
    return real(input, init);
  };
  if (!window.location.hash) window.location.hash = sc.hash;
}
