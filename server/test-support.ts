import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import { openDb } from "./db";
import { createServices, type Services } from "./services";
import type { TurnstileVerifier } from "./auth/turnstile";
import { TrustedProxies } from "./lib/trusted-proxies";
import type { WebAuthnAdapter } from "./mfa/webauthn";
import { stepAt, totpCode } from "./mfa/totp";
import { runCli } from "./cli";

/** Tiny fixture of the built layout: five HTML entries, one asset, one dotfile. */
export function makeFixtureDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-static-"));
  const page = (t: string) => "<!doctype html><title>" + t + "</title>";
  for (const [file, t] of [["index.html", "app"], ["login/index.html", "login"], ["register/index.html", "register"], ["redeem/index.html", "redeem"], ["s/index.html", "share"]]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), page(t));
  }
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets/app-abc123.js"), "export {};");
  fs.writeFileSync(path.join(dir, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  fs.mkdirSync(path.join(dir, ".vite"));
  fs.writeFileSync(path.join(dir, ".vite/manifest.json"), "{}");
  return dir;
}

export const TEST_ORIGIN = "https://ts.example.test";

/** Fast argon2 parameters and fixed keys; never used outside tests. */
export function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  return {
    production: false,
    appName: "MKPM 账本",
    appOrigin: TEST_ORIGIN,
    appHost: new URL(TEST_ORIGIN).hostname,
    csrfHmacKey: Buffer.alloc(32, 7),
    totpEncKey: Buffer.alloc(32, 9),
    turnstileSiteKey: "site-key-public",
    appDownloadUrl: null,
    turnstileSecret: "turnstile-secret-test",
    webauthnRpId: "ts.example.test",
    webauthnOrigin: TEST_ORIGIN,
    databasePath: ":memory:",
    filesDir: fs.mkdtempSync(path.join(os.tmpdir(), "ct-files-")),
    trustedProxies: TrustedProxies.parse([]),
    argon2: { memoryCost: 1024, timeCost: 1, parallelism: 1 },
    ...over,
  };
}

export class FakeClock {
  constructor(public t = Date.parse("2026-12-14T09:00:00Z")) {}
  now = () => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

export interface Harness {
  base: string;
  s: Services;
  clock: FakeClock;
  /** Set to false to make Turnstile fail; calls are recorded. */
  turnstile: { pass: boolean; calls: { token: string; ip: string }[] };
  logs: string[];
  close(): Promise<void>;
}

export async function startHarness(opts: { staticDir?: string; webauthn?: WebAuthnAdapter; turnstile?: TurnstileVerifier; config?: Partial<AppConfig> } = {}): Promise<Harness> {
  const clock = new FakeClock();
  const ts = { pass: true, calls: [] as { token: string; ip: string }[] };
  const logs: string[] = [];
  const s = createServices(testConfig(opts.config), {
    db: openDb(":memory:"),
    now: clock.now,
    log: (l) => logs.push(l),
    turnstile:
      opts.turnstile ??
      (async (token, ip) => {
        ts.calls.push({ token, ip });
        return ts.pass;
      }),
    ...(opts.webauthn ? { webauthn: opts.webauthn } : {}),
  });
  const server = createApp({ staticDir: opts.staticDir ?? os.tmpdir(), services: s }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: "http://127.0.0.1:" + port,
    s,
    clock,
    turnstile: ts,
    logs,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Static-only helper kept for the scaffold's app tests. */
export async function listen(staticDir: string): Promise<{ base: string; close(): Promise<void> }> {
  const h = await startHarness({ staticDir });
  return { base: h.base, close: h.close };
}

export interface Res<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

/** A browser-like client: cookie jar, in-memory CSRF token, same Origin. */
export class Client {
  cookie: string | null = null;
  csrf: string | null = null;
  constructor(private readonly h: Harness) {}

  async req<T = any>(method: string, p: string, body?: unknown, o: { csrf?: string | null; origin?: string | null; contentType?: string; headers?: Record<string, string> } = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { ...o.headers };
    const origin = o.origin === undefined ? TEST_ORIGIN : o.origin;
    if (origin) headers.Origin = origin;
    if (this.cookie) headers.Cookie = this.cookie;
    const csrf = o.csrf === undefined ? this.csrf : o.csrf;
    if (method !== "GET" && csrf) headers["X-CSRF-Token"] = csrf;
    let payload: string | undefined;
    if (body !== undefined) {
      payload = typeof body === "string" ? body : JSON.stringify(body);
      headers["Content-Type"] = o.contentType ?? "application/json";
    }
    const res = await fetch(this.h.base + p, { method, headers, body: payload });
    const set = res.headers.get("set-cookie");
    if (set) {
      const m = /__Host-sid=([^;]*)/.exec(set);
      if (m) this.cookie = m[1] && !/Max-Age=0\b/.test(set) ? "__Host-sid=" + m[1] : null;
    }
    const text = await res.text();
    const parsed = text ? JSON.parse(text) : undefined;
    if (res.ok && parsed && typeof parsed.csrfToken === "string") this.csrf = parsed.csrfToken;
    return { status: res.status, body: parsed as T, headers: res.headers };
  }
  get<T = any>(p: string) {
    return this.req<T>("GET", p);
  }
  post<T = any>(p: string, body: unknown = {}, o?: Parameters<Client["req"]>[3]) {
    return this.req<T>("POST", p, body, o);
  }
}

export function base32Decode(s: string): Buffer {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | A.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const totpNow = (h: Harness, secretB32: string, offsetSteps = 0) => totpCode(base32Decode(secretB32), stepAt(h.clock.now()) + offsetSteps);

export const PASSWORD = "Correct-Horse-42-Battery";

/** Bootstrap CLI code -> register -> TOTP enrolment. Returns an active admin client. */
export async function bootstrapAdmin(h: Harness, email = "boss@example.test", displayName = "Boss") {
  const r = runCli(h.s.db, ["bootstrap-admin", "--email", email], h.clock.now());
  if (!r.ok) throw new Error(r.err);
  const code = r.out.split("\n")[1];
  const c = new Client(h);
  const reg = await c.post("/api/auth/register", { code, email, displayName, password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
  if (reg.status !== 201) throw new Error("register " + reg.status + " " + JSON.stringify(reg.body));
  const enroll = await c.post("/api/auth/totp/enroll");
  const secret: string = enroll.body.secret;
  const confirm = await c.post("/api/auth/totp/confirm", { code: totpNow(h, secret) });
  if (confirm.status !== 200) throw new Error("confirm " + confirm.status);
  return { client: c, code, email, secret, recoveryCodes: confirm.body.recoveryCodes as string[], userId: reg.body.user.id as string };
}

/** Admin issues a signup code; a new client redeems it. */
export async function inviteEmployee(h: Harness, admin: Client, email: string, displayName: string) {
  const code = (await admin.post("/api/registration-codes", {})).body.code as string;
  const c = new Client(h);
  const reg = await c.post("/api/auth/register", { code, email, displayName, password: PASSWORD, timezone: "Europe/London", turnstileToken: "t" });
  if (reg.status !== 201) throw new Error("register " + reg.status + " " + JSON.stringify(reg.body));
  return { client: c, userId: reg.body.user.id as string, code };
}

export function auditActions(h: Harness): string[] {
  return (h.s.db.prepare("SELECT action FROM audit_log ORDER BY id").all() as { action: string }[]).map((r) => r.action);
}
