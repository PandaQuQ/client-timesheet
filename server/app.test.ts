import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { makeFixtureDir, listen } from "./test-support";
import { cspFor } from "./security-headers";

let dir: string;
let srv: Awaited<ReturnType<typeof listen>>;
before(async () => {
  dir = makeFixtureDir();
  srv = await listen(dir);
});
after(async () => {
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = (p: string, init?: RequestInit) => fetch(srv.base + p, { redirect: "manual", ...init });

test("each HTML entry serves its own file with its own CSP", async () => {
  const cases: [string, string, "app" | "login" | "register" | "redeem" | "share"][] = [
    ["/", "app", "app"],
    ["/login", "login", "login"],
    ["/register", "register", "register"],
    ["/redeem", "redeem", "redeem"],
    ["/s/someTokenValue", "share", "share"],
  ];
  for (const [p, title, entry] of cases) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.match(await res.text(), new RegExp("<title>" + title + "</title>"), p);
    assert.equal(res.headers.get("content-security-policy"), cspFor(entry), p);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", p);
    assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains", p);
    assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin", p);
    assert.ok(res.headers.get("permissions-policy"), p);
    assert.equal(res.headers.get("x-powered-by"), null, p);
  }
});

test("Cloudflare is allowed only on login, register, redeem", async () => {
  for (const [p, allowed] of [["/", false], ["/login", true], ["/register", true], ["/redeem", true], ["/s/t0ken", false], ["/assets/app-abc123.js", false]] as const) {
    const csp = (await get(p)).headers.get("content-security-policy") ?? "";
    assert.equal(csp.includes("challenges.cloudflare.com"), allowed, p);
  }
});

test("/s/* HTML: no-referrer, noindex, no-store; every other page strict-origin-when-cross-origin", async () => {
  const share = await get("/s/abc");
  assert.equal(share.headers.get("referrer-policy"), "no-referrer");
  assert.equal(share.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(share.headers.get("cache-control"), "no-store");
  for (const p of ["/", "/login", "/register", "/redeem", "/assets/app-abc123.js", "/favicon.svg", "/nope"]) {
    const res = await get(p);
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin", p);
    assert.equal(res.headers.get("x-robots-tag"), null, p);
  }
});

test("there is no /reset entry; /s and /s/ without a token are 404", async () => {
  for (const p of ["/reset", "/reset/", "/s", "/s/", "/login/extra"]) assert.equal((await get(p)).status, 404, p);
});

test("assets are immutable-cached; dotfiles (build manifest) are not served", async () => {
  const a = await get("/assets/app-abc123.js");
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal((await get("/.vite/manifest.json")).status, 404);
  assert.equal((await get("/favicon.svg")).status, 200);
});

test("HTML entries accept GET and HEAD only", async () => {
  assert.equal((await get("/login", { method: "HEAD" })).status, 200);
  const post = await get("/login", { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
});

test("/api: unknown routes are 404 JSON, /api/me without a session is 401; both no-store with the base headers", async () => {
  const res = await get("/api/nope");
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "not_found");
  const me = await get("/api/me");
  assert.equal(me.status, 401);
  assert.equal(me.headers.get("cache-control"), "no-store");
  assert.equal(((await me.json()) as { error: { code: string } }).error.code, "unauthenticated");
});
