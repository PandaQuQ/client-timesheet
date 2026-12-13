/**
 * Cloudflare Turnstile server-side check (contract section 8 #6). Fail closed: no secret, network error,
 * timeout, non-200 or success=false all mean "not verified". The secret is never logged.
 *
 * The siteverify response must also name the hostname the token was issued for, and it must equal the hostname of
 * APP_ORIGIN; otherwise a token solved on another site using the same widget could be replayed here
 * (PM 2026-12-13). A missing hostname fails too. A mismatch is logged without the token or the secret.
 */

export type TurnstileVerifier = (token: string, remoteIp: string) => Promise<boolean>;

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type LogFn = (line: string) => void;

/**
 * `expectedHost` is the hostname of APP_ORIGIN (without port; siteverify never returns a port), computed once at
 * config load. Comparison is case-insensitive, as host names are.
 */
export function createTurnstileVerifier(
  secret: string | null,
  expectedHost: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5000,
  log: LogFn = (line) => console.error(line),
): TurnstileVerifier {
  const expected = expectedHost.trim().toLowerCase();
  return async (token, remoteIp) => {
    if (!secret || !token || token.length > 2048 || !expected) return false;
    try {
      const body = new URLSearchParams({ secret, response: token, remoteip: remoteIp });
      const res = await fetchImpl(SITEVERIFY_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: unknown; hostname?: unknown };
      if (data.success !== true) return false;
      const hostname = typeof data.hostname === "string" ? data.hostname.trim().toLowerCase() : "";
      if (hostname !== expected) {
        log(JSON.stringify({ level: "warn", event: "turnstile.hostname_mismatch", expectedHost: expected, gotHost: hostname || null }));
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };
}
