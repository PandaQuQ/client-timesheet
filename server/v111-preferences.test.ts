import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveLifetime, LIFETIMES, PARTIAL_SESSION_MS } from "./auth/sessions";
import { openDb, type Db } from "./db";
import { MIGRATIONS } from "./db/migrations";
import { DAY, HOUR } from "./lib/time";
import { at, errCode, errField, withM2 } from "./m2-test-helpers";
import { bootstrapAdmin, inviteEmployee, PASSWORD, startHarness, totpNow } from "./test-support";

type AuditRow = {
  action: string;
  actor_user_id: string | null;
  target_kind: string | null;
  target_id: string | null;
  before: string | null;
  after: string | null;
};

const prefAudits = (db: Db, userId: string) =>
  db
    .prepare(
      "SELECT action, actor_user_id, target_kind, target_id, before, after FROM audit_log WHERE action IN ('user.session_timeout_changed','user.locale_changed') AND target_id = ? ORDER BY rowid",
    )
    .all(userId) as AuditRow[];

function cookieMaxAge(headers: Headers): number | null {
  const sc = headers.get("set-cookie") ?? "";
  const m = /Max-Age=(\d+)/i.exec(sc);
  return m ? Number(m[1]) : null;
}

test("v1.11 effectiveLifetime: null uses role defaults, h uses idle=h and abs=min(720, max(h, 168))", () => {
  assert.deepEqual(effectiveLifetime("admin", null), LIFETIMES.admin);
  assert.deepEqual(effectiveLifetime("employee", null), LIFETIMES.employee);
  assert.deepEqual(effectiveLifetime("admin", 1), { idleMs: 1 * HOUR, absoluteMs: 7 * DAY });
  assert.deepEqual(effectiveLifetime("employee", 4), { idleMs: 4 * HOUR, absoluteMs: 7 * DAY });
  assert.deepEqual(effectiveLifetime("admin", 168), { idleMs: 7 * DAY, absoluteMs: 7 * DAY });
  assert.deepEqual(effectiveLifetime("employee", 300), { idleMs: 300 * HOUR, absoluteMs: 300 * HOUR });
  assert.deepEqual(effectiveLifetime("admin", 720), { idleMs: 30 * DAY, absoluteMs: 30 * DAY });
});

test("v1.11 migration v4: adds session_timeout_hours (NULL) and locale ('auto') with CHECK constraints", () => {
  const db = openDb(":memory:");
  try {
    const versions = db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as Array<{ version: number }>;
    assert.deepEqual(versions.map((v) => v.version), MIGRATIONS.map((m) => m.version));
    db.prepare(
      "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, mfa_required, created_at, updated_at) VALUES ('u1','u1@example.com','U1','u1','employee','active','x',0,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
    ).run();
    const row = db.prepare("SELECT session_timeout_hours, locale FROM users WHERE id = 'u1'").get() as {
      session_timeout_hours: number | null;
      locale: string;
    };
    assert.deepEqual({ ...row }, { session_timeout_hours: null, locale: "auto" });

    assert.throws(() => db.prepare("UPDATE users SET session_timeout_hours = 0 WHERE id = 'u1'").run());
    assert.throws(() => db.prepare("UPDATE users SET session_timeout_hours = 721 WHERE id = 'u1'").run());
    assert.throws(() => db.prepare("UPDATE users SET locale = 'zh-TW' WHERE id = 'u1'").run());
  } finally {
    db.close();
  }
});

test("v1.11 GET /api/me and PATCH /api/me/preferences: validation, no-op, audits, employee & admin", () =>
  withM2(async (t) => {
    const meAmy = await t.amy.client.get("/api/me");
    assert.equal(meAmy.status, 200);
    assert.deepEqual(meAmy.body.preferences, { sessionTimeoutHours: null, locale: "auto" });

    const meAdmin = await t.admin.client.get("/api/me");
    assert.equal(meAdmin.status, 200);
    assert.deepEqual(meAdmin.body.preferences, { sessionTimeoutHours: null, locale: "auto" });

    const empty = await t.amy.client.req("PATCH", "/api/me/preferences", {});
    assert.equal(empty.status, 422);
    assert.equal(errCode(empty), "validation_failed");
    assert.equal(errField(empty), "body");

    const unknown = await t.amy.client.req("PATCH", "/api/me/preferences", { foo: 1 });
    assert.equal(unknown.status, 422);
    assert.equal(errField(unknown), "foo");

    for (const bad of [0, -1, 721, 1.5, "12", true]) {
      const r = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: bad });
      assert.equal(r.status, 422);
      assert.equal(errField(r), "sessionTimeoutHours");
    }

    for (const bad of ["zh-TW", "en", "", null, 123]) {
      const r = await t.amy.client.req("PATCH", "/api/me/preferences", { locale: bad });
      assert.equal(r.status, 422);
      assert.equal(errField(r), "locale");
    }

    const noCsrf = await t.amy.client.req("PATCH", "/api/me/preferences", { locale: "zh-HK" }, { csrf: null });
    assert.equal(noCsrf.status, 403);
    assert.equal(errCode(noCsrf), "csrf_invalid");

    // No-op -> 200, zero audit rows
    const noop = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: null, locale: "auto" });
    assert.equal(noop.status, 200);
    assert.deepEqual(noop.body, { preferences: { sessionTimeoutHours: null, locale: "auto" } });
    assert.equal(prefAudits(t.h.s.db, t.amy.userId).length, 0);

    // Update both at once -> 2 audit rows
    const both = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 24, locale: "zh-HK" });
    assert.equal(both.status, 200);
    assert.deepEqual(both.body, { preferences: { sessionTimeoutHours: 24, locale: "zh-HK" } });

    const auditsAfterBoth = prefAudits(t.h.s.db, t.amy.userId);
    assert.equal(auditsAfterBoth.length, 2);
    assert.equal(auditsAfterBoth[0].action, "user.session_timeout_changed");
    assert.equal(auditsAfterBoth[0].target_kind, "user");
    assert.equal(auditsAfterBoth[0].target_id, t.amy.userId);
    assert.deepEqual(JSON.parse(auditsAfterBoth[0].before!), { sessionTimeoutHours: null });
    assert.deepEqual(JSON.parse(auditsAfterBoth[0].after!), { sessionTimeoutHours: 24 });

    assert.equal(auditsAfterBoth[1].action, "user.locale_changed");
    assert.equal(auditsAfterBoth[1].target_kind, "user");
    assert.equal(auditsAfterBoth[1].target_id, t.amy.userId);
    assert.deepEqual(JSON.parse(auditsAfterBoth[1].before!), { locale: "auto" });
    assert.deepEqual(JSON.parse(auditsAfterBoth[1].after!), { locale: "zh-HK" });

    // Send both when only locale changes -> only 1 new audit row
    const oneChanged = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 24, locale: "hi" });
    assert.equal(oneChanged.status, 200);
    assert.deepEqual(oneChanged.body, { preferences: { sessionTimeoutHours: 24, locale: "hi" } });
    assert.equal(prefAudits(t.h.s.db, t.amy.userId).length, 3);
    assert.equal(prefAudits(t.h.s.db, t.amy.userId)[2].action, "user.locale_changed");

    // Reset sessionTimeoutHours back to null
    const reset = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: null });
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.body, { preferences: { sessionTimeoutHours: null, locale: "hi" } });
    assert.equal((await t.amy.client.get("/api/me")).body.preferences.sessionTimeoutHours, null);

    // Admin can also set up to 720h and en-GB
    const adminSet = await t.admin.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 720, locale: "en-GB" });
    assert.equal(adminSet.status, 200);
    assert.deepEqual(adminSet.body, { preferences: { sessionTimeoutHours: 720, locale: "en-GB" } });
  }));

test("v1.11 session timeout: shortening & lengthening existing sessions without kicking on save", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T08:00:00Z");
    const login1 = await t.amy.client.post("/api/auth/login", {
      email: "amy@example.test",
      password: PASSWORD,
      turnstileToken: "ok",
    });
    assert.equal(login1.status, 200);
    assert.equal(cookieMaxAge(login1.headers), 30 * 24 * 3600);

    // At +1h, Amy shortens timeout to 2h (idle=2h, abs=7d). Not kicked out immediately.
    at(t.h, "2026-12-14T09:00:00Z");
    const p1 = await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 2 });
    assert.equal(p1.status, 200);
    assert.equal((await t.amy.client.get("/api/me")).status, 200);

    // At 10:59 (1h59m idle) -> still alive, touch slides idle forward to 12:59.
    at(t.h, "2026-12-14T10:59:00Z");
    assert.equal((await t.amy.client.get("/api/me")).status, 200);

    // At 12:59 (2h00m idle since 10:59) -> expired (401 unauthenticated).
    at(t.h, "2026-12-14T12:59:00Z");
    const expired = await t.amy.client.get("/api/me");
    assert.equal(expired.status, 401);
    assert.equal(errCode(expired), "unauthenticated");

    // Re-login with 2h preference active -> cookie Max-Age = 7d (168h)
    const login2 = await t.amy.client.post("/api/auth/login", {
      email: "amy@example.test",
      password: PASSWORD,
      turnstileToken: "ok",
    });
    assert.equal(login2.status, 200);
    assert.equal(cookieMaxAge(login2.headers), 168 * 3600);

    // At +1h, Amy lengthens timeout to 24h; then stays idle for 5h (> old 2h, < new 24h) -> still alive!
    at(t.h, "2026-12-14T13:59:00Z");
    assert.equal((await t.amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 24 })).status, 200);
    at(t.h, "2026-12-14T18:59:00Z");
    assert.equal((await t.amy.client.get("/api/me")).status, 200);

    // Absolute expiry check: session became active at 2026-12-14T12:59:00Z with abs = 7d -> 2026-12-21T12:59:00Z.
    for (let d = 1; d <= 6; d++) {
      at(t.h, `2026-12-${14 + d}T06:00:00Z`);
      assert.equal((await t.amy.client.get("/api/me")).status, 200);
      at(t.h, `2026-12-${14 + d}T18:00:00Z`);
      assert.equal((await t.amy.client.get("/api/me")).status, 200);
    }
    at(t.h, "2026-12-21T12:58:00Z");
    assert.equal((await t.amy.client.get("/api/me")).status, 200);
    at(t.h, "2026-12-21T12:59:00Z");
    const absExpired = await t.amy.client.get("/api/me");
    assert.equal(absExpired.status, 401);
    assert.equal(errCode(absExpired), "unauthenticated");
  }));

test("v1.11 MFA partial session stays 10 min; activation sets Max-Age from user preference; role change keeps timeout", async () => {
  const h = await startHarness();
  try {
    at(h, "2026-12-14T08:00:00Z");
    const admin = await bootstrapAdmin(h);
    const amy = await inviteEmployee(h, admin.client, "amy@example.test", "Amy");

    // Admin sets 720h (30d idle & 30d abs)
    assert.equal((await admin.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 720 })).status, 200);

    // Fresh admin login -> mfa_pending cookie Max-Age is still 10 min (600s)
    const login = await admin.client.post("/api/auth/login", {
      email: admin.email,
      password: PASSWORD,
      turnstileToken: "ok",
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.state, "mfa_pending");
    assert.equal(cookieMaxAge(login.headers), PARTIAL_SESSION_MS / 1000);

    // Partial session cannot call PATCH /api/me/preferences -> 403 mfa_required
    const blocked = await admin.client.req("PATCH", "/api/me/preferences", { locale: "zh-HK" });
    assert.equal(blocked.status, 403);
    assert.equal(errCode(blocked), "mfa_required");

    // Complete TOTP -> active session cookie Max-Age is 720h (30d = 2592000s)
    const mfa = await admin.client.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret, 1) });
    assert.equal(mfa.status, 200);
    assert.equal(mfa.body.state, "active");
    assert.equal(cookieMaxAge(mfa.headers), 720 * 3600);

    // Amy sets 48h, then admin promotes Amy to admin -> sessionTimeoutHours is preserved
    assert.equal((await amy.client.req("PATCH", "/api/me/preferences", { sessionTimeoutHours: 48 })).status, 200);
    const promote = await admin.client.req("PATCH", `/api/users/${amy.userId}`, { role: "admin" });
    assert.equal(promote.status, 200);
    const row = h.s.db.prepare("SELECT session_timeout_hours FROM users WHERE id = ?").get(amy.userId) as {
      session_timeout_hours: number | null;
    };
    assert.equal(row.session_timeout_hours, 48);
  } finally {
    await h.close();
  }
});
