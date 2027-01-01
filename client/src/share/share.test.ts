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

test("the page requests GET /api/share/<token> with same-origin credentials for unlock cookies", async () => {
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
  assert.equal(seen[0].init?.credentials, "same-origin");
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

test("v2.9 locked share page: gate blocks business data, handles wrong password and 429, then unlocks", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  backend.state.shares[0].password = "secret2026";
  backend.state.shares[0].passwordVersion = 1;

  let attempts = 0;
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    if (url === "/api/share/" + M4_TOKEN + "/unlock" && init?.method === "POST") {
      attempts += 1;
      if (attempts === 2) {
        return new Response(
          JSON.stringify({ error: { code: "rate_limited", message: "too many", retryAfter: 120 } }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "120" } },
        );
      }
    }
    return backend.fetch(u, init);
  }) as typeof fetch;

  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f }));
  await screen.findByRole("heading", { name: "该展示页已加密" });
  assert.doesNotMatch(text(), /12 月第 2 周工时|成员 B/);

  // Empty submit -> inline validation
  fireEvent.click(screen.getByRole("button", { name: "解锁查看" }));
  assert.ok(await screen.findByText("请输入访问密码。"));

  // Wrong password -> 401
  const input = screen.getByLabelText("访问密码") as HTMLInputElement;
  fireEvent.input(input, { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "解锁查看" }));
  assert.ok(await screen.findByText("访问密码不正确，请重试。"));

  // 429 rate limited -> retryAfter minutes
  fireEvent.input(input, { target: { value: "wrong2" } });
  fireEvent.click(screen.getByRole("button", { name: "解锁查看" }));
  assert.ok(await screen.findByText("尝试太频繁，请 2 分钟后再试。"));

  // Correct password -> unlocks and loads data
  fireEvent.input(input, { target: { value: "secret2026" } });
  fireEvent.click(screen.getByRole("button", { name: "解锁查看" }));
  await screen.findByRole("heading", { name: "12 月第 2 周工时" });
  assert.ok(screen.getByRole("button", { name: "导出 Excel（含凭证 ZIP）" }));
});

test("v2.9 export button: hidden when allowExport=false; handles 200, 403, 429, and 401 re-lock", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  backend.state.shares[0].allowExport = false;
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f: backend.fetch }));
  await screen.findByRole("heading", { name: "12 月第 2 周工时" });
  assert.equal(screen.queryByRole("button", { name: "导出 Excel（含凭证 ZIP）" }), null);
  cleanup();

  // allowExport=true: test 200 -> 403 -> 429 -> 401
  const sc2 = scenario("m4-30a");
  const backend2 = backendFor(sc2, () => Date.parse(sc2.serverAt));
  let exportCalls = 0;
  const seenExportCreds: Array<RequestCredentials | undefined> = [];
  const f = (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    if (url === "/api/share/" + M4_TOKEN + "/export.zip") {
      exportCalls += 1;
      seenExportCreds.push(init?.credentials);
      if (exportCalls === 1) return backend2.fetch(u, init);
      if (exportCalls === 2) {
        return new Response(
          JSON.stringify({ error: { code: "share_export_disabled", message: "disabled" } }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      if (exportCalls === 3) {
        return new Response(
          JSON.stringify({ error: { code: "rate_limited", message: "busy", retryAfter: 30 } }),
          { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "30" } },
        );
      }
      return new Response(
        JSON.stringify({ error: { code: "share_password_required", message: "locked" }, locked: true }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    }
    return backend2.fetch(u, init);
  }) as typeof fetch;

  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f }));
  const exportBtn = await screen.findByRole("button", { name: "导出 Excel（含凭证 ZIP）" });

  // 200 OK
  fireEvent.click(exportBtn);
  await waitFor(() => assert.equal(exportCalls, 1));
  await waitFor(() => assert.equal((exportBtn as HTMLButtonElement).disabled, false));
  assert.equal(seenExportCreds[0], "same-origin");
  assert.equal(screen.queryByRole("alert"), null);

  // 403 disabled
  fireEvent.click(exportBtn);
  assert.ok(await screen.findByText("该展示页未开启导出功能。"));

  // 429 rate limited
  fireEvent.click(exportBtn);
  assert.ok(await screen.findByText("导出过于频繁，请 30 秒后再试。"));

  // 401 -> transitions back to lock gate
  fireEvent.click(exportBtn);
  await screen.findByRole("heading", { name: "该展示页已加密" });
});

test("v2.10: share page renders reimbursements[] with trip line, supplies label, receipt kind links, and showPhotos=false privacy", async () => {
  const { shareReimbCopy, shareTripParts } = await import("./reimbursementsCopy");
  for (const loc of ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const) {
    const c = shareReimbCopy(loc);
    for (const k of ["transport", "meals", "lodging", "supplies", "charging", "fuel", "other"]) {
      assert.ok(c.categories[k], `missing category ${k} in ${loc}`);
    }
    const all = [
      c.sectionTitle,
      c.invoicePrefix,
      c.platformPrefix,
      c.receiptLabel,
      c.receiptCountText(2),
      ...Object.values(c.categories),
      ...Object.values(c.modes),
    ];
    for (const s of all) {
      assert.equal(s.includes("·"), false, `forbidden middle dot in ${loc}: ${s}`);
      assert.equal(s.includes("确定"), false, `forbidden 确定 in ${loc}: ${s}`);
      assert.equal(s.includes("二步"), false, `forbidden 二步 in ${loc}: ${s}`);
    }
  }
  const urTrip = shareTripParts({ transportMode: "taxi", transportFrom: "London", transportTo: "Oxford" }, "ur");
  assert.equal(urTrip?.route, "London ← Oxford");

  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  const baseRes = await backend.fetch("/api/share/" + M4_TOKEN);
  const baseJson = (await baseRes.json()) as Record<string, any>;
  const u0 = baseJson.users[0];

  // 1. showPhotos = true: full transport + supplies + dual receipt links + legacy row
  const withReimbs = {
    ...baseJson,
    page: { ...baseJson.page, showPhotos: true },
    reimbursements: [
      {
        userKey: u0.key,
        displayName: u0.displayName,
        expenseDate: "2026-12-08",
        category: "transport",
        transportMode: "taxi",
        transportFrom: "London",
        transportTo: "Oxford",
        currency: "GBP",
        amountMinor: 4250,
        description: "现场测试出差打车",
        status: "approved",
        receiptCount: 2,
        receiptItems: [
          { fileId: "f_inv_1", kind: "invoice", mime: "application/pdf" },
          { fileId: "f_plat_2", kind: "platform_screenshot", mime: "image/png" },
        ],
      },
      {
        userKey: u0.key,
        displayName: u0.displayName,
        expenseDate: "2026-12-09",
        category: "supplies",
        transportMode: null,
        transportFrom: null,
        transportTo: null,
        currency: "GBP",
        amountMinor: 1200,
        description: "临时采购测试线材",
        status: "approved",
        receiptCount: 1,
        receiptItems: [{ fileId: "f_leg_3", kind: "other", mime: "image/jpeg" }],
      },
    ],
  };

  const fShow = (async () =>
    new Response(JSON.stringify(withReimbs), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f: fShow }));
  await screen.findByText("报销明细");
  assert.ok(document.querySelector(".share-trip-line"));
  const text = document.body.textContent ?? "";
  assert.match(text, /打车/);
  assert.match(text, /London → Oxford/);
  assert.match(text, /现场测试出差打车/);
  assert.match(text, /临时采购 \/ 办公用品/);
  assert.match(text, /£42\.50/);

  const chips = Array.from(document.querySelectorAll("a.share-receipt-chip")) as HTMLAnchorElement[];
  assert.equal(chips.length, 3);
  assert.equal(chips[0].getAttribute("href"), `/api/share/${encodeURIComponent(M4_TOKEN)}/photos/f_inv_1`);
  assert.match(chips[0].textContent ?? "", /Invoice/);
  assert.equal(chips[1].getAttribute("href"), `/api/share/${encodeURIComponent(M4_TOKEN)}/photos/f_plat_2`);
  assert.match(chips[1].textContent ?? "", /平台截图/);
  assert.equal(chips[2].querySelector(".share-receipt-kind"), null);
  cleanup();

  // 2. showPhotos = false: shows receipt count only, zero photo links
  const hiddenPhotos = {
    ...withReimbs,
    page: { ...baseJson.page, showPhotos: false },
    reimbursements: withReimbs.reimbursements.map((r) => ({ ...r, receiptItems: [] })),
  };
  const fHide = (async () =>
    new Response(JSON.stringify(hiddenPhotos), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f: fHide }));
  await screen.findByText("共 2 份凭证");
  assert.equal(document.querySelectorAll("a.share-receipt-chip").length, 0);
});

test("transport fuel: share page shows the fuel label without a route when origin and destination are missing", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  const baseRes = await backend.fetch("/api/share/" + M4_TOKEN);
  const baseJson = (await baseRes.json()) as Record<string, any>;
  const u0 = baseJson.users[0];
  const base = {
    userKey: u0.key,
    displayName: u0.displayName,
    expenseDate: "2026-12-08",
    category: "transport",
    transportMode: "fuel",
    currency: "GBP",
    amountMinor: 4250,
    description: "现场测试往返加油",
    status: "approved",
    receiptCount: 0,
    receiptItems: [],
  };
  const data = {
    ...baseJson,
    reimbursements: [
      { ...base, transportFrom: null, transportTo: null },
      { ...base, transportFrom: "", transportTo: "" },
      { ...base },
      { ...base, transportMode: "train", description: "现场测试出差火车", transportFrom: null, transportTo: null },
      { ...base, transportMode: "taxi", description: "现场测试出差打车", transportFrom: "London", transportTo: "Oxford" },
    ],
  };
  const f = (async () =>
    new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f }));
  await screen.findByText("报销明细");
  const rows = Array.from(document.querySelectorAll(".share-reimb-item"));
  assert.equal(rows.length, 5);
  for (const row of rows.slice(0, 3)) {
    assert.equal(row.querySelector(".share-trip-line")?.textContent, "加油费");
    assert.equal(row.querySelector(".share-trip-route"), null);
    assert.doesNotMatch(row.textContent ?? "", /[→←]/);
    assert.match(row.textContent ?? "", /£42\.50/);
    assert.match(row.textContent ?? "", /现场测试往返加油/);
  }
  assert.equal(rows[3].querySelector(".share-trip-line")?.textContent, "火车");
  assert.equal(rows[3].querySelector(".share-trip-route"), null);
  assert.equal(rows[4].querySelector(".share-trip-route")?.textContent, "London → Oxford");
});

test("parking: share page shows a single parking location and preserves historical parking routes", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  const baseJson = (await (await backend.fetch("/api/share/" + M4_TOKEN)).json()) as Record<string, any>;
  const u0 = baseJson.users[0];
  const row = {
    userKey: u0.key,
    displayName: u0.displayName,
    expenseDate: "2026-12-08",
    category: "transport",
    transportMode: "parking",
    currency: "GBP",
    amountMinor: 1250,
    description: "现场测试停车",
    status: "approved",
    receiptCount: 0,
    receiptItems: [],
  };
  const data = {
    ...baseJson,
    reimbursements: [
      { ...row, transportFrom: "NCP Euston", transportTo: null },
      { ...row, description: "历史停车记录", transportFrom: "London", transportTo: "Oxford" },
      { ...row, description: "现场测试加油", transportMode: "fuel", transportFrom: null, transportTo: null },
    ],
  };
  const f = (async () =>
    new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f }));
  await screen.findByText("停车费：NCP Euston");
  const rows = Array.from(document.querySelectorAll(".share-reimb-item"));
  assert.equal(rows.length, 3);
  assert.equal(rows[0].querySelector(".share-trip-line")?.textContent, "停车费：NCP Euston");
  assert.equal(rows[0].querySelector(".share-trip-route"), null);
  assert.equal(rows[1].querySelector(".share-trip-route")?.textContent, "London → Oxford");
  assert.equal(rows[2].querySelector(".share-trip-line")?.textContent, "加油费");
});
