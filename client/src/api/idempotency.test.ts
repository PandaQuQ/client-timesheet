import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./errors";
import { IdempotencyKeys, isDefiniteOutcome } from "./idempotency";

function counter() {
  let n = 0;
  return () => "k" + ++n;
}

test("same endpoint and body reuse the key until released", () => {
  const keys = new IdempotencyKeys(counter());
  assert.equal(keys.acquire("/api/clock/in", { a: 1 }), "k1");
  assert.equal(keys.acquire("/api/clock/in", { a: 1 }), "k1");
  keys.release("/api/clock/in");
  assert.equal(keys.acquire("/api/clock/in", { a: 1 }), "k2");
});

test("a different body gets a new key; endpoints are independent", () => {
  const keys = new IdempotencyKeys(counter());
  assert.equal(keys.acquire("/api/clock/in", { note: "a" }), "k1");
  assert.equal(keys.acquire("/api/clock/in", { note: "b" }), "k2");
  assert.equal(keys.acquire("/api/clock/out", {}), "k3");
  assert.equal(keys.acquire("/api/clock/out", undefined), "k3");
});

test("default generator uses crypto.randomUUID", () => {
  const keys = new IdempotencyKeys();
  assert.match(keys.acquire("/api/clock/in", {}), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("definite outcome: 4xx yes; network failure, 5xx and non-ApiError no", () => {
  assert.equal(isDefiniteOutcome(new ApiError("already_clocked_in", 409, "m")), true);
  assert.equal(isDefiniteOutcome(new ApiError("validation_failed", 422, "m")), true);
  assert.equal(isDefiniteOutcome(new ApiError("network_error", 0, "m")), false);
  assert.equal(isDefiniteOutcome(new ApiError("http_error", 503, "m")), false);
  assert.equal(isDefiniteOutcome(new Error("x")), false);
});
