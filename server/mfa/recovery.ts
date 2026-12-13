import type { Db } from "../db";
import { get, run } from "../db";
import { groupCode, normalizeCode, randomCrockford } from "../lib/crockford";
import { sha256Hex } from "../lib/crypto";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";

/** 10 codes of 16 Crockford characters (80 bits), shown as XXXX-XXXX-XXXX-XXXX; stored as SHA-256 only. */
export const RECOVERY_COUNT = 10;
const RECOVERY_LENGTH = 16;

/** Replaces all of the user's recovery codes and returns the new plaintext (shown once). */
export function regenerateRecoveryCodes(db: Db, nowMs: number, userId: string): string[] {
  run(db, "DELETE FROM recovery_codes WHERE user_id=?", userId);
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_COUNT; i++) {
    const plain = randomCrockford(RECOVERY_LENGTH);
    run(db, "INSERT INTO recovery_codes(id, user_id, code_hash, created_at) VALUES (?,?,?,?)", ulid(nowMs), userId, sha256Hex(plain), isoSeconds(nowMs));
    codes.push(groupCode(plain, 4));
  }
  return codes;
}

/** Single use: true only when an unused matching code was marked used by this call. */
export function consumeRecoveryCode(db: Db, nowMs: number, userId: string, input: string): boolean {
  const n = normalizeCode(input, RECOVERY_LENGTH);
  if (!n) return false;
  return run(db, "UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL", isoSeconds(nowMs), userId, sha256Hex(n)) === 1;
}

export function unusedRecoveryCount(db: Db, userId: string): number {
  return get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=? AND used_at IS NULL", userId)!.n;
}

export function deleteRecoveryCodes(db: Db, userId: string): void {
  run(db, "DELETE FROM recovery_codes WHERE user_id=?", userId);
}
