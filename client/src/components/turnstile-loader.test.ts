import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTurnstileScript, TURNSTILE_SCRIPT_URL, type ScriptHost } from "./turnstile-loader";

function fakeDoc(outcome: "load" | "error") {
  const appended: { src: string; async: boolean; onload: (() => void) | null; onerror: (() => void) | null }[] = [];
  const doc: ScriptHost = {
    createElement: () => ({ src: "", async: false, onload: null, onerror: null }),
    head: {
      appendChild: (node: never) => {
        const el = node as (typeof appended)[number];
        appended.push(el);
        queueMicrotask(() => (outcome === "load" ? el.onload?.() : el.onerror?.()));
      },
    },
  };
  return { doc, appended };
}

test("loads the Turnstile script once per document", async () => {
  const { doc, appended } = fakeDoc("load");
  await Promise.all([loadTurnstileScript(doc), loadTurnstileScript(doc)]);
  await loadTurnstileScript(doc);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, TURNSTILE_SCRIPT_URL);
  assert.equal(new URL(TURNSTILE_SCRIPT_URL).origin, "https://challenges.cloudflare.com");
});

test("a failed load rejects and can be retried", async () => {
  const { doc, appended } = fakeDoc("error");
  await assert.rejects(() => loadTurnstileScript(doc), /failed to load/);
  await assert.rejects(() => loadTurnstileScript(doc), /failed to load/);
  assert.equal(appended.length, 2);
});
