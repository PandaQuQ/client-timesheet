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
const sources = walk(src).filter((p) => /\.(tsx?|css)$/.test(p) && !p.endsWith(".test.ts"));
const rel = (p: string) => path.relative(src, p);

test("no dangerouslySetInnerHTML anywhere in client source (contract section 8 #15)", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
    assert.doesNotMatch(text, /dangerouslySetInnerHTML/, rel(p));
  }
});

test("no third-party origins in client source except the Turnstile loader", () => {
  for (const p of sources) {
    const text = fs.readFileSync(p, "utf8");
    const urls = text.match(/https?:\/\/[^\s"')]+/g) ?? [];
    for (const u of urls) {
      if (rel(p) === path.join("components", "turnstile-loader.ts") && u.startsWith("https://challenges.cloudflare.com/")) continue;
      if (/^http:\/\/www\.w3\.org\//.test(u)) continue;
      // doc comments may mention origins; only flag real string literals
      const inComment = new RegExp("(//|\\*).*" + u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(text);
      assert.ok(inComment, rel(p) + " references " + u);
    }
  }
});

test("only the login, register and redeem entries import Turnstile; share imports no api/auth code", () => {
  const entries = path.join(src, "entries");
  for (const name of fs.readdirSync(entries)) {
    const text = fs.readFileSync(path.join(entries, name), "utf8").replace(/\/\/.*$/gm, "");
    const turnstile = /from "\.\.\/components\/Turnstile"/.test(text);
    assert.equal(turnstile, ["login.tsx", "register.tsx", "redeem.tsx"].includes(name), name);
    if (name === "share.tsx") assert.doesNotMatch(text, /from "\.\.\/api|@shared\/contract|Turnstile/);
  }
  assert.deepEqual(fs.readdirSync(entries).sort(), ["app.tsx", "login.tsx", "redeem.tsx", "register.tsx", "share.tsx"]);
});
