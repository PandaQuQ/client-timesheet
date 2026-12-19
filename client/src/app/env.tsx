import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { MeResponse, SessionUser, UserPreferences } from "@shared/contract";
import type { AdminApi } from "../api/admin";
import type { createClockApi } from "../api/clock";
import type { ServerClock } from "../api/server-clock";
import type { TimesheetApi } from "../api/timesheet";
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
}

const Ctx = createContext<AppEnv | null>(null);

export function EnvProvider({ env, children }: { env: AppEnv; children: ReactNode }) {
  return <Ctx.Provider value={env}>{children}</Ctx.Provider>;
}

export function useEnv(): AppEnv {
  const env = useContext(Ctx);
  if (!env) throw new Error("useEnv outside EnvProvider");
  return env;
}

/** Server time now (epoch ms), corrected by the last serverNow seen. */
export function serverNowMs(env: AppEnv): number {
  return env.serverClock.now(env.now());
}

export function serverToday(env: AppEnv): string {
  return localDate(serverNowMs(env), env.tz);
}

/** Re-renders every interval while mounted (running timer, wall clock). */
export function useTick(intervalMs = 1000): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return n;
}
