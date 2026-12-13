/**
 * Where the fetch wrapper sends the browser. Every target is a full page load into another HTML entry
 * (or another step of the same entry). The contract does not say where TOTP/passkey enrolment lives, so
 * both second-factor steps are modelled as steps of the /login entry. Change them here only.
 */
export const LOGIN_PATH = "/login";
export const MFA_PATH = "/login?step=mfa";
export const ENROLL_PATH = "/login?step=enroll";

export type MfaState = "mfa_pending" | "enroll_required";

export function routeForMfaState(state: MfaState): string {
  return state === "enroll_required" ? ENROLL_PATH : MFA_PATH;
}

function normalise(pathname: string, search: string): string {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const params = new URLSearchParams(search);
  const rest = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const q = new URLSearchParams(rest).toString();
  return q ? path + "?" + q : path;
}

/** True when the browser is already at `target` (path + query), so navigating would only reload in a loop. */
export function isAtRoute(loc: { pathname: string; search: string }, target: string): boolean {
  const [tp, ts = ""] = target.split("?");
  return normalise(loc.pathname, loc.search) === normalise(tp, ts);
}
