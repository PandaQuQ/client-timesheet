import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, PASSWORD, auditActions, bootstrapAdmin, inviteEmployee, startHarness, totpNow, type Harness } from "./test-support";
import { SoftAuthenticator } from "./test-webauthn-authenticator";
import { MINUTE } from "./lib/time";

async function withHarness(fn: (h: Harness) => Promise<void>) {
  const h = await startHarness();
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}
const login = (c: Client, email: string, password = PASSWORD) => c.post("/api/auth/login", { email, password, turnstileToken: "t" });

test("TOTP anti-replay: a code (step) works once; the next step works", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    // The confirm step is already used: the same code cannot log in.
    const a = new Client(h);
    await login(a, "boss@example.test");
    assert.equal((await a.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) })).body.error.code, "invalid_mfa_code");
    h.clock.advance(30_000);
    const code = totpNow(h, admin.secret);
    assert.equal((await a.post("/api/auth/mfa/totp", { code })).status, 200);
    const b = new Client(h);
    await login(b, "boss@example.test");
    assert.equal((await b.post("/api/auth/mfa/totp", { code })).body.error.code, "invalid_mfa_code", "replay in a second session");
    assert.equal((await b.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret, -1) })).body.error.code, "invalid_mfa_code", "older step after a newer one");
  }));

test("recovery codes are single use, normalised on input, and logged", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const rc = admin.recoveryCodes[0];
    const a = new Client(h);
    await login(a, "boss@example.test");
    const preMfaCsrf = a.csrf;
    assert.ok(preMfaCsrf, "login returns a CSRF token for the mfa_pending session");
    const ok = await a.post("/api/auth/mfa/recovery", { code: rc.toLowerCase().replace(/-/g, " ") });
    assert.deepEqual([ok.status, ok.body.state], [200, "active"]);
    // The session token rotates on the upgrade to active (contract v1.3), so the CSRF token changes too.
    assert.equal(typeof ok.body.csrfToken, "string");
    assert.notEqual(ok.body.csrfToken, preMfaCsrf);
    assert.equal((await a.get("/api/me")).status, 200);
    const b = new Client(h);
    await login(b, "boss@example.test");
    assert.equal((await b.post("/api/auth/mfa/recovery", { code: rc })).body.error.code, "invalid_mfa_code");
    assert.equal((await b.post("/api/auth/mfa/recovery", { code: admin.recoveryCodes[1] })).status, 200);
    const me = await b.get("/api/me");
    assert.deepEqual(me.body.mfa.methods, ["totp", "recovery"]);
    assert.ok(auditActions(h).includes("mfa.recovery.used"));
  }));

test("MFA lockout: 5 failures -> 429 with Retry-After and the mfa_pending session is destroyed", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const a = new Client(h);
    await login(a, "boss@example.test");
    for (let i = 0; i < 4; i++) assert.equal((await a.post("/api/auth/mfa/totp", { code: "000000" })).body.error.code, "invalid_mfa_code");
    const locked = await a.post("/api/auth/mfa/totp", { code: "000000" });
    assert.deepEqual([locked.status, locked.headers.get("retry-after"), locked.body.error.details.retryAfterSeconds], [429, "900", 900]);
    assert.equal((await a.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret, 1) })).body.error.code, "unauthenticated", "session gone");
    const b = new Client(h);
    await login(b, "boss@example.test");
    assert.equal((await b.post("/api/auth/mfa/recovery", { code: admin.recoveryCodes[0] })).status, 429, "still locked for a fresh session");
    h.clock.advance(15 * MINUTE);
    const c = new Client(h);
    await login(c, "boss@example.test");
    assert.equal((await c.post("/api/auth/mfa/recovery", { code: admin.recoveryCodes[0] })).status, 200);
    assert.ok(auditActions(h).includes("auth.mfa.failure"));
  }));

test("admins cannot remove their last second factor (409 mfa_last_method); employees can, and lose recovery codes", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const del = await admin.client.req("DELETE", "/api/auth/totp", { currentPassword: PASSWORD });
    assert.deepEqual([del.status, del.body.error.code], [409, "mfa_last_method"]);

    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const e = emp.client;
    assert.deepEqual((await e.get("/api/me")).body.mfa, { required: false, enrolled: false, methods: [] });
    assert.equal((await e.get("/api/me")).body.onboarding.mfaDone, true, "optional for employees");
    const secret = (await e.post("/api/auth/totp/enroll")).body.secret;
    const conf = await e.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
    assert.equal(conf.body.recoveryCodes.length, 10);
    assert.equal((await e.req("DELETE", "/api/auth/totp", { currentPassword: "wrong-password-x" })).body.error.code, "invalid_credentials");
    assert.equal((await e.req("DELETE", "/api/auth/totp", { currentPassword: PASSWORD })).status, 204);
    assert.deepEqual((await e.get("/api/me")).body.mfa, { required: false, enrolled: false, methods: [] });
    assert.equal((await login(new Client(h), "emp@example.test")).body.state, "active");
    const actions = auditActions(h);
    assert.ok(actions.includes("mfa.totp.enrolled") && actions.includes("mfa.totp.removed"));
  }));

test("recovery codes regenerate needs the current password and a valid second step", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    h.clock.advance(30_000);
    assert.equal((await c.post("/api/auth/recovery-codes/regenerate", { currentPassword: PASSWORD })).body.error.code, "validation_failed");
    assert.equal((await c.post("/api/auth/recovery-codes/regenerate", { currentPassword: PASSWORD, totpCode: "000000" })).body.error.code, "invalid_mfa_code");
    assert.equal((await c.post("/api/auth/recovery-codes/regenerate", { currentPassword: "bad-password-xx", totpCode: totpNow(h, admin.secret) })).body.error.code, "invalid_credentials");
    const r = await c.post("/api/auth/recovery-codes/regenerate", { currentPassword: PASSWORD, totpCode: totpNow(h, admin.secret) });
    assert.equal(r.body.recoveryCodes.length, 10);
    const b = new Client(h);
    await login(b, "boss@example.test");
    assert.equal((await b.post("/api/auth/mfa/recovery", { code: admin.recoveryCodes[0] })).body.error.code, "invalid_mfa_code", "old codes are void");
    assert.equal((await b.post("/api/auth/mfa/recovery", { code: r.body.recoveryCodes[0] })).status, 200);
    assert.ok(auditActions(h).includes("mfa.recovery.regenerated"));
  }));

test("passkey as the FIRST factor: admin onboarding via WebAuthn returns {id, createdAt, recoveryCodes} and activates the session", () =>
  withHarness(async (h) => {
    const { runCli } = await import("./cli");
    const out = runCli(h.s.db, ["bootstrap-admin", "--email", "pk@example.test"], h.clock.now());
    assert.ok(out.ok);
    const c = new Client(h);
    await c.post("/api/auth/register", { code: out.out.split("\n")[1], email: "pk@example.test", displayName: "PK", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
    const auth = new SoftAuthenticator("ts.example.test", "https://ts.example.test");
    const opts = await c.post("/api/auth/webauthn/register/options");
    assert.equal(opts.status, 200);
    assert.equal(opts.body.rp.id, "ts.example.test");
    assert.equal(opts.body.authenticatorSelection.userVerification, "required");
    const v = await c.post("/api/auth/webauthn/register/verify", { response: auth.register(opts.body), name: "Laptop" });
    assert.equal(v.status, 200);
    assert.deepEqual(Object.keys(v.body).sort(), ["createdAt", "csrfToken", "id", "recoveryCodes"]);
    assert.equal(typeof v.body.csrfToken, "string");
    assert.equal(v.body.recoveryCodes.length, 10);
    assert.equal((await c.get("/api/me")).status, 200, "enroll_required -> active");
    const list = await c.get("/api/auth/webauthn/credentials");
    assert.deepEqual(list.body.items.map((i: any) => [i.id, i.name]), [[v.body.id, "Laptop"]]);

    // Challenge is one-time: replaying the same registration fails.
    assert.equal((await c.post("/api/auth/webauthn/register/verify", { response: auth.register(opts.body) })).body.error.code, "invalid_mfa_code");

    // Login with the passkey.
    const l = new Client(h);
    assert.deepEqual((await login(l, "pk@example.test")).body.methods, ["webauthn", "recovery"]);
    const ao = await l.post("/api/auth/webauthn/authenticate/options");
    const ok = await l.post("/api/auth/webauthn/authenticate/verify", { response: auth.assert(ao.body) });
    assert.deepEqual([ok.status, ok.body.state], [200, "active"]);

    // A cloned authenticator (counter goes backwards) is refused.
    const m = new Client(h);
    await login(m, "pk@example.test");
    const ao2 = await m.post("/api/auth/webauthn/authenticate/options");
    assert.equal((await m.post("/api/auth/webauthn/authenticate/verify", { response: auth.assert(ao2.body, 1) })).body.error.code, "invalid_mfa_code");

    // A second factor added later returns recoveryCodes: null.
    const enroll = await c.post("/api/auth/totp/enroll");
    const conf = await c.post("/api/auth/totp/confirm", { code: totpNow(h, enroll.body.secret) });
    assert.equal(conf.body.recoveryCodes, null);
    // With TOTP present the passkey can go; then TOTP is the last one.
    assert.equal((await c.req("DELETE", "/api/auth/webauthn/credentials/" + v.body.id)).status, 204);
    assert.equal((await c.req("DELETE", "/api/auth/totp", { currentPassword: PASSWORD })).body.error.code, "mfa_last_method");
    const actions = auditActions(h);
    assert.ok(actions.includes("mfa.passkey.added") && actions.includes("mfa.passkey.removed"));
  }));

test("admin with only a passkey cannot delete it (409 mfa_last_method); wrong-origin registration is refused", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const c = admin.client;
    const auth = new SoftAuthenticator("ts.example.test", "https://ts.example.test");
    const opts = await c.post("/api/auth/webauthn/register/options");
    const evil = await c.post("/api/auth/webauthn/register/verify", { response: auth.register(opts.body, "https://evil.example") });
    assert.equal(evil.body.error.code, "invalid_mfa_code");
    const opts2 = await c.post("/api/auth/webauthn/register/options");
    const v = await c.post("/api/auth/webauthn/register/verify", { response: auth.register(opts2.body) });
    assert.equal(v.body.recoveryCodes, null, "not the first factor");
    h.clock.advance(30_000);
    assert.equal((await c.req("DELETE", "/api/auth/totp", { currentPassword: PASSWORD })).status, 204);
    const del = await c.req("DELETE", "/api/auth/webauthn/credentials/" + v.body.id);
    assert.deepEqual([del.status, del.body.error.code], [409, "mfa_last_method"]);
    assert.equal((await c.req("DELETE", "/api/auth/webauthn/credentials/nope")).status, 404);
  }));
