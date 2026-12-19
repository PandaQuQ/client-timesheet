import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtMinutes, hm, localDate, rangeLabel, splitByDay, weekStart, zonedToUtcMs } from "./time";
import { overlapText, splitDetail, splitNote, withdrawnLine } from "./copy";
import { entryTag } from "./ui";

const LON = "Europe/London";

test("time: London local date and minute in GMT and BST", () => {
  assert.equal(hm("2026-12-13T09:02:00Z", LON), "09:02");
  assert.equal(hm("2026-07-01T09:02:00Z", LON), "10:02");
  assert.equal(localDate("2026-07-01T23:30:00Z", LON), "2026-07-02");
  assert.equal(zonedToUtcMs("2026-07-01", "10:02", LON), Date.parse("2026-07-01T09:02:00Z"));
  assert.equal(zonedToUtcMs("2026-12-13", "10:02", LON), Date.parse("2026-12-13T10:02:00Z"));
  assert.equal(weekStart("2026-12-13"), "2026-12-07");
});

test("time: an entry across local midnight splits by London day (12a)", () => {
  const parts = splitByDay("2026-12-09T18:00:00Z", "2026-12-10T02:00:00Z", LON);
  assert.deepEqual(parts, [
    { date: "2026-12-09", minutes: 360 },
    { date: "2026-12-10", minutes: 120 },
  ]);
  assert.equal(
    splitNote(parts.map((p) => ({ date: p.date, label: fmtMinutes(p.minutes) })), LON),
    "跨过午夜：按伦敦时间，12-09 记 6 时，12-10 记 2 时。",
  );
  // M3: the city follows the ledger timezone (SPEC §12.3); old ICU spellings show the current city
  assert.equal(splitNote([{ date: "2026-12-10", label: "8h" }], "Asia/Shanghai"), "跨过午夜：按上海时间，12-10 记 8h。");
  assert.equal(splitDetail("Europe/Kiev"), "跨过午夜，按基辅时间拆到两天。");
  assert.equal(rangeLabel("2026-12-09T18:00:00Z", "2026-12-10T02:00:00Z", LON), "18:00 至次日 02:00");
});

test("time: the split uses London midnight in summer, not UTC midnight", () => {
  // 22:30Z = 23:30 BST; 23:30Z = 00:30 BST next day
  assert.deepEqual(splitByDay("2026-07-01T22:30:00Z", "2026-07-01T23:30:00Z", LON), [
    { date: "2026-07-01", minutes: 30 },
    { date: "2026-07-02", minutes: 30 },
  ]);
  assert.equal(splitByDay("2026-07-01T20:00:00Z", "2026-07-01T22:00:00Z", LON).length, 1);
});

test("time: a DST night counts real minutes (clocks go forward 2026-03-29)", () => {
  const parts = splitByDay("2026-03-28T22:00:00Z", "2026-03-29T04:00:00Z", LON);
  assert.deepEqual(parts, [
    { date: "2026-03-28", minutes: 120 },
    { date: "2026-03-29", minutes: 240 },
  ]);
});

test("copy: entry tag follows latestChangeRequest (12a)", () => {
  const at = "2026-12-12T18:00:00Z";
  assert.equal(entryTag(null).text, "已提交");
  assert.equal(entryTag({ id: "c", status: "withdrawn", updatedAt: at }).text, "已提交");
  assert.equal(entryTag({ id: "c", status: "pending", updatedAt: at }).text, "修改申请中");
  assert.equal(entryTag({ id: "c", status: "approved", updatedAt: at }).text, "已批");
  assert.equal(entryTag({ id: "c", status: "rejected", updatedAt: at }).text, "已驳回");
});

test("copy: entry_overlap text, including the open conflicting entry (G2)", () => {
  assert.equal(overlapText({ startedAt: "2026-12-11T17:15:00Z", endedAt: "2026-12-11T18:00:00Z" }, LON), "和 17:15–18:00 那条记录重叠。");
  assert.equal(overlapText({ startedAt: "2026-12-09T18:00:00Z", endedAt: "2026-12-10T02:00:00Z" }, LON), "和 18:00–次日 02:00 那条记录重叠。");
  assert.equal(overlapText({ startedAt: "2026-12-13T09:00:00Z", endedAt: null }, LON), "和 09:00 开始、还在进行的那条记录重叠。");
});

test("copy: withdrawn line (13f)", () => {
  assert.equal(withdrawnLine("2026-12-12T18:40:00Z", LON), "你在 12-12 18:40 撤回了这条记录的修改申请，记录保持原样。");
});

test("duration: localized units with a space between number and unit in all 4 languages", async () => {
  const { fmtHoursShort } = await import("./time");
  const cases: Array<[number, string, string, string, string]> = [
    // minutes, zh-CN, zh-HK, en-GB, hi
    [0, "0 时", "0 時", "0 h", "0 घं"],
    [30, "30 分", "30 分", "30 m", "30 मि"],
    [3330, "55 时 30 分", "55 時 30 分", "55 h 30 m", "55 घं 30 मि"],
    [480, "8 时", "8 時", "8 h", "8 घं"],
  ];
  for (const [m, cn, hk, en, hi] of cases) {
    assert.equal(fmtMinutes(m, "zh-CN"), cn);
    assert.equal(fmtMinutes(m, "zh-HK"), hk);
    assert.equal(fmtMinutes(m, "en-GB"), en);
    assert.equal(fmtMinutes(m, "hi"), hi);
  }
  assert.equal(fmtHoursShort(450, "zh-CN"), "7.5 时");
  assert.equal(fmtHoursShort(450, "zh-HK"), "7.5 時");
  assert.equal(fmtHoursShort(450, "en-GB"), "7.5 h");
  assert.equal(fmtHoursShort(450, "hi"), "7.5 घं");
  assert.equal(fmtHoursShort(0, "en-GB"), "");
});
