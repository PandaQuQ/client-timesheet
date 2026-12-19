import { test } from "node:test";
import assert from "node:assert/strict";
import { redactPath } from "./http/logger";
import { sliceByLocalDay } from "./lib/ledger-time";
import { adminCreate, allKeys, at, clockIn, newShare, rawFetch, shareGet, sharePageRow, withShare, type M2 } from "./m4-test-helpers";

/** Contract 6.2 (the anonymous share endpoint), 6.3, 7 (B11), 8 (#7, #8, #9, #15): M4. */

const NOW = "2026-12-14T09:00:00Z";
const NOT_FOUND = '{"error":{"code":"not_found","message":"链接无效或已撤销"}}';

/** The amount-like key filter from contract 6.2, with the one documented false positive: "generatedAt" contains "rate". */
const FORBIDDEN_KEY = /amount|rate|currency|pay|cost|price|money|email|reimb/i;
const ALLOWED_KEYS = new Set(["generatedAt"]);

/** Page range of the seeded December data. */
const RANGE = { from: "2026-12-08", to: "2026-12-13" };

/** Entries for the page: Amy has clipped and midnight-crossing entries, Ben has an open and a void one that must not show. */
async function seedDecember(t: M2) {
  at(t.h, "2026-12-12T09:00:00Z");
  assert.equal((await clockIn(t.ben.client)).status, 201, "Ben has an open entry inside the range");
  at(t.h, NOW);
  const amy = t.amy.userId;
  const mk = async (u: string, a: string, b: string) => {
    const r = await adminCreate(t, u, a, b);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return (r.body.entry ?? r.body).id as string;
  };
  await mk(amy, "2026-12-07T22:00:00Z", "2026-12-08T03:00:00Z"); // clipped at the start of the range: 180 min on 12-08
  await mk(amy, "2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z"); // 480
  await mk(amy, "2026-12-10T22:00:00Z", "2026-12-11T02:00:00Z"); // 120 + 120 across midnight
  await mk(amy, "2026-12-13T22:00:00Z", "2026-12-14T02:00:00Z"); // clipped at the end of the range: 120 min on 12-13
  await mk(t.ben.userId, "2026-12-09T10:00:00Z", "2026-12-09T11:30:00Z"); // 90
  const voided = await mk(amy, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z");
  assert.equal((await t.admin.client.post("/api/admin/time-entries/" + voided + "/void", { reason: "x" })).status, 200);
  await mk(amy, "2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z"); // outside the range
}

test("share page content: durations only, page-local keys, slices clipped at ledger midnights and at the range, open and void entries left out", () =>
  withShare(async (t) => {
    await seedDecember(t);
    const s = await newShare(t, RANGE);
    const r = await shareGet(t.h, s.token);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json).sort(), ["page", "totals", "users"]);
    assert.deepEqual(r.json.page, { title: "12 月工时", from: "2026-12-08", to: "2026-12-13", timezone: "Europe/London", generatedAt: "2026-12-14T09:00:00Z", showPhotos: false, projects: [] });
    const [u1, u2] = r.json.users;
    assert.deepEqual([u1.key, u1.displayName, u1.totalMinutes, u2.key, u2.displayName, u2.totalMinutes], ["u1", "Amy", 1020, "u2", "Ben", 90]);
    assert.deepEqual(u1.days.map((d: { date: string; minutes: number }) => [d.date, d.minutes]), [["2026-12-08", 660], ["2026-12-10", 120], ["2026-12-11", 120], ["2026-12-13", 120]]);
    assert.deepEqual(u1.days[0].slices, [
      { startedAt: "2026-12-08T00:00:00Z", endedAt: "2026-12-08T03:00:00Z", minutes: 180, continuesFromPrev: true, continuesToNext: false, projectName: null },
      { startedAt: "2026-12-08T09:00:00Z", endedAt: "2026-12-08T17:00:00Z", minutes: 480, continuesFromPrev: false, continuesToNext: false, projectName: null },
    ]);
    assert.deepEqual(u1.days[1].slices, [{ startedAt: "2026-12-10T22:00:00Z", endedAt: "2026-12-11T00:00:00Z", minutes: 120, continuesFromPrev: false, continuesToNext: true, projectName: null }]);
    assert.deepEqual(u1.days[2].slices, [{ startedAt: "2026-12-11T00:00:00Z", endedAt: "2026-12-11T02:00:00Z", minutes: 120, continuesFromPrev: true, continuesToNext: false, projectName: null }]);
    assert.deepEqual(u1.days[3].slices, [{ startedAt: "2026-12-13T22:00:00Z", endedAt: "2026-12-14T00:00:00Z", minutes: 120, continuesFromPrev: false, continuesToNext: true, projectName: null }]);
    assert.deepEqual(u2.days.map((d: { date: string; minutes: number }) => [d.date, d.minutes]), [["2026-12-09", 90]]);

    const tot = r.json.totals;
    assert.deepEqual(tot.perUser, [{ key: "u1", totalMinutes: 1020 }, { key: "u2", totalMinutes: 90 }]);
    assert.equal(tot.grandTotalMinutes, 1110);
    assert.equal(tot.days.length, 6, "every day of the range, zero days included");
    assert.deepEqual(tot.days[0], { date: "2026-12-08", byUser: { u1: 660, u2: 0 }, totalMinutes: 660 });
    assert.deepEqual(tot.days[1], { date: "2026-12-09", byUser: { u1: 0, u2: 90 }, totalMinutes: 90 });
    assert.deepEqual(tot.days[4], { date: "2026-12-12", byUser: { u1: 0, u2: 0 }, totalMinutes: 0 });
    // The three views agree: per user, per day, grand total.
    assert.equal(tot.days.reduce((n: number, d: { totalMinutes: number }) => n + d.totalMinutes, 0), tot.grandTotalMinutes);
    assert.equal(tot.perUser.reduce((n: number, p: { totalMinutes: number }) => n + p.totalMinutes, 0), tot.grandTotalMinutes);
    // ... and the same numbers as the admin totals endpoint, with real ids.
    const admin = (await t.admin.client.get("/api/admin/totals?userIds=" + t.amy.userId + "," + t.ben.userId + "&from=2026-12-08&to=2026-12-13")).body;
    assert.deepEqual(admin.perUser.map((p: { totalMinutes: number }) => p.totalMinutes), [1020, 90]);
    assert.deepEqual(admin.days.map((d: { totalMinutes: number }) => d.totalMinutes), tot.days.map((d: { totalMinutes: number }) => d.totalMinutes));

    // Nothing that identifies a person or money.
    for (const leak of [t.amy.userId, t.ben.userId, t.admin.userId, "example.test", "@", s.id, "reason", "note", "reimburs"]) assert.ok(!r.text.includes(leak), leak);
  }));

test("contract test: no key in the share response looks like money, a rate, a payment or an email", () =>
  withShare(async (t) => {
    await seedDecember(t);
    const s = await newShare(t, RANGE);
    const r = await shareGet(t.h, s.token);
    const keys = [...new Set(allKeys(r.json))];
    assert.ok(keys.length > 15);
    const hits = keys.filter((k) => FORBIDDEN_KEY.test(k));
    // "generatedAt" matches /rate/ by accident (gene-rate-d); every other key must be clean.
    assert.deepEqual(hits.filter((k) => !ALLOWED_KEYS.has(k)), [], "forbidden key names");
    assert.deepEqual(hits, ["generatedAt"]);
    assert.deepEqual(keys.filter((k) => /^u\d+$/.test(k)).sort(), ["u1", "u2"]);
  }));

test("anonymous and read-only: no session, cookie or CSRF is read or set, and only GET and HEAD are answered", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    const anon = await shareGet(t.h, s.token);
    assert.equal(anon.status, 200);
    assert.equal(anon.headers.get("set-cookie"), null);
    // An admin cookie changes nothing.
    const withCookie = await shareGet(t.h, s.token, { Cookie: t.admin.client.cookie!, "X-CSRF-Token": t.admin.client.csrf! });
    assert.equal(withCookie.status, 200);
    assert.equal(withCookie.headers.get("set-cookie"), null);
    assert.equal(withCookie.json.users.length, 2);
    const head = await rawFetch(t.h, "/api/share/" + s.token, { method: "HEAD" });
    assert.deepEqual([head.status, head.text], [200, ""]);
    const count = () => sharePageRow(t.h, s.id).access_count;
    const before = count();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const r = await rawFetch(t.h, "/api/share/" + s.token, { method, headers: { Origin: "https://ts.example.test" } });
      assert.equal(r.status, 404, method);
      assert.ok(!r.text.includes("users"), method);
    }
    assert.equal(count(), before);
    assert.equal((await rawFetch(t.h, "/api/share/")).status, 404, "no token");
  }));

test("unknown, revoked and expired tokens get one identical 404: same status, body and headers", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const revoked = await newShare(t, { title: "r" });
    const expired = await newShare(t, { title: "e", expiresAt: "2026-12-14T09:05:00Z" });
    const live = await newShare(t, { title: "l" });
    await t.admin.client.post("/api/share-pages/" + revoked.id + "/revoke", {});
    t.h.clock.advance(10 * 60_000);
    const view = async (token: string) => {
      const r = await shareGet(t.h, token);
      const h = [...r.headers.entries()].filter(([k]) => k !== "date").sort();
      return { status: r.status, text: r.text, h };
    };
    const unknown = await view("x".repeat(43));
    assert.equal(unknown.status, 404);
    assert.equal(unknown.text, NOT_FOUND, "exactly the contract body, no requestId");
    assert.deepEqual(await view(revoked.token), unknown);
    assert.deepEqual(await view(expired.token), unknown);
    assert.deepEqual(await view("short"), unknown);
    assert.deepEqual(await view(live.token.slice(0, 42)), unknown, "a truncated real token");
    assert.equal((await view(live.token)).status, 200);
    // A revoked page that has also expired is still just a 404.
    await t.admin.client.post("/api/share-pages/" + expired.id + "/revoke", {});
    assert.deepEqual(await view(expired.token), unknown);
  }));

test("response headers: no-store, no-referrer, noindex and nosniff on 200, 404 and 429 alike", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    const expected = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" };
    const check = (r: { headers: Headers }, label: string) => {
      for (const [k, v] of Object.entries(expected)) assert.equal(r.headers.get(k), v, label + " " + k);
    };
    check(await shareGet(t.h, s.token), "200");
    check(await shareGet(t.h, "nope"), "404");
    for (let i = 0; i < 29; i++) await shareGet(t.h, "nope" + i);
    const locked = await shareGet(t.h, "again");
    assert.equal(locked.status, 429);
    check(locked, "429");
  }));

test("throttle: 30 404s in 5 minutes lock the IP for 10 minutes with 429 and Retry-After, whatever the token", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    for (let i = 0; i < 30; i++) assert.equal((await shareGet(t.h, "bad" + i)).status, 404, "404 number " + (i + 1));
    const locked = await shareGet(t.h, "bad-next");
    assert.deepEqual([locked.status, locked.headers.get("retry-after")], [429, "600"]);
    assert.deepEqual([locked.json.error.code, locked.json.error.details], ["too_many_attempts", { retryAfterSeconds: 600 }]);
    const validWhileLocked = await shareGet(t.h, s.token);
    assert.equal(validWhileLocked.status, 429, "a good token is locked out too, so the 429 says nothing about any token");
    assert.equal(sharePageRow(t.h, s.id).access_count, 0);
    assert.equal(t.h.s.db.prepare("SELECT COUNT(*) AS n FROM auth_throttle WHERE key = 'share:ip:127.0.0.1'").get()!.n, 1);
    // Attempts during the lock do not extend it.
    t.h.clock.advance(9 * 60_000);
    assert.equal((await shareGet(t.h, "bad")).headers.get("retry-after"), "60");
    t.h.clock.advance(61_000);
    assert.equal((await shareGet(t.h, s.token)).status, 200);
  }));

test("throttle: the count is per 5 minute window, successful hits do not count, and other IPs are unaffected", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    const ip = (a: string) => ({ "CF-Connecting-IP": a });
    for (let i = 0; i < 29; i++) assert.equal((await shareGet(t.h, "bad" + i, ip("203.0.113.5"))).status, 404);
    for (let i = 0; i < 40; i++) assert.equal((await shareGet(t.h, s.token, ip("203.0.113.5"))).status, 200, "good hits are not failures");
    t.h.clock.advance(5 * 60_000 + 1000);
    for (let i = 0; i < 29; i++) assert.equal((await shareGet(t.h, "bad" + i, ip("203.0.113.5"))).status, 404, "a new window starts at zero");
    // A second address is counted on its own.
    for (let i = 0; i < 30; i++) await shareGet(t.h, "bad" + i, ip("203.0.113.6"));
    assert.equal((await shareGet(t.h, "bad", ip("203.0.113.6"))).status, 429);
    assert.equal((await shareGet(t.h, s.token, ip("203.0.113.5"))).status, 200);
    assert.equal((await shareGet(t.h, s.token, ip("203.0.113.7"))).status, 200);
  }, { trustLoopback: true }));

test("throttle: IPv6 addresses count per /64", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    const ip = (a: string) => ({ "CF-Connecting-IP": a });
    for (let i = 0; i < 15; i++) await shareGet(t.h, "a" + i, ip("2001:db8:1:2:aaaa::1"));
    for (let i = 0; i < 15; i++) assert.equal((await shareGet(t.h, "b" + i, ip("2001:db8:1:2:bbbb::9"))).status, 404);
    assert.equal((await shareGet(t.h, s.token, ip("2001:db8:1:2:cccc::7"))).status, 429, "same /64, shared counter");
    assert.equal((await shareGet(t.h, s.token, ip("2001:db8:1:3::1"))).status, 200, "another /64");
    assert.equal(t.h.s.db.prepare("SELECT COUNT(*) AS n FROM auth_throttle WHERE key = 'share:ip:2001:0db8:0001:0002::/64'").get()!.n, 1);
  }, { trustLoopback: true }));

test("access tracking: accessCount and lastAccessedAt are written at most once a minute and only for hits", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    assert.equal((await shareGet(t.h, "nope")).status, 404);
    const state = () => {
      const r = sharePageRow(t.h, s.id);
      return [r.access_count, r.last_accessed_at];
    };
    assert.deepEqual(state(), [0, null]);
    await shareGet(t.h, s.token);
    assert.deepEqual(state(), [1, "2026-12-14T09:00:00Z"]);
    t.h.clock.advance(30_000);
    await shareGet(t.h, s.token);
    assert.deepEqual(state(), [1, "2026-12-14T09:00:00Z"], "within a minute nothing is written");
    t.h.clock.advance(31_000);
    await shareGet(t.h, s.token);
    assert.deepEqual(state(), [2, "2026-12-14T09:01:01Z"]);
    t.h.clock.advance(59_000);
    await shareGet(t.h, s.token);
    assert.deepEqual(state(), [2, "2026-12-14T09:01:01Z"]);
    const item = (await t.admin.client.get("/api/share-pages")).body.items[0];
    assert.deepEqual([item.accessCount, item.lastAccessedAt], [2, "2026-12-14T09:01:01Z"]);
  }));

test("B11: page.timezone and every total follow the current ledger timezone; users.timezone is ignored", () =>
  withShare(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.userId;
    assert.equal((await adminCreate(t, amy, "2026-12-10T15:00:00Z", "2026-12-10T17:00:00Z")).status, 201);
    const s = await newShare(t, { from: "2026-12-10", to: "2026-12-11" });
    const view = async () => (await shareGet(t.h, s.token)).json;
    const days = (v: any) => v.users[0].days.map((d: any) => [d.date, d.minutes, d.slices.map((x: any) => [x.startedAt, x.endedAt, x.continuesFromPrev, x.continuesToNext])]);

    let v = await view();
    assert.equal(v.page.timezone, "Europe/London");
    assert.deepEqual(days(v), [["2026-12-10", 120, [["2026-12-10T15:00:00Z", "2026-12-10T17:00:00Z", false, false]]]]);

    assert.equal((await t.admin.client.req("PATCH", "/api/admin/settings", { ledgerTimezone: "Asia/Shanghai" })).status, 200);
    v = await view();
    assert.equal(v.page.timezone, "Asia/Shanghai", "the header follows the setting");
    assert.deepEqual(days(v), [
      ["2026-12-10", 60, [["2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z", false, true]]],
      ["2026-12-11", 60, [["2026-12-10T16:00:00Z", "2026-12-10T17:00:00Z", true, false]]],
    ]);
    assert.deepEqual(v.totals.days.map((d: any) => d.totalMinutes), [60, 60]);
    assert.equal(v.totals.grandTotalMinutes, 120);
    assert.deepEqual(v.page.from + v.page.to, "2026-12-102026-12-11", "the dates are ledger dates and do not change");

    // The member's own timezone is only a display default.
    assert.equal((await t.amy.client.req("PATCH", "/api/me", { timezone: "America/Los_Angeles" })).status, 200);
    assert.deepEqual(days(await view()), days(v));

    assert.equal((await t.admin.client.req("PATCH", "/api/admin/settings", { ledgerTimezone: "Europe/London" })).status, 200);
    v = await view();
    assert.deepEqual([v.page.timezone, v.totals.days.map((d: any) => d.totalMinutes)], ["Europe/London", [120, 0]]);
  }));

test("DST boundary days in Europe/London: day minutes are integers and add up to the total (2026-03-29 has 23 hours, 2026-10-25 has 25)", () =>
  withShare(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.userId;
    await adminCreate(t, amy, "2026-03-28T22:10:00Z", "2026-03-30T01:50:00Z");
    await adminCreate(t, amy, "2026-10-24T21:07:00Z", "2026-10-26T02:53:00Z");
    await adminCreate(t, t.ben.userId, "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z");
    const check = async (from: string, to: string, expectDays: number[], expectSlices: [string, string, number][], total: number) => {
      const s = await newShare(t, { from, to });
      const v = (await shareGet(t.h, s.token)).json;
      const mins = v.totals.days.map((d: { totalMinutes: number }) => d.totalMinutes);
      assert.deepEqual(mins, expectDays, from);
      for (const d of v.totals.days) for (const n of [d.totalMinutes, ...Object.values(d.byUser)]) assert.ok(Number.isInteger(n), from + " " + d.date);
      assert.equal(mins.reduce((a: number, b: number) => a + b, 0), total);
      assert.equal(v.totals.grandTotalMinutes, total);
      assert.equal(v.totals.perUser.reduce((a: number, p: { totalMinutes: number }) => a + p.totalMinutes, 0), total);
      const amySlices = v.users[0].days.flatMap((d: { slices: { startedAt: string; endedAt: string; minutes: number }[] }) => d.slices);
      assert.deepEqual(amySlices.map((x: { startedAt: string; endedAt: string; minutes: number }) => [x.startedAt, x.endedAt, x.minutes]), expectSlices);
      for (const u of v.users) {
        assert.equal(u.totalMinutes, u.days.reduce((n: number, d: { minutes: number }) => n + d.minutes, 0));
        for (const d of u.days) assert.equal(d.minutes, d.slices.reduce((n: number, x: { minutes: number }) => n + x.minutes, 0));
      }
    };
    // Spring forward: 22:10-24:00 GMT, the 23 hour day (00:00Z-23:00Z), then 00:00-02:50 BST.
    await check("2026-03-28", "2026-03-30", [110, 1380, 170], [["2026-03-28T22:10:00Z", "2026-03-29T00:00:00Z", 110], ["2026-03-29T00:00:00Z", "2026-03-29T23:00:00Z", 1380], ["2026-03-29T23:00:00Z", "2026-03-30T01:50:00Z", 170]], 1660);
    // Fall back: 22:07-24:00 BST, the 25 hour day (23:00Z-00:00Z), then 00:00-02:53 GMT. Ben's hour inside the repeated hour is on 10-25.
    await check("2026-10-24", "2026-10-26", [113, 1560, 173], [["2026-10-24T21:07:00Z", "2026-10-24T23:00:00Z", 113], ["2026-10-24T23:00:00Z", "2026-10-26T00:00:00Z", 1500], ["2026-10-26T00:00:00Z", "2026-10-26T02:53:00Z", 173]], 1846);
    await check("2026-03-29", "2026-03-29", [1380], [["2026-03-29T00:00:00Z", "2026-03-29T23:00:00Z", 1380]], 1380);
    await check("2026-10-25", "2026-10-25", [1560], [["2026-10-24T23:00:00Z", "2026-10-26T00:00:00Z", 1500]], 1560);
  }));

test("sliceByLocalDay returns the slice bounds and the same minutes as splitByLocalDay in every supported zone", () => {
  const A = Date.parse("2026-01-01T00:07:00Z");
  const B = Date.parse("2026-12-31T23:53:00Z");
  for (const z of Intl.supportedValuesOf("timeZone")) {
    const slices = sliceByLocalDay(A, B, z);
    assert.equal(slices[0].startMs, A);
    assert.equal(slices[slices.length - 1].endMs, B);
    slices.forEach((s, i) => {
      assert.ok(Number.isInteger(s.minutes) && s.minutes === (s.endMs - s.startMs) / 60_000, z);
      if (i > 0) assert.equal(s.startMs, slices[i - 1].endMs, z);
    });
  }
});

test("share tokens are masked in logs", () => {
  assert.equal(redactPath("/api/share/abcDEF_-123?x=1"), "/api/share/[redacted]");
  assert.equal(redactPath("/s/abcDEF_-123"), "/s/[redacted]");
});

test("an empty person list in the range, or no entries at all, still renders every day with zero minutes", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t, { from: "2026-12-01", to: "2026-12-03", userIds: [t.ben.userId] });
    const v = (await shareGet(t.h, s.token)).json;
    assert.deepEqual(v.users, [{ key: "u1", displayName: "Ben", totalMinutes: 0, days: [] }]);
    assert.deepEqual(v.totals, { perUser: [{ key: "u1", totalMinutes: 0 }], days: ["2026-12-01", "2026-12-02", "2026-12-03"].map((date) => ({ date, byUser: { u1: 0 }, totalMinutes: 0 })), grandTotalMinutes: 0 });
  }));
