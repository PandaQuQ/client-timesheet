import { onCleanup, signal, type Child, type ReadonlySignal } from "signal-dom";
import type { MeResponse, SessionUser, UserPreferences } from "@shared/contract";
import type { AdminApi } from "../api/admin";
import type { createClockApi } from "../api/clock";
import type { ServerClock } from "../api/server-clock";
import type { TimesheetApi } from "../api/timesheet";
import type { WebauthnClient } from "../auth/webauthn";
import { localDate } from "./time";

/** Everything a page needs from the outside world; tests build one over the mock backend. */
export interface AppEnv {
  ts: TimesheetApi;
  clock: ReturnType<typeof createClockApi>;
  /** Admin endpoints; the server answers 404 to employees, and employees never reach the admin routes. */
  admin: AdminApi;
  serverClock: ServerClock;
  /** Device clock (epoch ms). Only ever used through serverClock for anything shown. */
  now: () => number;
  me: MeResponse;
  /** Ledger timezone from GET /api/me (default Europe/London). */
  tz: string;
  navigate(hash: string): void;
  /** M3: the ledger timezone just changed (PATCH /api/admin/settings); the name is the one the server returned. */
  setLedgerTimezone(tz: string): void;
  /** M3: you just ended your own session (SPEC §12.3): full-page load of /login?reason=signed_out, not 04e. */
  signedOut(): void;
  copyText(text: string): Promise<void>;
  /** Page origin, for invite links (https://host). */
  origin: string;
  /** v1.11: preferences just saved by PATCH /api/me/preferences. */
  setPreferences(p: UserPreferences): void;
  /** Own profile just saved by PATCH /api/me. */
  setUser(u: SessionUser): void;
  /** Optional WebAuthn adapter override (defaults to browserWebauthn). */
  webauthn?: WebauthnClient;
}

let activeEnv: AppEnv | null = null;

export function provideEnv<T>(env: AppEnv, fn: () => T): T {
  const prev = activeEnv;
  activeEnv = env;
  onCleanup(() => {
    if (activeEnv === env) activeEnv = prev;
  });
  return fn();
}

export function EnvProvider({ env, children }: { env: AppEnv; children: () => Child }): Child {
  return provideEnv(env, children);
}

export function setCurrentEnv(env: AppEnv | null): void {
  activeEnv = env;
}

export function useEnv(): AppEnv {
  if (!activeEnv) throw new Error("useEnv outside EnvProvider");
  return activeEnv;
}

/** Server time now (epoch ms), corrected by the last serverNow seen. */
export function serverNowMs(env: AppEnv): number {
  return env.serverClock.now(env.now());
}

export function serverToday(env: AppEnv): string {
  return localDate(serverNowMs(env), env.tz);
}

/** Reactive tick signal that increments every interval while mounted (running timer, wall clock). */
export function useTick(intervalMs = 1000): ReadonlySignal<number> {
  const n = signal(0);
  const id = setInterval(() => n.update((x) => x + 1), intervalMs);
  onCleanup(() => clearInterval(id));
  return n;
}
