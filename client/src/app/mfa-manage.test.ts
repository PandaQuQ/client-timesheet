import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { setActiveLocale } from "../locale";
import { createApiClient } from "../api/client";
import { createClockApi } from "../api/clock";
import { createAdminApi } from "../api/admin";
import { createTimesheetApi } from "../api/timesheet";
import { ServerClock } from "../api/server-clock";
import { backendFor, scenario } from "../mock/scenarios";
import { EnvProvider, type AppEnv } from "./env";
import { AccountPage } from "./AccountPage";
import type { WebauthnClient } from "../auth/webauthn";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setActiveLocale("zh-CN");
});

async function holdFor(el: Element, ms: number) {
  fireEvent.pointerDown(el, { pointerId: 1, button: 0 });
  await new Promise((r) => setTimeout(r, ms));
  fireEvent.pointerUp(el, { pointerId: 1, button: 0 });
}

async function mountAccount(opts: { scenario?: string; webauthn?: WebauthnClient } = {}) {
  const sc = scenario(opts.scenario ?? "v110-34a");
  const backend = backendFor(sc, Date.now);
  const api = createApiClient({ fetch: backend.fetch, navigate: () => {}, currentLocation: () => ({ pathname: "/", search: "" }) });
  const ts = createTimesheetApi(api);
  const me = await ts.me();
  const env: AppEnv = {
    ts,
    clock: createClockApi(api),
    admin: createAdminApi(api),
    serverClock: new ServerClock(),
    now: Date.now,
    me,
    tz: me.ledgerTimezone,
    navigate: () => {},
    setLedgerTimezone: () => {},
    signedOut: () => {},
    copyText: async () => {},
    origin: "https://example.test",
    setPreferences: (p) => {
      env.me.preferences = p;
    },
    setUser: (u) => {
      env.me.user = u;
    },
    webauthn: opts.webauthn,
  };
  render(() => EnvProvider({ env, children: () => AccountPage() }));
  await screen.findByTestId("mfa-manage");
  return { env, backend };
}

test("AccountPage 2FA management: admin sees enrolled status, remaining recovery codes, rebind/disable TOTP, passkey add/delete, and regenerate codes", async () => {
  const fakeWa: WebauthnClient = {
    supported: () => true,
    create: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
    get: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
  };
  await mountAccount({ scenario: "v110-34a", webauthn: fakeWa });

  assert.ok(screen.getByText("已开启两步验证"));
  assert.ok(screen.getAllByText(/剩余 10 个恢复码/).length >= 1);

  // Add passkey
  fireEvent.click(screen.getByRole("button", { name: "添加通行密钥" }));
  fireEvent.input(screen.getByPlaceholderText("设备名称（选填）"), { target: { value: "Pixel 9" } });
  const addButtons = screen.getAllByRole("button", { name: "添加通行密钥" });
  fireEvent.click(addButtons[addButtons.length - 1]);
  await screen.findByText("Pixel 9");

  // Rebind TOTP
  fireEvent.click(screen.getByRole("button", { name: "重新绑定" }));
  await screen.findByText("JBSWY3DPEHPK3PXP");
  fireEvent.input(screen.getByPlaceholderText("000000"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "验证并绑定" }));
  await screen.findByText("已重新绑定验证器应用。");

  // Regenerate recovery codes
  fireEvent.click(screen.getByRole("button", { name: "重新生成恢复码" }));
  fireEvent.input(screen.getByLabelText("当前密码"), { target: { value: "valid-pass-123" } });
  fireEvent.input(screen.getByPlaceholderText("000000"), { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "生成新恢复码" }));
  await screen.findByTestId("mfa-fresh-codes");
  assert.ok(screen.getByText("NEW1-1111"));
  const doneBtn = screen.getByRole("button", { name: "完成" }) as HTMLButtonElement;
  assert.equal(doneBtn.disabled, true);
  fireEvent.click(screen.getByLabelText("我已保存这些恢复码"));
  assert.equal(doneBtn.disabled, false);
  fireEvent.click(doneBtn);
  await waitFor(() => assert.equal(screen.queryByTestId("mfa-fresh-codes"), null));

  // Delete passkey via 1.2s HoldButton
  await screen.findByText("已重新生成恢复码。");
  const delBtn = screen.getByRole("button", { name: "长按删除" });
  await holdFor(delBtn, 1300);
  await waitFor(() => assert.equal(screen.queryByText("Pixel 9"), null));
});

test("AccountPage 2FA management: WebView without PublicKeyCredential disables Add passkey and shows hint", async () => {
  const unsupportedWa: WebauthnClient = {
    supported: () => false,
    create: async () => {
      throw new Error("unsupported");
    },
    get: async () => {
      throw new Error("unsupported");
    },
  };
  await mountAccount({ scenario: "v110-34a", webauthn: unsupportedWa });

  const addBtn = screen.getByRole("button", { name: "添加通行密钥" }) as HTMLButtonElement;
  assert.equal(addBtn.disabled, true);
  assert.ok(screen.getByText("当前客户端不支持通行密钥，请在浏览器中添加"));
});

test("AccountPage 2FA management: employee without MFA can enroll TOTP and receive initial recovery codes", async () => {
  const fakeWa: WebauthnClient = {
    supported: () => true,
    create: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
    get: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
  };
  await mountAccount({ scenario: "v110-35a", webauthn: fakeWa });

  assert.ok(screen.getByText("未开启两步验证"));
  fireEvent.click(screen.getByRole("button", { name: "开启两步验证" }));
  fireEvent.click(screen.getByRole("button", { name: "绑定验证器" }));
  await screen.findByText("JBSWY3DPEHPK3PXP");
  fireEvent.input(screen.getByPlaceholderText("000000"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "验证并绑定" }));
  await screen.findByTestId("mfa-fresh-codes");
  assert.ok(screen.getByText("AAAA-1111"));
});

test("AccountPage 2FA management: accepts server-rs legacy credentials/otpauthUrl keys without breaking list or buttons", async () => {
  const fakeWa: WebauthnClient = {
    supported: () => true,
    create: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
    get: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
  };
  const { env } = await mountAccount({ scenario: "v110-34a", webauthn: fakeWa });
  // Simulate legacy server-rs payloads (credentials instead of items; otpauthUrl instead of otpauthUri)
  env.ts.listPasskeys = (async () => ({
    credentials: [{ id: "pk-legacy", name: "Edge Mobile", createdAt: "2026-12-25T00:00:00Z", lastUsedAt: null }],
  })) as unknown as typeof env.ts.listPasskeys;
  env.ts.totpEnroll = (async () => ({
    secret: "JBSWY3DPEHPK3PXP",
    otpauthUrl: "otpauth://totp/Log:admin?secret=JBSWY3DPEHPK3PXP",
  })) as unknown as typeof env.ts.totpEnroll;

  // Remount against the patched env to exercise initial loadPasskeys + totpEnroll
  cleanup();
  render(() => EnvProvider({ env, children: () => AccountPage() }));
  await screen.findByText("Edge Mobile");
  const regenBtn = screen.getByRole("button", { name: "重新生成恢复码" }) as HTMLButtonElement;
  assert.equal(regenBtn.disabled, false);

  fireEvent.click(screen.getByRole("button", { name: "重新绑定" }));
  await screen.findByText("JBSWY3DPEHPK3PXP");
  assert.equal(screen.queryByText("操作失败，请稍后重试。"), null);
});

test("AccountPage 2FA management: InvalidStateError shows already-registered hint instead of generic failure", async () => {
  const fakeWa: WebauthnClient = {
    supported: () => true,
    create: async () => {
      const err = new Error("authenticator already registered");
      err.name = "InvalidStateError";
      throw err;
    },
    get: async () => ({ id: "cred-1", rawId: "cred-1", type: "public-key", response: {} }),
  };
  await mountAccount({ scenario: "v110-34a", webauthn: fakeWa });

  fireEvent.click(screen.getByRole("button", { name: "添加通行密钥" }));
  const addButtons = screen.getAllByRole("button", { name: "添加通行密钥" });
  fireEvent.click(addButtons[addButtons.length - 1]);
  await screen.findByText("当前设备已添加过通行密钥，请换一台设备或在列表中查看。");
  assert.equal(screen.queryByText("添加通行密钥失败，请重试。"), null);
});
