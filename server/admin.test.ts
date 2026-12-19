import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, PASSWORD, auditActions, bootstrapAdmin, inviteEmployee, startHarness, totpNow, type Harness } from "./test-support";

async function withHarness(fn: (h: Harness) => Promise<void>) {
  const h = await startHarness();
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

test("admin-only endpoints, GET /api/users included, answer 404 to employees", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const e = emp.client;
    for (const [m, p] of [
      ["GET", "/api/users"],
      ["GET", "/api/registration-codes"],
      ["POST", "/api/registration-codes"],
      ["POST", "/api/registration-codes/x/revoke"],
      ["PATCH", "/api/users/" + admin.userId],
      ["POST", "/api/users/" + admin.userId + "/mfa/reset"],
      ["POST", "/api/users/" + admin.userId + "/sessions/revoke"],
      ["POST", "/api/users/" + admin.userId + "/password-reset-code"],
    ]) {
      const r = await e.req(m, p, m === "GET" ? undefined : m === "PATCH" ? { role: "employee" } : {});
      assert.deepEqual([r.status, r.body.error.code], [404, "not_found"], m + " " + p);
    }
    assert.equal((await new Client(h).get("/api/users")).status, 401, "anonymous");
    const all = await admin.client.get("/api/users?limit=1");
    assert.equal(all.body.items.length, 1);
    assert.ok(all.body.nextCursor);
    const next = await admin.client.get("/api/users?limit=1&cursor=" + all.body.nextCursor);
    assert.equal(next.body.items.length, 1);
    assert.equal(next.body.nextCursor, null);
    assert.notEqual(next.body.items[0].id, all.body.items[0].id);
    assert.deepEqual(Object.keys(all.body.items[0]).sort(), ["createdAt", "deletedAt", "displayName", "email", "hasOpenEntry", "id", "mfaEnrolled", "position", "positionId", "role", "status"]);
    assert.equal((await admin.client.get("/api/users?limit=0")).body.error.code, "validation_failed");
    assert.equal((await admin.client.get("/api/users?bogus=1")).body.error.code, "validation_failed");
  }));

test("last_admin: the only active admin cannot disable or demote themself; promoting someone first allows it", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    for (const b of [{ status: "disabled" }, { role: "employee" }]) {
      const r = await c.req("PATCH", "/api/users/" + admin.userId, b);
      assert.deepEqual([r.status, r.body.error.code], [409, "last_admin"]);
    }
    const emp = await inviteEmployee(h, c, "emp@example.test", "Emp");
    const promoted = await c.req("PATCH", "/api/users/" + emp.userId, { role: "admin" });
    assert.deepEqual([promoted.status, promoted.body.role, promoted.body.mfaEnrolled], [200, "admin", false]);
    assert.equal((await emp.client.get("/api/me")).status, 401, "role change revokes the target's sessions");
    const l = new Client(h);
    assert.equal((await l.post("/api/auth/login", { email: "emp@example.test", password: PASSWORD, turnstileToken: "t" })).body.state, "enroll_required", "new admin must enrol");
    assert.equal((await c.req("PATCH", "/api/users/" + admin.userId, { status: "disabled" })).status, 200, "another active admin exists now");
    const row = h.s.db.prepare("SELECT before, after FROM audit_log WHERE action='user.role_changed'").get() as { before: string; after: string };
    assert.deepEqual([JSON.parse(row.before), JSON.parse(row.after)], [{ role: "employee" }, { role: "admin" }]);
  }));

test("PATCH /api/users/:id and PATCH /api/me enforce unique display names (409 display_name_taken)", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    assert.equal((await admin.client.req("PATCH", "/api/users/" + emp.userId, { displayName: "ｂｏｓｓ" })).body.error.code, "display_name_taken");
    assert.equal((await emp.client.req("PATCH", "/api/me", { displayName: " BOSS " })).body.error.code, "display_name_taken");
    const ok = await emp.client.req("PATCH", "/api/me", { displayName: "Emma", timezone: "Asia/Shanghai" });
    assert.deepEqual(ok.body, { id: emp.userId, email: "emp@example.test", displayName: "Emma", role: "employee", timezone: "Asia/Shanghai", positionId: null, position: null });
    assert.equal((await emp.client.req("PATCH", "/api/me", { timezone: "Nowhere/Land" })).body.error.code, "validation_failed");
    assert.equal((await emp.client.req("PATCH", "/api/me", { role: "admin" })).body.error.details.field, "role", "no mass assignment");
  }));

test("admin MFA reset and session revoke for another user", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const secret = (await emp.client.post("/api/auth/totp/enroll")).body.secret;
    await emp.client.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
    assert.equal((await admin.client.post("/api/users/" + emp.userId + "/mfa/reset")).status, 204);
    assert.equal((await emp.client.get("/api/me")).status, 401);
    const l = new Client(h);
    assert.equal((await l.post("/api/auth/login", { email: "emp@example.test", password: PASSWORD, turnstileToken: "t" })).body.state, "active", "employee without MFA");
    assert.equal((await admin.client.post("/api/users/" + emp.userId + "/sessions/revoke")).status, 204);
    assert.equal((await l.get("/api/me")).status, 401);
    assert.equal((await admin.client.post("/api/users/nope/sessions/revoke")).status, 404);
    const meta = (h.s.db.prepare("SELECT meta FROM audit_log WHERE action='mfa.reset_by_admin'").get() as { meta: string }).meta;
    assert.equal(JSON.parse(meta).target_user_id, emp.userId);
    assert.ok(auditActions(h).includes("user.sessions_revoked"));
  }));

test("registration codes: list without secrets, filter by status, revoke 204 then 409 code_not_active, expiry", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    const a = await c.post("/api/registration-codes", { note: "for alice", expiresInHours: 1 });
    const b = await c.post("/api/registration-codes", { presetRole: "admin" });
    assert.equal((await c.post("/api/registration-codes", { expiresInHours: 721 })).body.error.code, "validation_failed");
    assert.equal((await c.post("/api/registration-codes/" + b.body.id + "/revoke")).status, 204);
    const again = await c.post("/api/registration-codes/" + b.body.id + "/revoke");
    assert.deepEqual([again.status, again.body.error.code], [409, "code_not_active"]);
    assert.equal((await c.post("/api/registration-codes/nope/revoke")).status, 404);
    h.clock.advance(3600_000 + 1000);
    const expired = await c.get("/api/registration-codes?status=expired");
    assert.deepEqual(expired.body.items.map((i: any) => i.id), [a.body.id]);
    const revoked = await c.get("/api/registration-codes?status=revoked");
    assert.deepEqual(revoked.body.items.map((i: any) => [i.id, i.revokedBy]), [[b.body.id, admin.userId]]);
    const used = await c.get("/api/registration-codes?status=used");
    assert.equal(used.body.items.length, 1, "the bootstrap code");
    assert.equal(used.body.items[0].createdBy, null);
    assert.deepEqual(Object.keys(used.body.items[0]).sort(), ["createdAt", "createdBy", "expiresAt", "id", "kind", "note", "presetDisplayName", "presetPosition", "presetPositionId", "presetRole", "revokedAt", "revokedBy", "status", "targetUserDisplayName", "targetUserId", "targetUserStatus", "usedAt", "usedBy", "usedByDisplayName", "usedByStatus"]);
    assert.equal((await new Client(h).post("/api/auth/register/check", { code: a.body.code, turnstileToken: "t" })).body.error.code, "invalid_code", "expired");
  }));

test("audit log: required events written; no plaintext password, code, recovery code or TOTP secret anywhere in it", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const rc = await admin.client.post("/api/users/" + emp.userId + "/password-reset-code", { expiresInHours: 2 });
    const dump = JSON.stringify(h.s.db.prepare("SELECT * FROM audit_log").all());
    const strip = (s: string) => s.replace(/-/g, "");
    for (const secret of [PASSWORD, admin.code, strip(admin.code), emp.code, strip(emp.code), rc.body.code, strip(rc.body.code), admin.secret, ...admin.recoveryCodes]) {
      assert.ok(!dump.includes(secret), "leaked: " + secret.slice(0, 4));
    }
    const actions = new Set(auditActions(h));
    for (const a of ["regcode.created", "regcode.redeemed", "user.created", "mfa.totp.enrolled"]) assert.ok(actions.has(a), a);
    const kinds = h.s.db.prepare("SELECT actor_kind, actor_user_id FROM audit_log WHERE action='regcode.created'").all() as { actor_kind: string; actor_user_id: string | null }[];
    assert.ok(kinds.some((k) => k.actor_kind === "cli" && k.actor_user_id === null), "bootstrap is audited as cli");
    assert.ok(kinds.some((k) => k.actor_kind === "user" && k.actor_user_id === admin.userId));
    const reset = h.s.db.prepare("SELECT meta FROM audit_log WHERE action='regcode.created' AND meta LIKE '%password_reset%'").get() as { meta: string };
    assert.equal(JSON.parse(reset.meta).target_user_id, emp.userId);
  }));

test("500 internal_error carries no stack or internal detail", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    h.s.db.exec("DROP TABLE settings");
    const r = await admin.client.get("/api/me");
    assert.equal(r.status, 500);
    assert.deepEqual(Object.keys(r.body), ["error"]);
    assert.deepEqual(Object.keys(r.body.error).sort(), ["code", "message", "requestId"]);
    const text = JSON.stringify(r.body);
    for (const leak of ["settings", "sqlite", "SQLITE", "SELECT", ".ts", "stack", "Error"]) assert.ok(!text.includes(leak), leak);
  }));

test("password reset codes: 24 h default, 72 h max, a new code revokes the old ones with an audited regcode.revoked", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const issue = (b: unknown = {}) => admin.client.post("/api/users/" + emp.userId + "/password-reset-code", b);
    const first = await issue();
    assert.equal(first.status, 201);
    assert.equal(Date.parse(first.body.expiresAt) - h.clock.now(), 24 * 3600_000);
    assert.equal((await issue({ expiresInHours: 73 })).body.error.code, "validation_failed");
    assert.equal(Date.parse((await issue({ expiresInHours: 72 })).body.expiresAt) - h.clock.now(), 72 * 3600_000);
    const second = await issue();
    const revoked = (h.s.db.prepare("SELECT id, kind, target_user_id, revoked_by FROM registration_codes WHERE kind='password_reset' AND revoked_at IS NOT NULL").all() as any[]);
    assert.equal(revoked.length, 2);
    const audits = (h.s.db.prepare("SELECT target_id, meta FROM audit_log WHERE action='regcode.revoked'").all() as { target_id: string; meta: string }[]);
    assert.deepEqual(audits.map((a) => a.target_id).sort(), revoked.map((r) => r.id).sort());
    for (const a of audits) {
      const m = JSON.parse(a.meta);
      assert.equal(m.kind, "password_reset");
      assert.equal(m.target_user_id, emp.userId);
    }
    assert.ok(revoked.every((r) => r.revoked_by === admin.userId));
    const c = new Client(h);
    assert.equal((await c.post("/api/auth/register/check", { code: first.body.code, turnstileToken: "t" })).body.error.code, "invalid_code");
    assert.equal((await c.post("/api/auth/register/check", { code: second.body.code, turnstileToken: "t" })).body.kind, "password_reset");
  }));

test("server errors are 500 internal_error with a requestId; the log line is redacted", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    h.s.db.exec("DROP TABLE settings");
    const r = await admin.client.get("/api/me");
    assert.equal(r.status, 500);
    assert.equal(r.body.error.code, "internal_error");
    assert.ok(r.body.error.requestId);
    assert.equal(h.logs.length, 1);
    assert.ok(h.logs[0].includes(r.body.error.requestId));
    assert.ok(!h.logs[0].includes("__Host-sid"));
  }));
