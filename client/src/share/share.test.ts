import { fetchShare } from "./api";
import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { backendFor, M4_TOKEN, scenario } from "../mock/scenarios";
import { SharePage } from "./SharePage";

afterEach(() => {
  cleanup();
  window.location.hash = "";
});

function show(id: string, opts: { token?: string; tz?: string; hash?: string } = {}) {
  const sc = scenario(id);
  const backend = backendFor({ ...sc, ledgerTimezone: opts.tz ?? sc.ledgerTimezone }, () => Date.parse(sc.serverAt));
  window.location.hash = opts.hash ?? sc.hash;
  const view = render(() => SharePage({ pathname: "/s/" + (opts.token ?? M4_TOKEN), f: backend.fetch }));
  return { backend, view };
}
const text = () => document.body.textContent ?? "";

test("30a: header, per-person totals, grand total and the by-day table, durations only", async () => {
  show("m4-30a");
  await screen.findByRole("heading", { name: "12 月第 2 周工时" });
  assert.ok(screen.getByText("12-07 至 12-13"));
  assert.ok(screen.getByText("按伦敦时间"));
  assert.ok(screen.getByText("数据截至 12-13 11:00"));
  const rows = [...document.querySelectorAll(".card .list > li")].map((li) => li.textContent);
  assert.deepEqual(rows, ["成员 B44 时 30 分", "成员 C21 时 30 分", "成员 D16 时"]);
  assert.match(text(), /全员总计82 时/);
  assert.equal(document.querySelectorAll(".dayrow").length, 7);
  assert.match(document.querySelector(".dayrow.zero")!.textContent!, /12-13 周日.*0 时/);
  assert.deepEqual([...document.querySelectorAll(".ptabs a")].map((a) => a.textContent), ["总计", "成员 B", "成员 C", "成员 D"]);
  assert.equal(document.querySelector(".ptabs a.on")!.textContent, "总计");
  assert.equal(text().includes("·"), false);
  assert.doesNotMatch(text(), /[¥$€£]|@|amount|rate|reimb|报销|邮箱/i);
});

test("31a: member tab lists each day's slices; a shift across midnight is tagged on both days", async () => {
  show("m4-31a");
  await screen.findByText("合计");
  const days = [...document.querySelectorAll(".card .list > li")].map((li) => li.textContent);
  assert.equal(days.length, 6);
  assert.match(days[2], /12-09 周三09:00 至 13:0014:00 至 18:008 时/);
  assert.match(days[4], /12-11 周五09:00 至 17:0022:00 至次日 00:00接下一天10 时/);
  assert.match(days[5], /12-12 周六00:00 至 02:00接上一天2 时/);
  assert.match(text(), /44 时 30 分/);
  assert.ok(screen.getByText("跨过午夜，按伦敦时间拆到两天。"));
});

test("tabs switch between totals and members and follow the hash", async () => {
  show("m4-30a");
  await screen.findByText("每人合计");
  fireEvent.click(screen.getByRole("link", { name: "成员 C" }));
  await waitFor(() => assert.equal(document.querySelector(".sumline .big")!.textContent, "21 时 30 分"));
  assert.equal(document.querySelector(".ptabs a.on")!.textContent, "成员 C");
  fireEvent.click(screen.getByRole("link", { name: "总计" }));
  await screen.findByText("每人合计");
});

test("32a / 32b: nobody has hours, and one member has none", async () => {
  show("m4-32a");
  await screen.findByText("这段时间还没有工时记录");
  assert.ok(screen.getByText("有了记录，这里会出现合计和每天的明细。"));
  cleanup();
  show("m4-32b");
  await screen.findByText("这段时间没有记录");
});

test("33a: unknown, revoked and expired links give the identical page, which never says which", async () => {
  const bodies: string[] = [];
  for (const token of ["nope", "tok01JM4SHARE0000000000000004", "tok01JM4SHARE0000000000000003"]) {
    show("m4-30a", { token });
    await screen.findByText("链接无效或已撤销");
    bodies.push(document.body.innerHTML);
    cleanup();
  }
  assert.equal(new Set(bodies).size, 1);
  show("m4-30a", { token: "nope" });
  await screen.findByText("请向发给你链接的人确认，或请他重新发一个。");
  assert.doesNotMatch(text(), /过期|撤销了|未知/);
});

test("33b: rate limited shows minutes from retryAfterSeconds; without it the plain line", async () => {
  show("m4-33b");
  await screen.findByText("尝试太频繁，请 10 分钟后再试。");
  assert.ok(screen.getByText("时间到了，刷新这个页面就行。"));
});

test("errors never show the server message or request id", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor({ ...sc, faults: [["GET /api/share/" + M4_TOKEN, { status: 500, code: "internal_error" }]] }, () => Date.parse(sc.serverAt));
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f: backend.fetch }));
  await screen.findByText("出了点问题，请稍后再试。");
  assert.doesNotMatch(text(), /mock|req-mock|internal/);
  // v1.11: the header language switcher is the only button on the page; the error itself offers no retry button.
  assert.deepEqual(screen.queryAllByRole("button").map((b) => b.className), ["langbtn"]);
});

test("header timezone follows page.timezone: a ledger in Shanghai reads 按上海时间 and 19:00", async () => {
  show("m4-30a", { tz: "Asia/Shanghai" });
  await screen.findByText("按上海时间");
  assert.ok(screen.getByText("数据截至 12-13 19:00"));
});

test("the page requests only GET /api/share/<token> without credentials", async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  const f = ((u: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ url: String(u), init });
    return backend.fetch(u, init);
  }) as typeof fetch;
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f }));
  await screen.findByText("每人合计");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "/api/share/" + M4_TOKEN);
  assert.equal(seen[0].init?.method, "GET");
  assert.equal(seen[0].init?.credentials, "omit");
});

test("duration units in the big share totals render in a smaller .dur-u span, localized live", async () => {
  show("m4-30a");
  await screen.findByText("每人合计");
  const grand = document.querySelector(".totals .inv .grand")!;
  assert.equal(grand.textContent, "82 时");
  assert.deepEqual([...grand.querySelectorAll(".dur-u")].map((u) => u.textContent), [" 时"]);
});

test("fetchShare returns error instead of crashing on malformed payload missing timezone/generatedAt/totals", async () => {
  const res = await fetchShare("tok", async () =>
    new Response(JSON.stringify({ page: { title: "hct", from: "2026-11-01", to: "2026-12-20" }, users: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  assert.deepEqual(res, { kind: "error" });
});
