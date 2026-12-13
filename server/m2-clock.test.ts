import { test } from "node:test";
import assert from "node:assert/strict";
import { adminCreate, at, clockIn, clockOut, errCode, withM2 } from "./m2-test-helpers";

const count = (t: { h: { s: { db: { prepare(sql: string): { get(): unknown } } } } }) =>
  (t.h.s.db.prepare("SELECT COUNT(*) AS n FROM time_entries").get() as { n: number }).n;

test("clock out under 1 minute: 409 entry_too_short, open entry kept, replay identical, then 1 minute works", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    at(t.h, "2026-12-14T09:00:10.000Z");
    const inn = await clockIn(c);
    assert.equal(inn.status, 201);
    assert.equal(inn.body.entry.startedAt, "2026-12-14T09:00:00Z");
    assert.equal(inn.body.entry.status, "open");
    assert.equal(inn.body.entry.latestChangeRequest, null);
    assert.equal(inn.body.serverNow, "2026-12-14T09:00:10.000Z");

    at(t.h, "2026-12-14T09:00:50.123Z");
    const key = "retry-key-1";
    const short = await clockOut(c, {}, key);
    assert.equal(short.status, 409);
    assert.deepEqual(short.body.error.details, { entryId: inn.body.entry.id, startedAt: "2026-12-14T09:00:00Z", serverNow: "2026-12-14T09:00:50.123Z" });
    const replay = await clockOut(c, {}, key);
    assert.deepEqual([replay.status, errCode(replay)], [409, "entry_too_short"]);
    assert.equal(count(t), 1, "no extra record");
    assert.equal((await c.get("/api/clock/status")).body.open.id, inn.body.entry.id, "open entry kept");

    at(t.h, "2026-12-14T09:01:05Z");
    const out = await clockOut(c);
    assert.equal(out.status, 200);
    assert.deepEqual([out.body.entry.status, out.body.entry.endedAt, out.body.entry.durationMinutes], ["closed", "2026-12-14T09:01:00Z", 1]);
    assert.equal(out.body.entry.version, 2, "clock-out bumps version (v1.4 D2)");
    assert.equal((await c.get("/api/clock/status")).body.open, null);
  }));

test("Idempotency-Key: required and well-formed; replay returns the first 2xx; reuse with another body is 422", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    assert.equal(errCode(await c.post("/api/clock/in", {})), "idempotency_key_required");
    assert.equal((await c.post("/api/clock/in", {}, { headers: { "Idempotency-Key": "has space" } })).status, 400);
    assert.equal(errCode(await clockIn(c, {}, "x".repeat(129))), "idempotency_key_required");
    const first = await clockIn(c, { project: "Site" }, "k1");
    assert.equal(first.status, 201);
    t.h.clock.advance(5 * 60_000);
    const again = await clockIn(c, { project: "Site" }, "k1");
    assert.deepEqual([again.status, again.headers.get("idempotent-replay")], [201, "true"]);
    assert.deepEqual(again.body, first.body, "same response, including the first serverNow");
    assert.equal(count(t), 1);
    assert.equal(errCode(await clockIn(c, { project: "Other" }, "k1")), "idempotency_key_reuse");
    const dup = await clockIn(c, {}, "k2");
    assert.deepEqual([dup.status, errCode(dup)], [409, "already_clocked_in"]);
    assert.equal(dup.body.error.details.entryId, first.body.entry.id);
    assert.equal(typeof dup.body.error.details.serverNow, "string");
    // Keys are per user: Ben can use "k1" too.
    assert.equal((await clockIn(t.ben.client, { project: "Site" }, "k1")).status, 201);
  }));

test("Idempotency keys expire after 24 hours; conflicts are not cached", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    at(t.h, "2026-12-14T08:00:00Z");
    const nc = await clockOut(c, {}, "out-1");
    assert.deepEqual([nc.status, errCode(nc)], [409, "not_clocked_in"]);
    assert.equal(typeof nc.body.error.details.serverNow, "string");
    assert.equal((await clockIn(c, {}, "in-1")).status, 201);
    t.h.clock.advance(60 * 60_000);
    assert.equal((await clockOut(c, {}, "out-1")).status, 200, "the earlier 409 was not cached");
    t.h.clock.advance(25 * 60 * 60_000);
    const fresh = await clockIn(c, {}, "in-1");
    assert.deepEqual([fresh.status, fresh.headers.get("idempotent-replay")], [201, null], "expired key runs again");
    assert.equal(count(t), 2);
  }));

test("clock-out note is written only when the entry has none; validation of project and note", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    at(t.h, "2026-12-14T09:00:00Z");
    assert.equal(errCode(await clockIn(c, { project: "x".repeat(81) })), "validation_failed");
    assert.equal(errCode(await clockIn(c, { extra: 1 })), "validation_failed");
    await clockIn(c, { note: "first" });
    t.h.clock.advance(30 * 60_000);
    assert.equal((await clockOut(c, { note: "second" })).body.entry.note, "first");
    t.h.clock.advance(60_000);
    await clockIn(c);
    t.h.clock.advance(30 * 60_000);
    assert.equal((await clockOut(c, { note: "late note" })).body.entry.note, "late note");
  }));

test("touching entries are not overlaps (half-open); clock in right after clock out in the same minute", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    at(t.h, "2026-12-14T09:00:00Z");
    await clockIn(c);
    at(t.h, "2026-12-14T10:00:30Z");
    assert.equal((await clockOut(c)).body.entry.endedAt, "2026-12-14T10:00:00Z");
    at(t.h, "2026-12-14T10:00:50Z");
    const again = await clockIn(c);
    assert.deepEqual([again.status, again.body.entry.startedAt], [201, "2026-12-14T10:00:00Z"]);
    at(t.h, "2026-12-14T10:00:55Z");
    assert.equal(errCode(await clockOut(c)), "entry_too_short");
  }));

test("time-entry lists: own rows only, void hidden unless asked, from/to intersect whole entries, range rules", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const a1 = (await adminCreate(t, t.amy.userId, "2026-12-10T22:00:00Z", "2026-12-11T02:00:00Z")).body;
    const a2 = (await adminCreate(t, t.amy.userId, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z")).body;
    const b1 = (await adminCreate(t, t.ben.userId, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z")).body;
    await t.admin.client.post("/api/admin/time-entries/" + a2.id + "/void", { reason: "dup" });
    const amy = t.amy.client;

    const mine = await amy.get("/api/time-entries");
    assert.deepEqual(mine.body.items.map((e: { id: string }) => e.id), [a1.id]);
    assert.equal(mine.body.nextCursor, null);
    assert.deepEqual((await amy.get("/api/time-entries?status=void")).body.items.map((e: { id: string }) => e.id), [a2.id]);
    assert.equal((await amy.get("/api/time-entries/" + a2.id)).status, 200, "owner can read a void entry by id");
    assert.equal((await amy.get("/api/time-entries/" + b1.id)).status, 404);
    assert.equal((await amy.get("/api/time-entries?userId=" + t.ben.userId)).status, 404);
    assert.equal((await amy.get("/api/time-entries?userId=" + t.amy.userId)).body.items.length, 1);

    // The 22:00-02:00 entry intersects both 12-10 and 12-11 and comes back whole.
    for (const q of ["from=2026-12-11&to=2026-12-11", "from=2026-12-10&to=2026-12-10", "from=2026-12-11", "to=2026-12-10"]) {
      const r = await amy.get("/api/time-entries?" + q);
      assert.deepEqual(r.body.items.map((e: { endedAt: string }) => e.endedAt), ["2026-12-11T02:00:00Z"], q);
    }
    assert.equal((await amy.get("/api/time-entries?from=2026-12-12")).body.items.length, 0);
    assert.equal(errCode(await amy.get("/api/time-entries?from=2026-12-12&to=2026-12-11")), "range_invalid");
    assert.equal(errCode(await amy.get("/api/time-entries?from=2025-01-01&to=2026-01-02")), "range_invalid");
    assert.equal(errCode(await amy.get("/api/time-entries?from=2026-02-30")), "validation_failed");
    assert.equal(errCode(await amy.get("/api/time-entries?status=bogus")), "validation_failed");

    const all = await t.admin.client.get("/api/time-entries?limit=1");
    assert.equal(all.body.items.length, 1);
    const next = await t.admin.client.get("/api/time-entries?limit=1&cursor=" + all.body.nextCursor);
    assert.notEqual(next.body.items[0].id, all.body.items[0].id);
  }));
