import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli } from "./cli";
import { withM2, type M2 } from "./m2-test-helpers";

/** Contract v1.8: the CLI reset-mfa follows HTTP B2, and sessions/revoke writes no audit when nothing was revoked. */

const auditRows = (t: M2) =>
  t.h.s.db.prepare("SELECT action, actor_kind, meta FROM audit_log ORDER BY rowid").all() as { action: string; actor_kind: string; meta: string | null }[];
const sessionRows = (t: M2, userId: string) =>
  t.h.s.db.prepare("SELECT revoked_at FROM sessions WHERE user_id=?").all(userId) as { revoked_at: string | null }[];

async function enrolTotp(t: M2): Promise<void> {
  const { totpNow } = await import("./test-support");
  const secret = (await t.amy.client.post("/api/auth/totp/enroll")).body.secret as string;
  assert.equal((await t.amy.client.post("/api/auth/totp/confirm", { code: totpNow(t.h, secret) })).status, 200);
}

test("v1.8 CLI reset-mfa: a target with no second factor and no sessions gets no audit rows", () =>
  withM2(async (t) => {
    assert.equal((await t.admin.client.post("/api/users/" + t.ben.userId + "/sessions/revoke")).status, 204);
    const before = auditRows(t).length;
    const r = runCli(t.h.s.db, ["reset-mfa", "--email", "ben@example.test"], t.h.clock.now());
    assert.equal(r.ok, true);
    assert.deepEqual(auditRows(t).slice(before), []);
  }));

test("v1.8 CLI reset-mfa: a target with only an expired session gets no user.sessions_revoked row, but the session is marked revoked", () =>
  withM2(async (t) => {
    t.h.s.db.prepare("UPDATE sessions SET idle_expires_at='2026-12-13T00:00:00Z' WHERE user_id=?").run(t.ben.userId);
    const before = auditRows(t).length;
    assert.equal(runCli(t.h.s.db, ["reset-mfa", "--email", "ben@example.test"], t.h.clock.now()).ok, true);
    assert.deepEqual(auditRows(t).slice(before), []);
    assert.ok(sessionRows(t, t.ben.userId).every((r) => r.revoked_at !== null));
  }));

test("v1.8 CLI reset-mfa: a target with a second factor and a live session gets both audit rows as cli, and the count is the live sessions", () =>
  withM2(async (t) => {
    await enrolTotp(t);
    const before = auditRows(t).length;
    assert.equal(runCli(t.h.s.db, ["reset-mfa", "--email", "amy@example.test"], t.h.clock.now()).ok, true);
    const rows = auditRows(t).slice(before);
    assert.deepEqual(rows.map((r) => [r.action, r.actor_kind]), [["mfa.reset_by_admin", "cli"], ["user.sessions_revoked", "cli"]]);
    assert.equal(JSON.parse(rows[1].meta!).count, 1);
    assert.equal((await t.amy.client.get("/api/me")).status, 401);
    // Second run: nothing left to clear and no live session, so no audit rows.
    const mid = auditRows(t).length;
    assert.equal(runCli(t.h.s.db, ["reset-mfa", "--email", "amy@example.test"], t.h.clock.now()).ok, true);
    assert.deepEqual(auditRows(t).slice(mid), []);
  }));

test("v1.8 CLI reset-mfa: a target with a second factor but no live session gets mfa.reset_by_admin only", () =>
  withM2(async (t) => {
    await enrolTotp(t);
    assert.equal((await t.admin.client.post("/api/users/" + t.amy.userId + "/sessions/revoke")).status, 204);
    const before = auditRows(t).length;
    assert.equal(runCli(t.h.s.db, ["reset-mfa", "--email", "amy@example.test"], t.h.clock.now()).ok, true);
    assert.deepEqual(auditRows(t).slice(before).map((r) => r.action), ["mfa.reset_by_admin"]);
  }));

test("v1.8: sessions/revoke with no valid session returns 204 and writes no audit; with a live session it writes user.sessions_revoked", () =>
  withM2(async (t) => {
    const revoke = (id: string) => t.admin.client.post("/api/users/" + id + "/sessions/revoke");
    assert.equal((await revoke(t.ben.userId)).status, 204);
    let before = auditRows(t).length;
    // Nothing left to revoke.
    assert.equal((await revoke(t.ben.userId)).status, 204);
    assert.deepEqual(auditRows(t).slice(before), []);
    // Only an expired session: not counted, still 204, no audit, but marked revoked.
    const { Client, PASSWORD } = await import("./test-support");
    const c = new Client(t.h);
    assert.equal((await c.post("/api/auth/login", { email: "ben@example.test", password: PASSWORD, turnstileToken: "t" })).status, 200);
    t.h.s.db.prepare("UPDATE sessions SET idle_expires_at='2026-12-13T00:00:00Z' WHERE user_id=? AND revoked_at IS NULL").run(t.ben.userId);
    before = auditRows(t).length;
    assert.equal((await revoke(t.ben.userId)).status, 204);
    assert.deepEqual(auditRows(t).slice(before), []);
    assert.ok(sessionRows(t, t.ben.userId).every((r) => r.revoked_at !== null));
    // A live session: audited with count 1.
    assert.equal((await c.post("/api/auth/login", { email: "ben@example.test", password: PASSWORD, turnstileToken: "t" })).status, 200);
    before = auditRows(t).length;
    assert.equal((await revoke(t.ben.userId)).status, 204);
    const rows = auditRows(t).slice(before);
    assert.deepEqual(rows.map((r) => r.action), ["user.sessions_revoked"]);
    assert.deepEqual([JSON.parse(rows[0].meta!).count, JSON.parse(rows[0].meta!).reason], [1, "admin"]);
    assert.equal((await revoke("nope")).status, 404);
  }));
