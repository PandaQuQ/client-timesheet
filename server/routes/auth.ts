import { Router } from "express";
import type {
  LoginResponse,
  MfaResponse,
  RegisterCheckResponse,
  RegisterResponse,
  Role,
  SessionState,
} from "../../shared/contract";
import { csrfTokenFor } from "../auth/csrf";
import { assertPasswordPolicy } from "../auth/passwords";
import { readSessionCookie } from "../auth/sessions";
import { consumeCode, findUsableCode } from "../codes/registration-codes";
import { get, run, tx } from "../db";
import { authed, ctx, h } from "../http/context";
import { ApiError, tooManyAttempts, validationFailed } from "../http/errors";
import { body, publicWrite, requireSession } from "../http/guards";
import { isValidTimezone, normalizeEmail } from "../http/validate";
import { sha256Hex } from "../lib/crypto";
import { isoSeconds } from "../lib/time";
import { hasSecondFactor, methodsOf, mfaState } from "../mfa/mfa";
import { consumeRecoveryCode } from "../mfa/recovery";
import { decryptSecret, verifyTotp } from "../mfa/totp";
import type { Services } from "../services";
import { RULES, keys } from "../throttle/throttle";
import { cleanDisplayName, findUserByEmail, findUserById, insertUser, toSessionUser, type UserRow } from "../users/users";
import { audit, clearCookie, requireTurnstile, setRotatedCookie, startSession } from "./shared";
import type { Response } from "express";

const ALL_STATES: SessionState[] = ["mfa_pending", "enroll_required", "active"];

/** Records a failed code attempt (precheck, redeem, reset) against the shared per-IP limit; 429 when it locks. */
function codeFailure(s: Services, res: Response): never {
  const key = keys.codeIp(ctx(res).ipKey);
  if (s.throttle.fail(key, RULES.codeIp)) {
    // regcode.failed is written once per lock, carrying the merged count (contract 1.10).
    audit(s, res, { action: "regcode.failed", meta: { failures: RULES.codeIp.threshold, ipKey: ctx(res).ipKey } });
    throw tooManyAttempts(RULES.codeIp.lockMs);
  }
  throw new ApiError("invalid_code");
}

/** The state a fresh password login lands in (contract section 3 login flow). */
export function loginState(s: Services, user: UserRow): SessionState {
  if (hasSecondFactor(mfaState(s.db, user.id))) return "mfa_pending";
  if (user.role === "admin") return "enroll_required";
  return "active";
}

/**
 * Shared MFA-step failure: counts against mfa:user:<id>; on lock the mfa_pending session is destroyed (contract 8).
 */
export function mfaFailure(s: Services, res: Response, method: string): never {
  const { user, session } = authed(res);
  audit(s, res, { action: "auth.mfa.failure", targetKind: "user", targetId: user.id, meta: { method } });
  if (s.throttle.fail(keys.mfaUser(user.id), RULES.mfaUser)) {
    s.sessions.revoke(session.id_hash);
    clearCookie(res);
    audit(s, res, { action: "auth.lockout", targetKind: "user", targetId: user.id, meta: { scope: "mfa" } });
    throw tooManyAttempts(RULES.mfaUser.lockMs);
  }
  throw new ApiError("invalid_mfa_code");
}

/** MFA step passed: session rotates to a fresh active one; returns the response body. */
export function mfaSuccess(s: Services, res: Response, method: string): MfaResponse {
  const { user, session } = authed(res);
  s.throttle.reset(keys.mfaUser(user.id));
  const { token, idHash } = s.sessions.activate(session, user.role, user.session_timeout_hours);
  setRotatedCookie(res, token, user.role, user.session_timeout_hours);
  audit(s, res, { action: "auth.mfa.success", targetKind: "user", targetId: user.id, meta: { method } });
  return { state: "active", csrfToken: csrfTokenFor(s.config.csrfHmacKey, idHash) };
}

/** Before an MFA step: a locked user loses the partial session and gets 429. */
export function assertMfaNotLocked(s: Services, res: Response): void {
  const { user, session } = authed(res);
  const ms = s.throttle.remaining([keys.mfaUser(user.id)]);
  if (ms > 0) {
    s.sessions.revoke(session.id_hash);
    clearCookie(res);
    throw tooManyAttempts(ms);
  }
}

export function authRoutes(s: Services): Router {
  const r = Router();
  const pub = publicWrite(s);

  r.post("/auth/login", pub, h(async (req, res) => {
    const b = body<{ email: string; password: string; turnstileToken: string }>(req, res, {
      email: { type: "string", max: 254 },
      password: { type: "string", max: 1024 },
      turnstileToken: { type: "string", max: 2048 },
    });
    const email = b.email.trim().toLowerCase();
    const emailHash = sha256Hex(email);
    const acctKey = keys.loginAccount(emailHash);
    const ipKey = keys.loginIp(ctx(res).ipKey);
    s.throttle.assertNotLocked([acctKey, ipKey]);
    await requireTurnstile(s, res, b.turnstileToken);

    const user = findUserByEmail(s.db, email);
    const ok = (await s.hasher.verify(user?.password_hash ?? null, b.password)) && user?.status === "active";
    if (!ok || !user) {
      audit(s, res, { action: "auth.login.failure", actorUserId: null, meta: { emailHash } });
      const lockedAcct = s.throttle.fail(acctKey, RULES.loginAccount);
      const lockedIp = s.throttle.fail(ipKey, RULES.loginIp);
      if (lockedAcct || lockedIp) {
        audit(s, res, { action: "auth.lockout", actorUserId: null, meta: { scope: lockedAcct ? "account" : "ip", emailHash } });
        throw tooManyAttempts(s.throttle.remaining([acctKey, ipKey]));
      }
      throw new ApiError("invalid_credentials");
    }
    s.throttle.reset(acctKey);
    if (s.hasher.needsRehash(user.password_hash)) {
      run(s.db, "UPDATE users SET password_hash=?, updated_at=? WHERE id=?", await s.hasher.hash(b.password), isoSeconds(s.now()), user.id);
    }
    // A new login replaces whatever session this browser had.
    const old = s.sessions.find(readSessionCookie(req.headers.cookie));
    if (old) s.sessions.revoke(old.id_hash);

    const state = loginState(s, user);
    const { csrfToken } = startSession(s, res, user.id, user.role, state, user.session_timeout_hours);
    audit(s, res, { action: "auth.login.success", actorUserId: user.id, targetKind: "user", targetId: user.id, meta: { state } });
    const out: LoginResponse = { state, methods: state === "mfa_pending" ? methodsOf(mfaState(s.db, user.id)) : [], csrfToken };
    res.json(out);
  }));

  r.post("/auth/register/check", pub, h(async (req, res) => {
    const b = body<{ code: string; turnstileToken: string }>(req, res, {
      code: { type: "string", max: 100 },
      turnstileToken: { type: "string", max: 2048 },
    });
    s.throttle.assertNotLocked([keys.codeIp(ctx(res).ipKey)]);
    await requireTurnstile(s, res, b.turnstileToken);
    const row = findUsableCode(s.db, s.now(), b.code);
    if (!row) codeFailure(s, res);
    const out: RegisterCheckResponse =
      row.kind === "signup"
        ? { kind: "signup", presetRole: row.preset_role ?? "employee", presetDisplayName: row.preset_display_name }
        : { kind: "password_reset" };
    res.json(out);
  }));

  r.post("/auth/register", pub, h(async (req, res) => {
    const b = body<{ code: string; email: string; displayName: string; password: string; timezone: string; turnstileToken: string }>(req, res, {
      code: { type: "string", max: 100 },
      email: { type: "string", max: 254 },
      displayName: { type: "string", max: 200 },
      password: { type: "string", max: 1024 },
      timezone: { type: "string", max: 64 },
      turnstileToken: { type: "string", max: 2048 },
    });
    s.throttle.assertNotLocked([keys.codeIp(ctx(res).ipKey)]);
    await requireTurnstile(s, res, b.turnstileToken);
    const email = normalizeEmail(b.email);
    if (!email) throw validationFailed("email");
    const displayName = cleanDisplayName(b.displayName);
    if (!isValidTimezone(b.timezone)) throw validationFailed("timezone");
    assertPasswordPolicy(b.password, email);
    const passwordHash = await s.hasher.hash(b.password);

    // Contract section 2: one BEGIN IMMEDIATE; any failure (email_taken, display_name_taken) rolls back and the code stays unused.
    let user: UserRow;
    try {
      user = tx(s.db, () => {
        const now = s.now();
        const code = consumeCode(s.db, now, b.code, "signup");
        if (!code) throw new ApiError("invalid_code");
        const role: Role = code.preset_role ?? "employee";
        const u = insertUser(s.db, now, { email, displayName, role, passwordHash, timezone: b.timezone, createdViaCodeId: code.id, positionId: code.preset_position_id ?? null });
        run(s.db, "UPDATE registration_codes SET used_by=? WHERE id=?", u.id, code.id);
        audit(s, res, { action: "regcode.redeemed", actorUserId: u.id, targetKind: "registration_code", targetId: code.id, meta: { kind: "signup" } });
        audit(s, res, { action: "user.created", actorUserId: u.id, targetKind: "user", targetId: u.id, after: { role, displayName, timezone: b.timezone }, meta: { codeId: code.id } });
        return u;
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_code") codeFailure(s, res);
      throw e;
    }
    const state: SessionState = user.role === "admin" ? "enroll_required" : "active";
    const { csrfToken } = startSession(s, res, user.id, user.role, state, user.session_timeout_hours);
    const out: RegisterResponse = { user: toSessionUser(user, s.db), session: { state }, csrfToken };
    res.status(201).json(out);
  }));

  r.post("/auth/password/reset", pub, h(async (req, res) => {
    const b = body<{ code: string; newPassword: string; turnstileToken: string }>(req, res, {
      code: { type: "string", max: 100 },
      newPassword: { type: "string", max: 1024 },
      turnstileToken: { type: "string", max: 2048 },
    });
    s.throttle.assertNotLocked([keys.codeIp(ctx(res).ipKey)]);
    await requireTurnstile(s, res, b.turnstileToken);
    const row = findUsableCode(s.db, s.now(), b.code);
    if (!row || row.kind !== "password_reset" || !row.target_user_id) codeFailure(s, res);
    const target = findUserById(s.db, row.target_user_id)!;
    assertPasswordPolicy(b.newPassword, target.email);
    const passwordHash = await s.hasher.hash(b.newPassword);
    try {
      tx(s.db, () => {
        const now = s.now();
        const code = consumeCode(s.db, now, b.code, "password_reset");
        if (!code || code.target_user_id !== target.id) throw new ApiError("invalid_code");
        run(s.db, "UPDATE registration_codes SET used_by=? WHERE id=?", target.id, code.id);
        run(s.db, "UPDATE users SET password_hash=?, updated_at=? WHERE id=?", passwordHash, isoSeconds(now), target.id);
        const revoked = s.sessions.revokeAll(target.id);
        const actor = { actorUserId: null, actorKind: "anonymous" as const };
        audit(s, res, { ...actor, action: "regcode.redeemed", targetKind: "registration_code", targetId: code.id, meta: { kind: "password_reset", target_user_id: target.id } });
        audit(s, res, { ...actor, action: "user.password_reset", targetKind: "user", targetId: target.id, meta: { codeId: code.id } });
        audit(s, res, { ...actor, action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count: revoked, reason: "password_reset" } });
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_code") codeFailure(s, res);
      throw e;
    }
    res.status(204).end();
  }));

  r.post("/auth/logout", requireSession(s, ALL_STATES), h((_req, res) => {
    const { user, session } = authed(res);
    s.sessions.revoke(session.id_hash);
    clearCookie(res);
    audit(s, res, { action: "auth.logout", targetKind: "user", targetId: user.id });
    res.status(204).end();
  }));

  r.post("/auth/logout-all", requireSession(s), h((_req, res) => {
    const { user } = authed(res);
    const count = s.sessions.revokeAll(user.id);
    clearCookie(res);
    audit(s, res, { action: "auth.logout_all", targetKind: "user", targetId: user.id, meta: { count } });
    res.status(204).end();
  }));

  r.post("/auth/password", requireSession(s), h(async (req, res) => {
    const b = body<{ currentPassword: string; newPassword: string }>(req, res, {
      currentPassword: { type: "string", max: 1024 },
      newPassword: { type: "string", max: 1024 },
    });
    const { user, session } = authed(res);
    const acctKey = keys.loginAccount(sha256Hex(user.email));
    s.throttle.assertNotLocked([acctKey]);
    if (!(await s.hasher.verify(user.password_hash, b.currentPassword))) {
      if (s.throttle.fail(acctKey, RULES.loginAccount)) throw tooManyAttempts(RULES.loginAccount.lockMs);
      throw new ApiError("invalid_credentials");
    }
    assertPasswordPolicy(b.newPassword, user.email);
    const hash = await s.hasher.hash(b.newPassword);
    tx(s.db, () => {
      run(s.db, "UPDATE users SET password_hash=?, updated_at=? WHERE id=?", hash, isoSeconds(s.now()), user.id);
      const count = s.sessions.revokeAll(user.id, session.id_hash);
      audit(s, res, { action: "auth.password_changed", targetKind: "user", targetId: user.id, meta: { otherSessionsRevoked: count } });
    });
    res.status(204).end();
  }));

  r.post("/auth/mfa/totp", requireSession(s, ["mfa_pending"]), h((req, res) => {
    const b = body<{ code: string }>(req, res, { code: { type: "string", max: 32 } });
    assertMfaNotLocked(s, res);
    const { user } = authed(res);
    const out = tx(s.db, () => {
      const row = get<{ secret_enc: string; last_used_step: number }>(s.db, "SELECT secret_enc, last_used_step FROM user_totp WHERE user_id=? AND confirmed_at IS NOT NULL", user.id);
      const step = row ? verifyTotp(decryptSecret(s.config.totpEncKey, user.id, row.secret_enc), b.code.trim(), s.now(), row.last_used_step) : null;
      if (step === null) return null;
      run(s.db, "UPDATE user_totp SET last_used_step=? WHERE user_id=? AND last_used_step < ?", step, user.id, step);
      return mfaSuccess(s, res, "totp");
    });
    if (!out) mfaFailure(s, res, "totp");
    res.json(out);
  }));

  r.post("/auth/mfa/recovery", requireSession(s, ["mfa_pending"]), h((req, res) => {
    const b = body<{ code: string }>(req, res, { code: { type: "string", max: 64 } });
    assertMfaNotLocked(s, res);
    const { user } = authed(res);
    const out = tx(s.db, () => {
      if (!consumeRecoveryCode(s.db, s.now(), user.id, b.code)) return null;
      audit(s, res, { action: "mfa.recovery.used", targetKind: "user", targetId: user.id });
      return mfaSuccess(s, res, "recovery");
    });
    if (!out) mfaFailure(s, res, "recovery");
    res.json(out);
  }));

  return r;
}
