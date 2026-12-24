import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, screen, waitFor, within } from "../test-dom";
import { U_ADMIN, V110_ADMIN_ENTRY, V110_ADMIN_REIMB, V110_CLOSED_ENTRY, V110_OPEN_ENTRY } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

function spyFetch(backend: { fetch: typeof fetch }) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  const orig = backend.fetch;
  backend.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown;
    if (typeof init?.body === "string") {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    calls.push({ method, url, body });
    return orig(input, init);
  }) as typeof fetch;
  return calls;
}

test("v110-34a: admin ClockPage keeps 3-item nav, shows bottom personal entry card, and filters own today entries", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  renderApp("v110-34a", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("button", { name: "上班打卡" });
  const nav = screen.getByRole("navigation", { name: "主导航" });
  const navLinks = within(nav).getAllByRole("link");
  assert.deepEqual(
    navLinks.map((a) => a.textContent?.replace(/\d+$/, "").trim()),
    ["打卡", "成员", "审批"],
  );
  assert.equal(within(nav).getByRole("link", { name: "打卡" }).getAttribute("aria-current"), "page");
  // Grouped personal entry card
  const mine = screen.getByRole("region", { name: "我的" });
  const recLink = within(mine).getByRole("link", { name: /我的记录/ });
  const reimbLink = within(mine).getByRole("link", { name: /我的报销/ });
  assert.equal(recLink.getAttribute("href"), "#/records");
  assert.equal(reimbLink.getAttribute("href"), "#/reimbursements");
  assert.ok(within(mine).getByText("查看和修改自己的工时"));
  assert.ok(within(mine).getByText("提交和查看自己的报销"));
  // Admin's ClockPage passed ?userId=<admin.id>, so U_C's today entry is not shown
  assert.ok(screen.getByText("还没有记录。"));
  const listCall = calls.find((c) => c.method === "GET" && c.url.includes("/api/time-entries"));
  assert.ok(listCall);
  assert.ok(listCall.url.includes("userId=" + U_ADMIN));
});

test("v110-34b: admin #/records shows back to 打卡, highlights 打卡 nav, passes userId, hides change requests, and opens EditEntry", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  const t = renderApp("v110-34b", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByText("12-11 周五");
  assert.equal(screen.queryByText("点任意记录可直接修改。"), null);
  // Back link to 打卡
  const back = document.querySelector("a.back") as HTMLAnchorElement | null;
  assert.ok(back);
  assert.equal(back.getAttribute("href"), "#/");
  assert.match(back.textContent ?? "", /打卡/);
  // Nav highlights 打卡
  const nav = screen.getByRole("navigation", { name: "主导航" });
  assert.equal(within(nav).getByRole("link", { name: "打卡" }).getAttribute("aria-current"), "page");
  // No change-request filter chips
  assert.equal(screen.queryByRole("group", { name: "筛选" }), null);
  assert.equal(screen.queryByText("我的修改申请"), null);
  // Only admin's 5 entries (32h), not employee's
  const listCall = calls.find((c) => c.method === "GET" && c.url.includes("/api/time-entries"));
  assert.ok(listCall?.url.includes("userId=" + U_ADMIN));
  assert.equal(document.querySelectorAll("[data-entry]").length, 5);
  // Navigating to #/records/:id renders EditEntry with back to 我的记录
  t.go("#/records/" + V110_ADMIN_ENTRY);
  await screen.findByText("改工时");
  const backRec = screen.getByRole("link", { name: "我的记录" });
  assert.equal(backRec.getAttribute("href"), "#/records");
});

test("v110-34c: admin personal reimbursements list & pending detail hide approve/reject and show calm self-approval notice + PM copy", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  const t = renderApp("v110-34c", { hash: "#/reimbursements", setup: (b) => { calls = spyFetch(b); } });
  await screen.findByText("去现场的地铁票");
  // Only admin's own reimbursement (employee's 员工的午餐 is excluded via ?userId)
  assert.equal(screen.queryByText("员工的午餐"), null);
  const listCall = calls.find((c) => c.method === "GET" && c.url.includes("/api/reimbursements"));
  assert.ok(listCall?.url.includes("userId=" + U_ADMIN));
  // Back to 打卡 & nav highlights 打卡
  const back = document.querySelector("a.back") as HTMLAnchorElement | null;
  assert.ok(back);
  assert.equal(back.getAttribute("href"), "#/");
  const nav = screen.getByRole("navigation", { name: "主导航" });
  assert.equal(within(nav).getByRole("link", { name: "打卡" }).getAttribute("aria-current"), "page");

  // Visit pending detail (34c)
  t.go("#/reimbursements/" + V110_ADMIN_REIMB);
  await screen.findByText("不能审批自己的报销，需由其他管理员处理。");
  // PM ruling copy
  assert.ok(screen.getByText("提交后不能自己改，需由其他管理员处理。"));
  assert.equal(screen.queryByText(/发修改申请/), null);
  // No approve / reject / change-request buttons
  assert.equal(screen.queryByRole("button", { name: /批准/ }), null);
  assert.equal(screen.queryByRole("button", { name: /驳回/ }), null);
  assert.equal(screen.queryByRole("button", { name: "申请修改" }), null);
  assert.equal(within(nav).getByRole("link", { name: "打卡" }).getAttribute("aria-current"), "page");
});

test("v110-35a/35b/35c: employee self-voids open punch via single-layer sheet and sees calm notice", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  const t = renderApp("v110-35a", { setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("button", { name: "下班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "撤销这次打卡" }));

  // Sheet opens (35b)
  const dialog = await screen.findByRole("dialog", { name: "撤销这次打卡？" });
  assert.ok(within(dialog).getByText("09:00 开始的打卡会被作废，不计入工时。之后可以重新上班打卡。"));
  assert.equal(within(dialog).queryByRole("button", { name: /确定/ }), null);
  assert.ok(within(dialog).getByRole("button", { name: "取消" }));
  const confirmBtn = within(dialog).getByRole("button", { name: "撤销打卡" });

  // Confirm self-void -> 35c
  fireEvent.click(confirmBtn);
  await screen.findByText("已撤销刚才的打卡。");
  await screen.findByRole("button", { name: "上班打卡" });
  assert.equal(screen.queryByRole("dialog"), null);
  const call = calls.find((c) => c.method === "POST" && c.url.includes("/api/time-entries/" + V110_OPEN_ENTRY + "/self-void"));
  assert.ok(call);
  assert.deepEqual(call.body, { expectedVersion: 1 });
  assert.equal(t.backend.state.entries.find((e) => e.id === V110_OPEN_ENTRY)?.status, "void");
});

test("v110-35: admin can also self-void their own open punch from ClockPage", async () => {
  renderApp("v110-34a");
  fireEvent.click(await screen.findByRole("button", { name: "上班打卡" }));
  await screen.findByRole("button", { name: "下班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "撤销这次打卡" }));
  const dialog = await screen.findByRole("dialog", { name: "撤销这次打卡？" });
  fireEvent.click(within(dialog).getByRole("button", { name: "撤销打卡" }));
  await screen.findByText("已撤销刚才的打卡。");
  await screen.findByRole("button", { name: "上班打卡" });
});

test("v110-36a/36b: closed entry within 15 minutes shows static deadline hint, PM duration format, and self-voids", async () => {
  const t = renderApp("v110-36a");
  await screen.findByText("17:15 前可直接撤销（伦敦时间）");
  // PM ruling: keep 「，共 8h」
  assert.ok(screen.getByText("09:00 至 17:00，共 8 时"));
  assert.ok(screen.getByRole("button", { name: "申请修改" }));
  fireEvent.click(screen.getByRole("button", { name: "撤销打卡" }));

  // Sheet opens (36b)
  const dialog = await screen.findByRole("dialog", { name: "撤销这条记录？" });
  assert.ok(within(dialog).getByText("09:00 至 17:00，共 8 时，会被作废，不计入工时。撤销后不能恢复。"));
  assert.equal(within(dialog).queryByRole("button", { name: /确定/ }), null);
  fireEvent.click(within(dialog).getByRole("button", { name: "撤销打卡" }));

  await waitFor(() => assert.equal(t.hash(), "#/records"));
  assert.equal(t.backend.state.entries.find((e) => e.id === V110_CLOSED_ENTRY)?.status, "void");
});

test("v110-36c: 409 void_window_expired closes sheet, shows calm notice, and removes self-void button", async () => {
  renderApp("v110-36c");
  await screen.findByText("17:15 前可直接撤销（伦敦时间）");
  fireEvent.click(screen.getByRole("button", { name: "撤销打卡" }));
  const dialog = await screen.findByRole("dialog", { name: "撤销这条记录？" });
  fireEvent.click(within(dialog).getByRole("button", { name: "撤销打卡" }));

  await screen.findByText("已超过 15 分钟，不能直接撤销。请点「申请修改」提交作废申请。");
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(screen.queryByRole("button", { name: "撤销打卡" }), null);
  assert.ok(screen.getByRole("button", { name: "申请修改" }));
});

test("v110-36 (v2.5): closed entry older than 15 minutes still allows self-void without 15m deadline hint", async () => {
  const t = renderApp("v110-36a");
  t.backend.state.entries.find((e) => e.id === V110_CLOSED_ENTRY)!.endedAt = "2026-12-13T16:40:00Z";
  t.go("#/records");
  await screen.findByText("我的记录");
  t.go("#/records/" + V110_CLOSED_ENTRY);
  await screen.findByRole("button", { name: "申请修改" });
  assert.ok(screen.getByRole("button", { name: "撤销打卡" }));
  assert.equal(screen.queryByText(/前可直接撤销/), null);
});

test("v110-36: closed entry with pending change request hides self-void button even within 15 minutes", async () => {
  renderApp("v110-36a", {
    setup: (b) => {
      b.state.changeRequests.push({
        id: "01JV110PENDINGCR0000000001",
        requesterId: "01JUSEREMPLOYEE00000000000B",
        targetKind: "time_entry",
        targetId: V110_CLOSED_ENTRY,
        op: "update",
        baseVersion: 1,
        proposedDiff: { endedAt: "2026-12-13T16:30:00Z" },
        reason: "早退半小时",
        status: "pending",
        reviewerId: null,
        reviewNote: null,
        appliedBefore: null,
        appliedAfter: null,
        decidedAt: null,
        createdAt: "2026-12-13T17:02:00Z",
      });
    },
  });
  await screen.findByText("我的修改申请");
  assert.equal(screen.queryByRole("button", { name: "撤销打卡" }), null);
  assert.equal(screen.queryByText(/前可直接撤销/), null);
});

test("v110: self-void handles 409 version_conflict and 500 internal_error without exposing backend message or requestId", async () => {
  const t = renderApp("v110-35a", {
    setup: (b) => {
      b.failNext("POST /api/time-entries/" + V110_OPEN_ENTRY + "/self-void", {
        status: 500,
        code: "internal_error",
      });
    },
  });
  await screen.findByRole("button", { name: "下班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "撤销这次打卡" }));
  const dialog = await screen.findByRole("dialog", { name: "撤销这次打卡？" });
  fireEvent.click(within(dialog).getByRole("button", { name: "撤销打卡" }));
  await screen.findByText("出了点问题，请稍后再试。");
  assert.equal(screen.queryByText(/requestId|internal_error|req_mock/), null);

  // Now fail with 409 version_conflict
  t.backend.failNext("POST /api/time-entries/" + V110_OPEN_ENTRY + "/self-void", {
    status: 409,
    code: "version_conflict",
  });
  fireEvent.click(screen.getByRole("button", { name: "撤销这次打卡" }));
  const dialog2 = await screen.findByRole("dialog", { name: "撤销这次打卡？" });
  fireEvent.click(within(dialog2).getByRole("button", { name: "撤销打卡" }));
  await screen.findByText("这条记录刚刚被改动，已刷新。");
});

test("v110-34c: admin can submit a new reimbursement and approved own reimbursement omits self-approval notice", async () => {
  const t = renderApp("v110-34c", { hash: "#/reimbursements/new" });
  await screen.findByRole("heading", { name: "提交报销" });
  assert.equal(screen.queryByText(/发修改申请/), null);

  // Approved own reimbursement: no self-approval notice, no approve/reject
  t.backend.state.reimbursements.find((r) => r.id === V110_ADMIN_REIMB)!.status = "approved";
  t.go("#/reimbursements/" + V110_ADMIN_REIMB);
  await screen.findByText("已通过");
  assert.equal(screen.queryByText("不能审批自己的报销，需由其他管理员处理。"), null);
  assert.equal(screen.queryByRole("button", { name: /批准/ }), null);
});

test("v110-36a: deadline hint uses ledger timezone city name via tzDisplayName", async () => {
  renderApp("v110-36a-shanghai");
  // 17:00 UTC + 15m = 17:15 UTC = 01:15 Asia/Shanghai
  await screen.findByText("01:15 前可直接撤销（上海时间）");
});

test("v110-36a: RecordDetail syncs serverClock when opened directly on a skewed phone clock", async () => {
  renderApp("v110-36a", { deviceSkewMs: 2 * 3600_000 });
  await screen.findByText("17:15 前可直接撤销（伦敦时间）");
  assert.ok(screen.getByRole("button", { name: "撤销打卡" }));
});

test("v110-36a (v2.5): staying on the page past 15 minutes hides the deadline hint while keeping self-void available", async () => {
  const t = renderApp("v110-36a");
  await screen.findByText("17:15 前可直接撤销（伦敦时间）");
  assert.ok(screen.getByRole("button", { name: "撤销打卡" }));
  // 17:05 -> 17:15:30, past endedAt (17:00) + 15 minutes; v2.5 keeps self-void available while hiding the 15m hint.
  t.device.ms += 10.5 * 60_000;
  await act(() => new Promise((r) => setTimeout(r, 15500)));
  assert.ok(screen.getByRole("button", { name: "撤销打卡" }));
  assert.equal(screen.queryByText(/前可直接撤销/), null);
  assert.ok(screen.getByRole("button", { name: "申请修改" }));
});
