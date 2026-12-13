/**
 * Cloudflare Turnstile server-side check (contract section 8 #6). Fail closed: no secret, network error,
 * timeout, non-200 or success=false all mean "not verified". The secret is never logged.
 */
export type TurnstileVerifier = (token: string, remoteIp: string) => Promise<boolean>;

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function createTurnstileVerifier(
  secret: string | null,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5000,
): TurnstileVerifier {
  return async (token, remoteIp) => {
    if (!secret || !token || token.length > 2048) return false;
    try {
      const body = new URLSearchParams({ secret, response: token, remoteip: remoteIp });
      const res = await fetchImpl(SITEVERIFY_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { success?: unknown };
      return data.success === true;
    } catch {
      return false;
    }
  };
}
