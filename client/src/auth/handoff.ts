import type { Role } from "@shared/contract";
import type { AuthEnv } from "./env";

/**
 * /redeem and /register are separate HTML entries, so the checked signup code travels in sessionStorage
 * (tab-scoped, gone when the tab closes), never in the URL. Cleared as soon as the account exists.
 */
const KEY = "timesheet.signup";

export interface SignupHandoff {
  code: string;
  presetRole: Role;
  presetDisplayName: string;
}

type Store = AuthEnv["storage"];

export function saveSignup(store: Store, v: SignupHandoff): void {
  try {
    store.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage blocked: the register page sends the user back to /redeem */
  }
}

export function loadSignup(store: Store): SignupHandoff | null {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SignupHandoff> | null;
    if (!v || typeof v.code !== "string" || v.code === "") return null;
    return {
      code: v.code,
      presetRole: v.presetRole === "admin" ? "admin" : "employee",
      presetDisplayName: typeof v.presetDisplayName === "string" ? v.presetDisplayName : "",
    };
  } catch {
    return null;
  }
}

export function clearSignup(store: Store): void {
  try {
    store.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Invite links put the code in the URL fragment (#code=...), which browsers never send to the server; ?code= is
 * accepted too. Either way the code is removed from the address bar right after it is read.
 */
export function readInviteCode(loc: AuthEnv["location"], replaceUrl: (u: string) => void): string | null {
  const fromHash = new URLSearchParams(loc.hash.replace(/^#/, "")).get("code");
  const params = new URLSearchParams(loc.search);
  const raw = fromHash ?? params.get("code");
  if (raw === null) return null;
  params.delete("code");
  const qs = params.toString();
  replaceUrl(loc.pathname + (qs ? "?" + qs : ""));
  const code = raw.trim();
  return /^[0-9A-Za-z -]{1,64}$/.test(code) ? code : null;
}
