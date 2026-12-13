import { get, run, type Db } from "../db";
import { charLength } from "../http/validate";
import { DEFAULT_LEDGER_TZ } from "../lib/ledger-time";

/**
 * Ledger timezone setting (contract v1.6 items 1-4, §5.6, §7). The value lives in settings.ledger_timezone and is
 * read on every request that splits days, so changing it re-splits all history (nothing is cached or stored).
 */
export const LEDGER_TZ_MAX = 64;

let supported: readonly string[] | null = null;
let supportedSet: ReadonlySet<string> | null = null;

/** The server's Intl.supportedValuesOf('timeZone') list, in that order (contract §5.6). */
export function supportedTimezones(): readonly string[] {
  if (!supported) {
    supported = Object.freeze([...Intl.supportedValuesOf("timeZone")]);
    supportedSet = new Set(supported);
  }
  return supported;
}

function isSupported(name: string): boolean {
  supportedTimezones();
  return supportedSet!.has(name);
}

/**
 * The canonical name for an input, or null when it is not acceptable (contract §5.6 rules 1-4):
 * 1. it must be a non-empty string of at most 64 characters that contains "/" (EST, GB, UTC are rejected here,
 *    before ICU sees them);
 * 2. ICU must recognise it as a time zone;
 * 3. the name ICU resolves it to must be in supportedTimezones() (this rejects fixed offsets, Etc/* and UTC).
 */
export function canonicalTimezone(input: unknown): string | null {
  if (typeof input !== "string" || input === "" || charLength(input) > LEDGER_TZ_MAX) return null;
  if (!input.includes("/")) return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en", { timeZone: input }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  return isSupported(resolved) ? resolved : null;
}

export function ledgerTimezone(db: Db): string {
  return get<{ value: string }>(db, "SELECT value FROM settings WHERE key='ledger_timezone'")?.value ?? DEFAULT_LEDGER_TZ;
}

export function setLedgerTimezone(db: Db, name: string): void {
  run(db, "INSERT INTO settings(key, value) VALUES ('ledger_timezone', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", name);
}
