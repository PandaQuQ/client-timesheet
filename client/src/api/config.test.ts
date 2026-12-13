import { test } from "node:test";
import assert from "node:assert/strict";
import { createConfigLoader } from "./config";
import { resolveSiteKey } from "../components/turnstile-config";
import { errorReply, jsonReply, setup, type Reply } from "./test-support";

test("getConfig returns the public config from GET /api/config", async () => {
  const { api, calls } = setup([jsonReply(200, { turnstileSiteKey: "site-key-1", appName: "工时账本" })]);
  const cfg = await createConfigLoader(api)();
  assert.deepEqual(cfg, { turnstileSiteKey: "site-key-1", appName: "工时账本" });
  assert.equal(calls[0].url, "/api/config");
  assert.equal(calls[0].method, "GET");
});

test("getConfig is cached once per page load: concurrent and later callers share one request", async () => {
  const { api, calls } = setup([jsonReply(200, { turnstileSiteKey: "k", appName: "a" })]);
  const getConfig = createConfigLoader(api);
  const [a, b] = await Promise.all([getConfig(), getConfig()]);
  const c = await getConfig();
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(calls.length, 1);
});

test("a failed request rejects, is not cached, and the next call retries", async () => {
  const { api, calls } = setup([errorReply(500, "internal"), new TypeError("offline"), jsonReply(200, { turnstileSiteKey: "k", appName: "a" })]);
  const getConfig = createConfigLoader(api);
  await assert.rejects(() => getConfig());
  await assert.rejects(() => getConfig());
  assert.equal((await getConfig()).turnstileSiteKey, "k");
  assert.equal(calls.length, 3);
});

test("a missing, empty or non-string site key is a failure, not an empty success", async () => {
  for (const body of [{}, { appName: "a" }, { turnstileSiteKey: "" }, { turnstileSiteKey: "   " }, { turnstileSiteKey: 5 }, null, []]) {
    const { api } = setup([jsonReply(200, body)]);
    await assert.rejects(() => createConfigLoader(api)(), /no turnstileSiteKey/, JSON.stringify(body));
  }
});

test("resolveSiteKey: ready with the key", async () => {
  assert.deepEqual(await resolveSiteKey(async () => ({ turnstileSiteKey: "k", appName: "a" })), { kind: "ready", siteKey: "k" });
});

test("resolveSiteKey: explicit error states, never a silent bypass", async () => {
  assert.deepEqual(await resolveSiteKey(async () => { throw new Error("GET /api/config returned no turnstileSiteKey"); }), { kind: "error", reason: "site_key_missing" });
  assert.deepEqual(await resolveSiteKey(async () => { throw new Error("network"); }), { kind: "error", reason: "config_unavailable" });
  assert.deepEqual(await resolveSiteKey(async () => ({ turnstileSiteKey: "", appName: "a" })), { kind: "error", reason: "site_key_missing" });
});

test("resolveSiteKey over the real api client: 404 from a backend without /api/config is config_unavailable", async () => {
  const { api } = setup([errorReply(404, "not_found")] as Reply[]);
  assert.deepEqual(await resolveSiteKey(createConfigLoader(api)), { kind: "error", reason: "config_unavailable" });
});
