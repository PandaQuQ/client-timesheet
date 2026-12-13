import { hmacHex, safeEqual } from "../lib/crypto";

/** X-CSRF-Token = HMAC-SHA256(CSRF_HMAC_KEY, session id) (contract section 3). The session id is its hash. */
export function csrfTokenFor(key: Uint8Array, sessionIdHash: string): string {
  return hmacHex(key, sessionIdHash);
}

export function csrfTokenValid(key: Uint8Array, sessionIdHash: string, token: string | undefined): boolean {
  return typeof token === "string" && safeEqual(token, csrfTokenFor(key, sessionIdHash));
}
