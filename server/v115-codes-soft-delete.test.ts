import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { runCli } from "./cli";
import { migrate } from "./db";
import { MIGRATIONS } from "./db/migrations";
import { clockIn, clockOut, withM2 } from "./m2-test-helpers";
import { auditActions, bootstrapAdmin, Client, inviteEmployee, PASSWORD, startHarness, type Harness } from "./test-support";

async function withHarness(fn: (h: Harness) => Promise<void>) {
  const h = await startHarness();
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

test("v1.15 migration v7 upgrades a populated v6 database without FK errors and enables partial unique indexes", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db, MIGRATIONS.filter((m) => m.version <= 6));

  db.prepare(
    "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, session_timeout_hours, locale) VALUES ('u1','a@example.test','Alice','alice','admin','active','hash','Europe/London',1,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',24,'zh-CN')"
  ).run();
  db.prepare(
    "INSERT INTO sessions(id_hash, user_id, state, created_at, last_seen_at, idle_expires_at, absolute_expires_at) VALUES ('s1','u1','active','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z','2026-01-08T00:00:00Z')"
  ).run();
  db.prepare(
    "INSERT INTO registration_codes(id, code_hash, kind, target_user_id, expires_at, created_by, created_at) VALUES ('c1','h1','password_reset','u1','2026-01-02T00:00:00Z','u1','2026-01-01T00:00:00Z')"
  ).run();
  db.prepare(
    "INSERT INTO projects(id, name, name_norm, status, created_by, created_at, updated_at) VALUES ('p1','Core','core','active','u1','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')"
  ).run();
  db.prepare(
    "INSERT INTO project_members(project_id, user_id, assigned_by, assigned_at) VALUES ('p1','u1','u1','2026-01-01T00:00:00Z')"
  ).run();
  db.prepare(
    "INSERT INTO time_entries(id, user_id, started_at, ended_at, duration_minutes, status, source, version, created_at, updated_at, project_id) VALUES ('e1','u1','2026-01-01T09:00:00Z','2026-01-01T10:00:00Z',60,'closed','clock',1,'2026-01-01T09:00:00Z','2026-01-01T10:00:00Z','p1')"
  ).run();

  migrate(db, MIGRATIONS);

  const fkState = db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number };
  assert.equal(fkState.foreign_keys, 1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);

  const row = db.prepare("SELECT email, display_name, status, deleted_at, session_timeout_hours, locale FROM users WHERE id='u1'").get() as Record<string, unknown>;
  assert.deepEqual({ ...row }, {
    email: "a@example.test",
    display_name: "Alice",
    status: "active",
    deleted_at: null,
    session_timeout_hours: 24,
    locale: "zh-CN",
  });

  // Soft-deleting u1 releases email and display_name_norm for a new live user.
  db.prepare("UPDATE users SET status='deleted', deleted_at='2026-01-03T00:00:00Z' WHERE id='u1'").run();
  db.prepare(
    "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at) VALUES ('u2','A@EXAMPLE.TEST','Alice','alice','employee','active','hash2','Europe/London',0,'2026-01-04T00:00:00Z','2026-01-04T00:00:00Z')"
  ).run();

  // Another live user with the same email still hits the partial unique index.
  assert.throws(() => {
    db.prepare(
      "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at) VALUES ('u3','a@example.test','Bob','bob','employee','active','hash3','Europe/London',0,'2026-01-04T00:00:00Z','2026-01-04T00:00:00Z')"
    ).run();
  }, /UNIQUE constraint failed: users.email/);

  db.close();
});

test("v1.15 DELETE /api/users/:id soft-deletes account, revokes sessions and reset codes, enforces guards, and releases email + displayName", () =>
  withM2(async (t) => {
    const admin = t.admin.client;
    const amy = t.amy.client;

    // Employee gets 404.
    assert.equal((await amy.req("DELETE", "/api/users/" + t.ben.userId)).status, 404);
    // Unknown user gets 404.
    assert.equal((await admin.req("DELETE", "/api/users/no-such-id")).status, 404);
    // Admin cannot delete self.
    const selfDel = await admin.req("DELETE", "/api/users/" + t.admin.userId);
    assert.deepEqual([selfDel.status, selfDel.body.error.code], [409, "cannot_delete_self"]);

    // Give Amy a historical closed time entry, a share page, and an active password reset code.
    await clockIn(amy);
    t.h.clock.advance(45 * 60_000);
    await clockOut(amy);
    const day = new Date(t.h.clock.now()).toISOString().slice(0, 10);
    const share = await admin.post("/api/share-pages", {
      title: "Client View",
      from: day,
      to: day,
      userIds: [t.amy.userId],
    });
    assert.equal(share.status, 201);
    const resetRes = await admin.post("/api/users/" + t.amy.userId + "/password-reset-code", {});
    assert.equal(resetRes.status, 201);

    // Delete Amy.
    const del = await admin.req("DELETE", "/api/users/" + t.amy.userId);
    assert.equal(del.status, 204);

    // Amy's sessions are deleted from DB and her next request is 401.
    const sessCount = (t.h.s.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id=?").get(t.amy.userId) as { n: number }).n;
    assert.equal(sessCount, 0);
    assert.equal((await amy.get("/api/me")).status, 401);

    // Active reset code was revoked and audited with regcode.revoked + user.deleted.
    const audits = t.h.s.db
      .prepare("SELECT action, target_kind, target_id, before, after, meta FROM audit_log ORDER BY rowid DESC LIMIT 5")
      .all() as Array<{ action: string; target_kind: string; target_id: string; before: string | null; after: string | null; meta: string | null }>;
    const delAudit = audits.find((a) => a.action === "user.deleted" && a.target_id === t.amy.userId);
    assert.ok(delAudit);
    assert.deepEqual(JSON.parse(delAudit.before!), { status: "active" });
    const delAfter = JSON.parse(delAudit.after!);
    assert.equal(delAfter.status, "deleted");
    assert.ok(typeof delAfter.deletedAt === "string");
    const revAudit = audits.find((a) => a.action === "regcode.revoked" && JSON.parse(a.meta!).target_user_id === t.amy.userId);
    assert.ok(revAudit);
    assert.equal(JSON.parse(revAudit.meta!).kind, "password_reset");

    // Duplicate delete returns 409 user_deleted without writing audit.
    const auditBeforeDup = auditActions(t.h).length;
    const dupDel = await admin.req("DELETE", "/api/users/" + t.amy.userId);
    assert.deepEqual([dupDel.status, dupDel.body.error.code], [409, "user_deleted"]);
    assert.equal(auditActions(t.h).length, auditBeforeDup);

    // Deleted account cannot log in (401 invalid_credentials, no existence leak).
    const loginAttempt = await new Client(t.h).post("/api/auth/login", {
      email: "amy@example.test",
      password: PASSWORD,
      turnstileToken: "t",
    });
    assert.deepEqual([loginAttempt.status, loginAttempt.body.error.code], [401, "invalid_credentials"]);

    // Deleted account cannot be patched, reset MFA, revoked sessions, or issued reset code (all 409 user_deleted).
    for (const [method, url, payload] of [
      ["PATCH", "/api/users/" + t.amy.userId, { status: "active" }],
      ["PATCH", "/api/users/" + t.amy.userId, { displayName: "Amy New" }],
      ["PATCH", "/api/users/" + t.amy.userId, { role: "admin" }],
      ["POST", "/api/users/" + t.amy.userId + "/mfa/reset", {}],
      ["POST", "/api/users/" + t.amy.userId + "/sessions/revoke", {}],
      ["POST", "/api/users/" + t.amy.userId + "/password-reset-code", {}],
    ] as const) {
      const r = await admin.req(method, url, payload);
      assert.deepEqual([r.status, r.body.error.code], [409, "user_deleted"], method + " " + url);
    }

    // PATCH cannot set status = 'deleted'.
    const patchDel = await admin.req("PATCH", "/api/users/" + t.ben.userId, { status: "deleted" });
    assert.deepEqual([patchDel.status, patchDel.body.error.code], [422, "validation_failed"]);

    // Disabled user still gets 422 status on password-reset-code, and can be soft-deleted with before.status = 'disabled'.
    assert.equal((await admin.req("PATCH", "/api/users/" + t.ben.userId, { status: "disabled" })).status, 200);
    const disabledReset = await admin.post("/api/users/" + t.ben.userId + "/password-reset-code", {});
    assert.deepEqual([disabledReset.status, disabledReset.body.error.details.field], [422, "status"]);

    // GET /api/users filtering: default excludes deleted; status=deleted returns only deleted; status=all returns all.
    const defUsers = await admin.get("/api/users");
    assert.equal(defUsers.body.items.some((u: any) => u.id === t.amy.userId), false);
    const delUsers = await admin.get("/api/users?status=deleted");
    assert.deepEqual(delUsers.body.items.map((u: any) => u.id), [t.amy.userId]);
    assert.equal(delUsers.body.items[0].deletedAt, delAfter.deletedAt);
    const allUsers = await admin.get("/api/users?status=all");
    assert.equal(allUsers.body.items.length, 3);
    assert.equal((await admin.get("/api/users?status=bogus")).status, 422);

    // Historical time entries and public share page still preserve Amy's displayName.
    const entries = await admin.get("/api/time-entries?userId=" + t.amy.userId + "&from=" + day + "&to=" + day);
    assert.equal(entries.body.items.length, 1);
    const pub = await new Client(t.h).get("/api/share/" + share.body.url.split("/s/")[1]);
    assert.equal(pub.status, 200);
    assert.equal(pub.body.users[0].displayName, "Amy");
    assert.equal(pub.body.users[0].totalMinutes, 45);

    // CLI reset-mfa ignores deleted user.
    const cliMissing = runCli(t.h.s.db, ["reset-mfa", "--email", "amy@example.test"], t.h.clock.now());
    assert.equal(cliMissing.ok, false);

    // Re-registering with Amy's exact email and displayName succeeds (presetDisplayName also allowed).
    const reCode = await admin.post("/api/registration-codes", { presetRole: "employee", presetDisplayName: "Amy" });
    assert.equal(reCode.status, 201);
    // Disabled Ben's displayName is still taken!
    const benClash = await admin.post("/api/registration-codes", { presetDisplayName: "Ben" });
    assert.deepEqual([benClash.status, benClash.body.error.code], [409, "display_name_taken"]);

    const reReg = await new Client(t.h).post("/api/auth/register", {
      code: reCode.body.code,
      email: "amy@example.test",
      displayName: "Amy",
      password: PASSWORD,
      timezone: "Europe/London",
      turnstileToken: "t",
    });
    assert.equal(reReg.status, 201);
    assert.notEqual(reReg.body.user.id, t.amy.userId);

    // New Amy can log in, and CLI reset-mfa finds the new live Amy.
    const reLogin = await new Client(t.h).post("/api/auth/login", {
      email: "amy@example.test",
      password: PASSWORD,
      turnstileToken: "t",
    });
    assert.equal(reLogin.status, 200);
    const cliLive = runCli(t.h.s.db, ["reset-mfa", "--email", "amy@example.test"], t.h.clock.now());
    assert.equal(cliLive.ok, true);

    // Deleting disabled Ben records before: { status: 'disabled' }.
    assert.equal((await admin.req("DELETE", "/api/users/" + t.ben.userId)).status, 204);
    const benAudit = t.h.s.db
      .prepare("SELECT before FROM audit_log WHERE action='user.deleted' AND target_id=?")
      .get(t.ben.userId) as { before: string };
    assert.deepEqual(JSON.parse(benAudit.before), { status: "disabled" });
  }));

test("v1.15 DELETE /api/registration-codes/:id and code-user status linkage on GET /api/registration-codes", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    const emp = await inviteEmployee(h, c, "emp@example.test", "Emp One");

    // Create an active signup code (expires in 1 h), a second signup code to revoke, and a reset code for emp.
    const activeCode = await c.post("/api/registration-codes", { presetRole: "employee", expiresInHours: 1, note: "expiring" });
    const revCode = await c.post("/api/registration-codes", { presetRole: "employee", expiresInHours: 24, note: "to revoke" });
    const resetCode = await c.post("/api/users/" + emp.userId + "/password-reset-code", { expiresInHours: 2 });
    assert.equal(activeCode.status, 201);
    assert.equal(revCode.status, 201);
    assert.equal(resetCode.status, 201);

    // Employee gets 404.
    assert.equal((await emp.client.req("DELETE", "/api/registration-codes/" + activeCode.body.id)).status, 404);
    // Unknown id gets 404.
    assert.equal((await c.req("DELETE", "/api/registration-codes/no-such-code")).status, 404);

    // Active code cannot be deleted (409 code_not_deletable, no audit).
    const beforeAct = h.s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='regcode.deleted'").get() as { n: number };
    const delActive = await c.req("DELETE", "/api/registration-codes/" + activeCode.body.id);
    assert.deepEqual([delActive.status, delActive.body.error.code], [409, "code_not_deletable"]);
    assert.equal((h.s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action='regcode.deleted'").get() as { n: number }).n, beforeAct.n);

    // Verify status linkage while emp is active, then disabled, then deleted.
    const list1 = await c.get("/api/registration-codes");
    const empUsedSignup = list1.body.items.find((i: any) => i.usedBy === emp.userId && i.kind === "signup");
    const empResetItem = list1.body.items.find((i: any) => i.targetUserId === emp.userId && i.kind === "password_reset");
    const unusedSignup = list1.body.items.find((i: any) => i.id === activeCode.body.id);
    assert.deepEqual(
      [empUsedSignup.usedByStatus, empUsedSignup.usedByDisplayName, empUsedSignup.targetUserStatus, empUsedSignup.targetUserDisplayName],
      ["active", "Emp One", null, null]
    );
    assert.deepEqual(
      [empResetItem.targetUserStatus, empResetItem.targetUserDisplayName, empResetItem.usedByStatus, empResetItem.usedByDisplayName],
      ["active", "Emp One", null, null]
    );
    assert.deepEqual(
      [unusedSignup.targetUserStatus, unusedSignup.targetUserDisplayName, unusedSignup.usedByStatus, unusedSignup.usedByDisplayName],
      [null, null, null, null]
    );

    // Disable emp -> both signup usedByStatus and reset targetUserStatus reflect 'disabled'.
    assert.equal((await c.req("PATCH", "/api/users/" + emp.userId, { status: "disabled" })).status, 200);
    const list2 = await c.get("/api/registration-codes");
    assert.equal(list2.body.items.find((i: any) => i.id === empUsedSignup.id).usedByStatus, "disabled");
    assert.equal(list2.body.items.find((i: any) => i.id === empResetItem.id).targetUserStatus, "disabled");

    // Delete emp -> both reflect 'deleted', and empResetItem is now 'revoked'.
    assert.equal((await c.req("DELETE", "/api/users/" + emp.userId)).status, 204);
    const list3 = await c.get("/api/registration-codes");
    const usedAfterDel = list3.body.items.find((i: any) => i.id === empUsedSignup.id);
    const resetAfterDel = list3.body.items.find((i: any) => i.id === empResetItem.id);
    assert.deepEqual([usedAfterDel.usedByStatus, usedAfterDel.usedByDisplayName], ["deleted", "Emp One"]);
    assert.deepEqual([resetAfterDel.status, resetAfterDel.targetUserStatus, resetAfterDel.targetUserDisplayName], ["revoked", "deleted", "Emp One"]);

    // Used signup code CANNOT be deleted even when its user is deleted (409 code_not_deletable).
    const delUsed = await c.req("DELETE", "/api/registration-codes/" + empUsedSignup.id);
    assert.deepEqual([delUsed.status, delUsed.body.error.code], [409, "code_not_deletable"]);

    // Revoked reset code CAN be deleted -> 204 + regcode.deleted audit with target_user_id.
    const delRevReset = await c.req("DELETE", "/api/registration-codes/" + empResetItem.id);
    assert.equal(delRevReset.status, 204);
    const revResetAudit = h.s.db
      .prepare("SELECT target_kind, target_id, before, after, meta FROM audit_log WHERE action='regcode.deleted' AND target_id=?")
      .get(empResetItem.id) as { target_kind: string; target_id: string; before: string; after: string | null; meta: string };
    assert.equal(revResetAudit.target_kind, "registration_code");
    assert.equal(revResetAudit.after, null);
    assert.deepEqual(JSON.parse(revResetAudit.before), { kind: "password_reset", status: "revoked", expiresAt: empResetItem.expiresAt });
    assert.equal(JSON.parse(revResetAudit.meta).kind, "password_reset");
    assert.equal(JSON.parse(revResetAudit.meta).target_user_id, emp.userId);
    // Deleting again returns 404.
    assert.equal((await c.req("DELETE", "/api/registration-codes/" + empResetItem.id)).status, 404);

    // Revoke revCode and delete it; expire activeCode and delete it.
    assert.equal((await c.post("/api/registration-codes/" + revCode.body.id + "/revoke", {})).status, 204);
    assert.equal((await c.req("DELETE", "/api/registration-codes/" + revCode.body.id)).status, 204);

    h.clock.advance(3600_000 + 1000);
    assert.equal((await c.req("DELETE", "/api/registration-codes/" + activeCode.body.id)).status, 204);
    const expAudit = h.s.db
      .prepare("SELECT before, after, meta FROM audit_log WHERE action='regcode.deleted' AND target_id=?")
      .get(activeCode.body.id) as { before: string; after: string | null; meta: string };
    assert.equal(expAudit.after, null);
    assert.deepEqual(JSON.parse(expAudit.before), { kind: "signup", status: "expired", expiresAt: activeCode.body.expiresAt });
    assert.equal(JSON.parse(expAudit.meta).kind, "signup");

    // All three deleted codes are gone from GET /api/registration-codes, while used codes remain.
    const listFinal = await c.get("/api/registration-codes");
    const ids = new Set(listFinal.body.items.map((i: any) => i.id));
    assert.equal(ids.has(empResetItem.id), false);
    assert.equal(ids.has(revCode.body.id), false);
    assert.equal(ids.has(activeCode.body.id), false);
    assert.equal(ids.has(empUsedSignup.id), true);
  }));
