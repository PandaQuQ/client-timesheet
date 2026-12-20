import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, PASSWORD, totpNow, type Harness } from "./test-support";
import { adminCreate, at, clockIn, errCode, errField, withM2, type M2 } from "./m2-test-helpers";

/** Contract v1.6 items 6-10 and v1.7 B2/B3/B4/B7 (M3): member management on the existing §5.2 endpoints. */

const login = async (h: Harness, email: string) => {
  const c = new Client(h);
  const r = await c.post("/api/auth/login", { email, password: PASSWORD, turnstileToken: "t" });
  return { c, state: r.body?.state as string | undefined, status: r.status };
};
const patchUser = (t: M2, id: string, b: unknown) => t.admin.client.req("PATCH", "/api/users/" + id, b);
/** Audit actions in insertion order (audit ids are random, so order by rowid). */
const auditActions = (h: Harness): string[] => (h.s.db.prepare("SELECT action FROM audit_log ORDER BY rowid").all() as { action: string }[]).map((r) => r.action);
const userRow = (h: Harness, id: string) => h.s.db.prepare("SELECT role, status, display_name, mfa_required, updated_at FROM users WHERE id=?").get(id) as Record<string, unknown>;
const secondFactorCounts = (h: Harness, id: string) => ({
  totp: (h.s.db.prepare("SELECT COUNT(*) AS n FROM user_totp WHERE user_id=?").get(id) as { n: number }).n,
  recovery: (h.s.db.prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=? AND used_at IS NULL").get(id) as { n: number }).n,
});

async function enrolTotp(h: Harness, c: Client): Promise<void> {
  const secret = (await c.post("/api/auth/totp/enroll")).body.secret as string;
  const r = await c.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
  assert.equal(r.status, 200);
}

test("B2: MFA reset clears TOTP and recovery codes, revokes sessions, and an employee then logs in straight to active", () =>
  withM2(async (t) => {
    await enrolTotp(t.h, t.amy.client);
    assert.deepEqual(secondFactorCounts(t.h, t.amy.userId).totp, 1);
    assert.ok(secondFactorCounts(t.h, t.amy.userId).recovery > 0);
    const before = auditActions(t.h).length;
    assert.equal((await t.admin.client.post("/api/users/" + t.amy.userId + "/mfa/reset")).status, 204);
    assert.deepEqual(secondFactorCounts(t.h, t.amy.userId), { totp: 0, recovery: 0 });
    assert.equal((await t.amy.client.get("/api/me")).status, 401);
    assert.deepEqual(auditActions(t.h).slice(before), ["mfa.reset_by_admin", "user.sessions_revoked"]);
    const meta = JSON.parse((t.h.s.db.prepare("SELECT meta FROM audit_log WHERE action='user.sessions_revoked' ORDER BY rowid DESC LIMIT 1").get() as { meta: string }).meta);
    assert.deepEqual([meta.count, meta.reason], [1, "mfa_reset"]);
    assert.equal((await login(t.h, "amy@example.test")).state, "active");
  }));

test("B2: MFA reset of an admin sends them to enroll_required on the next login", () =>
  withM2(async (t) => {
    assert.equal((await patchUser(t, t.amy.userId, { role: "admin" })).status, 200);
    const first = await login(t.h, "amy@example.test");
    assert.equal(first.state, "enroll_required");
    await enrolTotp(t.h, first.c);
    assert.equal((await first.c.get("/api/me")).status, 200);
    assert.equal((await login(t.h, "amy@example.test")).state, "mfa_pending");
    assert.equal((await t.admin.client.post("/api/users/" + t.amy.userId + "/mfa/reset")).status, 204);
    assert.equal((await first.c.get("/api/me")).status, 401);
    assert.equal((await login(t.h, "amy@example.test")).state, "enroll_required");
  }));

test("B2: a target with no second factor and no sessions gets 204 and neither audit row", () =>
  withM2(async (t) => {
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/sessions/revoke")).status, 204);
    const before = auditActions(t.h).length;
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    assert.deepEqual(auditActions(t.h).slice(before), []);
    // With a live session but still no second factor: only user.sessions_revoked.
    const again = await login(t.h, "ben@example.test");
    assert.equal(again.state, "active");
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    assert.deepEqual(auditActions(t.h).slice(before).filter((a) => !a.startsWith("auth.")), ["user.sessions_revoked"]);
    assert.equal((await again.c.get("/api/me")).status, 401);
    assert.equal((await t.admin.client.post("/api/users/nope/mfa/reset")).status, 404);
  }));

test("B2: a passkey alone counts as a second factor: it is revoked and mfa.reset_by_admin is written", () =>
  withM2(async (t) => {
    t.h.s.db
      .prepare("INSERT INTO webauthn_credentials (id, user_id, credential_id, public_key, created_at) VALUES ('pk1', ?, x'01', x'02', '2026-12-01T00:00:00Z')")
      .run(t.ben.userId);
    const before = auditActions(t.h).length;
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    assert.ok((t.h.s.db.prepare("SELECT revoked_at FROM webauthn_credentials WHERE id='pk1'").get() as { revoked_at: string | null }).revoked_at);
    assert.deepEqual(auditActions(t.h).slice(before), ["mfa.reset_by_admin", "user.sessions_revoked"]);
    // A second reset finds nothing left and no session: no audit at all.
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    assert.equal(auditActions(t.h).length, before + 2);
  }));

test("B2: expired sessions are not counted as revoked, so a target with only an expired session and no second factor gets no audit row", () =>
  withM2(async (t) => {
    // Expire Ben's session in place (employees idle out after 7 days), leaving it unrevoked.
    t.h.s.db.prepare("UPDATE sessions SET idle_expires_at='2026-12-13T00:00:00Z' WHERE user_id=?").run(t.ben.userId);
    const rows = () => t.h.s.db.prepare("SELECT id_hash, revoked_at FROM sessions WHERE user_id=?").all(t.ben.userId) as { id_hash: string; revoked_at: string | null }[];
    assert.equal(rows().length, 1);
    assert.equal((await t.ben.client.get("/api/me")).status, 401, "the session has expired");
    assert.equal(rows()[0].revoked_at, null);
    const before = auditActions(t.h).length;
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    assert.ok(rows()[0].revoked_at, "the expired session is still marked revoked");
    assert.deepEqual(auditActions(t.h).slice(before), []);
    // One live session next to an expired one counts as one.
    const again = await login(t.h, "ben@example.test");
    assert.equal(again.state, "active");
    t.h.s.db.prepare("UPDATE sessions SET revoked_at=NULL WHERE user_id=?").run(t.ben.userId);
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/mfa/reset")).status, 204);
    const meta = JSON.parse((t.h.s.db.prepare("SELECT meta FROM audit_log WHERE action='user.sessions_revoked' ORDER BY rowid DESC LIMIT 1").get() as { meta: string }).meta);
    assert.deepEqual([meta.count, meta.reason], [1, "mfa_reset"]);
    assert.equal(rows().filter((r) => r.revoked_at !== null).length, 2, "both rows are revoked");
  }));

test("B3: a role change on a disabled member, also together with restoring them, is 422 status and writes nothing", () =>
  withM2(async (t) => {
    assert.equal((await patchUser(t, t.amy.userId, { status: "disabled" })).status, 200);
    const row = userRow(t.h, t.amy.userId);
    const before = auditActions(t.h).length;
    for (const b of [{ role: "admin" }, { role: "admin", status: "active" }, { role: "admin", displayName: "Amy New" }, { role: "admin", status: "disabled" }]) {
      const r = await patchUser(t, t.amy.userId, b);
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", "status"], JSON.stringify(b));
    }
    assert.deepEqual(userRow(t.h, t.amy.userId), row);
    assert.equal(auditActions(t.h).length, before);
    // The same role is not a change, so it is allowed with a restore.
    const ok = await patchUser(t, t.amy.userId, { role: "employee", status: "active" });
    assert.deepEqual([ok.status, ok.body.status, ok.body.role], [200, "active", "employee"]);
    assert.deepEqual(auditActions(t.h).slice(before), ["user.enabled"]);
    // Once active again the role can change.
    assert.equal((await patchUser(t, t.amy.userId, { role: "admin" })).body.role, "admin");
  }));

test("B4 and v1.6 item 6: PATCH returns the UserSummary; a no-op is 200 without audit; an empty body is 422 body", () =>
  withM2(async (t) => {
    const keys = ["createdAt", "deletedAt", "displayName", "email", "hasOpenEntry", "id", "mfaEnrolled", "position", "positionId", "role", "status"];
    const r = await patchUser(t, t.amy.userId, { displayName: "Amy Two" });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), keys);
    assert.deepEqual([r.body.id, r.body.displayName, r.body.role, r.body.status, r.body.hasOpenEntry], [t.amy.userId, "Amy Two", "employee", "active", false]);
    const listed = (await t.admin.client.get("/api/users?limit=200")).body.items.find((u: { id: string }) => u.id === t.amy.userId);
    assert.deepEqual(r.body, listed);
    const before = auditActions(t.h).length;
    const same = await patchUser(t, t.amy.userId, { displayName: "Amy Two", role: "employee", status: "active" });
    assert.deepEqual([same.status, same.body], [200, r.body]);
    assert.equal(auditActions(t.h).length, before);
    assert.equal((await t.amy.client.get("/api/me")).status, 200, "a no-op revokes nothing");
    const empty = await patchUser(t, t.amy.userId, {});
    assert.deepEqual([empty.status, errField(empty)], [422, "body"]);
    for (const q of ["status=gone", "role=owner"]) {
      const bad = await t.admin.client.get("/api/users?" + q);
      assert.deepEqual([bad.status, errField(bad)], [422, q.split("=")[0]]);
    }
  }));

test("v1.6 item 7: a role change or disable revokes sessions; promotion sets mfa_required; last_admin keeps one active admin", () =>
  withM2(async (t) => {
    const promoted = await patchUser(t, t.amy.userId, { role: "admin" });
    assert.deepEqual([promoted.body.role, promoted.body.mfaEnrolled], ["admin", false]);
    assert.equal(userRow(t.h, t.amy.userId).mfa_required, 1);
    assert.equal((await t.amy.client.get("/api/me")).status, 401);
    const demoted = await patchUser(t, t.amy.userId, { role: "employee" });
    assert.equal(demoted.body.role, "employee");
    assert.equal(userRow(t.h, t.amy.userId).mfa_required, 0);
    assert.equal((await patchUser(t, t.ben.userId, { status: "disabled" })).status, 200);
    assert.equal((await t.ben.client.get("/api/me")).status, 401);
    for (const b of [{ status: "disabled" }, { role: "employee" }]) {
      const r = await patchUser(t, t.admin.userId, b);
      assert.deepEqual([r.status, errCode(r)], [409, "last_admin"]);
    }
  }));

test("v1.6 item 8: a disabled member keeps their open entry, can get admin-created entries, stays in totals, and cannot get a reset code", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-10T09:00:00Z");
    assert.equal((await clockIn(t.amy.client)).status, 201);
    at(t.h, "2026-12-10T12:00:00Z");
    const d = await patchUser(t, t.amy.userId, { status: "disabled" });
    assert.deepEqual([d.body.status, d.body.hasOpenEntry], ["disabled", true]);
    assert.equal((t.h.s.db.prepare("SELECT COUNT(*) AS n FROM time_entries WHERE user_id=? AND status='open'").get(t.amy.userId) as { n: number }).n, 1);
    const c = await adminCreate(t, t.amy.userId, "2026-12-09T09:00:00Z", "2026-12-09T10:00:00Z");
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const totals = (await t.admin.client.get("/api/admin/totals?userIds=" + t.amy.userId + "&from=2026-12-09&to=2026-12-09")).body;
    assert.equal(totals.grandTotalMinutes, 60);
    assert.ok((await t.admin.client.get("/api/users?status=disabled")).body.items.some((u: { id: string }) => u.id === t.amy.userId));
    const before = auditActions(t.h).length;
    const rc = await t.admin.client.post("/api/users/" + t.amy.userId + "/password-reset-code", {});
    assert.deepEqual([rc.status, errCode(rc), errField(rc)], [422, "validation_failed", "status"]);
    assert.equal(auditActions(t.h).length, before);
    // A reset code for yourself is allowed.
    const self = await t.admin.client.post("/api/users/" + t.admin.userId + "/password-reset-code", {});
    assert.equal(self.status, 201);
    assert.equal((await t.admin.client.get("/api/me")).status, 200, "issuing your own reset code does not log you out");
  }));

test("B7: an admin resetting their own MFA or revoking their own sessions gets 204, then the next request is 401", () =>
  withM2(async (t) => {
    const mfa = await t.admin.client.post("/api/users/" + t.admin.userId + "/mfa/reset");
    assert.equal(mfa.status, 204);
    assert.equal((await t.admin.client.get("/api/me")).status, 401);
    assert.ok(auditActions(t.h).includes("mfa.reset_by_admin"));
    const again = await login(t.h, "boss@example.test");
    assert.equal(again.state, "enroll_required", "an admin without MFA must enrol again");
    await enrolTotp(t.h, again.c);
    assert.equal((await again.c.get("/api/me")).status, 200);
    const rev = await again.c.post("/api/users/" + t.admin.userId + "/sessions/revoke");
    assert.equal(rev.status, 204);
    const next = await again.c.get("/api/me");
    assert.deepEqual([next.status, errCode(next)], [401, "unauthenticated"]);
  }));

test("B7: an admin disabling themself gets 200 with their UserSummary when another admin exists, then 401", () =>
  withM2(async (t) => {
    assert.equal((await patchUser(t, t.amy.userId, { role: "admin" })).status, 200);
    const r = await patchUser(t, t.admin.userId, { status: "disabled" });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.id, r.body.status, r.body.role], [t.admin.userId, "disabled", "admin"]);
    const next = await t.admin.client.get("/api/me");
    assert.deepEqual([next.status, errCode(next)], [401, "unauthenticated"]);
    assert.equal((await login(t.h, "boss@example.test")).status >= 400, true, "a disabled admin cannot log in");
  }));

test("v1.6 item 10: GET /api/registration-codes filters by kind, combines with status, and rejects an unknown kind", () =>
  withM2(async (t) => {
    const c = t.admin.client;
    const reset = await c.post("/api/users/" + t.amy.userId + "/password-reset-code", {});
    assert.equal(reset.status, 201);
    const signup = await c.post("/api/registration-codes", { note: "spare" });
    assert.equal(signup.status, 201);
    const kinds = async (q: string) => (await c.get("/api/registration-codes?limit=100&" + q)).body.items.map((i: { kind: string; id: string; status: string }) => i.kind);
    const pr = await kinds("kind=password_reset");
    assert.deepEqual(pr, ["password_reset"]);
    const su = await kinds("kind=signup");
    assert.ok(su.length >= 4 && su.every((k: string) => k === "signup"), "bootstrap, two invites and the spare");
    const all = await kinds("");
    assert.equal(all.length, su.length + pr.length);
    assert.deepEqual(await kinds("kind=signup&status=active"), ["signup"]);
    assert.deepEqual(await kinds("kind=password_reset&status=used"), []);
    for (const bad of ["kind=reset", "kind=", "kind=SIGNUP"]) {
      const r = await c.get("/api/registration-codes?" + bad);
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", "kind"], bad);
    }
    assert.equal((await t.amy.client.get("/api/registration-codes?kind=signup")).status, 404);
  }));
