import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, PASSWORD, auditActions, bootstrapAdmin, inviteEmployee, startHarness, totpNow, type Harness } from "./test-support";
import { SoftAuthenticator } from "./test-webauthn-authenticator";
import { runCli } from "./cli";
import { MINUTE } from "./lib/time";
import { csrfTokenFor } from "./auth/csrf";
import { sha256Hex } from "./lib/crypto";

async function withHarness(fn: (h: Harness) => Promise<void>) {
  const h = await startHarness();
  try {
    await fn(h);
  } finally {
    await h.close();
  }
}
const login = (c: Client, email: string) => c.post("/api/auth/login", { email, password: PASSWORD, turnstileToken: "t" });
const tokenOf = (c: Client) => c.cookie!.replace("__Host-sid=", "");

/** A fresh admin stuck in enroll_required: bootstrap code, register, no factor yet. */
async function adminInEnrolment(h: Harness) {
  const out = runCli(h.s.db, ["bootstrap-admin", "--email", "boss@example.test"], h.clock.now());
  assert.ok(out.ok);
  const c = new Client(h);
  const reg = await c.post("/api/auth/register", { code: out.out.split("\n")[1], email: "boss@example.test", displayName: "Boss", password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
  assert.equal(reg.body.session.state, "enroll_required");
  return c;
}

test("GET /api/auth/session: 401 without a session; works in mfa_pending, enroll_required and active; returns only {state, methods, csrfToken}", () =>
  withHarness(async (h) => {
    assert.deepEqual([(await new Client(h).get("/api/auth/session")).status], [401]);
    assert.equal((await new Client(h).get("/api/auth/session")).body.error.code, "unauthenticated");

    const e = await adminInEnrolment(h);
    const s1 = await e.get("/api/auth/session");
    assert.equal(s1.status, 200);
    assert.deepEqual(Object.keys(s1.body).sort(), ["csrfToken", "methods", "state"]);
    assert.deepEqual([s1.body.state, s1.body.methods], ["enroll_required", []]);
    assert.equal(s1.body.csrfToken, e.csrf, "same CSRF token as the register response");
    assert.equal((await e.get("/api/me")).status, 403, "/api/me unchanged: 403 while not active");
    assert.equal((await e.get("/api/me")).body.error.details.state, "enroll_required");

    // The CSRF token from GET /api/auth/session is usable for enrolment writes after a reload.
    const reloaded = new Client(h);
    reloaded.cookie = e.cookie;
    reloaded.csrf = (await reloaded.get("/api/auth/session")).body.csrfToken;
    const enroll = await reloaded.post("/api/auth/totp/enroll");
    assert.equal(enroll.status, 200);
    const confirm = await reloaded.post("/api/auth/totp/confirm", { code: totpNow(h, enroll.body.secret) });
    assert.equal(confirm.status, 200);

    const active = await reloaded.get("/api/auth/session");
    assert.deepEqual([active.status, active.body.state, active.body.methods], [200, "active", []]);

    const p = new Client(h);
    const l = await login(p, "boss@example.test");
    assert.equal(l.body.state, "mfa_pending");
    const s2 = await p.get("/api/auth/session");
    assert.deepEqual([s2.status, s2.body.state, s2.body.methods, s2.body.csrfToken], [200, "mfa_pending", ["totp", "recovery"], l.body.csrfToken]);
    const me = await p.get("/api/me");
    assert.deepEqual([me.status, me.body.error.code, me.body.error.details], [403, "mfa_required", { state: "mfa_pending" }], "/api/me unchanged");
    h.clock.advance(10 * MINUTE + 1000);
    assert.equal((await p.get("/api/auth/session")).status, 401, "expired partial session");
  }));

test("enroll_required -> active rotates the session token (TOTP): old cookie dies, response csrfToken belongs to the new cookie", () =>
  withHarness(async (h) => {
    const c = await adminInEnrolment(h);
    const before = tokenOf(c);
    const stolen = new Client(h);
    stolen.cookie = c.cookie;
    const secret = (await c.post("/api/auth/totp/enroll")).body.secret;
    const confirm = await c.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
    assert.equal(confirm.status, 200);
    assert.deepEqual(Object.keys(confirm.body).sort(), ["confirmedAt", "csrfToken", "recoveryCodes"]);
    const after = tokenOf(c);
    assert.notEqual(after, before, "new session token");
    assert.equal(confirm.body.csrfToken, csrfTokenFor(h.s.config.csrfHmacKey, sha256Hex(after)));
    assert.equal(c.csrf, confirm.body.csrfToken, "client picks up the new CSRF token");
    assert.equal((await stolen.get("/api/auth/session")).status, 401, "old token no longer valid");
    assert.equal((await c.get("/api/me")).status, 200);
    assert.equal((await c.post("/api/auth/logout", {})).status, 204, "new CSRF token accepted on writes");
  }));

test("enroll_required -> active rotates the session token (passkey); adding a later factor keeps the token and still returns csrfToken", () =>
  withHarness(async (h) => {
    const c = await adminInEnrolment(h);
    const before = tokenOf(c);
    const auth = new SoftAuthenticator("ts.example.test", "https://ts.example.test");
    const opts = await c.post("/api/auth/webauthn/register/options");
    const v = await c.post("/api/auth/webauthn/register/verify", { response: auth.register(opts.body) });
    assert.equal(v.status, 200);
    assert.notEqual(tokenOf(c), before);
    assert.equal(v.body.csrfToken, csrfTokenFor(h.s.config.csrfHmacKey, sha256Hex(tokenOf(c))));
    assert.equal((await c.get("/api/me")).status, 200);

    const activeToken = tokenOf(c);
    const enroll = await c.post("/api/auth/totp/enroll");
    const conf = await c.post("/api/auth/totp/confirm", { code: totpNow(h, enroll.body.secret) });
    assert.equal(conf.status, 200);
    assert.equal(conf.body.recoveryCodes, null);
    assert.equal(tokenOf(c), activeToken, "no upgrade, no rotation");
    assert.equal(conf.body.csrfToken, csrfTokenFor(h.s.config.csrfHmacKey, sha256Hex(activeToken)));
  }));

test("mfa_pending -> active rotates the session token too", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const p = new Client(h);
    await login(p, "boss@example.test");
    const pending = tokenOf(p);
    h.clock.advance(30_000);
    const mfa = await p.post("/api/auth/mfa/totp", { code: totpNow(h, admin.secret) });
    assert.equal(mfa.status, 200);
    assert.notEqual(tokenOf(p), pending);
    const old = new Client(h);
    old.cookie = "__Host-sid=" + pending;
    assert.equal((await old.get("/api/auth/session")).status, 401);
    assert.ok(auditActions(h).includes("auth.mfa.success"));
  }));

test("employee enrolling TOTP from an active session: confirm returns csrfToken for the unchanged session", () =>
  withHarness(async (h) => {
    const admin = await bootstrapAdmin(h);
    const emp = await inviteEmployee(h, admin.client, "emp@example.test", "Emp");
    const before = tokenOf(emp.client);
    const secret = (await emp.client.post("/api/auth/totp/enroll")).body.secret;
    const conf = await emp.client.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
    assert.equal(tokenOf(emp.client), before);
    assert.equal(conf.body.csrfToken, csrfTokenFor(h.s.config.csrfHmacKey, sha256Hex(before)));
  }));
