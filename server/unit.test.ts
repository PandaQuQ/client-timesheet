import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCode, groupCode, randomCrockford } from "./lib/crockford";
import { ipRateKey } from "./lib/ip";
import { totpCode, verifyTotp, encryptSecret, decryptSecret, base32Encode } from "./mfa/totp";
import { redact, redactPath } from "./http/logger";
import { assertPasswordPolicy } from "./auth/passwords";
import { normalizeDisplayName } from "./users/users";
import { openDb } from "./db";
import { writeAudit } from "./audit/audit";
import { Throttle, RULES } from "./throttle/throttle";
import { createTurnstileVerifier, SITEVERIFY_URL } from "./auth/turnstile";
import { MINUTE } from "./lib/time";
import { loadConfig, ConfigError } from "./config";

test("registration code normalisation: case, hyphens, spaces, I/L->1, O->0; groups of 5", () => {
  const plain = randomCrockford(30);
  assert.match(plain, /^[0-9A-HJKMNP-TV-Z]{30}$/);
  const shown = groupCode(plain, 5);
  assert.equal(shown.split("-").length, 6);
  assert.equal(normalizeCode(" " + shown.toLowerCase().replace(/-/g, " - ") + " ", 30), plain);
  assert.equal(normalizeCode("il0o" + "A".repeat(26), 30), "1100" + "A".repeat(26));
  assert.equal(normalizeCode("U".repeat(30), 30), null);
  assert.equal(normalizeCode("A".repeat(29), 30), null);
});

test("IPv6 rate-limit keys collapse to /64; IPv4 unchanged", () => {
  assert.equal(ipRateKey("203.0.113.9"), "203.0.113.9");
  assert.equal(ipRateKey("2001:db8:1:2:aaaa::1"), "2001:0db8:0001:0002::/64");
  assert.equal(ipRateKey("2001:db8:1:2:ffff:ffff:ffff:ffff"), "2001:0db8:0001:0002::/64");
  assert.equal(ipRateKey("::1"), "0000:0000:0000:0000::/64");
});

test("TOTP matches RFC 6238 SHA-1 vectors and refuses reused steps", () => {
  const secret = Buffer.from("12345678901234567890");
  assert.equal(totpCode(secret, Math.floor(59 / 30)), "287082");
  assert.equal(totpCode(secret, Math.floor(1111111109 / 30)), "081804");
  const now = 1111111109_000;
  assert.equal(verifyTotp(secret, "081804", now, 0), Math.floor(1111111109 / 30));
  assert.equal(verifyTotp(secret, "081804", now, Math.floor(1111111109 / 30)), null, "replay of the same step");
  assert.equal(verifyTotp(secret, "12345", now, 0), null);
  assert.equal(base32Encode(Buffer.from("foobar")), "MZXW6YTBOI");
});

test("TOTP secrets are AES-256-GCM encrypted and bound to the user id", () => {
  const key = Buffer.alloc(32, 1);
  const enc = encryptSecret(key, "u1", Buffer.from("secret-bytes-20-long"));
  assert.ok(!enc.includes("secret"));
  assert.equal(decryptSecret(key, "u1", enc).toString(), "secret-bytes-20-long");
  assert.throws(() => decryptSecret(key, "u2", enc));
  assert.throws(() => decryptSecret(Buffer.alloc(32, 2), "u1", enc));
});

test("log redaction hides passwords, tokens, codes, cookies and share tokens in paths", () => {
  const r = redact({ email: "a@b.c", password: "x", newPassword: "y", turnstileToken: "t", code: "c", nested: { cookie: "sid", recoveryCodes: ["1"] } }) as Record<string, any>;
  assert.equal(r.email, "a@b.c");
  for (const k of ["password", "newPassword", "turnstileToken", "code"]) assert.equal(r[k], "[redacted]");
  assert.equal(r.nested.cookie, "[redacted]");
  assert.equal(r.nested.recoveryCodes, "[redacted]");
  assert.equal(redactPath("/api/share/abcDEF123?x=1"), "/api/share/[redacted]");
  assert.equal(redactPath("/s/abcDEF123"), "/s/[redacted]");
});

test("password policy: 12–128, not common, not trivial, not the email -> 422 weak_password", () => {
  const weak = (p: string) => assert.throws(() => assertPasswordPolicy(p, "alice@example.test"), (e: any) => e.code === "weak_password" && e.status === 422, p);
  weak("short-pass");
  weak("x".repeat(129));
  weak("Password1234");
  weak("aaaaaaaaaaaaaa");
  weak("123456789012");
  weak("alice@example.test");
  weak("ALICE@EXAMPLE.TEST");
  assertPasswordPolicy("Correct-Horse-42-Battery", "alice@example.test");
});

test("display_name_norm = NFKC(trim()).toLowerCase(), including non-ASCII", () => {
  assert.equal(normalizeDisplayName("  Ａｌｉｃｅ "), "alice");
  assert.equal(normalizeDisplayName("ÉLODIE"), "élodie");
  assert.equal(normalizeDisplayName("ﬁona"), "fiona");
});

test("audit_log is append-only and never stores secrets in before/after/meta", () => {
  const db = openDb(":memory:");
  writeAudit(db, Date.now(), { action: "x.test", actorKind: "system", meta: { password: "p", token: "t", code: "c", recoveryCodes: ["r"], keep: 1 } });
  const row = db.prepare("SELECT meta FROM audit_log").get() as { meta: string };
  assert.deepEqual(JSON.parse(row.meta), { keep: 1 });
  assert.throws(() => db.exec("UPDATE audit_log SET action='y'"), /append-only/);
  assert.throws(() => db.exec("DELETE FROM audit_log"), /append-only/);
});

test("throttle: locks at the threshold, lock does not extend, window resets, longest lock wins", () => {
  let t = 1_000_000;
  const th = new Throttle(openDb(":memory:"), () => t);
  for (let i = 0; i < 4; i++) assert.equal(th.fail("k", RULES.loginAccount), false);
  assert.equal(th.fail("k", RULES.loginAccount), true);
  assert.equal(th.remaining(["k"]), 15 * MINUTE);
  t += 5 * MINUTE;
  assert.equal(th.fail("k", RULES.loginAccount), false, "attempts during a lock are not counted");
  assert.equal(th.remaining(["k"]), 10 * MINUTE, "and do not extend it");
  th.fail("other", { threshold: 1, windowMs: MINUTE, lockMs: 12 * MINUTE });
  assert.equal(th.remaining(["k", "other"]), 12 * MINUTE);
  assert.throws(() => th.assertNotLocked(["k"]), (e: any) => e.status === 429 && e.details.retryAfterSeconds === 600 && e.headers["Retry-After"] === "600");
  t += 11 * MINUTE;
  assert.equal(th.remaining(["k"]), 0);
});

test("Turnstile verifier fails closed and sends secret, response, remoteip", async () => {
  const calls: { url: string; body: string }[] = [];
  const mk = (impl: () => Promise<Response>) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) });
      return impl();
    }) as typeof fetch;
  const ok = createTurnstileVerifier("sec", "example.test", mk(async () => new Response(JSON.stringify({ success: true, hostname: "example.test" }))));
  assert.equal(await ok("tok", "198.51.100.7"), true);
  assert.equal(calls[0].url, SITEVERIFY_URL);
  const sent = new URLSearchParams(calls[0].body);
  assert.equal(sent.get("secret"), "sec");
  assert.equal(sent.get("response"), "tok");
  assert.equal(sent.get("remoteip"), "198.51.100.7");
  assert.equal(await createTurnstileVerifier("sec", "example.test", mk(async () => new Response(JSON.stringify({ success: false }))))("tok", "1.1.1.1"), false);
  assert.equal(await createTurnstileVerifier("sec", "example.test", mk(async () => new Response("oops", { status: 500 })))("tok", "1.1.1.1"), false);
  assert.equal(await createTurnstileVerifier("sec", "example.test", mk(async () => { throw new Error("network down"); }))("tok", "1.1.1.1"), false);
  const before = calls.length;
  assert.equal(await createTurnstileVerifier(null, "example.test", mk(async () => new Response(JSON.stringify({ success: true, hostname: "example.test" }))))("tok", "1.1.1.1"), false, "no secret = fail closed");
  assert.equal(await createTurnstileVerifier("sec", "example.test", mk(async () => new Response(JSON.stringify({ success: true, hostname: "example.test" }))))("", "1.1.1.1"), false);
  assert.equal(calls.length, before, "no network call without a secret or token");
});

test("production config refuses http origins and missing secrets", () => {
  const base = {
    NODE_ENV: "production",
    APP_ORIGIN: "https://t.example",
    WEBAUTHN_ORIGIN: "https://t.example",
    WEBAUTHN_RP_ID: "t.example",
    CSRF_HMAC_KEY: "k".repeat(32),
    TOTP_ENC_KEY: "a".repeat(64),
    TURNSTILE_SECRET: "s",
    TURNSTILE_SITE_KEY: "p",
  };
  assert.equal(loadConfig(base).production, true);
  assert.throws(() => loadConfig({ ...base, APP_ORIGIN: "http://t.example" }), ConfigError);
  assert.throws(() => loadConfig({ ...base, TURNSTILE_SECRET: "" }), ConfigError);
  assert.throws(() => loadConfig({ ...base, TOTP_ENC_KEY: "short" }), ConfigError);
  assert.throws(() => loadConfig({ ...base, CSRF_HMAC_KEY: undefined }), ConfigError);
});

test("Turnstile hostname must equal the host of APP_ORIGIN; a mismatch or missing hostname fails", async () => {
  const reply = (data: unknown) => (async () => new Response(JSON.stringify(data))) as typeof fetch;
  const logs: string[] = [];
  const v = (data: unknown, host = "example.test") => createTurnstileVerifier("sec", host, reply(data), 5000, (l) => logs.push(l));
  assert.equal(await v({ success: true, hostname: "example.test" })("tok", "1.1.1.1"), true);
  assert.equal(await v({ success: true, hostname: "EXAMPLE.TEST" })("tok", "1.1.1.1"), true, "host names are case-insensitive");
  assert.equal(logs.length, 0);
  assert.equal(await v({ success: true, hostname: "evil.example" })("tok-secret-value", "1.1.1.1"), false, "token solved on another site");
  assert.equal(await v({ success: true, hostname: "sub.example.test" })("tok", "1.1.1.1"), false);
  assert.equal(await v({ success: true })("tok", "1.1.1.1"), false, "missing hostname");
  assert.equal(await v({ success: true, hostname: 42 })("tok", "1.1.1.1"), false, "non-string hostname");
  assert.equal(logs.length, 4);
  assert.ok(logs.every((l) => !l.includes("tok-secret-value")));
});

test("config computes appHost from APP_ORIGIN once", async () => {
  assert.equal(loadConfig({ APP_ORIGIN: "https://timesheet.example.test" }, () => {}).appHost, "timesheet.example.test");
  assert.equal(loadConfig({ APP_ORIGIN: "http://localhost:5173" }, () => {}).appHost, "localhost");
  const withPort = loadConfig({ APP_ORIGIN: "https://example.test:8443" }, () => {}).appHost;
  assert.equal(withPort, "example.test");
  const reply = (async () => new Response(JSON.stringify({ success: true, hostname: "example.test" }))) as typeof fetch;
  assert.equal(await createTurnstileVerifier("sec", withPort, reply, 5000, () => {})("tok", "1.1.1.1"), true, "APP_ORIGIN with a port: siteverify hostname has no port");
});
