import { test } from "node:test";
import assert from "node:assert/strict";
import { createClockApi } from "./clock";
import { IdempotencyKeys } from "./idempotency";
import { ApiError } from "./errors";
import { errorReply, jsonReply, setup } from "./test-support";

const entry = { id: "e1", status: "open" };
function counter() {
  let n = 0;
  return () => "key-" + ++n;
}

test("clock in sends Idempotency-Key; the key is reused when retrying after a network failure", async () => {
  const { api, calls } = setup([new TypeError("offline"), jsonReply(201, { entry, serverNow: "2026-12-13T09:00:00.000Z" })]);
  const clock = createClockApi(api, new IdempotencyKeys(counter()));
  await assert.rejects(() => clock.clockIn({ project: "p" }), (e: unknown) => e instanceof ApiError && e.code === "network_error");
  const res = await clock.clockIn({ project: "p" });
  assert.equal(res.entry.id, "e1");
  assert.equal(calls[0].headers["Idempotency-Key"], "key-1");
  assert.equal(calls[1].headers["Idempotency-Key"], "key-1");
});

test("a 5xx keeps the key; a success releases it so the next clock-in gets a fresh key", async () => {
  const { api, calls } = setup([
    errorReply(503, "x"),
    jsonReply(201, { entry, serverNow: "2026-12-13T09:00:00.000Z" }),
    jsonReply(201, { entry, serverNow: "2026-12-13T10:00:00.000Z" }),
  ]);
  const clock = createClockApi(api, new IdempotencyKeys(counter()));
  await assert.rejects(() => clock.clockIn());
  await clock.clockIn();
  await clock.clockIn();
  assert.deepEqual(calls.map((c) => c.headers["Idempotency-Key"]), ["key-1", "key-1", "key-2"]);
});

test("entry_too_short is a definite answer: key released, entry kept open, next clock-out uses a new key", async () => {
  const { api, calls, serverNows } = setup([
    errorReply(409, "entry_too_short", { entryId: "e1", startedAt: "2026-12-13T09:00:00Z", serverNow: "2026-12-13T09:00:50.000Z" }),
    jsonReply(200, { entry: { ...entry, status: "closed", durationMinutes: 1 }, serverNow: "2026-12-13T09:01:05.000Z" }),
  ]);
  const clock = createClockApi(api, new IdempotencyKeys(counter()));
  await assert.rejects(() => clock.clockOut(), (e: unknown) => e instanceof ApiError && e.is("entry_too_short"));
  await clock.clockOut();
  assert.deepEqual(calls.map((c) => c.headers["Idempotency-Key"]), ["key-1", "key-2"]);
  assert.equal(serverNows.length, 2);
});

test("a csrf_invalid retry inside the wrapper reuses the same Idempotency-Key", async () => {
  const { api, calls } = setup([
    errorReply(403, "csrf_invalid"),
    jsonReply(200, { csrfToken: "fresh" }),
    jsonReply(201, { entry, serverNow: "2026-12-13T09:00:00.000Z" }),
  ]);
  const clock = createClockApi(api, new IdempotencyKeys(counter()));
  await clock.clockIn();
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].headers["Idempotency-Key"], posts[1].headers["Idempotency-Key"]);
  assert.equal(posts[1].headers["X-CSRF-Token"], "fresh");
});

test("status is a plain GET", async () => {
  const { api, calls } = setup([jsonReply(200, { open: null, serverNow: "2026-12-13T09:00:00.000Z" })]);
  const s = await createClockApi(api).status();
  assert.equal(s.open, null);
  assert.equal(calls[0].method, "GET");
});
