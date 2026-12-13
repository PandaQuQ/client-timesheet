import { test } from "node:test";
import assert from "node:assert/strict";
import { LEGACY_TZ, ZH_CITY, matchTimezone, orderTimezones, tzCity, tzDisplayName, tzIana, tzOffset } from "./tz";

const SERVER_LIST = Intl.supportedValuesOf("timeZone");

test("tzDisplayName: old ICU spellings show the current name; the stored value is untouched", () => {
  assert.deepEqual(tzDisplayName("Europe/Kiev"), { city: "基辅", iana: "Europe/Kyiv" });
  assert.deepEqual(tzDisplayName("Asia/Calcutta"), { city: "加尔各答", iana: "Asia/Kolkata" });
  assert.deepEqual(tzDisplayName("Asia/Saigon"), { city: "胡志明市", iana: "Asia/Ho_Chi_Minh" });
  assert.deepEqual(tzDisplayName("Asia/Rangoon"), { city: "仰光", iana: "Asia/Yangon" });
  assert.deepEqual(tzDisplayName("Asia/Katmandu"), { city: "加德满都", iana: "Asia/Kathmandu" });
  assert.deepEqual(tzDisplayName("Europe/London"), { city: "伦敦", iana: "Europe/London" });
  assert.deepEqual(tzDisplayName("Asia/Shanghai"), { city: "上海", iana: "Asia/Shanghai" });
  const stored = "Europe/Kiev";
  tzDisplayName(stored);
  assert.equal(stored, "Europe/Kiev");
});

test("every name in the server list has a Chinese city, and every legacy target is a current IANA name", () => {
  for (const z of SERVER_LIST) assert.ok(ZH_CITY[z], "no city for " + z);
  for (const [from, to] of Object.entries(LEGACY_TZ)) {
    assert.notEqual(from, to);
    assert.equal(tzIana(from), to);
  }
  // unknown names fall back to their last segment
  assert.equal(tzCity("Mars/Olympus_Mons"), "Olympus Mons");
});

test("tzOffset follows DST on the given day; city and offset are separate values", () => {
  assert.equal(tzOffset("Europe/London", Date.UTC(2026, 11, 14)), "UTC+0");
  assert.equal(tzOffset("Europe/London", Date.UTC(2026, 6, 1)), "UTC+1");
  assert.equal(tzOffset("Asia/Shanghai", Date.UTC(2026, 11, 14)), "UTC+8");
  assert.equal(tzOffset("Asia/Calcutta", Date.UTC(2026, 11, 14)), "UTC+5:30");
  assert.equal(tzOffset("America/New_York", Date.UTC(2026, 11, 14)), "UTC-5");
});

test("dropdown order puts Europe/London first; search matches city and both spellings", () => {
  const list = ["Africa/Abidjan", "Asia/Calcutta", "Europe/London", "Europe/Kiev"];
  assert.deepEqual(orderTimezones(list), ["Europe/London", "Africa/Abidjan", "Asia/Calcutta", "Europe/Kiev"]);
  assert.ok(matchTimezone("Europe/Kiev", "基辅"));
  assert.ok(matchTimezone("Europe/Kiev", "kyiv"));
  assert.ok(matchTimezone("Europe/Kiev", "kiev"));
  assert.ok(matchTimezone("Asia/Calcutta", "kolkata"));
  assert.ok(!matchTimezone("Asia/Calcutta", "上海"));
  assert.ok(matchTimezone("Asia/Calcutta", "  "));
});
