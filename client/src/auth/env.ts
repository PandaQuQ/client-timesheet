import type { Child } from "signal-dom";
import type { AuthApi } from "../api/auth";
import type { TurnstileProps } from "../components/Turnstile";
import type { WebauthnClient } from "./webauthn";

/** Everything the pages touch outside signal-dom. The entries pass the browser's; tests pass fakes. */
export interface AuthEnv {
  auth: AuthApi;
  Turnstile: (props: TurnstileProps) => Child;
  webauthn: WebauthnClient;
  location: { pathname: string; search: string; hash: string };
  /** Full-page navigation (location.assign). */
  navigate(url: string): void;
  /** history.replaceState: changes the address bar without a reload or a history entry. */
  replaceUrl(url: string): void;
  /** sessionStorage: only used to hand the checked signup code from /redeem to /register. */
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  now(): number;
  /** Server-corrected time for the London clock face. */
  serverNow(): number;
  /** The browser's IANA time zone, or undefined. */
  timezone(): string | undefined;
  clockIn(): Promise<unknown>;
  /** M3: the ledger timezone once signed in (GET /api/me); absent means Europe/London. */
  ledgerTimezone?(): Promise<string>;
  copyText(text: string): Promise<void>;
  downloadText(filename: string, text: string): void;
}
