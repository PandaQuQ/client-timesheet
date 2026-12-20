import { parseAppDownloadUrl } from "./config.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, PASSWORD, auditActions, bootstrapAdmin, inviteEmployee, startHarness, totpNow, type Harness } from "./test-support";
import { MINUTE } from "./lib/time";
import { runCli } from "./cli";
import { createTurnstileVerifier } from "./auth/turnstile";

async function withHarness(fn: (h: Harness) => Promise<void>, opts?: Parameters<typeof startHarness>[0]) {
  const h = await startHarness(opts);
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}

const login = (c: Client, email: string, password = PASSWORD) => c.post("/api/auth/login", { email, password, turnstileToken: "t" });

test("GET /api/config returns only public values", () =>
  withHarness(async (h) => {
    const r = await new Client(h).get("/api/config");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { turnstileSiteKey: "site-key-public", appName: "MKPM 账本", appDownloadUrl: null });
    assert.ok(!JSON.stringify(r.body).includes("turnstile-secret-test"));
  }));

test("admin onboarding: register -> enroll_required (only enrolment endpoints) -> TOTP confirm returns 10 recovery codes -> active", () =>
  withHarness(async (h) => {
    const code = runCli(h.s.db, ["bootstrap-admin", "--email", "boss@example.test"], h.clock.now());
    assert.ok(code.ok);
    const c = new Client(h);
    const plain = code.out.split("\n")[1];
    const check = await c.post("/api/auth/register/check", { code: plain.toLowerCase(), turnstileToken: "t" });
    assert.deepEqual(check.body, { kind: "signup", presetRole: "admin", presetDisplayName: null });
    const reg = await c.post("/api/auth/register", { code: plain, email: "Boss@Example.test", displayName: "Boss", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
    assert.equal(reg.status, 201);
    assert.deepEqual(reg.body.session, { state: "enroll_required" });
    assert.deepEqual(Object.keys(reg.body.user).sort(), ["displayName", "email", "id", "position", "positionId", "role", "timezone"]);
    assert.equal(reg.body.user.email, "boss@example.test");
    assert.equal(reg.body.user.role, "admin");

    for (const p of ["/api/me", "/api/users", "/api/registration-codes"]) {
      const r = await c.get(p);
      assert.equal(r.status, 403, p);
      assert.deepEqual(r.body.error.details, { state: "enroll_required" }, p);
    }
    assert.equal((await c.post("/api/registration-codes", {})).body.error.code, "mfa_required");

    const enroll = await c.post("/api/auth/totp/enroll");
    assert.match(enroll.body.secret, /^[A-Z2-7]{32}$/);
    assert.match(enroll.body.otpauthUri, /^otpauth:\/\/totp\//);
    assert.equal((await c.post("/api/auth/totp/confirm", { code: "000000" })).body.error.code, "invalid_mfa_code");
    const confirm = await c.post("/api/auth/totp/confirm", { code: totpNow(h, enroll.body.secret) });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.body.recoveryCodes.length, 10);
    assert.match(confirm.body.recoveryCodes[0], /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.match(confirm.body.confirmedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

    const me = await c.get("/api/me");
    assert.equal(me.status, 200);
    assert.deepEqual(me.body.mfa, { required: true, enrolled: true, methods: ["totp", "recovery"] });
    assert.deepEqual(me.body.onboarding, { mfaDone: true, hasClockedIn: false });
    assert.equal(me.body.ledgerTimezone, "Europe/London");
    assert.ok(runCli(h.s.db, ["bootstrap-admin", "--email", "x@example.test"]).ok === false, "bootstrap refuses once an admin exists");
    // Second factor added later: no new recovery codes.
    h.clock.advance(30_000);
  }));

test("login lands in the three states: active (employee, no MFA), mfa_pending (has MFA), enroll_required (admin without MFA)", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    await inviteEmployee(h, admin.client, "emp@example.test", "Emp");

    const e = new Client(h);
    const r1 = await login(e, "emp@example.test");
    assert.deepEqual([r1.status, r1.body.state, r1.body.methods], [200, "active", []]);
    assert.equal((await e.get("/api/me")).status, 200);

    const a = new Client(h);
    const r2 = await login(a, "boss@example.test");
    assert.deepEqual([r2.body.state, r2.body.methods], ["mfa_pending", ["totp", "recovery"]]);
    const pending = await a.get("/api/me");
    assert.deepEqual([pending.status, pending.body.error.code, pending.body.error.details], [403, "mfa_required", { state: "mfa_pending" }]);
    h.clock.advance(30_000);
    const mfa = await a.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) });
    assert.deepEqual([mfa.status, mfa.body.state], [200, "active"]);
    assert.equal((await a.get("/api/me")).status, 200, "rotated cookie and csrf work");

    runCli(h.s.db, ["reset-mfa", "--email", "boss@example.test"], h.clock.now());
    assert.equal((await a.get("/api/me")).status, 401, "reset-mfa revoked the sessions");
    const r3 = await login(new Client(h), "boss@example.test");
    assert.equal(r3.body.state, "enroll_required");
  }));

test("401 unauthenticated, 403 csrf_invalid and 403 mfa_required are distinct and checked in that order", () =>
  withHarness(async (h) => {
    const anon = new Client(h);
    assert.equal((await anon.get("/api/me")).body.error.code, "unauthenticated");
    assert.equal((await anon.post("/api/auth/logout-all", {}, { csrf: null, origin: null })).body.error.code, "unauthenticated", "401 before CSRF");

    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    const noToken = await c.post("/api/auth/logout-all", {}, { csrf: null });
    assert.deepEqual([noToken.status, noToken.body.error.code], [403, "csrf_invalid"]);
    assert.equal((await c.post("/api/auth/logout-all", {}, { csrf: "0".repeat(64) })).body.error.code, "csrf_invalid");
    assert.equal((await c.post("/api/auth/logout-all", {}, { origin: "https://evil.example" })).body.error.code, "csrf_invalid");
    assert.equal((await c.post("/api/auth/logout-all", {}, { origin: null })).body.error.code, "csrf_invalid", "missing Origin");
    assert.equal((await c.req("POST", "/api/auth/logout-all", "x=1", { contentType: "application/x-www-form-urlencoded" })).body.error.code, "csrf_invalid", "JSON only");
    assert.equal((await login(new Client(h), "boss@example.test", PASSWORD)).status, 200);
    // Public writes: Origin and JSON checked too.
    assert.equal((await new Client(h).post("/api/auth/login", { email: "a@b.c", password: "x", turnstileToken: "t" }, { origin: "https://evil.example" })).body.error.code, "csrf_invalid");

    const p = new Client(h);
    await login(p, "boss@example.test");
    assert.equal((await p.post("/api/auth/logout-all", {}, { csrf: "bad" })).body.error.code, "csrf_invalid", "CSRF before mfa_required");
    assert.equal((await p.post("/api/auth/logout-all", {})).body.error.code, "mfa_required");
    assert.equal((await p.post("/api/auth/logout", {})).status, 204, "logout works in any state");
  }));

test("partial sessions expire after 10 minutes; disabled users lose their session", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const p = new Client(h);
    await login(p, "boss@example.test");
    h.clock.advance(10 * MINUTE + 1000);
    assert.equal((await p.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) })).body.error.code, "unauthenticated");

    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    h.clock.advance(31_000);
    const mfa = new Client(h);
    await login(mfa, "boss@example.test");
    await mfa.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) });
    assert.equal((await mfa.req("PATCH", "/api/users/" + emp.userId, { status: "disabled" })).status, 200);
    assert.equal((await emp.client.get("/api/me")).status, 401);
    assert.equal((await login(new Client(h), "emp@example.test")).body.error.code, "invalid_credentials");
  }));

test("Turnstile fails closed on login, precheck, register and password reset (no account touched)", () =>
  withHarness(async (h) => {
    h.turnstile.pass = false;
    const c = new Client(h);
    for (const [p, b] of [
      ["/api/auth/login", { email: "a@b.test", password: PASSWORD, turnstileToken: "x" }],
      ["/api/auth/register/check", { code: "A".repeat(30), turnstileToken: "x" }],
      ["/api/auth/register", { code: "A".repeat(30), email: "a@b.test", displayName: "A", password: PASSWORD, timezone: "Europe/London", turnstileToken: "x" }],
      ["/api/auth/password/reset", { code: "A".repeat(30), newPassword: PASSWORD, turnstileToken: "x" }],
    ] as const) {
      const r = await c.post(p, b);
      assert.deepEqual([r.status, r.body.error.code], [400, "turnstile_failed"], p);
    }
    assert.equal(h.turnstile.calls.length, 4);
    assert.equal(h.turnstile.calls[0].ip, "127.0.0.1", "remote IP passed to siteverify");
  }));

test("Turnstile with no secret configured rejects every login (real verifier, fail closed)", () =>
  withHarness(
    async (h) => {
      const r = await new Client(h).post("/api/auth/login", { email: "a@b.test", password: PASSWORD, turnstileToken: "tok" });
      assert.equal(r.body.error.code, "turnstile_failed");
    },
    { turnstile: createTurnstileVerifier(null, "ts.example.test") },
  ));

test("login lockout: 5 failures per account -> 429 with Retry-After and details.retryAfterSeconds; unknown accounts too", () =>
  withHarness(async (h) => {
    await bootstrapAdmin(h);
    const c = new Client(h);
    for (let i = 0; i < 4; i++) assert.equal((await login(c, "boss@example.test", "Wrong-password-123")).body.error.code, "invalid_credentials");
    const locked = await login(c, "boss@example.test", "Wrong-password-123");
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get("retry-after"), "900");
    assert.deepEqual(locked.body.error.details, { retryAfterSeconds: 900 });
    h.clock.advance(60_000);
    const still = await login(c, "boss@example.test", PASSWORD);
    assert.deepEqual([still.status, still.body.error.details.retryAfterSeconds, still.headers.get("retry-after")], [429, 840, "840"]);
    h.clock.advance(14 * MINUTE);
    assert.equal((await login(c, "boss@example.test", PASSWORD)).status, 200);

    for (let i = 0; i < 4; i++) await login(c, "ghost@example.test", "Wrong-password-123");
    assert.equal((await login(c, "ghost@example.test", "Wrong-password-123")).status, 429, "unknown account locks the same way");
    const actions = auditActions(h);
    assert.ok(actions.includes("auth.login.failure") && actions.includes("auth.lockout"));
    const meta = (h.s.db.prepare("SELECT meta FROM audit_log WHERE action='auth.login.failure'").all() as { meta: string }[]).map((r) => r.meta).join();
    assert.ok(!meta.includes("ghost@example.test") && !meta.includes("Wrong-password"), "only the email hash is logged");
  }));

test("code precheck/redeem share one per-IP limit: 10 failures -> 429", () =>
  withHarness(async (h) => {
    const c = new Client(h);
    for (let i = 0; i < 5; i++) assert.equal((await c.post("/api/auth/register/check", { code: "Z".repeat(30), turnstileToken: "t" })).body.error.code, "invalid_code");
    for (let i = 0; i < 4; i++) assert.equal((await c.post("/api/auth/password/reset", { code: "Z".repeat(30), newPassword: PASSWORD, turnstileToken: "t" })).body.error.code, "invalid_code");
    const r = await c.post("/api/auth/register", { code: "Z".repeat(30), email: "x@example.test", displayName: "X", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
    assert.deepEqual([r.status, r.headers.get("retry-after")], [429, "900"]);
    assert.equal((await c.post("/api/auth/register/check", { code: "Z".repeat(30), turnstileToken: "t" })).status, 429);
    assert.ok(auditActions(h).includes("regcode.failed"));
  }));

test("redemption: display name clash (NFKC, case, disabled users count) rolls back and keeps the code; so does email_taken", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const code = (await admin.client.post("/api/registration-codes", { note: "alice" })).body.code as string;
    const c = new Client(h);
    const reg = (email: string, displayName: string) =>
      c.post("/api/auth/register", { code, email, displayName, password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });

    const clash = await reg("alice@example.test", "  ＢＯＳＳ ");
    assert.deepEqual([clash.status, clash.body.error.code], [409, "display_name_taken"]);
    assert.equal((await reg("BOSS@example.test", "Alice")).body.error.code, "email_taken");
    assert.equal((await c.post("/api/auth/register/check", { code, turnstileToken: "t" })).status, 200, "code still unused");
    const users = (h.s.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    assert.equal(users, 1, "nothing was inserted");
    // A disabled user's name still counts.
    const emp = await inviteEmployee(h, admin.client, "carol@example.test", "Carol");
    h.clock.advance(31_000);
    const a2 = new Client(h);
    await a2.post("/api/auth/login", { email: "boss@example.test", password: PASSWORD, turnstileToken: "t" });
    await a2.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) });
    assert.equal((await a2.req("PATCH", "/api/users/" + emp.userId, { status: "disabled" })).status, 200);
    assert.equal((await reg("alice@example.test", "CAROL")).body.error.code, "display_name_taken");
    assert.equal((await reg("alice@example.test", "Alice")).status, 201, "same code still works with a free name");
  }));

test("redemption: success consumes the code once; weak password and bad input are 422", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const created = await admin.client.post("/api/registration-codes", { presetRole: "employee", presetDisplayName: "Alice", expiresInHours: 1 });
    assert.equal(created.status, 201);
    assert.match(created.body.code, /^([0-9A-Z]{5}-){5}[0-9A-Z]{5}$/);
    const code = created.body.code as string;
    const c = new Client(h);
    const check = await c.post("/api/auth/register/check", { code: code.replace(/-/g, " "), turnstileToken: "t" });
    assert.deepEqual(check.body, { kind: "signup", presetRole: "employee", presetDisplayName: "Alice" });
    const base = { code, email: "alice@example.test", displayName: "Alice", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" };
    assert.deepEqual([(await c.post("/api/auth/register", { ...base, password: "short" })).status, 422], [422, 422]);
    assert.equal((await c.post("/api/auth/register", { ...base, password: "alice@example.test" })).body.error.code, "weak_password");
    assert.equal((await c.post("/api/auth/register", { ...base, timezone: "Mars/Base" })).body.error.details.field, "timezone");
    assert.equal((await c.post("/api/auth/register", { ...base, extra: 1 })).body.error.details.field, "extra", "unknown fields rejected");
    const ok = await c.post("/api/auth/register", base);
    assert.deepEqual([ok.status, ok.body.session.state, ok.body.user.role], [201, "active", "employee"]);
    assert.equal((await new Client(h).post("/api/auth/register", { ...base, email: "b@example.test", displayName: "B" })).body.error.code, "invalid_code");
    h.clock.advance(2 * 3600_000);
    const list = await admin.client.get("/api/registration-codes");
    const item = list.body.items.find((i: any) => i.id === created.body.id);
    assert.equal(item.status, "used");
    assert.equal(item.usedBy, ok.body.user.id);
    assert.ok(!JSON.stringify(list.body).includes(code.replace(/-/g, "")), "no plaintext in the list");
    assert.ok(!("codeHash" in item) && !("code" in item));
    const actions = auditActions(h);
    for (const a of ["regcode.created", "regcode.redeemed", "user.created"]) assert.ok(actions.includes(a), a);
  }));

test("presetDisplayName must be unique at creation (409 display_name_taken)", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const r = await admin.client.post("/api/registration-codes", { presetDisplayName: "boss" });
    assert.deepEqual([r.status, r.body.error.code], [409, "display_name_taken"]);
  }));

test("password reset code: redeemed via /api/auth/password/reset, precheck shows only kind, sessions revoked", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const rc = await admin.client.post("/api/users/" + emp.userId + "/password-reset-code", {});
    assert.equal(rc.status, 201);
    const c = new Client(h);
    assert.deepEqual((await c.post("/api/auth/register/check", { code: rc.body.code, turnstileToken: "t" })).body, { kind: "password_reset" });
    assert.equal((await c.post("/api/auth/register", { code: rc.body.code, email: "z@example.test", displayName: "Z", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" })).body.error.code, "invalid_code", "reset codes cannot sign up");
    const newPw = "Another-Strong-Pass-77";
    assert.equal((await c.post("/api/auth/password/reset", { code: rc.body.code, newPassword: newPw, turnstileToken: "t" })).status, 204);
    assert.equal((await emp.client.get("/api/me")).status, 401);
    assert.equal((await login(new Client(h), "emp@example.test", newPw)).body.state, "active");
    assert.equal((await c.post("/api/auth/password/reset", { code: rc.body.code, newPassword: newPw, turnstileToken: "t" })).body.error.code, "invalid_code");
    const list = (await admin.client.get("/api/registration-codes")).body.items.find((i: any) => i.kind === "password_reset");
    assert.deepEqual([list.status, list.targetUserId], ["used", emp.userId]);
    assert.ok(auditActions(h).includes("user.password_reset"));
  }));

test("change password keeps the current session and revokes the others", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const other = new Client(h);
    await login(other, "emp@example.test");
    assert.equal((await emp.client.post("/api/auth/password", { currentPassword: "nope-nope-nope", newPassword: "Another-Strong-Pass-77" })).body.error.code, "invalid_credentials");
    assert.equal((await emp.client.post("/api/auth/password", { currentPassword: PASSWORD, newPassword: "Another-Strong-Pass-77" })).status, 204);
    assert.equal((await emp.client.get("/api/me")).status, 200);
    assert.equal((await other.get("/api/me")).status, 401);
  }));

test("logout and logout-all", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const second = new Client(h);
    await login(second, "emp@example.test");
    assert.equal((await emp.client.post("/api/auth/logout-all")).status, 204);
    assert.equal((await second.get("/api/me")).status, 401);
    assert.equal((await emp.client.get("/api/me")).status, 401);
    const again = new Client(h);
    await login(again, "emp@example.test");
    assert.equal((await again.post("/api/auth/logout")).status, 204);
    assert.equal(again.cookie, null, "cookie cleared");
    const actions = auditActions(h);
    assert.ok(actions.includes("auth.logout") && actions.includes("auth.logout_all"));
  }));

test("session cookie is __Host-sid with HttpOnly, Secure, SameSite=Lax, Path=/ and no Domain", () =>
  withHarness(async (h) => {
    await bootstrapAdmin(h);
    const res = await fetch(h.base + "/api/auth/login", {
      method: "POST",
      headers: { Origin: "https://ts.example.test", "Content-Type": "application/json" },
      body: JSON.stringify({ email: "boss@example.test", password: PASSWORD, turnstileToken: "t" }),
    });
    const set = res.headers.get("set-cookie") ?? "";
    assert.match(set, /^__Host-sid=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
    assert.ok(!/Domain=/i.test(set));
    const stored = h.s.db.prepare("SELECT id_hash FROM sessions").all() as { id_hash: string }[];
    const token = /__Host-sid=([^;]+)/.exec(set)![1];
    assert.ok(stored.every((r) => r.id_hash !== token), "only the hash is stored");
  }));

test("parseAppDownloadUrl allows only clean https:// URLs", () => {
  assert.equal(parseAppDownloadUrl(undefined), null);
  assert.equal(parseAppDownloadUrl(""), null);
  assert.equal(parseAppDownloadUrl("http://example.com/app.apk"), null);
  assert.equal(parseAppDownloadUrl("javascript:alert(1)"), null);
  assert.equal(parseAppDownloadUrl("https://user:pass@example.com/app.apk"), null);
  assert.equal(parseAppDownloadUrl("https://example.com/app.apk\nX"), null);
  assert.equal(
    parseAppDownloadUrl("  https://github.com/PandaQuQ/client-timesheet/releases/latest/download/app.apk  "),
    "https://github.com/PandaQuQ/client-timesheet/releases/latest/download/app.apk",
  );
});
