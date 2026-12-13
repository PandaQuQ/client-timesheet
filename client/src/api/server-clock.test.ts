import { test } from "node:test";
import assert from "node:assert/strict";
import { ServerClock, formatElapsed } from "./server-clock";

test("offset = serverNow - client receive time", () => {
  const c = new ServerClock();
  assert.equal(c.isSynced, false);
  // phone is 5 minutes fast: it received the response at 09:05:00 local while the server said 09:00:00
  c.observe("2026-12-13T09:00:00.000Z", Date.parse("2026-12-13T09:05:00.000Z"));
  assert.equal(c.offsetMs, -5 * 60_000);
  assert.equal(c.isSynced, true);
});

test("running timer uses the corrected clock, not the phone clock", () => {
  const c = new ServerClock();
  c.observe("2026-12-13T09:30:00.000Z", Date.parse("2026-12-13T09:35:00.000Z")); // phone 5 min fast
  const phoneNow = Date.parse("2026-12-13T09:35:10.000Z"); // 10 s later on the phone
  assert.equal(c.elapsedSeconds("2026-12-13T09:00:00Z", phoneNow), 30 * 60 + 10);
});

test("slow phone clock is corrected upwards; elapsed never negative", () => {
  const c = new ServerClock();
  c.observe("2026-12-13T09:00:00.000Z", Date.parse("2026-12-13T08:50:00.000Z"));
  assert.equal(c.now(Date.parse("2026-12-13T08:50:00.000Z")), Date.parse("2026-12-13T09:00:00.000Z"));
  assert.equal(c.elapsedSeconds("2026-12-13T09:10:00Z", Date.parse("2026-12-13T08:50:00.000Z")), 0);
});

test("invalid serverNow is ignored", () => {
  const c = new ServerClock();
  c.observe("nope", 0);
  assert.equal(c.isSynced, false);
  assert.equal(c.elapsedSeconds("garbage"), 0);
});

test("formatElapsed", () => {
  assert.equal(formatElapsed(0), "0:00:00");
  assert.equal(formatElapsed(3725), "1:02:05");
  assert.equal(formatElapsed(-5), "0:00:00");
});
