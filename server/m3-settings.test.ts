import { test } from "node:test";
import assert from "node:assert/strict";
import { localMidnight, splitByLocalDay } from "./lib/ledger-time";
import { canonicalTimezone, supportedTimezones } from "./settings/ledger-timezone";
import { adminCreate, at, errCode, errField, withM2, type M2 } from "./m2-test-helpers";

/** Contract v1.6 items 1-5, v1.7 B1/B11, §5.6 and §6.3/§7 (M3): the ledger timezone setting and retroactive totals. */

const patchTz = (t: M2, ledgerTimezone: unknown) => t.admin.client.req("PATCH", "/api/admin/settings", { ledgerTimezone });
const tzAudits = (t: M2) =>
  (t.h.s.db.prepare("SELECT actor_user_id, target_kind, target_id, before, after FROM audit_log WHERE action='settings.ledger_timezone_changed' ORDER BY rowid").all() as {
    actor_user_id: string;
    target_kind: string;
    target_id: string;
    before: string;
    after: string;
  }[]).map((r) => ({ actor: r.actor_user_id, kind: r.target_kind, id: r.target_id, before: JSON.parse(r.before), after: JSON.parse(r.after) }));

test("settings: GET defaults to Europe/London; the timezone list is Intl.supportedValuesOf in order; employees get 404", () =>
  withM2(async (t) => {
    const g = await t.admin.client.get("/api/admin/settings");
    assert.deepEqual([g.status, g.body], [200, { ledgerTimezone: "Europe/London" }]);
    const l = await t.admin.client.get("/api/admin/settings/timezones");
    assert.equal(l.status, 200);
    assert.deepEqual(Object.keys(l.body), ["timezones"]);
    assert.deepEqual(l.body.timezones, Intl.supportedValuesOf("timeZone"));
    assert.ok(l.body.timezones.includes("Europe/Kiev") && !l.body.timezones.includes("UTC"));
    for (const [m, p] of [["GET", "/api/admin/settings"], ["GET", "/api/admin/settings/timezones"], ["PATCH", "/api/admin/settings"]] as const) {
      const r = await t.amy.client.req(m, p, m === "PATCH" ? { ledgerTimezone: "Asia/Shanghai" } : undefined);
      assert.deepEqual([r.status, errCode(r)], [404, "not_found"], m + " " + p);
    }
    assert.equal((await t.admin.client.get("/api/admin/settings")).body.ledgerTimezone, "Europe/London", "the employee PATCH changed nothing");
  }));

test("settings: PATCH rejects missing, non-string, empty, too long, no slash, fixed offsets, Etc/* and unknown names with 422 ledgerTimezone", () =>
  withM2(async (t) => {
    const missing = await t.admin.client.req("PATCH", "/api/admin/settings", {});
    assert.deepEqual([missing.status, errCode(missing), errField(missing)], [422, "validation_failed", "ledgerTimezone"]);
    const bad: unknown[] = [null, 1, true, ["Europe/London"], { tz: "Europe/London" }, "", "Europe/" + "x".repeat(58), "EST", "CET", "GB", "UTC", "GMT", "Europe", "+01:00", "-05:00", "Etc/GMT-1", "Etc/GMT+5", "Etc/UTC", "Etc/GMT", "Nowhere/Land", "Europe/London ", "../etc/passwd"];
    for (const v of bad) {
      const r = await patchTz(t, v);
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", "ledgerTimezone"], JSON.stringify(v));
    }
    const extra = await t.admin.client.req("PATCH", "/api/admin/settings", { ledgerTimezone: "Asia/Shanghai", other: 1 });
    assert.deepEqual([extra.status, errField(extra)], [422, "other"]);
    assert.equal((await t.admin.client.get("/api/admin/settings")).body.ledgerTimezone, "Europe/London");
    assert.deepEqual(tzAudits(t), []);
  }));

test("settings: aliases are stored as the ICU canonical name from the list; the same value or an alias of it is 200 without audit", () =>
  withM2(async (t) => {
    const cases: [string, string][] = [["Europe/Kyiv", "Europe/Kiev"], ["europe/kiev", "Europe/Kiev"], ["Asia/Kolkata", "Asia/Calcutta"], ["US/Eastern", "America/New_York"], ["Asia/Kathmandu", "Asia/Katmandu"], ["Asia/Shanghai", "Asia/Shanghai"]];
    for (const [input, stored] of cases) {
      t.h.clock.advance(60_000);
      const r = await patchTz(t, input);
      assert.deepEqual([r.status, r.body], [200, { ledgerTimezone: stored }], input);
      assert.deepEqual((await t.admin.client.get("/api/admin/settings")).body, { ledgerTimezone: stored });
    }
    // Europe/Kyiv then europe/kiev: the second resolves to the current name, so only five changes are audited.
    const rows = tzAudits(t);
    assert.deepEqual(rows.map((r) => [r.before.ledgerTimezone, r.after.ledgerTimezone]), [
      ["Europe/London", "Europe/Kiev"],
      ["Europe/Kiev", "Asia/Calcutta"],
      ["Asia/Calcutta", "America/New_York"],
      ["America/New_York", "Asia/Katmandu"],
      ["Asia/Katmandu", "Asia/Shanghai"],
    ]);
    assert.ok(rows.every((r) => r.actor === t.admin.userId && r.kind === "settings" && r.id === "ledger_timezone"));
    assert.deepEqual(Object.keys(rows[0].before), ["ledgerTimezone"]);
    const same = await patchTz(t, "Asia/Shanghai");
    assert.deepEqual([same.status, same.body], [200, { ledgerTimezone: "Asia/Shanghai" }]);
    assert.equal(tzAudits(t).length, 5, "no audit for an unchanged value");
    const log = await t.admin.client.get("/api/admin/audit-log?action=settings.ledger_timezone_changed");
    assert.equal(log.body.items.length, 5);
    assert.deepEqual([log.body.items[0].before, log.body.items[0].after], [{ ledgerTimezone: "Asia/Katmandu" }, { ledgerTimezone: "Asia/Shanghai" }]);
  }));

test("canonicalTimezone: every listed name contains a slash and maps to itself", () => {
  for (const z of supportedTimezones()) {
    assert.ok(z.includes("/"), z);
    assert.equal(canonicalTimezone(z), z);
  }
  assert.equal(canonicalTimezone("x".repeat(30) + "/" + "y".repeat(33)), null, "65 characters");
});

test("changing the ledger timezone re-splits all historical totals, /api/me and the from/to windows (retroactive)", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.userId;
    // 2026-07-01 20:00Z to 23:00Z: one day in London (BST, 21:00-24:00), split in Shanghai (04:00-07:00 on 07-02).
    const e = await adminCreate(t, amy, "2026-07-01T20:00:00Z", "2026-07-01T23:00:00Z");
    assert.equal(e.status, 201, JSON.stringify(e.body));
    // 2026-12-10 15:00Z to 17:00Z: 15:00-17:00 in London, 23:00-01:00 across midnight in Shanghai.
    await adminCreate(t, amy, "2026-12-10T15:00:00Z", "2026-12-10T17:00:00Z");
    const totals = async (from: string, to: string) => (await t.admin.client.get("/api/admin/totals?userIds=" + amy + "&from=" + from + "&to=" + to)).body;
    const days = (b: { days: { date: string; totalMinutes: number }[] }) => Object.fromEntries(b.days.filter((d) => d.totalMinutes > 0).map((d) => [d.date, d.totalMinutes]));

    assert.deepEqual(days(await totals("2026-07-01", "2026-07-02")), { "2026-07-01": 180 });
    assert.deepEqual(days(await totals("2026-12-10", "2026-12-11")), { "2026-12-10": 120 });
    const entriesJul1 = async () => (await t.admin.client.get("/api/time-entries?userId=" + amy + "&from=2026-07-02&to=2026-07-02")).body.items.length;
    assert.equal(await entriesJul1(), 0, "London: nothing on 07-02");
    const auditDay = async (d: string) => (await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_created&from=" + d + "&to=" + d)).body.items.length;
    const createdAt = (t.h.s.db.prepare("SELECT at FROM audit_log WHERE action='time_entry.admin_created' ORDER BY id LIMIT 1").get() as { at: string }).at;
    assert.equal(createdAt.slice(0, 10), "2026-12-14");

    assert.equal((await patchTz(t, "Asia/Shanghai")).status, 200);
    assert.equal((await t.amy.client.get("/api/me")).body.ledgerTimezone, "Asia/Shanghai");
    assert.deepEqual(days(await totals("2026-07-01", "2026-07-02")), { "2026-07-02": 180 });
    assert.deepEqual(days(await totals("2026-12-10", "2026-12-11")), { "2026-12-10": 60, "2026-12-11": 60 });
    const me = (await t.amy.client.get("/api/me/totals?from=2026-12-10&to=2026-12-11")).body;
    assert.deepEqual(me.days.map((d: { totalMinutes: number }) => d.totalMinutes), [60, 60]);
    assert.equal(me.grandTotalMinutes, 120);
    assert.equal(await entriesJul1(), 1, "Shanghai: the entry is on 07-02");
    // 12:00Z on 12-14 is 20:00 on 12-14 in Shanghai; the audit-log day window follows the ledger zone too.
    assert.ok((await auditDay("2026-12-14")) >= 2);
    assert.equal(await auditDay("2026-12-15"), 0);

    // And back: London splits again, nothing was stored.
    assert.equal((await patchTz(t, "Europe/London")).status, 200);
    assert.deepEqual(days(await totals("2026-12-10", "2026-12-11")), { "2026-12-10": 120 });
    assert.equal(await entriesJul1(), 0);
  }));

test("totals: Europe/London DST days 2026-03-29 and 2026-10-25 give integer day minutes that add up to the total", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.userId;
    // Spring forward: 2026-03-28 22:10Z to 2026-03-30 01:50Z, across both local midnights of the 23-hour day.
    await adminCreate(t, amy, "2026-03-28T22:10:00Z", "2026-03-30T01:50:00Z");
    // Fall back: 2026-10-24 21:07Z to 2026-10-26 02:53Z, across both local midnights of the 25-hour day.
    await adminCreate(t, amy, "2026-10-24T21:07:00Z", "2026-10-26T02:53:00Z");
    await adminCreate(t, t.ben.userId, "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z", { reason: "inside the repeated hour" });
    const check = async (from: string, to: string, expectDays: number[], total: number) => {
      const b = (await t.admin.client.get("/api/admin/totals?userIds=" + amy + "," + t.ben.userId + "&from=" + from + "&to=" + to)).body;
      const mins = b.days.map((d: { totalMinutes: number }) => d.totalMinutes);
      assert.deepEqual(mins, expectDays, from);
      for (const d of b.days) {
        assert.ok(Number.isInteger(d.totalMinutes));
        for (const v of Object.values(d.byUser)) assert.ok(Number.isInteger(v));
      }
      assert.equal(mins.reduce((a: number, b: number) => a + b, 0), total);
      assert.equal(b.grandTotalMinutes, total);
      assert.equal(b.perUser.reduce((a: number, p: { totalMinutes: number }) => a + p.totalMinutes, 0), total);
    };
    // Spring: 22:10-24:00 GMT = 110; all of 03-29 = 23 h = 1380; 03-30 00:00-02:50 BST = 170. Total 3h40 + 24h = 1660.
    await check("2026-03-28", "2026-03-30", [110, 1380, 170], 1660);
    // Autumn: 22:07-24:00 BST = 113; 03-25 = 25 h = 1500 plus Ben's 60; 10-26 00:00-02:53 GMT = 173.
    await check("2026-10-24", "2026-10-26", [113, 1560, 173], 1846);
    // The 25-hour and 23-hour days alone.
    await check("2026-03-29", "2026-03-29", [1380], 1380);
    await check("2026-10-25", "2026-10-25", [1560], 1560);
  }));

test("day splitting: integer minutes that add up for every supported zone, including midnight DST gaps and skipped dates", () => {
  const A = Date.parse("2026-01-01T00:07:00Z");
  const B = Date.parse("2026-12-31T23:53:00Z");
  for (const z of supportedTimezones()) {
    const slices = splitByLocalDay(A, B, z);
    assert.equal(slices.reduce((n, s) => n + s.minutes, 0), (B - A) / 60_000, z);
    assert.ok(slices.every((s, i) => Number.isInteger(s.minutes) && s.minutes > 0 && (i === 0 || s.date > slices[i - 1].date)), z);
  }
  // America/Santiago 2026-09-06 and America/Havana 2026-03-08 have no local 00:00: the day starts at 01:00 local.
  assert.equal(new Date(localMidnight("2026-09-06", "America/Santiago")).toISOString(), "2026-09-06T04:00:00.000Z");
  assert.equal(new Date(localMidnight("2026-03-08", "America/Havana")).toISOString(), "2026-03-08T05:00:00.000Z");
  // Pacific/Apia skipped 2011-12-30: that date is empty and its start equals the start of 12-31.
  assert.equal(localMidnight("2011-12-30", "Pacific/Apia"), localMidnight("2011-12-31", "Pacific/Apia"));
  const apia = splitByLocalDay(Date.parse("2011-12-29T12:00:00Z"), Date.parse("2011-12-30T12:00:00Z"), "Pacific/Apia");
  assert.deepEqual(apia, [{ date: "2011-12-29", minutes: 22 * 60 }, { date: "2011-12-31", minutes: 120 }]);
  // Asia/Katmandu (+05:45) midnights are whole minutes; London 1840 (LMT -00:01:15) is rounded up to the whole minute.
  assert.equal(new Date(localMidnight("2026-12-01", "Asia/Katmandu")).toISOString(), "2026-11-30T18:15:00.000Z");
  assert.equal(new Date(localMidnight("1840-01-01", "Europe/London")).toISOString(), "1840-01-01T00:02:00.000Z");
  // Midnight fall-back (DST repeat):
  // - America/Havana 2026-11-01 repeats 00:00 (01:00 -04 -> 00:00 -05): day starts at the first 00:00 (04:00Z), 25 h day.
  assert.equal(new Date(localMidnight("2026-11-01", "America/Havana")).toISOString(), "2026-11-01T04:00:00.000Z");
  assert.equal(localMidnight("2026-11-02", "America/Havana") - localMidnight("2026-11-01", "America/Havana"), 25 * 3_600_000);
  assert.deepEqual(
    splitByLocalDay(Date.parse("2026-11-01T03:00:00Z"), Date.parse("2026-11-01T06:00:00Z"), "America/Havana"),
    [{ date: "2026-10-31", minutes: 60 }, { date: "2026-11-01", minutes: 120 }],
  );
  // - America/Santiago 2026-04-05 falls back at midnight (24:00 -03 -> 23:00 -04): 04-04 is 25 h and 04-05 starts at 04:00Z.
  assert.equal(new Date(localMidnight("2026-04-05", "America/Santiago")).toISOString(), "2026-04-05T04:00:00.000Z");
  assert.equal(localMidnight("2026-04-05", "America/Santiago") - localMidnight("2026-04-04", "America/Santiago"), 25 * 3_600_000);
  assert.deepEqual(
    splitByLocalDay(Date.parse("2026-04-05T02:00:00Z"), Date.parse("2026-04-05T05:00:00Z"), "America/Santiago"),
    [{ date: "2026-04-04", minutes: 120 }, { date: "2026-04-05", minutes: 60 }],
  );
  // - America/Sao_Paulo 2019-02-17 historical midnight fall-back: 02-16 is 25 h and 02-17 starts at 03:00Z.
  assert.equal(new Date(localMidnight("2019-02-17", "America/Sao_Paulo")).toISOString(), "2019-02-17T03:00:00.000Z");
  assert.equal(localMidnight("2019-02-17", "America/Sao_Paulo") - localMidnight("2019-02-16", "America/Sao_Paulo"), 25 * 3_600_000);
});
