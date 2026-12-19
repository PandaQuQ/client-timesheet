import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderApp } from "./test-support";
import { formatTimeout, parseDuration, splitDuration, timeoutLabel } from "./AccountPage";
import { LOCAL_LOCALE_KEY, mapLanguageTag, browserLocale, setActiveLocale } from "../locale";
import { LoginPage } from "../auth/LoginPage";
import { makeEnv } from "../auth/test-support";
import { render } from "@testing-library/react";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setActiveLocale("zh-CN");
});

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

const accountLink = () => document.querySelector("header.top .who a.nm") as HTMLAnchorElement | null;

test("v111 top bar: the display name is a link to #/account for employees and admins, marked current on the account page", async () => {
  for (const id of ["v110-35a", "v110-34a"]) {
    const t = renderApp(id);
    await waitFor(() => assert.ok(accountLink()));
    const a = accountLink()!;
    assert.equal(a.getAttribute("href"), "#/account");
    assert.equal(a.getAttribute("aria-current"), null);
    assert.equal(document.querySelector("header.top .who span.nm"), null);
    t.go("#/account");
    await screen.findByRole("heading", { name: "个人账号" });
    assert.equal(accountLink()!.getAttribute("aria-current"), "page");
    assert.ok(accountLink()!.classList.contains("on"));
    cleanup();
  }
});

test("v111 route: #/account is not admin-only; an employee sees their own name, role and login email", async () => {
  renderApp("v111-37a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  const meta = document.querySelector(".acct-meta")!;
  assert.deepEqual([...meta.querySelectorAll("span")].map((s) => s.textContent), ["成员 B", "员工", "登录邮箱 member.b@example.test"]);
  assert.equal(document.body.textContent!.includes("·"), false);
});

test("v111-37a: five native-name language chips, 自动 selected by default, auto note names the browser language", async () => {
  renderApp("v111-37a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  const group = screen.getByRole("radiogroup", { name: "界面语言" });
  const chips = within(group).getAllByRole("radio");
  assert.deepEqual(chips.map((c) => c.textContent), ["自动", "简体中文", "繁體中文", "English", "हिन्दी"]);
  assert.equal(chips[0].getAttribute("aria-checked"), "true");
  assert.equal(chips[2].getAttribute("lang"), "zh-HK");
  assert.equal(chips[4].getAttribute("lang"), "hi");
  assert.ok(screen.getByText(/^跟随浏览器语言（当前：.+），保存后在所有设备生效。$/));
  // employee default timeout
  assert.equal(screen.getByTestId("timeout-value").textContent, "7 天（默认）");
  assert.ok(screen.getByText("无操作超过该时长后需重新登录。新登录立即生效；已登录会话在下次操作时按新时长校验。"));
});

test("v111-37a: admin default timeout reads 12 小时（默认）", async () => {
  renderApp("v110-34a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  assert.equal(screen.getByTestId("timeout-value").textContent, "12 小时（默认）");
  assert.ok(screen.getByText("管理员"));
});

test("v111-37a: choosing a language sends PATCH /api/me/preferences {locale}, updates the chip and shows 已切换界面语言。", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  renderApp("v111-37a", { hash: "#/account", setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "个人账号" });
  fireEvent.click(screen.getByRole("radio", { name: "繁體中文" }));
  await screen.findByText("已切換介面語言。");
  const patch = calls.find((c) => c.method === "PATCH" && c.url.includes("/api/me/preferences"));
  assert.ok(patch);
  assert.deepEqual(patch.body, { locale: "zh-HK" });
  assert.equal(screen.getByRole("radio", { name: "繁體中文" }).getAttribute("aria-checked"), "true");
  assert.equal(screen.getByRole("radio", { name: "自動" }).getAttribute("aria-checked"), "false");
  assert.ok(screen.getByText("儲存後在所有裝置生效。"));
  assert.equal(document.documentElement.lang, "zh-HK");
});

test("v111-37a: a failed language save keeps the previous choice and shows the generic error, never the backend message", async () => {
  renderApp("v111-37a", {
    hash: "#/account",
    setup: (b) => b.failNext("PATCH /api/me/preferences", { status: 500, code: "internal_error" }),
  });
  await screen.findByRole("heading", { name: "个人账号" });
  fireEvent.click(screen.getByRole("radio", { name: "English" }));
  await screen.findByText("出了点问题，请稍后再试。");
  assert.equal(screen.getByRole("radio", { name: "自动" }).getAttribute("aria-checked"), "true");
  assert.equal(screen.queryByText("已切换界面语言。"), null);
  assert.doesNotMatch(document.body.textContent!, /mock internal_error|req-mock/);
});

async function openTimeoutSheet() {
  fireEvent.click(within(screen.getByTestId("timeout-value").closest(".setrow") as HTMLElement).getByRole("button", { name: "修改" }));
  const dialog = await screen.findByRole("dialog", { name: "修改登录状态超时" });
  return dialog;
}

test("v111-37b: timeout sheet has the five presets and custom field with 小时/天; presets fill the custom field", async () => {
  renderApp("v111-37a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  const dialog = await openTimeoutSheet();
  const presets = within(within(dialog).getByRole("group", { name: "常用时长" })).getAllByRole("button");
  assert.deepEqual(presets.map((b) => b.textContent), ["4 小时", "12 小时", "24 小时", "7 天", "30 天"]);
  // default 7 days -> preset 7 天 pressed, custom shows 7 天
  assert.equal(presets[3].getAttribute("aria-pressed"), "true");
  const input = within(dialog).getByLabelText("自定义") as HTMLInputElement;
  assert.equal(input.value, "7");
  assert.equal(within(dialog).getByRole("radio", { name: "天" }).getAttribute("aria-checked"), "true");
  // unchanged value: 保存设置 disabled
  assert.equal((within(dialog).getByRole("button", { name: "保存设置" }) as HTMLButtonElement).disabled, true);
  fireEvent.click(presets[1]);
  assert.equal(input.value, "12");
  assert.equal(within(dialog).getByRole("radio", { name: "小时" }).getAttribute("aria-checked"), "true");
  assert.equal(presets[1].getAttribute("aria-pressed"), "true");
  assert.equal((within(dialog).getByRole("button", { name: "保存设置" }) as HTMLButtonElement).disabled, false);
  // manual edit clears the preset
  fireEvent.change(input, { target: { value: "6" } });
  assert.equal(presets[1].getAttribute("aria-pressed"), "false");
  assert.ok(within(dialog).getByText("可填 1 小时至 30 天的整数。"));
  assert.equal(within(dialog).queryByRole("button", { name: "确定" }), null);
});

test("v111-37b: out-of-range, decimal, empty and non-numeric input shows the exact error and disables 保存设置", async () => {
  renderApp("v111-37a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  const dialog = await openTimeoutSheet();
  const input = within(dialog).getByLabelText("自定义") as HTMLInputElement;
  const save = within(dialog).getByRole("button", { name: "保存设置" }) as HTMLButtonElement;
  for (const bad of ["0", "721", "1.5", "", "abc", "-3"]) {
    fireEvent.change(input, { target: { value: bad } });
    assert.ok(within(dialog).getByText("请填写 1 小时至 30 天内的整数时长。"), bad);
    assert.equal(input.getAttribute("aria-invalid"), "true", bad);
    assert.equal(save.disabled, true, bad);
  }
  fireEvent.click(within(dialog).getByRole("radio", { name: "小时" }));
  fireEvent.change(input, { target: { value: "720" } });
  assert.equal(within(dialog).queryByText("请填写 1 小时至 30 天内的整数时长。"), null);
  assert.equal(save.disabled, false);
  fireEvent.click(within(dialog).getByRole("radio", { name: "天" }));
  fireEvent.change(input, { target: { value: "31" } });
  assert.ok(within(dialog).getByText("请填写 1 小时至 30 天内的整数时长。"));
  assert.equal(save.disabled, true);
  fireEvent.change(input, { target: { value: "30" } });
  assert.equal(save.disabled, false);
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
});

test("v111-37c: saving custom 6 小时 sends {sessionTimeoutHours: 6}, closes the sheet, updates the row and shows 已更新登录状态超时时长。", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  renderApp("v111-37a", { hash: "#/account", setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "个人账号" });
  const dialog = await openTimeoutSheet();
  const input = within(dialog).getByLabelText("自定义") as HTMLInputElement;
  fireEvent.click(within(dialog).getByRole("radio", { name: "小时" }));
  fireEvent.change(input, { target: { value: "6" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "保存设置" }));
  await screen.findByText("已更新登录状态超时时长。");
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  const patch = calls.find((c) => c.method === "PATCH" && c.url.includes("/api/me/preferences"));
  assert.deepEqual(patch?.body, { sessionTimeoutHours: 6 });
  assert.equal(screen.getByTestId("timeout-value").textContent, "6 小时");
});

test("v111-37b: custom days are converted to hours (3 天 -> 72)", async () => {
  let calls: ReturnType<typeof spyFetch> = [];
  renderApp("v111-37a", { hash: "#/account", setup: (b) => { calls = spyFetch(b); } });
  await screen.findByRole("heading", { name: "个人账号" });
  const dialog = await openTimeoutSheet();
  fireEvent.click(within(dialog).getByRole("radio", { name: "天" }));
  fireEvent.change(within(dialog).getByLabelText("自定义"), { target: { value: "3" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "保存设置" }));
  await screen.findByText("已更新登录状态超时时长。");
  assert.deepEqual(calls.find((c) => c.method === "PATCH")?.body, { sessionTimeoutHours: 72 });
  assert.equal(screen.getByTestId("timeout-value").textContent, "3 天");
});

test("v111-37b: a failed save keeps the sheet open and shows the generic error only", async () => {
  renderApp("v111-37a", {
    hash: "#/account",
    setup: (b) => b.failNext("PATCH /api/me/preferences", { status: 500, code: "internal_error" }),
  });
  await screen.findByRole("heading", { name: "个人账号" });
  const dialog = await openTimeoutSheet();
  fireEvent.click(within(dialog).getByRole("button", { name: "30 天" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "保存设置" }));
  await within(dialog).findByText("出了点问题，请稍后再试。");
  assert.ok(screen.getByRole("dialog", { name: "修改登录状态超时" }));
  assert.equal(screen.getByTestId("timeout-value").textContent, "7 天（默认）");
  assert.doesNotMatch(document.body.textContent!, /mock internal_error|req-mock/);
});

test("v111 account: 返回 goes back to the page opened before #/account", async () => {
  const t = renderApp("v111-37a", { hash: "#/records" });
  await waitFor(() => assert.ok(accountLink()));
  t.go("#/account");
  await screen.findByRole("heading", { name: "个人账号" });
  assert.equal((document.querySelector("a.back") as HTMLAnchorElement).getAttribute("href"), "#/records");
});

test("v111 duration helpers: formatting, parsing and splitting", () => {
  assert.equal(formatTimeout(6), "6 小时");
  assert.equal(formatTimeout(24), "1 天");
  assert.equal(formatTimeout(36), "36 小时");
  assert.equal(formatTimeout(720), "30 天");
  assert.equal(timeoutLabel(null, "employee"), "7 天（默认）");
  assert.equal(timeoutLabel(null, "admin"), "12 小时（默认）");
  assert.equal(parseDuration("1", "hours"), 1);
  assert.equal(parseDuration("30", "days"), 720);
  assert.equal(parseDuration("31", "days"), null);
  assert.equal(parseDuration("0", "days"), null);
  assert.deepEqual(splitDuration(168), { text: "7", unit: "days" });
  assert.deepEqual(splitDuration(36), { text: "36", unit: "hours" });
});

test("v111 locale mapping: zh-HK/zh-MO/zh-TW/zh-Hant -> zh-HK, other zh -> zh-CN, en -> en-GB, hi -> hi, else fallback", () => {
  for (const t of ["zh-HK", "zh-MO", "zh-TW", "zh-Hant", "zh-Hant-TW", "zh-hant-hk"]) assert.equal(mapLanguageTag(t), "zh-HK", t);
  for (const t of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-CN"]) assert.equal(mapLanguageTag(t), "zh-CN", t);
  assert.equal(mapLanguageTag("en-US"), "en-GB");
  assert.equal(mapLanguageTag("hi-IN"), "hi");
  assert.equal(mapLanguageTag("fr-FR"), null);
  assert.equal(browserLocale(["fr-FR", "zh-TW", "en"]), "zh-HK");
  assert.equal(browserLocale(["de"]), "zh-CN");
});

test("v111-37d: /login header switcher lists 自动 + 4 native names, saves to localStorage and marks the choice", async () => {
  const t = makeEnv({});
  render(<LoginPage env={t.env} />);
  const btn = await screen.findByRole("button", { name: /^界面语言：/ });
  assert.equal(btn.getAttribute("aria-expanded"), "false");
  assert.equal(screen.queryByRole("menu"), null);
  fireEvent.click(btn);
  const menu = screen.getByRole("menu", { name: "界面语言" });
  const items = within(menu).getAllByRole("menuitemradio");
  assert.deepEqual(items.map((i) => i.querySelector("span")!.textContent), ["自动", "简体中文", "繁體中文", "English", "हिन्दी"]);
  assert.equal(items[0].getAttribute("aria-checked"), "true");
  assert.match(items[0].querySelector("small")!.textContent!, /^跟随浏览器（当前：.+）$/);
  fireEvent.click(items[4]);
  await waitFor(() => assert.equal(window.localStorage.getItem(LOCAL_LOCALE_KEY), "hi"));
  assert.equal(screen.queryByRole("menu"), null);
  assert.equal(document.documentElement.lang, "hi");
  fireEvent.click(screen.getByRole("button", { name: /^भाषा: / }));
  assert.equal(within(screen.getByRole("menu")).getAllByRole("menuitemradio")[4].getAttribute("aria-checked"), "true");
  // Escape closes
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => assert.equal(screen.queryByRole("menu"), null));
});

test("v111-37d: a stored signed-out choice is restored on the next visit; 自动 clears it", async () => {
  window.localStorage.setItem(LOCAL_LOCALE_KEY, "zh-HK");
  const t = makeEnv({});
  render(<LoginPage env={t.env} />);
  const btn = await screen.findByRole("button", { name: "介面語言：繁體中文" });
  await waitFor(() => assert.equal(document.documentElement.lang, "zh-HK"));
  fireEvent.click(btn);
  fireEvent.click(within(screen.getByRole("menu")).getAllByRole("menuitemradio")[0]);
  await waitFor(() => assert.equal(window.localStorage.getItem(LOCAL_LOCALE_KEY), null));
});
