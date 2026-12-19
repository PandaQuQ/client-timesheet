import "../test-dom";
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { errorReply, type Reply } from "../api/test-support";
import { loadSignup } from "./handoff";
import { RedeemPage } from "./RedeemPage";
import { makeEnv, ok } from "./test-support";

afterEach(() => {
  cleanup();
  mock.timers.reset();
});

const CODE = "k7qm4-tdx9r-2p8we-a3nz6-h5bvc-j0gy1";
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("01a: empty page shows step 1 of 3 and a grey button", () => {
  const t = makeEnv();
  render(() => RedeemPage({ env: t.env }));
  assert.ok(screen.getByText("第 1 步，共 3 步"));
  assert.ok(screen.getByRole("heading", { name: "输入码" }));
  assert.equal(btn("下一步").disabled, true);
  assert.equal(screen.getByText("去登录").getAttribute("href"), "/login");
});

test("01b: a code from the invite link (#code=) is filled in, announced, and removed from the address bar", async () => {
  const t = makeEnv({ location: { pathname: "/redeem", search: "", hash: "#code=" + CODE } });
  render(() => RedeemPage({ env: t.env }));
  assert.equal((screen.getByLabelText("码") as HTMLInputElement).value, CODE);
  assert.equal(screen.getByRole("status").textContent, "已从邀请链接带入注册码");
  assert.deepEqual(t.replaced, ["/redeem"]);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
});

test("an invite code in ?code= works too and other query params survive", () => {
  const t = makeEnv({ location: { pathname: "/redeem", search: "?code=" + CODE + "&x=1" } });
  render(() => RedeemPage({ env: t.env }));
  assert.equal((screen.getByLabelText("码") as HTMLInputElement).value, CODE);
  assert.deepEqual(t.replaced, ["/redeem?x=1"]);
});

test("a malformed invite code is ignored", () => {
  const t = makeEnv({ location: { pathname: "/redeem", search: "", hash: "#code=" + encodeURIComponent("<script>alert(1)</script>") } });
  render(() => RedeemPage({ env: t.env }));
  assert.equal((screen.getByLabelText("码") as HTMLInputElement).value, "");
  assert.equal(screen.queryByRole("status"), null);
});

test("signup code: check sends code + token, hands the code to /register through sessionStorage, not the URL", async () => {
  const t = makeEnv({ replies: [ok({ kind: "signup", presetRole: "admin", presetDisplayName: "成员 A" })] });
  render(() => RedeemPage({ env: t.env }));
  type("码", "  " + CODE + " ");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/register"]));
  assert.equal(t.net.calls[0].url, "/api/auth/register/check");
  assert.deepEqual(JSON.parse(t.net.calls[0].body!), { code: CODE, turnstileToken: "tok-1" });
  assert.deepEqual(loadSignup(t.env.storage), { code: CODE, presetRole: "admin", presetDisplayName: "成员 A" });
});

test("01c: any invalid code gets the one SPEC message under the code field", async () => {
  const t = makeEnv({ replies: [errorReply(400, "invalid_code")] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个码无效或已失效。请检查后重试，或联系管理员重新发一个。");
  assert.equal((screen.getByLabelText("码") as HTMLInputElement).value, CODE, "the code stays filled");
  assert.deepEqual(t.navigations, []);
  assert.equal(loadSignup(t.env.storage), null);
});

test("01d: 429 shows N minutes and a live countdown inside the code field, button disabled until zero", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const t = makeEnv({ replies: [errorReply(429, "too_many_attempts", { retryAfterSeconds: 582 })] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText(/请 10 分钟后再试。/);
  assert.ok(screen.getByText("还剩 9:42"));
  assert.equal(btn("下一步").disabled, true);
  t.clockRef.ms += 583_000;
  await act(async () => mock.timers.tick(250));
  assert.equal(screen.queryByText(/还剩/), null);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
});

test("04g: a password_reset code opens the new password fields in place; reset then goes to /login?reset=done", async () => {
  const t = makeEnv({ replies: [ok({ kind: "password_reset" }), { status: 204 }] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText("这是密码重置码，设一个新密码。");
  assert.deepEqual(t.navigations, []);
  assert.equal(screen.queryByText(/第 1 步/), null, "04g has no stepper");
  assert.equal(btn("重设密码").disabled, true);
  type("新密码", "a-long-new-password");
  type("再输一次新密码", "a-long-new-password");
  await waitFor(() => assert.equal(btn("重设密码").disabled, false), { timeout: 2000 });
  fireEvent.click(btn("重设密码"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/login?reset=done"]));
  assert.equal(t.net.calls[1].url, "/api/auth/password/reset");
  assert.deepEqual(JSON.parse(t.net.calls[1].body!), { code: CODE, newPassword: "a-long-new-password", turnstileToken: "tok-2" });
});

async function openReset(replies: Reply[]) {
  const t = makeEnv({ replies: [ok({ kind: "password_reset" }), ...replies] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText("这是密码重置码，设一个新密码。");
  return t;
}

test("reset: short password and mismatching passwords are caught before any request", async () => {
  const t = await openReset([]);
  type("新密码", "short");
  type("再输一次新密码", "different");
  await waitFor(() => assert.equal(btn("重设密码").disabled, false));
  fireEvent.click(btn("重设密码"));
  await screen.findByText("这个密码太常见或太短，换一个，至少 12 个字符。");
  assert.ok(screen.getByText("两次输入的密码不一致。"));
  assert.equal(t.net.calls.length, 1, "only the code check was sent");
});

test("reset: server weak_password shows the SPEC copy under the password", async () => {
  await openReset([errorReply(422, "weak_password")]);
  type("新密码", "password1234");
  type("再输一次新密码", "password1234");
  await waitFor(() => assert.equal(btn("重设密码").disabled, false));
  fireEvent.click(btn("重设密码"));
  await screen.findByText("这个密码太常见或太短，换一个，至少 12 个字符。");
});

test("04h: an invalid code at reset time shows the same one message in a red notice", async () => {
  const t = await openReset([errorReply(400, "invalid_code")]);
  type("新密码", "a-long-new-password");
  type("再输一次新密码", "a-long-new-password");
  await waitFor(() => assert.equal(btn("重设密码").disabled, false));
  fireEvent.click(btn("重设密码"));
  const alert = await screen.findByRole("alert");
  assert.equal(alert.textContent, "这个码无效或已失效。请检查后重试，或联系管理员重新发一个。");
  assert.deepEqual(t.navigations, []);
});

test("reset 429: red notice with minutes and countdown, button locked", async () => {
  await openReset([errorReply(429, "too_many_attempts", { retryAfterSeconds: 300 })]);
  type("新密码", "a-long-new-password");
  type("再输一次新密码", "a-long-new-password");
  await waitFor(() => assert.equal(btn("重设密码").disabled, false));
  fireEvent.click(btn("重设密码"));
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent!, /请 5 分钟后再试。还剩 5:00$/);
  assert.equal(btn("重设密码").disabled, true);
});

test("turnstile_failed and network failures are shown, the code stays", async () => {
  const t = makeEnv({ replies: [errorReply(400, "turnstile_failed"), new Error("offline")] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  assert.equal((await screen.findByRole("alert")).textContent, "人机验证没通过，请刷新页面再试。");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await waitFor(() => assert.equal(screen.getByRole("alert").textContent, "出了点问题，请稍后再试。"));
  assert.equal((screen.getByLabelText("码") as HTMLInputElement).value, CODE);
});

test("redeem turnstile_failed: SPEC copy, widget reset, the retry carries a fresh token", async () => {
  const t = makeEnv({ replies: [errorReply(400, "turnstile_failed"), errorReply(400, "invalid_code")] });
  render(() => RedeemPage({ env: t.env }));
  type("码", CODE);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  assert.equal((await screen.findByRole("alert")).textContent, "人机验证没通过，请刷新页面再试。");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await waitFor(() => assert.equal(t.net.calls.length, 2));
  assert.equal(JSON.parse(t.net.calls[0].body!).turnstileToken, "tok-1");
  assert.equal(JSON.parse(t.net.calls[1].body!).turnstileToken, "tok-2");
});
