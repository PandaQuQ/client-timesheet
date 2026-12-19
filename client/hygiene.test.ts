import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "src");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const sources = walk(src).filter((p) => /.(tsx?|css)$/.test(p) && !/.test.tsx?$/.test(p) && !/[\/]test-(dom|support).tsx?$/.test(p));
const rel = (p: string) => path.relative(src, p);

test("no dangerouslySetInnerHTML or innerHTML anywhere in client source (contract section 8 #15)", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    assert.doesNotMatch(text, /dangerouslySetInnerHTML/, rel(p));
    assert.doesNotMatch(text, /\.innerHTML\b/, rel(p));
  }
});

test("zero react or react-dom imports anywhere in client source", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    assert.doesNotMatch(text, /from ["']react(?:\/|-dom)?["']/, rel(p));
  }
});

test("no third-party origins in client source except the Turnstile loader", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8");
    const urls = text.match(/https?:\/\/[^\s"')]+/g) ?? [];
    for (const u of urls) {
      if (rel(p) === path.join("components", "turnstile-loader.ts") && u.startsWith("https://challenges.cloudflare.com/")) continue;
      if (/^http:\/\/www\.w3\.org\//.test(u)) continue;
      // reserved .invalid host: only a base for URL parsing in safeNext, never fetched
      if (/^https:\/\/app\.invalid\b/.test(u) && rel(p) === path.join("api", "routes.ts")) continue;
      // doc comments may mention origins; only flag real string literals
      const inComment = new RegExp("(\/\/|\\*).*" + u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(text);
      assert.ok(inComment, rel(p) + " references " + u);
    }
  }
});

test("only the login, register and redeem entries pull in the auth pages and Turnstile; share imports no api/auth code", () => {
  const entries = path.join(src, "entries");
  for (const name of fs.readdirSync(entries)) {
    const text = fs.readFileSync(path.join(entries, name), "utf8").replace(/\/\/.*$/gm, "");
    const auth = /from "\.\.\/auth\//.test(text);
    assert.equal(auth, ["login.ts", "register.ts", "redeem.ts"].includes(name), name);
    assert.doesNotMatch(text, /from "\.\.\/components\/Turnstile"/, name + " must get Turnstile through auth/browser-env");
    if (name === "share.ts") assert.doesNotMatch(text, /from "\.\.\/api|@shared\/contract|Turnstile/);
    if (name === "app.ts") assert.doesNotMatch(text, /auth\/|Turnstile/);
  }
  assert.deepEqual(fs.readdirSync(entries).sort(), ["app.ts", "login.ts", "redeem.ts", "register.ts", "share.ts"]);
});

test("the Turnstile component is only imported (as a value) by auth/browser-env.ts", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8").replace(/\/\/.*$/gm, "");
    const imports = [...text.matchAll(/^import (?!type )[^;]*from "([^"]*(?:components\/Turnstile|\.\/Turnstile|turnstile-loader))";/gm)];
    if (imports.length === 0) continue;
    assert.ok(
      rel(p) === path.join("auth", "browser-env.ts") || rel(p) === path.join("components", "Turnstile.ts"),
      rel(p) + " imports Turnstile code",
    );
  }
});

test("the QR code library and WebAuthn helpers stay out of the app and share entries' dependencies", () => {
  for (const name of ["app.ts", "share.ts"]) {
    const text = fs.readFileSync(path.join(src, "entries", name), "utf8");
    assert.doesNotMatch(text, /qrcode|webauthn/i, name);
  }
});
