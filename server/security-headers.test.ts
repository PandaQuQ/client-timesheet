import { test } from "node:test";
import assert from "node:assert/strict";
import { cspFor, entryForPath, htmlHeaders, baseHeaders } from "./security-headers";

const BASE =
  "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

test("entryForPath maps exactly the five HTML entries (no /reset)", () => {
  assert.equal(entryForPath("/"), "app");
  assert.equal(entryForPath("/login"), "login");
  assert.equal(entryForPath("/login/"), "login");
  assert.equal(entryForPath("/register"), "register");
  assert.equal(entryForPath("/redeem"), "redeem");
  assert.equal(entryForPath("/s/abc_DEF-123"), "share");
  assert.equal(entryForPath("/s/abc/def"), "share");
  assert.equal(entryForPath("/login/index.html"), "login");
  for (const p of ["/reset", "/reset/", "/s", "/s/", "/assets/x.js", "/api/me", "/admin", "/logins"]) assert.equal(entryForPath(p), null, p);
});

test("CSP: contract section 8 #10 string for app and share (no Cloudflare)", () => {
  assert.equal(cspFor("app"), BASE);
  assert.equal(cspFor("share"), BASE);
  assert.equal(cspFor("asset"), BASE);
});

test("CSP: login, register and redeem add challenges.cloudflare.com to script-src and frame-src only", () => {
  for (const e of ["login", "register", "redeem"] as const) {
    const csp = cspFor(e);
    assert.equal(
      csp,
      BASE.replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com") + "; frame-src https://challenges.cloudflare.com",
    );
    assert.equal(csp.split("challenges.cloudflare.com").length - 1, 2);
  }
});

test("CSP never allows inline scripts, eval, or <style> tags", () => {
  for (const e of ["app", "login", "register", "redeem", "share"] as const) {
    const csp = cspFor(e);
    assert.doesNotMatch(csp, /unsafe-eval/);
    const script = csp.split("; ").find((d) => d.startsWith("script-src "))!;
    const style = csp.split("; ").find((d) => d.startsWith("style-src "))!;
    assert.doesNotMatch(script, /unsafe-inline/);
    assert.doesNotMatch(style, /unsafe-inline/);
    assert.match(csp, /style-src-attr 'unsafe-inline'/);
    assert.match(csp, /frame-ancestors 'none'/);
  }
});

test("share HTML: no-referrer, noindex, no-store; other entries: strict-origin-when-cross-origin", () => {
  const s = htmlHeaders("share");
  assert.equal(s["Referrer-Policy"], "no-referrer");
  assert.equal(s["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(s["Cache-Control"], "no-store");
  for (const e of ["app", "login", "register", "redeem"] as const) {
    const h = htmlHeaders(e);
    assert.equal(h["Referrer-Policy"], "strict-origin-when-cross-origin");
    assert.equal(h["X-Robots-Tag"], undefined);
    assert.equal(h["Cache-Control"], "no-cache");
  }
});

test("base headers: HSTS, nosniff, COOP, Permissions-Policy", () => {
  const h = baseHeaders();
  assert.equal(h["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["Cross-Origin-Opener-Policy"], "same-origin");
  assert.match(h["Permissions-Policy"], /camera=\(\)/);
});
