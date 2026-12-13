import type { Db } from "../db";
import { get, run } from "../db";
import { isoSeconds } from "../lib/time";
import type { MfaMethod } from "../../shared/contract";
import { deleteRecoveryCodes, regenerateRecoveryCodes, unusedRecoveryCount } from "./recovery";

export interface MfaState {
  totp: boolean;
  webauthn: boolean;
  recoveryLeft: number;
}

export function mfaState(db: Db, userId: string): MfaState {
  const totp = !!get(db, "SELECT 1 AS x FROM user_totp WHERE user_id=? AND confirmed_at IS NOT NULL", userId);
  const webauthn = !!get(db, "SELECT 1 AS x FROM webauthn_credentials WHERE user_id=? AND revoked_at IS NULL", userId);
  return { totp, webauthn, recoveryLeft: unusedRecoveryCount(db, userId) };
}

/** A real second factor (TOTP or passkey). Recovery codes alone do not count. */
export const hasSecondFactor = (s: MfaState) => s.totp || s.webauthn;

/** Methods usable at the login MFA step; recovery only while unused codes remain. */
export function methodsOf(s: MfaState): MfaMethod[] {
  const m: MfaMethod[] = [];
  if (s.totp) m.push("totp");
  if (s.webauthn) m.push("webauthn");
  if (hasSecondFactor(s) && s.recoveryLeft > 0) m.push("recovery");
  return m;
}

/**
 * Called inside the enrolment transaction BEFORE the new factor is stored: when the user had no factor yet,
 * issues the 10 recovery codes (plaintext returned once); otherwise null (contract 5.1 v1.2).
 */
export function recoveryCodesForFirstFactor(db: Db, nowMs: number, userId: string, before: MfaState): string[] | null {
  return hasSecondFactor(before) ? null : regenerateRecoveryCodes(db, nowMs, userId);
}

/** After removing a factor: when none is left (employees only), the recovery codes go too. */
export function cleanupAfterRemoval(db: Db, userId: string): void {
  if (!hasSecondFactor(mfaState(db, userId))) deleteRecoveryCodes(db, userId);
}

/** Admin or CLI reset: TOTP removed, passkeys revoked, recovery codes deleted. Sessions are revoked by the caller. */
/**
 * Clears every second factor of a user: the TOTP authenticator, all passkeys (marked revoked) and all recovery
 * codes, and consumes pending MFA challenges. Returns true when the user had any second factor before (a TOTP row,
 * an unrevoked passkey or an unused recovery code); contract §5.2 v1.7 (B2) writes mfa.reset_by_admin only then.
 */
export function resetMfa(db: Db, nowMs: number, userId: string): boolean {
  const recovery = unusedRecoveryCount(db, userId);
  const totp = run(db, "DELETE FROM user_totp WHERE user_id=?", userId);
  const passkeys = run(db, "UPDATE webauthn_credentials SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", isoSeconds(nowMs), userId);
  deleteRecoveryCodes(db, userId);
  run(db, "UPDATE auth_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL", isoSeconds(nowMs), userId);
  return totp + passkeys + recovery > 0;
}
