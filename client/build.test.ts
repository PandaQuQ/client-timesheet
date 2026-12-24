import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "ct-build-"));

interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
}
let manifest: Record<string, ManifestChunk>;

before(async () => {
  await build({
    configFile: path.join(repo, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true },
  });
  manifest = JSON.parse(fs.readFileSync(path.join(out, ".vite/manifest.json"), "utf8"));
});
after(() => fs.rmSync(out, { recursive: true, force: true }));

/** Every file the entry loads at start: its chunk, css, and the static-import closure. */
function closure(entryKey: string): Set<string> {
  const files = new Set<string>();
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const c = manifest[key];
    assert.ok(c, "manifest key " + key);
    files.add(c.file);
    for (const css of c.css ?? []) files.add(css);
    for (const i of c.imports ?? []) visit(i);
  };
  visit(entryKey);
  return files;
}
const js = (files: Set<string>) =>
  [...files].filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(out, f), "utf8")).join("\n");

function htmlFiles(dir: string, base = ""): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? htmlFiles(path.join(dir, e.name), base + e.name + "/") : e.name.endsWith(".html") ? [base + e.name] : [],
  );
}

const HTML = ["index.html", "login/index.html", "redeem/index.html", "register/index.html", "s/index.html"];

test("the build has exactly the five HTML entries and no /reset", () => {
  assert.deepEqual(htmlFiles(out).sort(), HTML);
  assert.deepEqual(Object.keys(manifest).filter((k) => k.endsWith(".html")).sort(), HTML);
  assert.equal(fs.existsSync(path.join(out, "reset")), false);
});

test("built HTML has no inline script, no <style> tag, no inline event handlers", () => {
  for (const file of HTML) {
    const html = fs.readFileSync(path.join(out, file), "utf8");
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      assert.match(m[1], /\bsrc=/, file + ": script without src");
      assert.equal(m[2].trim(), "", file + ": inline script body");
    }
    assert.doesNotMatch(html, /<style\b/i, file + ": <style> tag");
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, file + ": inline event handler");
    assert.doesNotMatch(html, /javascript:/i, file + ": javascript: url");
    assert.ok(/<script[^>]+type="module"[^>]+src="\/assets\//.test(html), file + ": module script from /assets/");
  }
});

// Anything that belongs to auth, session, CSRF, Turnstile or the authenticated API.
const AUTH_MARKERS = /X-CSRF-Token|csrfToken|csrf_invalid|unauthenticated|mfa_required|Idempotency-Key|\/api\/me|\/api\/auth|\/api\/clock|challenges\.cloudflare\.com|turnstile/i;

test("share entry bundle contains no auth/session/CSRF/Turnstile code", () => {
  const files = closure("s/index.html");
  const code = js(files);
  assert.ok(code.length > 1000, "share bundle should contain signal-dom and the page");
  assert.doesNotMatch(code, /@shared\/contract|react-dom|__REACT/i, "share bundle must not pull in @shared/contract or React");
  assert.doesNotMatch(code, AUTH_MARKERS);
  // the HTML only references files that are inside the closure (no stray preloads of other entries' chunks)
  const html = fs.readFileSync(path.join(out, "s/index.html"), "utf8");
  for (const m of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) assert.ok(files.has(m[1]), "share html references " + m[1]);
});

test("positive control: the app entry carries the api client; other entries do not", () => {
  const app = js(closure("index.html"));
  assert.match(app, /X-CSRF-Token/);
  assert.match(app, /\/api\/me/);
  assert.doesNotMatch(app, /challenges\.cloudflare\.com/);
});

test("Turnstile code ships only in login, register and redeem", () => {
  for (const k of ["login/index.html", "register/index.html", "redeem/index.html"]) {
    assert.match(js(closure(k)), /challenges\.cloudflare\.com/, k);
  }
  for (const k of ["index.html", "s/index.html"]) assert.doesNotMatch(js(closure(k)), /challenges\.cloudflare\.com/, k);
});

test("no build artefact embeds a Turnstile site key or secret", () => {
  const all = [...fs.readdirSync(path.join(out, "assets"))].map((f) => fs.readFileSync(path.join(out, "assets", f), "utf8")).join("\n");
  assert.doesNotMatch(all, /0x4[A-Za-z0-9_-]{20,}/); // Turnstile keys start with 0x4
});

test("the runtime config is read from /api/config by app and Turnstile entries (never share); no build-time key or dev test key is bundled", () => {
  for (const k of ["index.html", "login/index.html", "register/index.html", "redeem/index.html"]) assert.match(js(closure(k)), /\/api\/config/, k);
  assert.doesNotMatch(js(closure("s/index.html")), /\/api\/config/);
  const all = [...fs.readdirSync(path.join(out, "assets"))].map((f) => fs.readFileSync(path.join(out, "assets", f), "utf8")).join("\n");
  assert.doesNotMatch(all, /VITE_TURNSTILE_SITE_KEY/);
  assert.doesNotMatch(all, /1x00000000000000000000AA/); // Cloudflare test key: dev-server mock only
});

test("MFA enrolment and WebAuthn ship in login, register, and app (Settings 2FA management); share never carries them", () => {
  const MARK = /\/api\/auth\/totp\/enroll/;
  for (const k of ["login/index.html", "register/index.html", "index.html"]) assert.match(js(closure(k)), MARK, k);
  for (const k of ["s/index.html"]) {
    const code = js(closure(k));
    assert.doesNotMatch(code, MARK, k);
    assert.doesNotMatch(code, /\/api\/auth\/webauthn/, k);
  }
});

test("both colour schemes ship in the one stylesheet", () => {
  const css = fs.readdirSync(path.join(out, "assets")).filter((f) => f.endsWith(".css")).map((f) => fs.readFileSync(path.join(out, "assets", f), "utf8")).join("\n");
  assert.match(css, /prefers-color-scheme:\s*dark/);
  assert.match(css, /data-theme=dark/);
});

test("the in-browser mock backend (screenshot build only) is not in any default build artefact", () => {
  const all = [...fs.readdirSync(path.join(out, "assets"))].map((f) => fs.readFileSync(path.join(out, "assets", f), "utf8")).join("\n");
  assert.doesNotMatch(all, /req-mock|01JUSERADMIN|01JENTRY0000|VITE_TIMESHEET_MOCK/);
  assert.match(js(closure("index.html")), /\/api\/me\/totals/, "positive control: the app entry has the M2 api");
});

test("self-hosted Syne and Sora woff2 fonts ship in dist/client/assets with zero external font CDNs", () => {
  const files = fs.readdirSync(path.join(out, "assets"));
  assert.ok(files.some((f) => /^syne-.*.woff2$/.test(f)), "missing syne woff2");
  assert.ok(files.some((f) => /^sora-.*.woff2$/.test(f)), "missing sora woff2");
  const textAssets = files
    .filter((f) => /.(css|js)$/.test(f))
    .map((f) => fs.readFileSync(path.join(out, "assets", f), "utf8"))
    .join("\n");
  assert.doesNotMatch(textAssets, /fonts\.googleapis\.com|fonts\.gstatic\.com|data:font\//i);
});

test("zero React or ReactDOM code ships in any built client asset", () => {
  const jsFiles = fs.readdirSync(path.join(out, "assets")).filter((f) => f.endsWith(".js"));
  for (const f of jsFiles) {
    const code = fs.readFileSync(path.join(out, "assets", f), "utf8");
    assert.doesNotMatch(code, /react-dom|react\.production|createElementNS.*react|__REACT_DEVTOOLS_GLOBAL_HOOK__/i, f);
  }
});
