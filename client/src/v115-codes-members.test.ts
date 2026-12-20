import "./test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, screen, waitFor, within } from "./test-dom";
import type { MockBackend } from "./mock/backend";
import { renderApp } from "./app/test-support";
import { setActiveLocale } from "./locale";

async function holdFor(el: Element, ms: number) {
  fireEvent.pointerDown(el, { button: 0, pointerId: 1 });
  await new Promise((r) => setTimeout(r, ms));
  fireEvent.pointerUp(el, { button: 0, pointerId: 1 });
}


afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.location.hash = "";
  setActiveLocale("zh-CN");
});

const dialog = () => screen.getByRole("dialog");

function seedV115(b: MockBackend) {
  // Add a soft-deleted member
  b.state.users.push({
    id: "u_del_1",
    email: "zhao.min@example.test",
    displayName: "赵敏",
    role: "employee",
    status: "deleted",
    timezone: "Europe/London",
    mfaEnrolled: false,
    createdAt: "2026-10-01T09:00:00Z",
    deletedAt: "2026-12-10T15:30:00Z",
  });
  // Seed all v1.15 signup code states
  b.state.codes.unshift(
    {
      id: "c_exp_signup",
      kind: "signup",
      status: "expired",
      targetUserId: null,
      presetRole: "admin",
      presetDisplayName: "Tony",
      note: "现场负责人",
      expiresAt: "2026-12-12T14:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-12-11T14:00:00Z",
      usedAt: null,
      usedBy: null,
      revokedAt: null,
      revokedBy: null,
      code: "EXP1-2345-6789",
    },
    {
      id: "c_used_disabled",
      kind: "signup",
      status: "used",
      targetUserId: null,
      presetRole: "employee",
      presetDisplayName: "成员 E",
      note: null,
      expiresAt: "2026-12-20T09:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-11-01T09:00:00Z",
      usedAt: "2026-11-02T09:12:00Z",
      usedBy: b.state.users.find((u) => u.status === "disabled")!.id,
      revokedAt: null,
      revokedBy: null,
      code: "USD1-2345-6789",
    },
    {
      id: "c_used_deleted",
      kind: "signup",
      status: "used",
      targetUserId: null,
      presetRole: "employee",
      presetDisplayName: "赵敏",
      note: null,
      expiresAt: "2026-10-05T09:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-10-01T09:00:00Z",
      usedAt: "2026-10-01T09:15:00Z",
      usedBy: "u_del_1",
      revokedAt: null,
      revokedBy: null,
      code: "UDL1-2345-6789",
    },
    {
      id: "c_rev_signup",
      kind: "signup",
      status: "revoked",
      targetUserId: null,
      presetRole: "employee",
      presetDisplayName: "林浩",
      note: null,
      expiresAt: "2026-12-20T09:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-12-10T09:00:00Z",
      usedAt: null,
      usedBy: null,
      revokedAt: "2026-12-11T18:10:00Z",
      revokedBy: b.state.users[0].id,
      code: "REV1-2345-6789",
    },
    // Reset codes: expired (active user), active (disabled user), expired (deleted user)
    {
      id: "c_exp_reset_active",
      kind: "password_reset",
      status: "expired",
      targetUserId: b.state.users.find((u) => u.role === "employee" && u.status === "active")!.id,
      presetRole: null,
      presetDisplayName: null,
      note: null,
      expiresAt: "2026-12-12T16:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-12-11T16:00:00Z",
      usedAt: null,
      usedBy: null,
      revokedAt: null,
      revokedBy: null,
      code: "RST1-2345-6789",
    },
    {
      id: "c_act_reset_disabled",
      kind: "password_reset",
      status: "active",
      targetUserId: b.state.users.find((u) => u.status === "disabled")!.id,
      presetRole: null,
      presetDisplayName: null,
      note: null,
      expiresAt: "2026-12-20T09:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-12-13T09:00:00Z",
      usedAt: null,
      usedBy: null,
      revokedAt: null,
      revokedBy: null,
      code: "RST2-2345-6789",
    },
    {
      id: "c_exp_reset_deleted",
      kind: "password_reset",
      status: "expired",
      targetUserId: "u_del_1",
      presetRole: null,
      presetDisplayName: null,
      note: null,
      expiresAt: "2026-12-09T10:00:00Z",
      createdBy: b.state.users[0].id,
      createdAt: "2026-12-08T10:00:00Z",
      usedAt: null,
      usedBy: null,
      revokedAt: null,
      revokedBy: null,
      code: "RST3-2345-6789",
    },
  );
}

test("v1.15 signup codes: linkage badges, expired/revoked delete inline confirm, used+deleted has regenerate ONLY (no delete)", async () => {
  const t = renderApp("m3-22a", { setup: seedV115 });
  await screen.findByText("Tony");

  // 1. Expired signup code: has 重新生成 and 删除
  const tonyRow = screen.getByText("Tony").closest("li") as HTMLElement;
  assert.ok(within(tonyRow).getByRole("button", { name: "重新生成" }));
  assert.ok(within(tonyRow).getByRole("button", { name: "删除" }));

  // 2. Used + disabled signup code: 账号已停用 badge, 去成员页 + 启用账号, NO 删除
  const disabledRow = screen.getByText("成员 E").closest("li") as HTMLElement;
  assert.ok(within(disabledRow).getByText("账号已停用"));
  assert.ok(within(disabledRow).getByRole("link", { name: "去成员页" }));
  assert.ok(within(disabledRow).getByRole("button", { name: "启用账号" }));
  assert.equal(within(disabledRow).queryByRole("button", { name: "删除" }), null);

  // 3. Used + deleted signup code (PM ruling SPEC §12.9): 账号已删除 badge, 重新生成 ONLY, NO 删除
  const deletedRow = screen.getByText("赵敏").closest("li") as HTMLElement;
  assert.ok(within(deletedRow).getByText("账号已删除"));
  assert.ok(screen.getByText("赵敏").classList.contains("deleted"));
  assert.ok(within(deletedRow).getByRole("button", { name: "重新生成" }));
  assert.equal(within(deletedRow).queryByRole("button", { name: "删除" }), null);

  // 4. Inline delete confirmation on revoked code: cancel keeps row, confirm deletes row
  const linRow = screen.getByText("林浩").closest("li") as HTMLElement;
  fireEvent.click(within(linRow).getByRole("button", { name: "删除" }));
  const region = within(linRow).getByRole("region", { name: "确认删除" });
  assert.match(region.textContent!, /审计日志仍会保留/);
  fireEvent.click(within(region).getByRole("button", { name: "取消" }));
  assert.equal(within(linRow).queryByRole("region", { name: "确认删除" }), null);

  fireEvent.click(within(linRow).getByRole("button", { name: "删除" }));
  fireEvent.click(within(linRow).getByRole("button", { name: "确认删除" }));
  await waitFor(() => assert.ok(!screen.queryByText("林浩")));

  // 5. Regenerate expired signup code: creates new code WITHOUT deleting Tony's expired row
  const beforeCount = t.backend.state.codes.filter((c) => c.kind === "signup").length;
  fireEvent.click(within(tonyRow).getByRole("button", { name: "重新生成" }));
  await screen.findByRole("dialog");
  const d = dialog();
  assert.match(d.textContent!, /已重新生成注册码/);
  assert.match(d.textContent!, /原记录仍保留在列表中/);
  assert.ok(within(d).getByRole("button", { name: "复制邀请链接" }));
  assert.ok(within(d).getByRole("button", { name: "复制注册码" }));
  assert.equal(t.backend.state.codes.filter((c) => c.kind === "signup").length, beforeCount + 1);
  assert.ok(t.backend.state.codes.some((c) => c.id === "c_exp_signup"));
  fireEvent.click(within(d).getByRole("button", { name: "我已保存" }));
  await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
});

test("v1.15 reset codes: active+disabled linkage, deleted user has delete ONLY (no regenerate), 409 code_not_deletable handled calmly", async () => {
  const t = renderApp("m3-22b", { setup: seedV115 });
  await screen.findByText("赵敏 的重置码");

  // 1. Deleted user's expired reset code: 账号已删除, 删除 ONLY (no 重新生成)
  const delResetRow = screen.getByText("赵敏 的重置码").closest("li") as HTMLElement;
  assert.ok(within(delResetRow).getByText("账号已删除"));
  assert.ok(within(delResetRow).getByText("关联账号已删除，无法重新生成重置码"));
  assert.equal(within(delResetRow).queryByRole("button", { name: "重新生成" }), null);
  assert.ok(within(delResetRow).getByRole("button", { name: "删除" }));

  // 2. Active reset code for disabled user: 账号已停用, 启用账号 + 撤销
  const disResetRow = screen.getAllByText("成员 E 的重置码").map((el) => el.closest("li") as HTMLElement).find((li) => within(li).queryByRole("button", { name: "撤销" }))!;
  assert.ok(within(disResetRow).getByText("账号已停用"));
  assert.ok(within(disResetRow).getByRole("button", { name: "启用账号" }));
  assert.ok(within(disResetRow).getByRole("button", { name: "撤销" }));

  // 3. 409 code_not_deletable shows calm notice and refreshes
  t.backend.failNext("DELETE /api/registration-codes/c_exp_reset_deleted", { status: 409, code: "code_not_deletable" });
  fireEvent.click(within(delResetRow).getByRole("button", { name: "删除" }));
  fireEvent.click(within(delResetRow).getByRole("button", { name: "确认删除" }));
  await screen.findByText("可用的码要先撤销，已用的码保留，不能删除。");

  // 4. Enable disabled user from reset code row removes 账号已停用 tag
  fireEvent.click(within(disResetRow).getByRole("button", { name: "启用账号" }));
  await waitFor(() => {
    const updated = screen.getAllByText("成员 E 的重置码").map((el) => el.closest("li") as HTMLElement).find((li) => within(li).queryByRole("button", { name: "撤销" }))!;
    assert.ok(!within(updated).queryByText("账号已停用"));
  });
});

test("v1.15 members page: default excludes deleted, 已删除 filter shows read-only row, disabled quick actions & soft-delete flow", async () => {
  renderApp("m3-20a", { setup: seedV115 });
  await screen.findByText("成员 E");

  // Default list excludes deleted user 赵敏
  assert.equal(screen.queryByText("赵敏"), null);

  // Disabled member row has 重新启用, 删除账号, 管理
  const disabledRow = screen.getByText("成员 E").closest("li") as HTMLElement;
  assert.ok(within(disabledRow).getByRole("button", { name: "重新启用" }));
  assert.ok(within(disabledRow).getByRole("button", { name: "删除账号" }));
  assert.ok(within(disabledRow).getByRole("link", { name: /管理/ }));

  // Soft-delete 成员 E via confirmation sheet
  fireEvent.click(within(disabledRow).getByRole("button", { name: "删除账号" }));
  const d = dialog();
  assert.match(d.textContent!, /删除 成员 E 的账号？/);
  assert.equal(within(d).queryByRole("button", { name: "确定" }), null);
  await holdFor(within(d).getByRole("button", { name: "删除账号" }), 1300);
  await waitFor(() => assert.ok(!screen.queryByText("成员 E")));

  // Switch to 已删除 filter: shows both 赵敏 and newly deleted 成员 E as read-only
  fireEvent.click(screen.getByRole("button", { name: "已删除" }));
  await screen.findByText("赵敏");
  await screen.findByText("成员 E");
  const zhaoRow = screen.getByText("赵敏").closest("li") as HTMLElement;
  assert.ok(zhaoRow.classList.contains("is-deleted"));
  assert.ok(within(zhaoRow).getByText("已删除"));
  assert.ok(within(zhaoRow).getByRole("link", { name: "查看工时" }));
  assert.equal(within(zhaoRow).queryByRole("link", { name: /管理/ }), null);
  assert.equal(within(zhaoRow).queryByRole("button", { name: "重新启用" }), null);
});

test("v1.15 member detail: self has no delete button, non-self soft-delete transitions to read-only deleted view", async () => {
  // 1. Self account has no 删除账号 button
  renderApp("m3-20d-self", { setup: seedV115 });
  await screen.findByText("这是你自己的账号。");
  assert.equal(screen.queryByRole("button", { name: "删除账号" }), null);
  cleanup();

  // 2. Non-self employee detail: soft delete transitions to read-only deleted detail view
  renderApp("m3-20d", { setup: seedV115 });
  await screen.findByText("登录邮箱 member.b@example.test");
  fireEvent.click(screen.getByRole("button", { name: "删除账号" }));
  const d = dialog();
  await holdFor(within(d).getByRole("button", { name: "删除账号" }), 1300);
  await screen.findByText(/这个账号已删除/);
  assert.equal(screen.queryByRole("button", { name: "保存" }), null);
  assert.equal(screen.queryByRole("button", { name: "生成重置码" }), null);
  assert.equal(screen.queryByRole("button", { name: "恢复" }), null);
  assert.ok(screen.getByRole("link", { name: "查看工时" }));
});

test("v1.15 live 4-language switching: CodesPage and MembersPage react live across zh-CN, zh-HK, en-GB, hi", async () => {
  renderApp("m3-22a", { setup: seedV115 });
  await screen.findByText("Tony");
  assert.ok(screen.getByText("账号已删除"));

  await act(async () => setActiveLocale("en-GB"));
  assert.ok(screen.getByText("Account deleted"));
  assert.ok(screen.getByText("Account disabled"));
  assert.ok(screen.getAllByRole("button", { name: "Regenerate" }).length >= 1);

  await act(async () => setActiveLocale("zh-HK"));
  assert.ok(screen.getByText("帳戶已刪除"));
  assert.ok(screen.getAllByRole("button", { name: "重新產生" }).length >= 1);

  await act(async () => setActiveLocale("hi"));
  assert.ok(screen.getByText("खाता हटाया गया"));
  assert.ok(screen.getAllByRole("button", { name: "फिर से बनाएँ" }).length >= 1);

  cleanup();
  setActiveLocale("zh-CN");

  renderApp("m3-20a", { setup: seedV115 });
  await screen.findByText("成员 E");
  assert.ok(screen.getByRole("button", { name: "已删除" }));

  await act(async () => setActiveLocale("en-GB"));
  assert.ok(screen.getByRole("button", { name: "Deleted" }));
  assert.ok(screen.getByRole("button", { name: "Re-enable" }));
  assert.ok(screen.getByRole("button", { name: "Delete account" }));

  await act(async () => setActiveLocale("zh-HK"));
  assert.ok(screen.getByRole("button", { name: "已刪除" }));
  assert.ok(screen.getByRole("button", { name: "重新啟用" }));

  await act(async () => setActiveLocale("hi"));
  assert.ok(screen.getByRole("button", { name: "हटाए गए" }));
  assert.ok(screen.getByRole("button", { name: "पुनः सक्रिय करें" }));
});
