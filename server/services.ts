import type { AppConfig } from "./config";
import { openDb, type Db } from "./db";
import { PasswordHasher } from "./auth/passwords";
import { Sessions } from "./auth/sessions";
import { createTurnstileVerifier, type TurnstileVerifier } from "./auth/turnstile";
import { Throttle } from "./throttle/throttle";
import { simpleWebAuthn, type WebAuthnAdapter } from "./mfa/webauthn";
import type { LogFn } from "./http/logger";
import type { Now } from "./lib/time";

/** Everything a route needs; one instance per app. Tests override the clock, Turnstile and WebAuthn seams. */
export interface Services {
  config: AppConfig;
  db: Db;
  now: Now;
  hasher: PasswordHasher;
  sessions: Sessions;
  throttle: Throttle;
  turnstile: TurnstileVerifier;
  webauthn: WebAuthnAdapter;
  log: LogFn;
}

export function createServices(
  config: AppConfig,
  overrides: Partial<Pick<Services, "db" | "now" | "turnstile" | "webauthn" | "log">> = {},
): Services {
  const db = overrides.db ?? openDb(config.databasePath);
  const now = overrides.now ?? (() => Date.now());
  return {
    config,
    db,
    now,
    hasher: new PasswordHasher(config.argon2),
    sessions: new Sessions(db, now),
    throttle: new Throttle(db, now),
    turnstile: overrides.turnstile ?? createTurnstileVerifier(config.turnstileSecret, config.appHost, fetch, 5000, (line) => overrides.log?.(line)),
    webauthn: overrides.webauthn ?? simpleWebAuthn,
    log: overrides.log ?? ((line) => console.error(line)),
  };
}
