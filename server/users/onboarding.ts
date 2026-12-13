import type { Db } from "../db";
import { get } from "../db";

/**
 * onboarding.hasClockedIn for GET /api/me. time_entries arrives with M2; until its migration exists this is
 * false. Once the table exists the same query answers it, so M2 needs no change here.
 */
export function hasClockedIn(db: Db, userId: string): boolean {
  const table = get(db, "SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='time_entries'");
  if (!table) return false;
  return !!get(db, "SELECT 1 AS x FROM time_entries WHERE user_id=? LIMIT 1", userId);
}

/** The current ledger timezone; owned by settings/ledger-timezone (M3), re-exported for existing callers. */
export { ledgerTimezone } from "../settings/ledger-timezone";
