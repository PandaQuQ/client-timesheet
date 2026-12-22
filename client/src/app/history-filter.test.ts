import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { entry, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";
import { inclusiveDays, monthRange, presetRange, validateRange, clampTotalsWindow } from "./historyRange";

afterEach(cleanup);

type Call = { method: string; url: string };
function spyFetch(backend: { fetch: typeof fetch }) {
  const calls: Call[] = [];
  const orig = backend.fetch;
  backend.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ method: (init?.method ?? "GET").toUpperCase(), url });
    return orig(input, init);
  }) as typeof fetch;
  return calls;
}
const q = (url: string) => new URL(url, "http://localhost").searchParams;
const listCalls = (calls: Call[]) => calls.filter((c) => c.method === "GET" && new URL(c.url, "http://localhost").pathname === "/api/time-entries");
const totalsCalls = (calls: Call[], path: string) => calls.filter((c) => c.method === "GET" && new URL(c.url, "http://localhost").pathname === path);
const row = (id: string) => document.querySelector('a[href="#/records/' + id + '"]') as HTMLElement | null;
const chip = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const rowsInCard = () => document.querySelectorAll(".card ul.list > li").length;

/**
 * Two-page stub for GET /api/time-entries: page 1 returns `p1` with nextCursor "page-2", a request with
 * cursor=page-2 returns `p2` with nextCursor null. Keeps jsdom small and lets tests assert the exact cursor sent.
 */
function stubPages(backend: { fetch: typeof fetch }, p1: unknown[], p2: unknown[]) {
  const inner = backend.fetch;
  backend.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(url, "http://localhost");
    if ((init?.method ?? "GET").toUpperCase() === "GET" && u.pathname === "/api/time-entries") {
      const cursor = u.searchParams.get("cursor");
      const body = cursor === null ? { items: p1, nextCursor: "page-2" } : cursor === "page-2" ? { items: p2, nextCursor: null } : { items: [], nextCursor: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return inner(input, init);
  }) as typeof fetch;
}
const PAGE1 = [
  entry("01JPAGE1A00000000000000001", U_B, "2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z"),
  entry("01JPAGE1B00000000000000001", U_B, "2026-12-10T09:00:00Z", "2026-12-10T17:00:00Z"),
];
const PAGE2 = [
  entry("01JPAGE2A00000000000000001", U_B, "2026-12-09T09:00:00Z", "2026-12-09T17:00:00Z"),
  entry("01JPAGE2B00000000000000001", U_B, "2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z"),
];

// ---------- helpers ----------
test("history range helpers: 上月 across the year boundary, validation bounds, totals clamp", () => {
  assert.deepEqual(monthRange("2026-01-15", -1), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(monthRange("2026-03-31", -1), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(monthRange("2028-03-10", -1), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(presetRange("lastMonth", "2026-12-13"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(presetRange("month", "2026-12-13"), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(presetRange("week", "2026-12-13"), { from: "2026-12-07", to: "2026-12-13" });
  assert.deepEqual(presetRange("lastWeek", "2026-12-13"), { from: "2026-11-30", to: "2026-12-06" });
  assert.equal(presetRange("all", "2026-12-13"), null);
  assert.equal(inclusiveDays("2026-01-01", "2026-01-01"), 1);
  assert.equal(validateRange("2026-01-01", "2027-01-01"), null); // 366 days inclusive
  assert.equal(validateRange("2026-01-01", "2027-01-02"), "单次查询最多 366 天。");
  assert.equal(validateRange("2026-02-02", "2026-02-01"), "结束日期不能早于开始日期。");
  assert.equal(validateRange("", "2026-02-01"), "请选择开始日期和结束日期。");
  assert.deepEqual(clampTotalsWindow("2024-01-01", "2026-12-13"), { from: "2025-12-13", to: "2026-12-13" });
  assert.deepEqual(clampTotalsWindow("2026-12-07", "2026-12-13"), { from: "2026-12-07", to: "2026-12-13" });
});

// ---------- MemberHours (24a) ----------
test("24a: chips add 上月 and 自定义; 上月 loads November", async () => {
  let calls: Call[] = [];
  renderApp("24a", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  for (const n of ["本周", "上周", "本月", "上月", "自定义"]) assert.ok(chip(n), n);
  fireEvent.click(chip("上月"));
  await waitFor(() => assert.equal(chip("上月").getAttribute("aria-pressed"), "true"));
  await waitFor(() => {
    const c = listCalls(calls).at(-1)!;
    assert.equal(q(c.url).get("from"), "2026-11-01");
    assert.equal(q(c.url).get("to"), "2026-11-30");
  });
  const tot = totalsCalls(calls, "/api/admin/totals").at(-1)!;
  assert.equal(q(tot.url).get("from"), "2026-11-01");
  await screen.findByText("11-01 至 11-30");
});

test("24a: 上月 in January rolls back to December of the previous year", async () => {
  let calls: Call[] = [];
  renderApp("24a", {
    setup: (b) => {
      calls = spyFetch(b);
    },
  });
  // Move the mock server clock into January by overriding Date through the scenario is not possible here,
  // so check the request dates through the helper instead and the UI path with December (previous test).
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  assert.deepEqual(presetRange("lastMonth", "2027-01-03"), { from: "2026-12-01", to: "2026-12-31" });
  assert.ok(calls.length > 0);
});

test("24a: 自定义 pre-fills the current range, loads a valid range, and shows calm hints for from > to and > 366 days", async () => {
  let calls: Call[] = [];
  renderApp("24a", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  await screen.findByText("12-07 至 12-13");
  fireEvent.click(chip("自定义"));
  const from = (await screen.findByLabelText("开始日期")) as HTMLInputElement;
  const to = screen.getByLabelText("结束日期") as HTMLInputElement;
  assert.equal(from.type, "date");
  assert.equal(from.value, "2026-12-07");
  assert.equal(to.value, "2026-12-13");
  assert.equal(screen.queryByRole("button", { name: "确定" }), null);

  fireEvent.change(from, { target: { value: "2026-12-08" } });
  fireEvent.change(to, { target: { value: "2026-12-10" } });
  await waitFor(() => {
    const c = listCalls(calls).at(-1)!;
    assert.equal(q(c.url).get("from"), "2026-12-08");
    assert.equal(q(c.url).get("to"), "2026-12-10");
  });
  await screen.findByText("12-08 至 12-10");

  const before = listCalls(calls).length;
  fireEvent.change(to, { target: { value: "2026-12-01" } });
  await screen.findByText("结束日期不能早于开始日期。");
  assert.equal(to.getAttribute("aria-invalid"), "true");
  fireEvent.change(from, { target: { value: "2025-01-01" } });
  fireEvent.change(to, { target: { value: "2026-12-01" } });
  await screen.findByText("单次查询最多 366 天。");
  assert.equal(screen.queryByText("结束日期不能早于开始日期。"), null);
  fireEvent.click(chip("查询"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(listCalls(calls).length, before, "invalid ranges are never sent");
  assert.ok(screen.getByText("12-08 至 12-10"), "previous valid result stays");
  assert.equal(document.body.textContent!.includes("range_invalid"), false);
});

test("24a: 加载更多 sends the nextCursor and appends the next page", async () => {
  let calls: Call[] = [];
  renderApp("24a", {
    setup: (b) => {
      stubPages(b, PAGE1, PAGE2);
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  const more = await screen.findByRole("button", { name: "加载更多" });
  await waitFor(() => assert.equal(rowsInCard(), 2));
  assert.equal(q(listCalls(calls).at(-1)!.url).get("cursor"), null);
  fireEvent.click(more);
  await waitFor(() => assert.equal(rowsInCard(), 4));
  const second = listCalls(calls).at(-1)!;
  assert.equal(q(second.url).get("cursor"), "page-2");
  assert.equal(q(second.url).get("from"), "2026-12-07");
  assert.equal(q(second.url).get("to"), "2026-12-13");
  await waitFor(() => assert.equal(screen.queryByRole("button", { name: "加载更多" }), null));
  const text = (document.querySelector(".card ul.list") as HTMLElement).textContent!;
  for (const d of ["12-11", "12-10", "12-09", "12-08"]) assert.ok(text.includes(d), d);
  assert.equal(document.querySelectorAll(".card ul.list > li").length, 4);
});

// ---------- RecordsPage (12a) ----------
test("12a: default 全部 sends no from/to (unchanged behaviour); 加载更多 sends nextCursor and appends the next page", async () => {
  let calls: Call[] = [];
  renderApp("12a", {
    setup: (b) => {
      stubPages(b, PAGE1, PAGE2);
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "我的记录" });
  const rangeGroup = await screen.findByRole("group", { name: "时间范围" });
  assert.equal(rangeGroup.querySelector('[aria-pressed="true"]')!.textContent, "全部");
  const more = await screen.findByRole("button", { name: "加载更多" });
  await waitFor(() => assert.equal(document.querySelectorAll('a[href^="#/records/"]').length, 2));
  const first = listCalls(calls)[0];
  assert.equal(q(first.url).get("from"), null);
  assert.equal(q(first.url).get("to"), null);
  assert.equal(q(first.url).get("cursor"), null);
  assert.equal(row(PAGE2[0].id), null);
  fireEvent.click(more);
  await waitFor(() => assert.equal(document.querySelectorAll('a[href^="#/records/"]').length, 4));
  const second = listCalls(calls).at(-1)!;
  assert.equal(q(second.url).get("cursor"), "page-2");
  assert.equal(q(second.url).get("from"), null);
  for (const e of [...PAGE1, ...PAGE2]) assert.ok(row(e.id), e.id);
  await waitFor(() => assert.equal(screen.queryByRole("button", { name: "加载更多" }), null));
});

test("12a: 上月 and 自定义 pass from/to to list and totals", async () => {
  let calls: Call[] = [];
  renderApp("12a", {
    setup: (b) => {
      b.state.entries.push(entry("01JENTRYNOV000000000000001", U_B, "2026-11-10T09:00:00Z", "2026-11-10T17:00:00Z"));
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "我的记录" });
  await waitFor(() => assert.ok(row("01JENTRYNOV000000000000001")));
  fireEvent.click(chip("上月"));
  await waitFor(() => {
    const c = listCalls(calls).at(-1)!;
    assert.equal(q(c.url).get("from"), "2026-11-01");
    assert.equal(q(c.url).get("to"), "2026-11-30");
  });
  await waitFor(() => assert.ok(row("01JENTRYNOV000000000000001")));
  await waitFor(() => assert.equal(row("01JENTRY000000000000001207"), null));
  const tot = totalsCalls(calls, "/api/me/totals").at(-1)!;
  assert.equal(q(tot.url).get("from"), "2026-11-01");
  assert.equal(q(tot.url).get("to"), "2026-11-30");

  fireEvent.click(chip("自定义"));
  const from = (await screen.findByLabelText("开始日期")) as HTMLInputElement;
  const to = screen.getByLabelText("结束日期") as HTMLInputElement;
  assert.equal(from.value, "2026-11-01", "pre-filled with the range shown");
  fireEvent.change(from, { target: { value: "2026-12-08" } });
  fireEvent.change(to, { target: { value: "2026-12-09" } });
  await waitFor(() => {
    const c = listCalls(calls).at(-1)!;
    assert.equal(q(c.url).get("from"), "2026-12-08");
    assert.equal(q(c.url).get("to"), "2026-12-09");
  });
  await waitFor(() => assert.ok(row("01JENTRY000000000000001208")));
  assert.equal(row("01JENTRYNOV000000000000001"), null);
});

test("12a: 自定义 validates from > to and > 366 days without calling the backend", async () => {
  let calls: Call[] = [];
  renderApp("12a", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "我的记录" });
  fireEvent.click(chip("自定义"));
  const from = (await screen.findByLabelText("开始日期")) as HTMLInputElement;
  const to = screen.getByLabelText("结束日期") as HTMLInputElement;
  await waitFor(() => assert.equal(q(listCalls(calls).at(-1)!.url).get("from"), "2026-12-01"));
  const before = listCalls(calls).length;
  const totalsBefore = totalsCalls(calls, "/api/me/totals").length;
  fireEvent.change(to, { target: { value: "2026-11-20" } });
  await screen.findByText("结束日期不能早于开始日期。");
  fireEvent.change(from, { target: { value: "2025-06-01" } });
  await screen.findByText("单次查询最多 366 天。");
  fireEvent.click(chip("查询"));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(listCalls(calls).length, before);
  assert.equal(totalsCalls(calls, "/api/me/totals").length, totalsBefore);
  // Fixing the range loads again.
  fireEvent.change(from, { target: { value: "2026-12-07" } });
  fireEvent.change(to, { target: { value: "2026-12-13" } });
  await waitFor(() => assert.equal(screen.queryByText("单次查询最多 366 天。"), null));
  await waitFor(() => assert.equal(q(listCalls(calls).at(-1)!.url).get("from"), "2026-12-07"));
});

test("12a: 全部 with history longer than 366 days asks totals only for the latest 366 days and hides older week totals", async () => {
  let calls: Call[] = [];
  renderApp("12a", {
    setup: (b) => {
      b.state.entries.push(entry("01JENTRYOLD000000000000001", U_B, "2025-06-02T09:00:00Z", "2025-06-02T17:00:00Z"));
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "我的记录" });
  await waitFor(() => assert.ok(row("01JENTRYOLD000000000000001")));
  await waitFor(() => assert.ok(totalsCalls(calls, "/api/me/totals").length >= 1));
  const tot = totalsCalls(calls, "/api/me/totals").at(-1)!;
  const from = q(tot.url).get("from")!;
  const to = q(tot.url).get("to")!;
  assert.ok(inclusiveDays(from, to) <= 366, from + " " + to);
  assert.equal(to, "2026-12-13");
  const oldCard = row("01JENTRYOLD000000000000001")!.closest(".card")!;
  assert.equal(oldCard.querySelector(".sec-head .muted"), null, "old week total hidden, not 0 时");
  const newCard = row("01JENTRY000000000000001207")!.closest(".card")!;
  assert.match(newCard.querySelector(".sec-head .muted")!.textContent!, /共 /);
  assert.equal(screen.queryByText("出了点问题，请稍后再试。"), null);
});

test("12a + 24a: the custom range hint follows a later language change", async () => {
  const { setActiveLocale } = await import("../locale");
  const { HISTORY_RANGE_COPY_BY_LOCALE: R } = await import("./historyRange");
  try {
    for (const [scenarioId, heading] of [
      ["12a", "我的记录"],
      ["24a", "成员 B 的工时"],
    ] as const) {
      setActiveLocale("zh-CN");
      renderApp(scenarioId);
      await screen.findByRole("heading", { name: heading });
      fireEvent.click(chip("自定义"));
      const to = (await screen.findByLabelText("结束日期")) as HTMLInputElement;
      fireEvent.change(to, { target: { value: "2020-01-01" } });
      await screen.findByText(R["zh-CN"].order);
      setActiveLocale("en-GB");
      await screen.findByText(R["en-GB"].order);
      assert.equal(screen.queryByText(R["zh-CN"].order), null, scenarioId);
      setActiveLocale("zh-HK");
      await screen.findByText(R["zh-HK"].order);
      cleanup();
    }
  } finally {
    setActiveLocale("zh-CN");
  }
});

test("24a: custom date window in MemberHours is preserved after opening an entry and returning", async () => {
  let calls: Call[] = [];
  const t = renderApp("24a", {
    setup: (b) => {
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  const rangeGroup = await screen.findByRole("group", { name: "时间范围" });
  fireEvent.click(within(rangeGroup).getByRole("button", { name: "自定义" }));
  fireEvent.change(screen.getByLabelText("开始日期"), { target: { value: "2026-11-01" } });
  fireEvent.change(screen.getByLabelText("结束日期"), { target: { value: "2026-12-12" } });
  await waitFor(() => {
    const last = listCalls(calls).at(-1)!;
    assert.equal(q(last.url).get("from"), "2026-11-01");
    assert.equal(q(last.url).get("to"), "2026-12-12");
  });

  // Open an entry detail/edit page, then navigate back to MemberHours
  await waitFor(() => assert.ok(document.querySelector('.card ul.list a[href*="/entries/"]')));
  const rowLink = document.querySelector('.card ul.list a[href*="/entries/"]') as HTMLAnchorElement;
  t.go(rowLink.getAttribute("href")!);
  await waitFor(() => assert.ok(document.querySelector('a.back[href^="#/members/"]')));
  const backLink = document.querySelector('a.back[href^="#/members/"]') as HTMLAnchorElement;
  t.go(backLink.getAttribute("href")!);

  await screen.findByRole("heading", { name: "成员 B 的工时" });
  const restoredGroup = await screen.findByRole("group", { name: "时间范围" });
  assert.equal(restoredGroup.querySelector('[aria-pressed="true"]')!.textContent, "自定义");
  assert.equal((screen.getByLabelText("开始日期") as HTMLInputElement).value, "2026-11-01");
  assert.equal((screen.getByLabelText("结束日期") as HTMLInputElement).value, "2026-12-12");
  await waitFor(() => {
    const last = listCalls(calls).at(-1)!;
    assert.equal(q(last.url).get("from"), "2026-11-01");
    assert.equal(q(last.url).get("to"), "2026-12-12");
  });
});

test("12a: custom date window in RecordsPage is preserved after opening an entry and returning", async () => {
  let calls: Call[] = [];
  const t = renderApp("12a", {
    setup: (b) => {
      calls = spyFetch(b);
    },
  });
  await screen.findByRole("heading", { name: "我的记录" });
  const rangeGroup = await screen.findByRole("group", { name: "时间范围" });
  fireEvent.click(within(rangeGroup).getByRole("button", { name: "自定义" }));
  fireEvent.change(screen.getByLabelText("开始日期"), { target: { value: "2026-11-15" } });
  fireEvent.change(screen.getByLabelText("结束日期"), { target: { value: "2026-12-12" } });
  await waitFor(() => {
    const last = listCalls(calls).at(-1)!;
    assert.equal(q(last.url).get("from"), "2026-11-15");
    assert.equal(q(last.url).get("to"), "2026-12-12");
  });

  // Open an entry detail page, then navigate back to #/records
  await waitFor(() => assert.ok(document.querySelector(".card ul.list a.row-link")));
  const rowLink = document.querySelector(".card ul.list a.row-link") as HTMLAnchorElement;
  t.go(rowLink.getAttribute("href")!);
  const backLink = await screen.findByRole("link", { name: /我的记录/ });
  t.go(backLink.getAttribute("href")!);

  await screen.findByRole("heading", { name: "我的记录" });
  const restoredGroup = await screen.findByRole("group", { name: "时间范围" });
  assert.equal(restoredGroup.querySelector('[aria-pressed="true"]')!.textContent, "自定义");
  assert.equal((screen.getByLabelText("开始日期") as HTMLInputElement).value, "2026-11-15");
  assert.equal((screen.getByLabelText("结束日期") as HTMLInputElement).value, "2026-12-12");
  await waitFor(() => {
    const last = listCalls(calls).at(-1)!;
    assert.equal(q(last.url).get("from"), "2026-11-15");
    assert.equal(q(last.url).get("to"), "2026-12-12");
  });
});
