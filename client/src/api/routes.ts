/**
 * Where the fetch wrapper sends the browser. Every target is a full page load into another HTML entry
 * (or another step of the same entry). v1.2: TOTP/passkey enrolment and verification are steps of the /login entry.
 * Change them here only.
 */
export const LOGIN_PATH = "/login";
export const EXPIRED_PATH = "/login?reason=expired";
export const MFA_PATH = "/login?step=mfa";
export const ENROLL_PATH = "/login?step=enroll";

export type MfaState = "mfa_pending" | "enroll_required";

export function routeForMfaState(state: MfaState): string {
  return state === "enroll_required" ? ENROLL_PATH : MFA_PATH;
}

/** The three entries that carry sign-in code. A `next` pointing at one of them would only bounce the user back. */
const AUTH_ENTRY_PATHS = new Set(["/login", "/register", "/redeem"]);
const PLACEHOLDER_ORIGIN = "https://app.invalid";

function trimSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/**
 * Accepts a post-login return target only if it is a same-origin path: starts with a single "/", no backslash or
 * control characters, does not resolve to another origin, and is not itself an auth entry or an /api/ path.
 * Returns the normalised path + query + hash, or null (callers then go to "/").
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2000) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/%(?:[01][0-9a-f]|7f|5c)/i.test(raw)) return null; // encoded control characters or backslash
  let url: URL;
  try {
    url = new URL(raw, PLACEHOLDER_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) return null;
  const path = trimSlash(url.pathname);
  if (AUTH_ENTRY_PATHS.has(path) || path === "/api" || path.startsWith("/api/")) return null;
  return url.pathname + url.search + url.hash;
}

/** `next` from a location's query string, validated by safeNext. */
export function nextFromSearch(search: string): string | null {
  return safeNext(new URLSearchParams(search).get("next"));
}

/**
 * Adds `next` (where the user was) to a login-ish target. On an auth entry the existing `next` is carried over;
 * on "/" with no query there is nothing worth returning to.
 */
export function withNext(target: string, loc: { pathname: string; search: string }): string {
  const here = trimSlash(loc.pathname);
  let carry: string | null;
  if (AUTH_ENTRY_PATHS.has(here)) carry = nextFromSearch(loc.search);
  else if (here === "/" && !loc.search) carry = null;
  else carry = safeNext(loc.pathname + loc.search);
  if (!carry) return target;
  return target + (target.includes("?") ? "&" : "?") + "next=" + encodeURIComponent(carry);
}

/** True when the browser is already at `target`: same path and same `step` (other params such as next/reason are ignored). */
export function isAtRoute(loc: { pathname: string; search: string }, target: string): boolean {
  const t = new URL(target, PLACEHOLDER_ORIGIN);
  const stepHere = new URLSearchParams(loc.search).get("step");
  return trimSlash(loc.pathname) === trimSlash(t.pathname) && stepHere === t.searchParams.get("step");
}
