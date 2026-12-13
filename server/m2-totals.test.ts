import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dateWindow, localDate, localMidnight, splitByLocalDay } from "./lib/ledger-time";
import { adminCreate, at, clockIn, errCode, errField, withM2 } from "./m2-test-helpers";

const TZ = "Europe/London";
const ms = (s: string) => Date.parse(s);

test("ledger time: local midnights across DST (2026-03-29 has 23 hours, 2026-10-25 has 25)", () => {
  assert.equal(new Date(localMidnight("2026-03-29", TZ)).toISOString(), "2026-03-29T00:00:00.000Z");
  assert.equal(new Date(localMidnight("2026-03-30", TZ)).toISOString(), "2026-03-29T23:00:00.000Z");
  assert.equal(new Date(localMidnight("2026-10-25", TZ)).toISOString(), "2026-10-24T23:00:00.000Z");
  assert.equal(new Date(localMidnight("2026-10-26", TZ)).toISOString(), "2026-10-26T00:00:00.000Z");
  const w1 = dateWindow("2026-03-29", "2026-03-29", TZ);
  assert.equal((w1.end - w1.start) / 3_600_000, 23);
  const w2 = dateWindow("2026-10-25", "2026-10-25", TZ);
  assert.equal((w2.end - w2.start) / 3_600_000, 25);
  assert.equal(localDate(ms("2026-07-01T23:30:00Z"), TZ), "2026-07-02");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(splitByLocalDay(ms("2026-12-10T22:00:00Z"), ms("2026-12-11T02:00:00Z"), TZ), [
    { date: "2026-12-10", minutes: 120 },
    { date: "2026-12-11", minutes: 120 },
  ]);
  assert.deepEqual(splitByLocalDay(ms("2026-03-28T23:30:00Z"), ms("2026-03-29T23:30:00Z"), TZ), [
    { date: "2026-03-28", minutes: 30 },
    { date: "2026-03-29", minutes: 1380 },
    { date: "2026-03-30", minutes: 30 },
  ]);
  assert.deepEqual(splitByLocalDay(ms("2026-10-24T22:00:00Z"), ms("2026-10-26T01:00:00Z"), TZ), [
    { date: "2026-10-24", minutes: 60 },
    { date: "2026-10-25", minutes: 1500 },
    { date: "2026-10-26", minutes: 60 },
  ]);
});

test("totals: midnight split by Europe/London on both DST days, clipping at the range, closed entries only", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.userId;
    // Spring: 2026-03-28 23:30 GMT to 2026-03-30 00:30 BST (= 03-29T23:30Z).
    await adminCreate(t, amy, "2026-03-28T23:30:00Z", "2026-03-29T23:30:00Z");
    // Autumn: 2026-10-24 23:00 BST (22:00Z) to 2026-10-26 01:00 GMT.
    await adminCreate(t, amy, "2026-10-24T22:00:00Z", "2026-10-26T01:00:00Z");
    // Winter: 22:00-02:00 GMT.
    await adminCreate(t, amy, "2026-12-10T22:00:00Z", "2026-12-11T02:00:00Z");
    const ben = await adminCreate(t, t.ben.userId, "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z");
    const voided = await adminCreate(t, amy, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z");
    await t.admin.client.post("/api/admin/time-entries/" + voided.body.id + "/void", { reason: "x" });
    await clockIn(t.amy.client);

    const spring = (await t.amy.client.get("/api/me/totals?from=2026-03-29&to=2026-03-29")).body;
    assert.deepEqual(spring, { perUser: [{ userId: amy, totalMinutes: 1380 }], days: [{ date: "2026-03-29", byUser: { [amy]: 1380 }, totalMinutes: 1380 }], grandTotalMinutes: 1380 });
    const autumn = (await t.amy.client.get("/api/me/totals?from=2026-10-24&to=2026-10-26")).body;
    assert.deepEqual(autumn.days.map((d: { totalMinutes: number }) => d.totalMinutes), [60, 1500, 60]);
    assert.equal(autumn.grandTotalMinutes, 1620);

    const dec = (await t.admin.client.get("/api/admin/totals?userIds=" + amy + "," + t.ben.userId + "&from=2026-12-10&to=2026-12-14")).body;
    assert.deepEqual(dec.perUser, [{ userId: amy, totalMinutes: 240 }, { userId: t.ben.userId, totalMinutes: 60 }]);
    assert.deepEqual(dec.days[0], { date: "2026-12-10", byUser: { [amy]: 120, [t.ben.userId]: 60 }, totalMinutes: 180 });
    assert.deepEqual(dec.days[1], { date: "2026-12-11", byUser: { [amy]: 120, [t.ben.userId]: 0 }, totalMinutes: 120 });
    assert.equal(dec.days.length, 5, "every day, zero days included");
    assert.equal(dec.grandTotalMinutes, dec.perUser.reduce((n: number, u: { totalMinutes: number }) => n + u.totalMinutes, 0));
    assert.equal(dec.grandTotalMinutes, dec.days.reduce((n: number, d: { totalMinutes: number }) => n + d.totalMinutes, 0));
    assert.equal(ben.status, 201);

    const clipped = (await t.amy.client.get("/api/me/totals?from=2026-12-11&to=2026-12-11")).body;
    assert.equal(clipped.grandTotalMinutes, 120, "only the part inside the window");
    const everyone = (await t.admin.client.get("/api/admin/totals?from=2026-12-10&to=2026-12-10")).body;
    assert.deepEqual(everyone.perUser.map((u: { userId: string }) => u.userId).sort(), [t.admin.userId, amy, t.ben.userId].sort());
  }));

test("totals: from/to required, range_invalid, unknown users", () =>
  withM2(async (t) => {
    assert.equal(errField(await t.amy.client.get("/api/me/totals?from=2026-12-01")), "to");
    assert.equal(errCode(await t.amy.client.get("/api/me/totals?from=2026-12-02&to=2026-12-01")), "range_invalid");
    assert.equal(errCode(await t.amy.client.get("/api/me/totals?from=2025-12-01&to=2026-12-02")), "range_invalid");
    assert.equal((await t.amy.client.get("/api/me/totals?from=2025-12-02&to=2026-12-02")).status, 200, "366 days");
    assert.equal(errField(await t.admin.client.get("/api/admin/totals?userIds=nope&from=2026-12-01&to=2026-12-01")), "userIds");
  }));
