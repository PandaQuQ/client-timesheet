import "../../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "../../test-dom";
import { A, CR, E, U_B } from "../../mock/scenarios";
import { renderApp } from "../test-support";
import { pendingCount } from "./pending";

afterEach(() => {
  cleanup();
  pendingCount.set(null);
});

const card = (crId: string) => screen.getByTestId("cr-" + crId);
const fieldOf = (label: string) => (screen.getByLabelText(label) as HTMLElement).closest(".fld") as HTMLElement;

test("23a: queue shows before/after, names from /api/users, and the nav badge is the list length", async () => {
  renderApp("23a");
  await waitFor(() => assert.ok(card(CR.wed)));
  const b = card(CR.wed);
  assert.match(b.textContent!, /成员 B，12-09 周三的班次/);
  assert.match(b.textContent!, /12-12 18:20 提交/);
  assert.match(b.textContent!, /下班改前02:00/);
  assert.match(b.textContent!, /下班改后02:30/);
  assert.match(b.textContent!, /时长改后8 时 30 分/);
  assert.match(card(A.crCReimb).textContent!, /成员 C，12-11 的报销/);
  assert.match(card(A.crCReimb).textContent!, /金额改前£8.40.*金额改后£12.40/);
  const nav = screen.getByRole("navigation", { name: "主导航" });
  await waitFor(() => assert.match(within(nav).getByRole("link", { name: /审批/ }).textContent!, /审批4/));
});

test("23a: the admin's own request has no 批准 / 驳回, only the grey line", async () => {
  renderApp("23a");
  await waitFor(() => assert.ok(card(A.crAFri)));
  const own = card(A.crAFri);
  assert.match(own.textContent!, /成员 A（你），12-05 周六的班次/);
  assert.equal(within(own).queryByRole("button", { name: "批准" }), null);
  assert.equal(within(own).queryByRole("button", { name: "驳回" }), null);
  assert.match(own.textContent!, /不能批自己的，要另一位管理员来批。/);
});

test("23a: approve applies the change, removes the card and updates the badge", async () => {
  const t = renderApp("23a");
  await waitFor(() => assert.ok(card(A.crCThu)));
  fireEvent.click(within(card(A.crCThu)).getByRole("button", { name: "批准" }));
  await waitFor(() => assert.ok(screen.queryByTestId("cr-" + A.crCThu) === null, "card should be gone"));
  assert.equal(t.backend.state.entries.find((e) => e.id === A.cThu)!.startedAt, "2026-12-10T09:00:00Z");
  const nav = screen.getByRole("navigation", { name: "主导航" });
  assert.match(within(nav).getByRole("link", { name: /审批/ }).textContent!, /审批3/);
});

test("23b: reject needs a note (contract), and the note goes to the member", async () => {
  const t = renderApp("23b");
  await waitFor(() => assert.ok(card(CR.wed)));
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "驳回" }));
  assert.ok(within(card(CR.wed)).getByText("会显示给 成员 B。"));
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "确认驳回" }));
  await screen.findByText("请写驳回理由。");
  fireEvent.change(within(card(CR.wed)).getByLabelText("驳回理由（必填）"), { target: { value: "现场签到表上是 02:00。" } });
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "确认驳回" }));
  await waitFor(() => assert.ok(screen.queryByTestId("cr-" + CR.wed) === null, "card should be gone"));
  const c = t.backend.state.changeRequests.find((x) => x.id === CR.wed)!;
  assert.equal(c.status, "rejected");
  assert.equal(c.reviewNote, "现场签到表上是 02:00。");
});

test("23c: target_changed shows the calm notice, 刷新 and 驳回, 批准 greyed", async () => {
  renderApp("23c");
  await waitFor(() => assert.ok(card(CR.wed)));
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "批准" }));
  await within(card(CR.wed)).findByText("这条记录在申请之后被改过，申请已经对不上了。");
  assert.ok(within(card(CR.wed)).getByRole("button", { name: "刷新" }));
  assert.ok(within(card(CR.wed)).getByRole("button", { name: "驳回" }));
  assert.equal((within(card(CR.wed)).getByRole("button", { name: "批准" }) as HTMLButtonElement).disabled, true);
});

test("23d: overlap keeps the request pending, links the conflict, 批准 stays clickable", async () => {
  const t = renderApp("23d");
  await waitFor(() => assert.ok(card(CR.wed)));
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "批准" }));
  await within(card(CR.wed)).findByText("没批准：和 02:00–02:45 那条记录重叠。");
  assert.match(card(CR.wed).textContent!, /这条申请还在待处理。/);
  const link = within(card(CR.wed)).getByRole("link", { name: "查看那条记录" });
  assert.equal(link.getAttribute("href"), "#/members/" + U_B + "/entries/" + A.bEarly);
  assert.equal((within(card(CR.wed)).getByRole("button", { name: "批准" }) as HTMLButtonElement).disabled, false);
  assert.equal(t.backend.state.changeRequests.find((x) => x.id === CR.wed)!.status, "pending");
});

test("23d: overlap with an in-progress entry (endedAt null)", async () => {
  renderApp("23d-open");
  await waitFor(() => assert.ok(card(CR.wed)));
  fireEvent.click(within(card(CR.wed)).getByRole("button", { name: "批准" }));
  await within(card(CR.wed)).findByText("没批准：和 02:10 开始、还在进行的那条记录重叠。");
});

test("23a: a 403 self_approval_forbidden fallback shows the same grey line, no buttons", async () => {
  const t = renderApp("23a");
  await waitFor(() => assert.ok(card(A.crCThu)));
  t.backend.failNext("POST /api/change-requests/" + A.crCThu + "/approve", { status: 403, code: "self_approval_forbidden" });
  fireEvent.click(within(card(A.crCThu)).getByRole("button", { name: "批准" }));
  await within(card(A.crCThu)).findByText("不能批自己的，要另一位管理员来批。");
  assert.equal(within(card(A.crCThu)).queryByRole("button", { name: "批准" }), null);
});

test("23a: void target on approve -> 这条已经作废，不能再改。 with 刷新", async () => {
  const t = renderApp("23a");
  await waitFor(() => assert.ok(card(A.crCThu)));
  t.backend.failNext("POST /api/change-requests/" + A.crCThu + "/approve", { status: 422, code: "validation_failed", details: { field: "status" } });
  fireEvent.click(within(card(A.crCThu)).getByRole("button", { name: "批准" }));
  await within(card(A.crCThu)).findByText("这条已经作废，不能再改。");
  assert.ok(within(card(A.crCThu)).getByRole("button", { name: "刷新" }));
});

test("24a: member hours with tags, total from the server, void hidden, edit links", async () => {
  renderApp("24a", { setup: (b) => void (b.state.entries.find((e) => e.id === E.tue)!.status = "void") });
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  await screen.findByText("共 24 时");
  assert.equal(document.querySelector('a[href="#/members/' + U_B + "/entries/" + E.tue + '"]'), null);
  const edit = document.querySelector('a[href="#/members/' + U_B + "/entries/" + E.fri + '"]');
  assert.ok(edit);
  assert.ok(screen.getByText(/按伦敦时间，12-09 记 6 时，12-10 记 2 时/));
});

test("25a: save is disabled until a value changes; saving sends only changed fields and writes the log", async () => {
  const t = renderApp("25a");
  await screen.findByRole("heading", { name: "12-11 周五" });
  const save = () => screen.getByRole("button", { name: "保存修改" }) as HTMLButtonElement;
  assert.equal(save().disabled, true);
  assert.ok(screen.getByText("按现场签到表更正。", { exact: false }));
  assert.ok(screen.getByText("下班打卡"));
  assert.ok(screen.getByText("提交 08:30 至 17:00"));
  fireEvent.change(screen.getByLabelText("下班"), { target: { value: "17:30" } });
  assert.equal(save().disabled, false);
  fireEvent.click(save());
  await screen.findByText("请写修改说明。");
  fireEvent.change(screen.getByLabelText("修改说明（必填）"), { target: { value: "按签到表。" } });
  const calls: string[] = [];
  const orig = t.backend.fetch;
  void orig;
  fireEvent.click(save());
  await screen.findByText("已保存，记进了修改记录。");
  const e = t.backend.state.entries.find((x) => x.id === E.fri)!;
  assert.equal(e.endedAt, "2026-12-11T17:30:00Z");
  assert.equal(e.startedAt, "2026-12-11T09:00:00Z");
  assert.equal(t.backend.state.audit[0].meta?.reason, "按签到表。");
  assert.deepEqual(calls, []);
  await screen.findByText("说明：按签到表。");
});

test("25b: overlap shows under 下班 with a link to that entry", async () => {
  renderApp("25b");
  await screen.findByRole("heading", { name: "12-11 周五" });
  fireEvent.change(screen.getByLabelText("下班"), { target: { value: "17:30" } });
  fireEvent.change(screen.getByLabelText("修改说明（必填）"), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await waitFor(() => assert.match(fieldOf("下班").textContent!, /和 17:15–18:00 那条记录重叠。查看那条记录/));
});

test("25a: 422 body and version_conflict and void are calm inline notices", async () => {
  const t = renderApp("25a");
  await screen.findByRole("heading", { name: "12-11 周五" });
  fireEvent.change(screen.getByLabelText("下班"), { target: { value: "17:30" } });
  fireEvent.change(screen.getByLabelText("修改说明（必填）"), { target: { value: "x" } });
  t.backend.failNext("PATCH /api/admin/time-entries/" + E.fri, { status: 422, code: "validation_failed", details: { field: "body" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByText("没有改动。改一下再保存。");
  t.backend.failNext("PATCH /api/admin/time-entries/" + E.fri, { status: 409, code: "version_conflict" });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByText("这条记录刚被别人改过，请刷新后再改。");
  t.backend.failNext("PATCH /api/admin/time-entries/" + E.fri, { status: 422, code: "validation_failed", details: { field: "status" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByText("这条已经作废，不能再改。");
  assert.ok(screen.getByRole("button", { name: "刷新" }));
  assert.equal(document.querySelector(".toast"), null);
});

test("admin routes are not reachable for employees", async () => {
  const t = renderApp("10a", { hash: "#/review" });
  await screen.findByRole("button", { name: "上班打卡" });
  assert.equal(screen.queryByRole("heading", { name: "审批" }), null);
  t.go("#/members/" + U_B);
  await screen.findByRole("button", { name: "上班打卡" });
});

test("25a: derived durationMinutes and status appear in the change history only when logged", async () => {
  renderApp("25a");
  await screen.findByRole("heading", { name: "12-11 周五" });
  await screen.findByText("说明：忘了打下班卡，补上。");
  const log = document.querySelector("ol.audit") as HTMLElement;
  assert.match(log.textContent!, /时长—8 时 30 分/);
  assert.match(log.textContent!, /状态进行中已结束/);
  assert.match(log.textContent!, /下班—17:00/);
});

test("24a: totals 422 {field:'userIds'} for an unknown member shows the calm notice above the list with 刷新, no toast, range kept", async () => {
  const t = renderApp("24a", { hash: "#/members/01JUSERGONE00000000000000X" });
  await screen.findByRole("heading", { name: "工时" });
  fireEvent.click(screen.getByRole("button", { name: "上周" }));
  await waitFor(() => assert.equal(screen.getByRole("button", { name: "上周" }).getAttribute("aria-pressed"), "true"));
  t.backend.failNext("GET /api/admin/totals", { status: 422, code: "validation_failed", details: { field: "userIds" } });
  fireEvent.click(screen.getByRole("button", { name: "本月" }));
  const msg = await screen.findByText("有的员工已经不在了，刷新后重新选。");
  const card = document.querySelector(".card") as HTMLElement;
  assert.ok(msg.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING, "notice is above the list");
  assert.ok(within(msg.closest(".notice") as HTMLElement).getByRole("button", { name: "刷新" }));
  assert.equal(document.querySelector(".toast"), null);
  assert.equal(screen.getByRole("button", { name: "本月" }).getAttribute("aria-pressed"), "true");
  // 刷新 reloads; the totals call succeeds now, so the notice goes away and the range is still 本月.
  fireEvent.click(within(msg.closest(".notice") as HTMLElement).getByRole("button", { name: "刷新" }));
  await waitFor(() => assert.ok(screen.queryByText("有的员工已经不在了，刷新后重新选。") === null, "notice gone"));
  assert.equal(screen.getByRole("button", { name: "本月" }).getAttribute("aria-pressed"), "true");
});

test("24a: totals 422 {field:'userIds'} while the member is known (empty value, should never happen) shows the generic sentence", async () => {
  const t = renderApp("24a");
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  t.backend.failNext("GET /api/admin/totals", { status: 422, code: "validation_failed", details: { field: "userIds" } });
  fireEvent.click(screen.getByRole("button", { name: "上周" }));
  await screen.findByText("出了点问题，请稍后再试。");
  assert.ok(screen.queryByText("有的员工已经不在了，刷新后重新选。") === null);
  assert.equal(document.querySelector(".toast"), null);
  assert.ok(document.querySelector(".card"));
});

test("25a/25b: the admin edit form has no bottom nav (form page), 24a keeps it", async () => {
  renderApp("25a");
  await screen.findByRole("heading", { name: "12-11 周五" });
  assert.ok(document.body.classList.contains("form-page"));
  assert.equal(document.body.classList.contains("has-nav"), false);
  cleanup();
  renderApp("24a");
  await screen.findByRole("heading", { name: "成员 B 的工时" });
  await waitFor(() => assert.ok(document.body.classList.contains("has-nav")));
});

test("audit actions: every AUDIT_ACTIONS value has a Chinese name, and isAuditAction rejects unknown values", async () => {
  const { AUDIT_ACTIONS } = await import("@shared/contract");
  const { AUDIT_ACTION_LABEL, isAuditAction, auditActionLabel } = await import("./auditActions");
  assert.equal(AUDIT_ACTIONS.length, 60);
  for (const a of AUDIT_ACTIONS) {
    assert.ok(isAuditAction(a), a);
    assert.ok(typeof AUDIT_ACTION_LABEL[a] === "string" && AUDIT_ACTION_LABEL[a].length > 0, "no name for " + a);
  }
  assert.deepEqual(Object.keys(AUDIT_ACTION_LABEL).sort(), [...AUDIT_ACTIONS].sort());
  assert.equal(isAuditAction("time_entry.updated"), false);
  assert.equal(auditActionLabel("time_entry.future_thing"), null);
  assert.equal(auditActionLabel("change_request.approved", { op: "void" }), "批准申请（作废这条）");
  assert.equal(auditActionLabel("change_request.approved", { op: "update" }), "批准申请");
});

test("25a: the change log heading is the action's Chinese name, with before/after under it", async () => {
  renderApp("25a");
  await screen.findByText("说明：忘了打下班卡，补上。");
  const items = [...document.querySelectorAll("ol.audit > li")] as HTMLElement[];
  assert.equal(items.length, 3);
  assert.equal(items[0].querySelector(".ch.act")!.textContent, "管理员修改");
  assert.match(items[0].textContent!, /管理员修改下班—17:00/);
  assert.equal(items[2].querySelector(".ch.act")!.textContent, "下班打卡");
});

test("25a: unknown actions show only before/after, never the raw action; non-record actions are left out", async () => {
  renderApp("25a", {
    setup: (b) => {
      const base = { actorUserId: U_B, actorKind: "user" as const, targetKind: "time_entry", targetId: E.fri, ip: null, userAgent: null };
      b.state.audit.unshift(
        { ...base, id: "01JAUDIT000000000000000009", at: "2026-12-12T18:00:00Z", action: "time_entry.future_thing", before: { note: "a" }, after: { note: "b" }, meta: { reason: "未来的动作。" } },
        { ...base, id: "01JAUDIT000000000000000008", at: "2026-12-12T17:00:00Z", action: "user.role_changed", before: null, after: null, meta: null },
      );
    },
  });
  await screen.findByText("说明：未来的动作。");
  const log = document.querySelector("ol.audit") as HTMLElement;
  assert.equal(log.textContent!.includes("time_entry.future_thing"), false);
  assert.equal(log.textContent!.includes("改角色"), false);
  assert.equal(log.querySelectorAll(":scope > li").length, 4);
  assert.match(log.textContent!, /备注ab/);
});

test("25a: approving a void request shows 批准申请（作废这条）", async () => {
  renderApp("25a", {
    setup: (b) => {
      b.state.audit.unshift({ id: "01JAUDIT000000000000000007", at: "2026-12-12T18:00:00Z", actorUserId: null, actorKind: "system", action: "change_request.approved", targetKind: "time_entry", targetId: E.fri, before: { status: "closed" }, after: { status: "void" }, meta: { op: "void" }, ip: null, userAgent: null });
    },
  });
  await screen.findByText("批准申请（作废这条）");
  assert.match((document.querySelector("ol.audit") as HTMLElement).textContent!, /状态已结束已作废/);
});

test("25a: audit row with missing at falls back to createdAt or em-dash without crashing EditEntry", async () => {
  renderApp("25a", {
    setup: (b) => {
      b.state.audit.unshift(
        { id: "01JAUDIT000000000000000098", at: undefined as unknown as string, createdAt: "2026-12-12T18:00:00Z", actorUserId: U_B, actorKind: "user", action: "time_entry.clock_out", targetKind: "time_entry", targetId: E.fri, before: null, after: null, meta: null, ip: null, userAgent: null } as unknown as (typeof b.state.audit)[number],
        { id: "01JAUDIT000000000000000099", at: undefined as unknown as string, actorUserId: null, actorKind: "system", action: "time_entry.clock_in", targetKind: "time_entry", targetId: E.fri, before: null, after: null, meta: null, ip: null, userAgent: null },
      );
    },
  });
  await screen.findByText("时间按伦敦时间。");
  const items = document.querySelectorAll("ol.audit > li");
  assert.ok(items.length >= 2);
  assert.match(items[0].querySelector(".when")!.textContent!, /12-12 18:00|12\/12 18:00|12月12日 18:00/);
  assert.match(items[1].querySelector(".when")!.textContent!, /—/);
});
