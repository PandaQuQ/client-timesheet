import { Router, type Response } from "express";
import type { SessionState, TotpConfirmResponse, TotpEnrollResponse, WebauthnRegisterVerifyResponse } from "../../shared/contract";
import { get, run, tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, tooManyAttempts, validationFailed } from "../http/errors";
import { body, requireSession } from "../http/guards";
import { sha256Hex } from "../lib/crypto";
import { isoSeconds } from "../lib/time";
import { cleanupAfterRemoval, hasSecondFactor, mfaState, recoveryCodesForFirstFactor } from "../mfa/mfa";
import { regenerateRecoveryCodes } from "../mfa/recovery";
import { decryptSecret, encryptSecret, generateSecret, base32Encode, otpauthUri, verifyTotp } from "../mfa/totp";
import {
  b64url,
  findLiveCredentialByRawId,
  insertCredential,
  liveCredentials,
  storeChallenge,
  takeChallenge,
  transportsOf,
} from "../mfa/webauthn";
import type { Services } from "../services";
import { RULES, keys } from "../throttle/throttle";
import type { UserRow } from "../users/users";
import { assertMfaNotLocked, mfaFailure, mfaSuccess } from "./auth";
import { audit, setRotatedCookie } from "./shared";
import { csrfTokenFor } from "../auth/csrf";

const ENROLL_STATES: SessionState[] = ["enroll_required", "active"];

/**
 * After a factor is stored. An enroll_required session becomes active with a NEW session token (session
 * fixation, PM 2026-12-13 / contract v1.3); the returned csrfToken is always present and, after an upgrade,
 * belongs to the new token.
 */
function finishEnrolment(s: Services, res: Response): string {
  const { user, session } = authed(res);
  if (session.state !== "enroll_required") return csrfTokenFor(s.config.csrfHmacKey, session.id_hash);
  const { token, idHash } = s.sessions.activate(session, user.role);
  setRotatedCookie(res, token, user.role);
  session.id_hash = idHash;
  session.state = "active";
  return csrfTokenFor(s.config.csrfHmacKey, idHash);
}

/** v1.3 adds csrfToken to the v1.2 responses (shared/contract.ts follows in its own PR). */
type WithCsrf<T> = T & { csrfToken: string };

/** Admins may never drop their last factor (409 mfa_last_method); employees may. */
function assertNotLastFactor(s: Services, user: UserRow, removing: "totp" | "webauthn"): void {
  if (user.role !== "admin") return;
  const st = mfaState(s.db, user.id);
  const left = (removing === "totp" ? 0 : st.totp ? 1 : 0) + (removing === "webauthn" ? liveCredentials(s.db, user.id).length - 1 : st.webauthn ? 1 : 0);
  if (left <= 0) throw new ApiError("mfa_last_method");
}

/** Current password check for sensitive changes; failures count like login failures on the account key. */
async function requirePassword(s: Services, user: UserRow, password: string): Promise<void> {
  const key = keys.loginAccount(sha256Hex(user.email));
  s.throttle.assertNotLocked([key]);
  if (!(await s.hasher.verify(user.password_hash, password))) {
    if (s.throttle.fail(key, RULES.loginAccount)) throw tooManyAttempts(RULES.loginAccount.lockMs);
    throw new ApiError("invalid_credentials");
  }
}

export function mfaRoutes(s: Services): Router {
  const r = Router();
  const enroll = requireSession(s, ENROLL_STATES);

  // ----- TOTP (contract 3.1) -----
  r.post("/auth/totp/enroll", enroll, h((req, res) => {
    body(req, res, {});
    const { user } = authed(res);
    if (get(s.db, "SELECT 1 AS x FROM user_totp WHERE user_id=? AND confirmed_at IS NOT NULL", user.id)) throw validationFailed("totp");
    const secret = generateSecret();
    run(
      s.db,
      "INSERT INTO user_totp(user_id, secret_enc, confirmed_at, last_used_step, created_at) VALUES (?,?,NULL,0,?) ON CONFLICT(user_id) DO UPDATE SET secret_enc=excluded.secret_enc, last_used_step=0, created_at=excluded.created_at",
      user.id, encryptSecret(s.config.totpEncKey, user.id, secret), isoSeconds(s.now()),
    );
    const b32 = base32Encode(secret);
    const out: TotpEnrollResponse = { secret: b32, otpauthUri: otpauthUri(s.config.appName, user.email, b32) };
    res.json(out);
  }));

  r.post("/auth/totp/confirm", enroll, h((req, res) => {
    const b = body<{ code: string }>(req, res, { code: { type: "string", max: 32 } });
    const { user } = authed(res);
    const key = keys.mfaUser(user.id);
    s.throttle.assertNotLocked([key]);
    const out = tx(s.db, () => {
      const row = get<{ secret_enc: string; last_used_step: number }>(s.db, "SELECT secret_enc, last_used_step FROM user_totp WHERE user_id=? AND confirmed_at IS NULL", user.id);
      if (!row) return null;
      const now = s.now();
      const step = verifyTotp(decryptSecret(s.config.totpEncKey, user.id, row.secret_enc), b.code.trim(), now, row.last_used_step);
      if (step === null) return null;
      const before = mfaState(s.db, user.id);
      const recoveryCodes = recoveryCodesForFirstFactor(s.db, now, user.id, before);
      const confirmedAt = isoSeconds(now);
      run(s.db, "UPDATE user_totp SET confirmed_at=?, last_used_step=? WHERE user_id=?", confirmedAt, step, user.id);
      audit(s, res, { action: "mfa.totp.enrolled", targetKind: "user", targetId: user.id, meta: { firstFactor: recoveryCodes !== null } });
      const csrfToken = finishEnrolment(s, res);
      s.throttle.reset(key);
      return { confirmedAt, recoveryCodes, csrfToken } satisfies WithCsrf<TotpConfirmResponse>;
    });
    if (!out) {
      if (s.throttle.fail(key, RULES.mfaUser)) throw tooManyAttempts(RULES.mfaUser.lockMs);
      throw new ApiError("invalid_mfa_code");
    }
    res.json(out);
  }));

  r.delete("/auth/totp", enroll, h(async (req, res) => {
    const b = body<{ currentPassword: string }>(req, res, { currentPassword: { type: "string", max: 1024 } });
    const { user } = authed(res);
    await requirePassword(s, user, b.currentPassword);
    tx(s.db, () => {
      if (!get(s.db, "SELECT 1 AS x FROM user_totp WHERE user_id=? AND confirmed_at IS NOT NULL", user.id)) throw new ApiError("not_found");
      assertNotLastFactor(s, user, "totp");
      run(s.db, "DELETE FROM user_totp WHERE user_id=?", user.id);
      cleanupAfterRemoval(s.db, user.id);
      audit(s, res, { action: "mfa.totp.removed", targetKind: "user", targetId: user.id });
    });
    res.status(204).end();
  }));

  // ----- Passkeys (contract 3.2) -----
  r.post("/auth/webauthn/register/options", enroll, h(async (req, res) => {
    body(req, res, {});
    const { user } = authed(res);
    const { options, challenge } = await s.webauthn.registrationOptions({
      rpName: s.config.appName,
      rpId: s.config.webauthnRpId,
      userId: user.id,
      userName: user.email,
      userDisplayName: user.display_name,
      exclude: liveCredentials(s.db, user.id).map((c) => ({ id: b64url(c.credential_id), transports: transportsOf(c) })),
    });
    storeChallenge(s.db, s.now(), user.id, "webauthn_register", challenge);
    res.json(options);
  }));

  r.post("/auth/webauthn/register/verify", enroll, h(async (req, res) => {
    const b = body<{ response: unknown; name?: string | null }>(req, res, {
      response: { type: "json" },
      name: { type: "string", max: 60, optional: true, nullable: true, trim: true },
    });
    const { user } = authed(res);
    const challenge = takeChallenge(s.db, s.now(), user.id, "webauthn_register");
    const verified = challenge
      ? await s.webauthn.verifyRegistration({ response: b.response, challenge, origin: s.config.webauthnOrigin, rpId: s.config.webauthnRpId })
      : null;
    if (!verified) throw new ApiError("invalid_mfa_code");
    const out = tx(s.db, () => {
      if (findLiveCredentialByRawId(s.db, verified.credentialId)) throw new ApiError("invalid_mfa_code");
      const now = s.now();
      const recoveryCodes = recoveryCodesForFirstFactor(s.db, now, user.id, mfaState(s.db, user.id));
      const row = insertCredential(s.db, now, user.id, verified, b.name || null);
      audit(s, res, { action: "mfa.passkey.added", targetKind: "webauthn_credential", targetId: row.id, meta: { firstFactor: recoveryCodes !== null } });
      const csrfToken = finishEnrolment(s, res);
      return { id: row.id, createdAt: row.created_at, recoveryCodes, csrfToken } satisfies WithCsrf<WebauthnRegisterVerifyResponse>;
    });
    res.json(out);
  }));

  r.post("/auth/webauthn/authenticate/options", requireSession(s, ["mfa_pending", "active"]), h(async (req, res) => {
    body(req, res, {});
    const { user } = authed(res);
    const creds = liveCredentials(s.db, user.id);
    if (!creds.length) throw new ApiError("not_found");
    const { options, challenge } = await s.webauthn.authenticationOptions({
      rpId: s.config.webauthnRpId,
      allow: creds.map((c) => ({ id: b64url(c.credential_id), transports: transportsOf(c) })),
    });
    storeChallenge(s.db, s.now(), user.id, "webauthn_auth", challenge);
    res.json(options);
  }));

  r.post("/auth/webauthn/authenticate/verify", requireSession(s, ["mfa_pending"]), h(async (req, res) => {
    const b = body<{ response: unknown }>(req, res, { response: { type: "json" } });
    assertMfaNotLocked(s, res);
    const ok = await verifyPasskeyAssertion(s, res, b.response);
    if (!ok) mfaFailure(s, res, "webauthn");
    res.json(tx(s.db, () => mfaSuccess(s, res, "webauthn")));
  }));

  r.get("/auth/webauthn/credentials", enroll, h((_req, res) => {
    const { user } = authed(res);
    const items = liveCredentials(s.db, user.id).map((c) => ({ id: c.id, name: c.name, transports: transportsOf(c), createdAt: c.created_at, lastUsedAt: c.last_used_at }));
    res.json({ items, nextCursor: null });
  }));

  r.delete("/auth/webauthn/credentials/:id", enroll, h((req, res) => {
    const { user } = authed(res);
    tx(s.db, () => {
      const row = get<{ id: string }>(s.db, "SELECT id FROM webauthn_credentials WHERE id=? AND user_id=? AND revoked_at IS NULL", String(req.params.id), user.id);
      if (!row) throw new ApiError("not_found");
      assertNotLastFactor(s, user, "webauthn");
      run(s.db, "UPDATE webauthn_credentials SET revoked_at=? WHERE id=?", isoSeconds(s.now()), row.id);
      cleanupAfterRemoval(s.db, user.id);
      audit(s, res, { action: "mfa.passkey.removed", targetKind: "webauthn_credential", targetId: row.id });
    });
    res.status(204).end();
  }));

  // ----- Recovery codes (contract 3.2 table): current password + one valid second step -----
  r.post("/auth/recovery-codes/regenerate", requireSession(s), h(async (req, res) => {
    const b = body<{ currentPassword: string; totpCode?: string; webauthnResponse?: unknown }>(req, res, {
      currentPassword: { type: "string", max: 1024 },
      totpCode: { type: "string", max: 32, optional: true },
      webauthnResponse: { type: "json", optional: true },
    });
    if ((b.totpCode === undefined) === (b.webauthnResponse === undefined)) throw validationFailed("totpCode");
    const { user } = authed(res);
    if (!hasSecondFactor(mfaState(s.db, user.id))) throw new ApiError("not_found");
    await requirePassword(s, user, b.currentPassword);
    const key = keys.mfaUser(user.id);
    s.throttle.assertNotLocked([key]);
    let ok = false;
    if (b.totpCode !== undefined) {
      ok = tx(s.db, () => {
        const row = get<{ secret_enc: string; last_used_step: number }>(s.db, "SELECT secret_enc, last_used_step FROM user_totp WHERE user_id=? AND confirmed_at IS NOT NULL", user.id);
        const step = row ? verifyTotp(decryptSecret(s.config.totpEncKey, user.id, row.secret_enc), b.totpCode!.trim(), s.now(), row.last_used_step) : null;
        if (step === null) return false;
        run(s.db, "UPDATE user_totp SET last_used_step=? WHERE user_id=?", step, user.id);
        return true;
      });
    } else {
      ok = await verifyPasskeyAssertion(s, res, b.webauthnResponse);
    }
    if (!ok) {
      audit(s, res, { action: "auth.mfa.failure", targetKind: "user", targetId: user.id, meta: { purpose: "recovery_regenerate" } });
      if (s.throttle.fail(key, RULES.mfaUser)) throw tooManyAttempts(RULES.mfaUser.lockMs);
      throw new ApiError("invalid_mfa_code");
    }
    const recoveryCodes = tx(s.db, () => {
      const codes = regenerateRecoveryCodes(s.db, s.now(), user.id);
      audit(s, res, { action: "mfa.recovery.regenerated", targetKind: "user", targetId: user.id });
      return codes;
    });
    s.throttle.reset(key);
    res.json({ recoveryCodes });
  }));

  return r;
}

/** Verifies an assertion against the user's live passkey and the one-time challenge; updates sign_count. */
async function verifyPasskeyAssertion(s: Services, res: Response, response: unknown): Promise<boolean> {
  const { user } = authed(res);
  const challenge = takeChallenge(s.db, s.now(), user.id, "webauthn_auth");
  const rawId = response && typeof response === "object" ? (response as { id?: unknown }).id : undefined;
  const cred = typeof rawId === "string" ? findLiveCredentialByRawId(s.db, rawId) : undefined;
  if (!challenge || !cred || cred.user_id !== user.id) return false;
  const result = await s.webauthn.verifyAuthentication({
    response,
    challenge,
    origin: s.config.webauthnOrigin,
    rpId: s.config.webauthnRpId,
    credential: { id: b64url(cred.credential_id), publicKey: cred.public_key, counter: cred.sign_count, transports: transportsOf(cred) },
  });
  if (!result) return false;
  run(s.db, "UPDATE webauthn_credentials SET sign_count=?, last_used_at=? WHERE id=?", result.newCounter, isoSeconds(s.now()), cred.id);
  return true;
}
