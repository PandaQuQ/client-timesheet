import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { errorReply, type Reply } from "../api/test-support";
import { loadSignup, saveSignup } from "./handoff";
import { RegisterPage, londonClockFace } from "./RegisterPage";
import { fakeWebauthn, makeEnv, ok } from "./test-support";

afterEach(cleanup);

const CODE = "k7qm4-tdx9r-2p8we-a3nz6-h5bvc-j0gy1";
const CODES = ["A7K2-9QXM", "T4WD-8HNB", "Q2ZR-5CVP", "M9XJ-3LFE", "B6YG-7DKS", "H3PN-2WTA", "E8CU-4RQZ", "K5VF-6MJX", "D1SB-9GNY", "R7LH-3TXC"];
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const user = { id: "u1", email: "member.e@example.test", displayName: "成员 E", role: "employee", timezone: "Europe/London" };

function withHandoff(t: ReturnType<typeof makeEnv>, role: "admin" | "employee" = "employee", name = "") {
  saveSignup(t.env.storage, { code: CODE, presetRole: role, presetDisplayName: name });
}

async function fillAccount(over: Partial<Record<"邮箱" | "显示名" | "密码" | "再输一次密码", string>> = {}) {
  type("邮箱", over["邮箱"] ?? "member.e@example.test");
  type("显示名", over["显示名"] ?? "成员 E");
  type("密码", over["密码"] ?? "a-long-password-1");
  type("再输一次密码", over["再输一次密码"] ?? "a-long-password-1");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
}

test("without a handed-over code the page sends the visitor back to /redeem", () => {
  const t = makeEnv();
  const { container } = render(() => RegisterPage({ env: t.env }));
  assert.deepEqual(t.navigations, ["/redeem"]);
  assert.equal(container.textContent, "");
});

test("02a/02c: ledes differ by role, display name is prefilled from the code", () => {
  const e = makeEnv();
  withHandoff(e, "employee", "成员 E");
  render(() => RegisterPage({ env: e.env }));
  assert.ok(screen.getByText("第 2 步，共 3 步"));
  assert.ok(screen.getByText("用注册码加入：身份是 员工。用邮箱登录；邮箱不会给别人看。"));
  assert.equal((screen.getByLabelText("显示名") as HTMLInputElement).value, "成员 E");
  assert.equal(screen.getByLabelText("时区").querySelector(".tzsel-iana")!.textContent, "Europe/London");
  assert.equal(btn("下一步").disabled, true);
  cleanup();
  const a = makeEnv();
  withHandoff(a, "admin");
  render(() => RegisterPage({ env: a.env }));
  assert.ok(screen.getByText("用注册码加入：身份是 管理员。管理员注册后，要先开两步验证才能进入。"));
});

test("02b: weak and mismatching passwords are caught locally with the SPEC copy, nothing is sent", async () => {
  const t = makeEnv();
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount({ 密码: "short", 再输一次密码: "shorter" });
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个密码太常见或太短，换一个，至少 12 个字符。");
  assert.ok(screen.getByText("两次输入的密码不一致。"));
  assert.equal(t.net.calls.length, 0);
});

test("02b: email_taken and weak_password from the server land under their fields", async () => {
  const t = makeEnv({ replies: [errorReply(409, "email_taken"), errorReply(422, "weak_password")] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个邮箱已经注册过了。");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个密码太常见或太短，换一个，至少 12 个字符。");
  assert.equal(t.net.calls[1].url, "/api/auth/register");
  assert.equal(JSON.parse(t.net.calls[1].body!).turnstileToken, "tok-2");
});

test("02e: display_name_taken keeps the code (shown at the top), marks the name field, and the code stays usable", async () => {
  const t = makeEnv({ replies: [errorReply(409, "display_name_taken"), ok({ user, session: { state: "active" }, csrfToken: "c" })] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount({ 显示名: "成员 B" });
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个名字已经有人用了，换一个吧");
  assert.ok(screen.getByText("你的码仍然有效，已经帮你留着"));
  assert.ok(screen.getByText(CODE));
  assert.equal((screen.getByLabelText("邮箱") as HTMLInputElement).value, "member.e@example.test", "other fields keep their values");
  assert.equal(loadSignup(t.env.storage)?.code, CODE, "the handoff is not cleared by a rolled-back redemption");
  type("显示名", "成员 E");
  assert.equal(screen.queryByText("这个名字已经有人用了，换一个吧"), null);
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.deepEqual(JSON.parse(t.net.calls[1].body!).code, CODE);
});

test("register body carries code, trimmed email and name, timezone and the Turnstile token; the handoff is cleared on success", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c9" })] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount({ 邮箱: " member.e@example.test ", 显示名: " 成员 E " });
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.deepEqual(JSON.parse(t.net.calls[0].body!), {
    code: CODE,
    email: "member.e@example.test",
    displayName: "成员 E",
    password: "a-long-password-1",
    timezone: "Europe/London",
    turnstileToken: "tok-1",
  });
  assert.equal(loadSignup(t.env.storage), null);
  assert.equal(t.net.api.getCsrfToken(), "c9");
});

test("invalid_code at register: one message, the stale code is dropped, link back to /redeem", async () => {
  const t = makeEnv({ replies: [errorReply(400, "invalid_code")] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent!, /^这个码无效或已失效。请检查后重试，或联系管理员重新发一个。/);
  assert.equal(alert.querySelector("a")!.getAttribute("href"), "/redeem");
  assert.equal(loadSignup(t.env.storage), null);
  assert.equal(btn("下一步").disabled, true);
});

test("register 429 locks the button with the minutes and countdown", async () => {
  const t = makeEnv({ replies: [errorReply(429, "too_many_attempts", { retryAfterSeconds: 600 })] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent!, /请 10 分钟后再试。还剩 10:00$/);
  assert.equal(btn("下一步").disabled, true);
});

// ---- step 3, employee

test("03a employee: first-clock step in London time; clock in posts with an Idempotency-Key and goes to /", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" }), ok({ entry: { id: "e1" } })] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.ok(screen.getByText("第 3 步，共 3 步"));
  assert.ok(screen.getByText("伦敦时间，12 月 13 日 周日"));
  assert.ok(screen.getByText("09:12"));
  fireEvent.click(btn("上班打卡"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.equal(t.net.calls[1].url, "/api/clock/in");
  assert.equal(t.net.calls[1].headers["Idempotency-Key"], "k-1");
});

test("03a: 'later in settings' hides the optional passkey block; no passkey block without browser support", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" })] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByText("加一道保护（可选）");
  fireEvent.click(screen.getByText("稍后在设置里开"));
  assert.equal(screen.queryByText("加一道保护（可选）"), null);
  cleanup();
  const u = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" })], webauthn: fakeWebauthn({ supported: () => false }) });
  withHandoff(u);
  render(() => RegisterPage({ env: u.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.equal(screen.queryByText("加一道保护（可选）"), null);
});

test("03a + 03d: employee adds a passkey as the first second step, sees the recovery codes once, then is back on the clock", async () => {
  const t = makeEnv({
    replies: [
      ok({ user, session: { state: "active" }, csrfToken: "c" }),
      ok({ challenge: "abc", user: { id: "dQ" } }),
      ok({ id: "cred-row-1", createdAt: "2026-12-13T09:12:00Z", recoveryCodes: CODES }),
    ],
  });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByText("加一道保护（可选）");
  fireEvent.click(btn("添加通行密钥"));
  await screen.findByRole("heading", { name: "保存恢复码" });
  assert.deepEqual(t.net.calls.map((c) => c.url).slice(1), ["/api/auth/webauthn/register/options", "/api/auth/webauthn/register/verify"]);
  for (const c of CODES) assert.ok(screen.getByText(c));
  fireEvent.click(btn("我已保存"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  for (const c of CODES) assert.equal(screen.queryByText(c), null, "codes are gone once saved");
  assert.ok(screen.getByText("已添加通行密钥。"));
});

test("03a: a passkey that was not the first second step returns null recovery codes: no codes page", async () => {
  const t = makeEnv({
    replies: [ok({ user, session: { state: "active" }, csrfToken: "c" }), ok({ challenge: "abc" }), ok({ id: "x", createdAt: "2026-12-13T09:12:00Z", recoveryCodes: null })],
  });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByText("加一道保护（可选）");
  fireEvent.click(btn("添加通行密钥"));
  await screen.findByText("已添加通行密钥。");
  assert.equal(screen.queryByRole("heading", { name: "保存恢复码" }), null);
});

// ---- step 3, admin

const adminUser = { ...user, role: "admin", displayName: "成员 A" };

async function toAdminEnroll(extra: Parameters<typeof makeEnv>[0] = {}, replies: Reply[] = []) {
  const t = makeEnv({ ...extra, replies: [ok({ user: adminUser, session: { state: "enroll_required" }, csrfToken: "c" }), ...replies, ...(extra.replies ?? [])] });
  withHandoff(t, "admin");
  render(() => RegisterPage({ env: t.env }));
  await fillAccount({ 显示名: "成员 A" });
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "保护管理员账号" });
  return t;
}

test("03b admin: step 3 offers passkey first and the authenticator second, with no way to skip", async () => {
  await toAdminEnroll();
  assert.ok(screen.getByText("第 3 步，共 3 步"));
  assert.ok(screen.getByText("保护账号"));
  assert.ok(screen.getByRole("button", { name: "添加通行密钥" }));
  assert.ok(screen.getByRole("button", { name: "改用验证器 App" }));
  assert.ok(screen.getByText(/这一步不能跳过。/));
  assert.equal(screen.queryByText("稍后在设置里开"), null);
  assert.equal(screen.queryByText(/跳过/, { selector: "button,a" }), null);
});

test("03d admin: passkey -> recovery codes shown once -> 我已保存 -> /", async () => {
  const t = await toAdminEnroll({}, [
    ok({ challenge: "abc", user: { id: "dQ" } }),
    ok({ id: "cred-row-1", createdAt: "2026-12-13T09:12:00Z", recoveryCodes: CODES }),
  ]);
  fireEvent.click(btn("添加通行密钥"));
  await screen.findByRole("heading", { name: "保存恢复码" });
  assert.ok(screen.getByText("只显示这一次"));
  assert.ok(screen.getByText("第 3 步，共 3 步"));
  assert.equal(document.querySelectorAll(".rcodes li").length, 10);

  fireEvent.click(btn("复制全部"));
  await screen.findByText("已复制");
  assert.deepEqual(t.copied, [CODES.join("\n")]);
  fireEvent.click(btn("下载 .txt"));
  assert.equal(t.downloads[0].name, "recovery-codes.txt");
  assert.ok(CODES.every((c) => t.downloads[0].text.includes(c)));

  assert.deepEqual(t.navigations, []);
  fireEvent.click(btn("我已保存"));
  assert.deepEqual(t.navigations, ["/"]);
  for (const c of CODES) assert.equal(screen.queryByText(c), null);
  // codes were never written anywhere persistent
  for (const store of [window.sessionStorage, window.localStorage]) {
    for (let i = 0; i < store.length; i++) assert.ok(!CODES.some((c) => (store.getItem(store.key(i)!) ?? "").includes(c)));
  }
  assert.ok(!t.net.calls.some((c) => CODES.some((x) => c.url.includes(x) || (c.body ?? "").includes(x))));
});

test("03c admin: TOTP shows a local QR, the grouped secret, confirms with 6 digits, then the recovery codes (03d)", async () => {
  const secret = "JBSWY3DPEHPK3PXP";
  const t = await toAdminEnroll({}, [
    ok({ secret, otpauthUri: "otpauth://totp/Timesheet:member.e%40example.test?secret=" + secret + "&issuer=Timesheet" }),
    ok({ confirmedAt: "2026-12-13T09:13:00Z", recoveryCodes: CODES }),
  ]);
  fireEvent.click(btn("改用验证器 App"));
  await screen.findByText("JBSW Y3DP EHPK 3PXP");
  assert.ok(screen.getByRole("img", { name: "验证器 App 二维码" }).querySelector("path")!.getAttribute("d")!.length > 100);
  assert.ok(screen.getByText("扫不了？手动输入密钥"));
  assert.equal(btn("验证并开启").disabled, true);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "418293" } });
  fireEvent.click(btn("验证并开启"));
  await screen.findByRole("heading", { name: "保存恢复码" });
  assert.equal(t.net.calls[1].url, "/api/auth/totp/enroll");
  assert.equal(t.net.calls[2].url, "/api/auth/totp/confirm");
  assert.deepEqual(JSON.parse(t.net.calls[2].body!), { code: "418293" });
  fireEvent.click(btn("我已保存"));
  assert.deepEqual(t.navigations, ["/"]);
});

test("03c: TOTP enrol is requested once, wrong code message, and 'use a passkey instead' goes back", async () => {
  const t = await toAdminEnroll({}, [
    ok({ secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP" }),
    errorReply(401, "invalid_mfa_code"),
  ]);
  fireEvent.click(btn("改用验证器 App"));
  await screen.findByText("JBSW Y3DP EHPK 3PXP");
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "111111" } });
  fireEvent.click(btn("验证并开启"));
  await screen.findByText("验证码不对。");
  assert.equal(t.net.calls.filter((c) => c.url === "/api/auth/totp/enroll").length, 1);
  assert.deepEqual(t.navigations, []);
  fireEvent.click(screen.getByText("改用通行密钥"));
  assert.ok(screen.getByRole("button", { name: "添加通行密钥" }));
});

test("03c: confirm without recovery codes (a second method) finishes straight away", async () => {
  const t = await toAdminEnroll({}, [
    ok({ secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP" }),
    ok({ confirmedAt: "2026-12-13T09:13:00Z", recoveryCodes: null }),
  ]);
  fireEvent.click(btn("改用验证器 App"));
  await screen.findByText("JBSW Y3DP EHPK 3PXP");
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "418293" } });
  fireEvent.click(btn("验证并开启"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.equal(screen.queryByRole("heading", { name: "保存恢复码" }), null);
});

test("03b: no passkey support -> the authenticator app is the primary option", async () => {
  await toAdminEnroll({ webauthn: fakeWebauthn({ supported: () => false }) });
  assert.equal(screen.queryByRole("button", { name: "添加通行密钥" }), null);
  assert.equal(btn("用验证器 App").className, "btn block");
});

test("passkey prompt dismissed while enrolling: no error", async () => {
  const { PasskeyCancelled } = await import("./webauthn");
  const t = await toAdminEnroll(
    {
      webauthn: fakeWebauthn({
        create: async () => {
          throw new PasskeyCancelled();
        },
      }),
    },
    [ok({ challenge: "abc" })],
  );
  fireEvent.click(btn("添加通行密钥"));
  await waitFor(() => assert.equal(t.net.calls.length, 2));
  await waitFor(() => assert.equal(btn("添加通行密钥").disabled, false));
  assert.equal(screen.queryByRole("alert"), null);
});

test("londonClockFace formats Europe/London wall time, also across the BST change", () => {
  assert.deepEqual(londonClockFace(Date.UTC(2026, 11, 13, 9, 12, 30)), { day: "伦敦时间，12 月 13 日 周日", time: "09:12" });
  assert.equal(londonClockFace(Date.UTC(2026, 6, 1, 23, 30)).time, "00:30", "BST is UTC+1");
  assert.equal(londonClockFace(Date.UTC(2026, 6, 1, 23, 30)).day, "伦敦时间，7 月 2 日 周四");
});

const internal = () => ({ status: 500, json: { error: { code: "internal_error", message: "服务器出错了，请稍后再试", requestId: "REQ-SECRET-123" } } });

test("register: internal_error and network failures show only the fallback line", async () => {
  for (const reply of [internal(), new Error("offline")]) {
    const t = makeEnv({ replies: [reply] });
    withHandoff(t);
    render(() => RegisterPage({ env: t.env }));
    await fillAccount();
    fireEvent.click(btn("下一步"));
    assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
    assert.ok(!document.body.textContent!.includes("服务器出错了"));
    assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
    assert.equal(loadSignup(t.env.storage)?.code, CODE, "the code is kept so the user can retry");
    cleanup();
  }
});

test("clock-in and passkey adds: server trouble uses the fallback line", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" }), internal(), ok({ challenge: "abc" }), internal()] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  fireEvent.click(btn("上班打卡"));
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
  fireEvent.click(btn("添加通行密钥"));
  await waitFor(() => assert.equal(screen.getAllByRole("alert").length, 2));
  assert.deepEqual(screen.getAllByRole("alert").map((a) => a.textContent), ["出了点问题，请稍后再试。", "出了点问题，请稍后再试。"]);
  assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
});

test("enrol: internal_error on TOTP confirm, passkey verify and enrol setup shows the fallback line only", async () => {
  const t = await toAdminEnroll({}, [
    internal(),
    ok({ secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP" }),
    internal(),
  ]);
  fireEvent.click(btn("添加通行密钥"));
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
  fireEvent.click(btn("改用验证器 App"));
  await screen.findByText("JBSW Y3DP EHPK 3PXP");
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
  fireEvent.click(btn("验证并开启"));
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
  assert.ok(!document.body.textContent!.includes("服务器出错了"));
  assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
  assert.deepEqual(t.navigations, []);
});

test("passkey enrol sends {response} and options {}; the rotated csrfToken from verify is stored", async () => {
  const t = await toAdminEnroll({}, [
    ok({ challenge: "abc", user: { id: "dQ" } }),
    ok({ id: "row-1", createdAt: "2026-12-13T09:12:00Z", recoveryCodes: CODES, csrfToken: "rotated" }),
  ]);
  fireEvent.click(btn("添加通行密钥"));
  await screen.findByRole("heading", { name: "保存恢复码" });
  assert.equal(t.net.calls[1].body, "{}");
  assert.deepEqual(JSON.parse(t.net.calls[2].body!), { response: { id: "cred-1", type: "public-key", response: { attestationObject: "att" } } });
  assert.equal(t.net.api.getCsrfToken(), "rotated");
});

test("register turnstile_failed: SPEC copy, the code is kept, widget reset, the retry carries a fresh token", async () => {
  const t = makeEnv({ replies: [errorReply(400, "turnstile_failed"), errorReply(409, "email_taken")] });
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByText("人机验证没通过，请刷新页面再试。");
  assert.notEqual(t.env.storage.getItem("timesheet.signup"), null, "the signup code stays for the retry");
  await waitFor(() => assert.equal(btn("下一步").disabled, false));
  fireEvent.click(btn("下一步"));
  await screen.findByText("这个邮箱已经注册过了。");
  assert.equal(JSON.parse(t.net.calls[0].body!).turnstileToken, "tok-1");
  assert.equal(JSON.parse(t.net.calls[1].body!).turnstileToken, "tok-2");
});

test("M3: the first-clock face follows the ledger timezone", () => {
  assert.deepEqual(londonClockFace(Date.UTC(2026, 11, 13, 9, 12, 30), "Asia/Shanghai"), { day: "上海时间，12 月 13 日 周日", time: "17:12" });
});

test("review: the timezone hint says 账本时区, not 伦敦时间", () => {
  const t = makeEnv();
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  assert.ok(screen.getByText("只影响你自己看到的时间，记工时一律按账本时区。"));
  assert.ok(!screen.queryByText(/记工时一律按伦敦时间/));
});

test("review: the first-clock card shows only 账本时间 until /api/me returns the ledger timezone", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" })] });
  withHandoff(t);
  let resolve: (tz: string) => void = () => undefined;
  t.env.ledgerTimezone = () => new Promise<string>((r) => (resolve = r));
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.ok(screen.getByText("账本时间"));
  assert.ok(!screen.queryByText(/伦敦时间，/));
  assert.ok(screen.getByText(/打卡按账本时间记。/));
  resolve("Asia/Shanghai");
  await screen.findByText("上海时间，12 月 13 日 周日");
  assert.ok(!screen.queryByText("账本时间"));
});

test("review: the step 2 timezone dropdown defaults to the browser timezone (B11)", () => {
  const t = makeEnv();
  withHandoff(t);
  t.env.timezone = () => "Asia/Tokyo";
  render(() => RegisterPage({ env: t.env }));
  const sel = screen.getByLabelText("时区");
  assert.equal(sel.querySelector(".tzsel-iana")!.textContent, "Asia/Tokyo");
  fireEvent.click(sel);
  assert.deepEqual(
    screen.getAllByRole("option").map((o) => o.querySelector(".tzsel-iana")!.textContent),
    ["Asia/Tokyo", "Europe/London"],
  );
});

test("follow-up: every step 2 timezone option shows the city name, with the current-spelling IANA name below", () => {
  const t = makeEnv();
  withHandoff(t);
  t.env.timezone = () => "Asia/Calcutta";
  render(() => RegisterPage({ env: t.env }));
  const sel = screen.getByLabelText("时区");
  assert.equal(sel.querySelector(".tzsel-city")!.textContent, "加尔各答");
  assert.equal(sel.querySelector(".tzsel-iana")!.textContent, "Asia/Kolkata");
  fireEvent.click(sel);
  const opts = screen.getAllByRole("option");
  assert.deepEqual(
    opts.map((o) => [o.querySelector(".tzsel-city")!.textContent, o.querySelector(".tzsel-iana")!.textContent]),
    [
      ["加尔各答", "Asia/Kolkata"],
      ["伦敦", "Europe/London"],
    ],
  );
  assert.equal(opts[0].getAttribute("aria-selected"), "true");
  fireEvent.click(opts[1]);
  assert.ok(!screen.queryByRole("listbox"));
  assert.equal(screen.getByLabelText("时区").querySelector(".tzsel-city")!.textContent, "伦敦");
});

test("review: the step 2 timezone field shows a decorative chevron so it reads as a dropdown", () => {
  const t = makeEnv();
  withHandoff(t);
  render(() => RegisterPage({ env: t.env }));
  const sel = screen.getByLabelText("时区");
  const chev = sel.querySelector(".tzsel-chev svg");
  assert.ok(chev, "chevron on the trigger");
  assert.equal(chev!.getAttribute("aria-hidden"), "true");
  assert.equal(chev!.getAttribute("stroke"), "currentColor");
  assert.equal(sel.querySelector(".tzsel-chev")!.textContent, "");
  assert.equal(sel.textContent, sel.querySelector(".tzsel-lines")!.textContent);
  fireEvent.click(sel);
  for (const o of screen.getAllByRole("option")) assert.equal(o.querySelector(".tzsel-chev"), null);
});

test("follow-up: the chosen timezone from the listbox is sent on register", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" })] });
  withHandoff(t);
  t.env.timezone = () => "Asia/Tokyo";
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(screen.getByLabelText("时区"));
  fireEvent.click(screen.getAllByRole("option")[1]);
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  assert.equal(JSON.parse(t.net.calls[0].body!).timezone, "Europe/London");
});

test("follow-up: when /api/me fails after registering, the first-clock card shows the calm generic notice", async () => {
  const t = makeEnv({ replies: [ok({ user, session: { state: "active" }, csrfToken: "c" })] });
  withHandoff(t);
  t.env.ledgerTimezone = () => Promise.reject(new Error("boom requestId abc"));
  render(() => RegisterPage({ env: t.env }));
  await fillAccount();
  fireEvent.click(btn("下一步"));
  await screen.findByRole("heading", { name: "欢迎，成员 E" });
  await screen.findByText("出了点问题，请稍后再试。");
  assert.ok(screen.getByText("账本时间"));
  assert.ok(!screen.queryByText(/boom|requestId/));
  assert.ok(btn("上班打卡"));
});


test("03d: the recovery-codes copy status (copied, copy failed) follows a later language switch", async () => {
  const { LOCAL_LOCALE_KEY } = await import("../locale");
  const { AUTH_COPY_BY_LOCALE: A } = await import("./copy");
  const statusText = () => document.querySelector(".status-line")?.textContent;
  try {
    const t = await toAdminEnroll({}, [
      ok({ challenge: "abc", user: { id: "dQ" } }),
      ok({ id: "cred-row-1", createdAt: "2026-12-13T09:12:00Z", recoveryCodes: CODES }),
    ]);
    fireEvent.click(btn("添加通行密钥"));
    await screen.findByRole("heading", { name: "保存恢复码" });
    fireEvent.click(btn("复制全部"));
    await waitFor(() => assert.equal(statusText(), A["zh-CN"].copied));
    await pickAuthLanguage("English");
    await waitFor(() => assert.equal(statusText(), A["en-GB"].copied));

    t.env.copyText = async () => {
      throw new Error("denied");
    };
    fireEvent.click(btn(A["en-GB"].copyAllBtn));
    await waitFor(() => assert.equal(statusText(), A["en-GB"].copyFailed));
    await pickAuthLanguage("繁體中文");
    await waitFor(() => assert.equal(statusText(), A["zh-HK"].copyFailed));
    assert.equal(screen.queryByText(A["en-GB"].copyFailed), null);
  } finally {
    window.localStorage.removeItem(LOCAL_LOCALE_KEY);
  }
});

async function pickAuthLanguage(option: string) {
  fireEvent.click(document.querySelector(".langbtn")!);
  const item = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')).find((el) =>
    (el.textContent ?? "").includes(option),
  );
  assert.ok(item, "language option " + option);
  fireEvent.click(item!);
}
