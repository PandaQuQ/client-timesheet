/**
 * Per-HTML-entry security headers (contract section 8 #9 and #10).
 * CSP only applies to the document that is loaded first, so it is chosen by HTML entry (the request path),
 * never by client-side route. Entries: / (app), /login, /register, /redeem, /s/* (share). There is no /reset.
 *
 * NOTE: the real backend (owned by the backend engineer) must keep sending exactly these headers when it
 * replaces or extends server/. Keep this module as the single source for them.
 */
export type Entry = "app" | "login" | "register" | "redeem" | "share";

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/** Entries whose HTML may load Turnstile. */
export const TURNSTILE_ENTRIES: readonly Entry[] = ["login", "register", "redeem"];

const BASE_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
];

export function cspFor(entry: Entry | "asset"): string {
  const turnstile = entry !== "asset" && TURNSTILE_ENTRIES.includes(entry);
  const directives = BASE_DIRECTIVES.map((d) => (turnstile && d === "script-src 'self'" ? d + " " + TURNSTILE_ORIGIN : d));
  if (turnstile) directives.push("frame-src " + TURNSTILE_ORIGIN);
  return directives.join("; ");
}

/** Maps a request pathname to its HTML entry; null = not an HTML entry (static assets, /api, anything else). */
export function entryForPath(pathname: string): Entry | null {
  if (pathname === "/s" || pathname === "/s/") return null; // empty token: not a share link
  if (pathname.startsWith("/s/")) return "share";
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  switch (p) {
    case "/":
    case "/index.html":
      return "app";
    case "/login":
    case "/login/index.html":
      return "login";
    case "/register":
    case "/register/index.html":
      return "register";
    case "/redeem":
    case "/redeem/index.html":
      return "redeem";
    default:
      return null;
  }
}

/** Headers sent on every response. */
export function baseHeaders(): Record<string, string> {
  return {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy":
      "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
    "Content-Security-Policy": cspFor("asset"),
  };
}

/** Headers for an HTML entry: base headers plus its own CSP; /s/* adds no-referrer, noindex, no-store. */
export function htmlHeaders(entry: Entry): Record<string, string> {
  const h: Record<string, string> = { ...baseHeaders(), "Content-Security-Policy": cspFor(entry), "Cache-Control": "no-cache" };
  if (entry === "share") {
    h["Referrer-Policy"] = "no-referrer";
    h["X-Robots-Tag"] = "noindex, nofollow";
    h["Cache-Control"] = "no-store";
  }
  return h;
}

/** Extra headers on every /api response: JSON is never cached (sessions, CSRF tokens, one-time codes). */
export const API_HEADERS: Record<string, string> = { "Cache-Control": "no-store" };
