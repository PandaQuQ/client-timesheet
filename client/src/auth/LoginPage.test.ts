import "../test-dom";
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { Turnstile, type TurnstileProps } from "../components/Turnstile";
import { errorReply } from "../api/test-support";
import { LoginPage } from "./LoginPage";
import { fakeWebauthn, makeEnv, ok } from "./test-support";

afterEach(() => {
  cleanup();
  mock.timers.reset();
});

/** Renders and waits until the /api/auth/session recovery (shown as a quiet busy line) has finished. */
async function renderRecovered(env: ReturnType<typeof makeEnv>["env"]) {
  render(() => LoginPage({ env: env }));
  await waitFor(() => assert.ok(!document.querySelector("[aria-busy='true']:not(.ts-host)"), "still recovering"));
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submitButton = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

async function fillAndLogin(email = " member.b@example.test ", password = "correct horse battery") {
  type("邮箱", email);
  type("密码", password);
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
  fireEvent.click(submitButton("登录"));
}

test("login: success with an active session goes to / and sends the trimmed email and the Turnstile token", async () => {
  const t = makeEnv({ replies: [ok({ state: "active", methods: [], csrfToken: "csrf-1" })] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.equal(t.net.calls[0].url, "/api/auth/login");
  assert.deepEqual(JSON.parse(t.net.calls[0].body!), { email: "member.b@example.test", password: "correct horse battery", turnstileToken: "tok-1" });
  assert.equal(t.net.api.getCsrfToken(), "csrf-1");
});

test("login: the button stays grey until both fields and a Turnstile token exist", async () => {
  const t = makeEnv();
  render(() => LoginPage({ env: t.env }));
  assert.equal(submitButton("登录").disabled, true);
  type("邮箱", "a@example.test");
  assert.equal(submitButton("登录").disabled, true);
  type("密码", "x");
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
});

test("login: returns to a safe next, ignores an unsafe one", async () => {
  const good = makeEnv({
    replies: [ok({ state: "active", methods: [], csrfToken: "c" })],
    location: { pathname: "/login", search: "?next=%2Frecords%3Fmonth%3D2026-12" },
  });
  render(() => LoginPage({ env: good.env }));
  await fillAndLogin();
  await waitFor(() => assert.deepEqual(good.navigations, ["/records?month=2026-12"]));
  cleanup();

  const evil = makeEnv({
    replies: [ok({ state: "active", methods: [], csrfToken: "c" })],
    location: { pathname: "/login", search: "?next=https%3A%2F%2Fevil.example%2F" },
  });
  render(() => LoginPage({ env: evil.env }));
  await fillAndLogin();
  await waitFor(() => assert.deepEqual(evil.navigations, ["/"]));
});

test("login: invalid_credentials shows the exact SPEC copy and the next try gets a fresh Turnstile token", async () => {
  const t = makeEnv({ replies: [errorReply(401, "invalid_credentials"), ok({ state: "active", methods: [], csrfToken: "c" })] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  const alert = await screen.findByRole("alert");
  assert.equal(alert.textContent, "账号或密码不对。");
  assert.deepEqual(t.navigations, []);
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
  fireEvent.click(submitButton("登录"));
  await waitFor(() => assert.equal(t.net.calls.length, 2));
  assert.equal(JSON.parse(t.net.calls[1].body!).turnstileToken, "tok-2");
});

test("login: turnstile_failed and unknown failures show their messages", async () => {
  const a = makeEnv({ replies: [errorReply(400, "turnstile_failed")] });
  render(() => LoginPage({ env: a.env }));
  await fillAndLogin();
  assert.equal((await screen.findByRole("alert")).textContent, "人机验证没通过，请刷新页面再试。");
  cleanup();
  const b = makeEnv({ replies: [errorReply(500, "internal_error")] });
  render(() => LoginPage({ env: b.env }));
  await fillAndLogin();
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
  cleanup();
  const c = makeEnv({ replies: [new Error("offline")] });
  render(() => LoginPage({ env: c.env }));
  await fillAndLogin();
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
});

test("login 429: N minutes from retryAfterSeconds, live m:ss countdown, button disabled until zero", async () => {
  mock.timers.enable({ apis: ["setInterval"] });
  const t = makeEnv({ replies: [errorReply(429, "too_many_attempts", { retryAfterSeconds: 258 })] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent!, /^尝试太频繁，请 5 分钟后再试。/);
  assert.match(alert.textContent!, /还剩 4:18$/);
  assert.equal(submitButton("登录").disabled, true);

  t.clockRef.ms += 60_000;
  await act(async () => mock.timers.tick(250));
  assert.match(screen.getByRole("alert").textContent!, /还剩 3:18$/);
  assert.match(screen.getByRole("alert").textContent!, /请 5 分钟后再试/, "N is fixed at the moment of the 429");
  assert.equal(submitButton("登录").disabled, true);

  t.clockRef.ms += 197_000;
  await act(async () => mock.timers.tick(250));
  assert.match(screen.getByRole("alert").textContent!, /还剩 0:01$/);
  assert.equal(submitButton("登录").disabled, true);

  t.clockRef.ms += 1_000;
  await act(async () => mock.timers.tick(250));
  assert.equal(screen.queryByRole("alert"), null);
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
});

test("login 429 with only a Retry-After header rounds up to whole minutes", async () => {
  const t = makeEnv({ replies: [{ status: 429, json: { error: { code: "too_many_attempts", message: "x", requestId: "r" } }, headers: { "Retry-After": "61" } }] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  assert.match((await screen.findByRole("alert")).textContent!, /请 2 分钟后再试。.*还剩 1:01$/);
});

test("login 429 without any retry time shows the generic text and does not lock the button", async () => {
  const t = makeEnv({ replies: [errorReply(429, "too_many_attempts")] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  assert.equal((await screen.findByRole("alert")).textContent, "尝试太频繁，请稍后再试。");
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
});

test("login: mfa_pending moves to the second step in place (04d) and the address bar says step=mfa", async () => {
  const t = makeEnv({
    replies: [ok({ state: "mfa_pending", methods: ["webauthn", "totp", "recovery"], csrfToken: "c" })],
    location: { pathname: "/login", search: "?next=%2Frecords" },
  });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByRole("heading", { name: "两步验证" });
  assert.deepEqual(t.replaced, ["/login?step=mfa&next=%2Frecords"]);
  assert.deepEqual(t.navigations, []);
  assert.equal(screen.queryByText("请先完成两步验证，再继续。"), null, "no 04f notice when we came from the password step");
  assert.ok(screen.getByText("返回登录"));
  assert.ok(screen.getByRole("button", { name: "用通行密钥验证" }));
  assert.equal(submitButton("验证").disabled, true);
});

test("login: enroll_required moves to the enrol step (03e)", async () => {
  const t = makeEnv({ replies: [ok({ state: "enroll_required", methods: [], csrfToken: "c" })] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByRole("heading", { name: "先开两步验证" });
  assert.deepEqual(t.replaced, ["/login?step=enroll"]);
  assert.ok(screen.getByText("需要两步验证才能继续。"));
  assert.equal(screen.queryByText(/第 3 步/), null, "no stepper on the gate page");
});

test("/login?step=mfa opened directly (403 mfa_required redirect) shows the 04f notice and no back link", async () => {
  const t = makeEnv({ location: { pathname: "/login", search: "?step=mfa" }, session: ok({ state: "mfa_pending", methods: ["webauthn", "totp", "recovery"], csrfToken: "csrf-s" }) });
  await renderRecovered(t.env);
  assert.ok(screen.getByText("请先完成两步验证，再继续。"));
  assert.equal(screen.queryByText("返回登录"), null);
  assert.ok(screen.getByRole("button", { name: "用通行密钥验证" }), "methods unknown after a reload: everything is offered");
  assert.ok(screen.getByText("用恢复码"));
});

test("second step: TOTP code goes to /api/auth/mfa/totp, then to next", async () => {
  const t = makeEnv({
    replies: [ok({ state: "active", csrfToken: "c2" })],
    location: { pathname: "/login", search: "?step=mfa&next=%2Frecords" },
  });
  await renderRecovered(t.env);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "41a8 2x9 3 7" } });
  assert.equal((screen.getByLabelText("6 位验证码") as HTMLInputElement).value, "418293", "digits only, max 6");
  fireEvent.click(submitButton("验证"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/records"]));
  assert.equal(t.net.calls[1].url, "/api/auth/mfa/totp");
  assert.deepEqual(JSON.parse(t.net.calls[1].body!), { code: "418293" });
});

test("second step: wrong code says 验证码不对。 and clears the boxes", async () => {
  const t = makeEnv({ replies: [errorReply(401, "invalid_mfa_code")], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "000000" } });
  fireEvent.click(submitButton("验证"));
  await screen.findByText("验证码不对。");
  assert.equal((screen.getByLabelText("6 位验证码") as HTMLInputElement).value, "");
  assert.deepEqual(t.navigations, []);
});

test("second step 429 locks the verify button with a countdown", async () => {
  const t = makeEnv({ replies: [errorReply(429, "too_many_attempts", { retryAfterSeconds: 120 })], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
  fireEvent.click(submitButton("验证"));
  const alert = await screen.findAllByRole("alert");
  assert.match(alert[0].textContent!, /请 2 分钟后再试。还剩 2:00$/);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
  assert.equal(submitButton("验证").disabled, true);
});

test("second step: recovery code goes to /api/auth/mfa/recovery", async () => {
  const t = makeEnv({ replies: [ok({ state: "active", csrfToken: "c" })], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByText("用恢复码"));
  fireEvent.change(screen.getByLabelText("恢复码"), { target: { value: " A7K2-9QXM " } });
  fireEvent.click(submitButton("验证"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.equal(t.net.calls[1].url, "/api/auth/mfa/recovery");
  assert.deepEqual(JSON.parse(t.net.calls[1].body!), { code: "A7K2-9QXM" });
});

test("second step: passkey runs options, browser prompt, verify, then continues", async () => {
  const wa = fakeWebauthn();
  const t = makeEnv({
    replies: [ok({ challenge: "abc" }), ok({ state: "active", csrfToken: "c" })],
    location: { pathname: "/login", search: "?step=mfa" },
    webauthn: wa,
  });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByRole("button", { name: "用通行密钥验证" }));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.deepEqual(t.net.calls.map((c) => c.url).slice(1), ["/api/auth/webauthn/authenticate/options", "/api/auth/webauthn/authenticate/verify"]);
  assert.deepEqual(wa.asserted, [{ challenge: "abc" }]);
  assert.deepEqual(JSON.parse(t.net.calls[2].body!), { response: { id: "cred-1", type: "public-key", response: { signature: "sig" } } });
  assert.equal(t.net.calls[1].body, "{}", "options take an empty JSON object");
});

test("second step: dismissing the passkey prompt is quiet, no error message", async () => {
  const { PasskeyCancelled } = await import("./webauthn");
  const wa = fakeWebauthn({
    get: async () => {
      throw new PasskeyCancelled();
    },
  });
  const t = makeEnv({ replies: [ok({ challenge: "abc" })], location: { pathname: "/login", search: "?step=mfa" }, webauthn: wa });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByRole("button", { name: "用通行密钥验证" }));
  await waitFor(() => assert.equal(t.net.calls.length, 2));
  await waitFor(() => assert.equal(submitButton("用通行密钥验证").disabled, false));
  assert.equal(screen.queryByRole("alert"), null);
  assert.deepEqual(t.navigations, []);
});

test("second step: without passkey support the TOTP box is the primary option", async () => {
  const t = makeEnv({ location: { pathname: "/login", search: "?step=mfa" }, webauthn: fakeWebauthn({ supported: () => false }) });
  await renderRecovered(t.env);
  assert.equal(screen.queryByRole("button", { name: "用通行密钥验证" }), null);
  assert.equal(submitButton("验证").className, "btn block");
});

test("M3: after signing yourself out, /login?reason=signed_out shows 你已登出。 and not the 04e wording", async () => {
  const a = makeEnv({ location: { pathname: "/login", search: "?reason=signed_out" } });
  render(() => LoginPage({ env: a.env }));
  assert.ok(screen.getByRole("heading", { name: "登录" }));
  assert.equal(screen.getByRole("status").textContent, "你已登出。");
  assert.ok(!screen.queryByText("登录已过期，请重新登录。"));
});

test("session expired page (04e) and password reset done page (04i)", async () => {
  const a = makeEnv({ location: { pathname: "/login", search: "?reason=expired&next=%2Frecords" } });
  render(() => LoginPage({ env: a.env }));
  assert.ok(screen.getByRole("heading", { name: "重新登录" }));
  assert.equal(screen.getByRole("status").textContent, "登录已过期，请重新登录。");
  cleanup();
  const b = makeEnv({ location: { pathname: "/login", search: "?reset=done" } });
  render(() => LoginPage({ env: b.env }));
  assert.ok(screen.getByRole("heading", { name: "登录" }));
  assert.equal(screen.getByRole("status").textContent, "密码已重设，所有设备已退出。请用新密码登录。");
});

test("login page: links to /redeem for reset codes and registration", () => {
  const t = makeEnv();
  render(() => LoginPage({ env: t.env }));
  assert.equal(screen.getByText("在这里输入").getAttribute("href"), "/redeem");
  assert.equal(screen.getByText("去注册").getAttribute("href"), "/redeem");
});

test("turnstile unavailable on /login: grey box with the exact copy, no alert, submit stays grey", async () => {
  const Broken = (p: TurnstileProps) => (
    Turnstile({ ...p, loadConfig: async () => Promise.reject(new Error("config down")) })
  );
  const t = makeEnv({ Turnstile: Broken });
  render(() => LoginPage({ env: t.env }));
  type("邮箱", "a@example.test");
  type("密码", "pw");
  const box = await screen.findByText("人机验证暂时不可用，请稍后刷新再试。");
  assert.equal(box.parentElement!.className, "ts-slot");
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(document.querySelector(".toast"), null);
  assert.equal(document.querySelector(".notice.bad"), null);
  assert.equal(submitButton("登录").disabled, true);
});

test("03e gate: /login?step=enroll -> passkey -> recovery codes once -> back to next", async () => {
  const codes = ["A7K2-9QXM", "T4WD-8HNB"];
  const t = makeEnv({
    replies: [ok({ challenge: "abc" }), ok({ id: "c1", createdAt: "2026-12-13T09:00:00Z", recoveryCodes: codes })],
    location: { pathname: "/login", search: "?step=enroll&next=%2Frecords" },
  });
  await renderRecovered(t.env);
  assert.ok(screen.getByText("需要两步验证才能继续。"));
  assert.equal(screen.queryByText(/不能跳过/), null);
  fireEvent.click(screen.getByRole("button", { name: "添加通行密钥" }));
  await screen.findByRole("heading", { name: "保存恢复码" });
  assert.equal(screen.queryByText(/第 3 步/), null, "no stepper on the gate");
  for (const c of codes) assert.ok(screen.getByText(c));
  assert.deepEqual(t.navigations, []);
  fireEvent.click(screen.getByRole("button", { name: "我已保存" }));
  assert.deepEqual(t.navigations, ["/records"]);
  for (const c of codes) assert.equal(screen.queryByText(c), null);
});

test("reload on ?step=mfa recovers the CSRF token and the methods from GET /api/auth/session (PENDING-v1.3)", async () => {
  const t = makeEnv({
    location: { pathname: "/login", search: "?step=mfa&next=%2Frecords" },
    session: ok({ state: "mfa_pending", methods: ["totp"], csrfToken: "csrf-after-reload" }),
    replies: [ok({ state: "active", csrfToken: "c2" })],
  });
  await renderRecovered(t.env);
  assert.equal(t.net.calls[0].method, "GET");
  assert.equal(t.net.calls[0].url, "/api/auth/session");
  assert.equal(t.net.calls.filter((c) => c.url === "/api/me").length, 0, "/api/me is 403 in these states and is not used");
  assert.equal(t.net.api.getCsrfToken(), "csrf-after-reload");
  assert.equal(screen.queryByRole("button", { name: "用通行密钥验证" }), null, "only the methods the account has are offered");
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
  fireEvent.click(submitButton("验证"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/records"]));
  assert.equal(t.net.calls[1].headers["X-CSRF-Token"], "csrf-after-reload");
});

test("reload on ?step=enroll recovers the CSRF token, so the enrolment calls carry it", async () => {
  const t = makeEnv({
    location: { pathname: "/login", search: "?step=enroll" },
    session: ok({ state: "enroll_required", methods: [], csrfToken: "csrf-enrol" }),
    replies: [ok({ challenge: "abc" }), ok({ id: "c1", createdAt: "2026-12-13T09:00:00Z", recoveryCodes: null })],
  });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByRole("button", { name: "添加通行密钥" }));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
  assert.equal(t.net.calls[1].url, "/api/auth/webauthn/register/options");
  assert.equal(t.net.calls[1].headers["X-CSRF-Token"], "csrf-enrol");
});

test("session says a different state than the URL: the page follows the server (mfa_pending on ?step=enroll)", async () => {
  const t = makeEnv({
    location: { pathname: "/login", search: "?step=enroll&next=%2Frecords" },
    session: ok({ state: "mfa_pending", methods: ["totp", "recovery"], csrfToken: "c" }),
  });
  await renderRecovered(t.env);
  assert.ok(screen.getByRole("heading", { name: "两步验证" }));
  assert.deepEqual(t.replaced, ["/login?step=mfa&next=%2Frecords"]);
});

test("session already active (second step finished in another tab): continue to next", async () => {
  const t = makeEnv({
    location: { pathname: "/login", search: "?step=mfa&next=%2Frecords" },
    session: ok({ state: "active", methods: [], csrfToken: "c" }),
  });
  render(() => LoginPage({ env: t.env }));
  await waitFor(() => assert.deepEqual(t.navigations, ["/records"]));
});

test("no session (401) on reload: back to /login with the 04e expired screen, never the second-step form or a generic error", async () => {
  for (const step of ["mfa", "enroll"]) {
    const t = makeEnv({ location: { pathname: "/login", search: "?step=" + step + "&next=%2Frecords" }, session: errorReply(401, "unauthenticated") });
    const { container } = render(() => LoginPage({ env: t.env }));
    await waitFor(() => assert.deepEqual(t.net.navigations, ["/login?reason=expired&next=%2Frecords"]));
    await act(async () => {});
    assert.equal(screen.queryByLabelText("6 位验证码"), null, "no second-step form flashes up");
    assert.equal(screen.queryByRole("button", { name: "添加通行密钥" }), null);
    assert.equal(screen.queryByRole("alert"), null, "no generic error");
    assert.equal(container.querySelector(".card"), null);
    cleanup();
  }
  // ...and the page it lands on is the 04e screen
  const landing = makeEnv({ location: { pathname: "/login", search: "?reason=expired&next=%2Frecords" } });
  render(() => LoginPage({ env: landing.env }));
  assert.ok(screen.getByRole("heading", { name: "重新登录" }));
  assert.equal(screen.getByRole("status").textContent, "登录已过期，请重新登录。");
  assert.equal(landing.net.calls.length, 0, "the expired screen does not call the session endpoint");
});

test("session endpoint unavailable (e.g. backend not on v1.3 yet): the page still renders with every method offered", async () => {
  const t = makeEnv({ location: { pathname: "/login", search: "?step=mfa" }, session: errorReply(404, "not_found") });
  await renderRecovered(t.env);
  assert.ok(screen.getByRole("button", { name: "用通行密钥验证" }));
  assert.ok(screen.getByLabelText("6 位验证码"));
});

test("a normal login does not call /api/auth/session", async () => {
  const t = makeEnv({ replies: [ok({ state: "mfa_pending", methods: ["totp"], csrfToken: "c" })] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByRole("heading", { name: "两步验证" });
  assert.deepEqual(t.net.calls.map((c) => c.url), ["/api/auth/login"]);
});

test("internal_error and network failures show only the SPEC fallback line, never the backend message or the requestId", async () => {
  const backendMessage = "服务器出错了，请稍后再试";
  const internal = { status: 500, json: { error: { code: "internal_error", message: backendMessage, requestId: "REQ-SECRET-123" } } };
  for (const reply of [internal, new Error("offline")]) {
    const t = makeEnv({ replies: [reply] });
    render(() => LoginPage({ env: t.env }));
    await fillAndLogin();
    const alert = await screen.findByRole("alert");
    assert.equal(alert.textContent, "出了点问题，请稍后再试。");
    assert.ok(!document.body.textContent!.includes(backendMessage));
    assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
    cleanup();
  }
});

test("second step: internal_error and network failures use the fallback line too", async () => {
  const internal = { status: 500, json: { error: { code: "internal_error", message: "服务器出错了，请稍后再试", requestId: "REQ-SECRET-123" } } };
  for (const reply of [internal, new Error("offline")]) {
    const t = makeEnv({ replies: [reply], location: { pathname: "/login", search: "?step=mfa" } });
    await renderRecovered(t.env);
    fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
    fireEvent.click(submitButton("验证"));
    assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
    assert.ok(!document.body.textContent!.includes("服务器出错了"));
    assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
    cleanup();
  }
});

test("passkey failures: a server 500 gets the fallback line, a bad assertion gets the passkey line", async () => {
  const internal = { status: 500, json: { error: { code: "internal_error", message: "服务器出错了，请稍后再试", requestId: "REQ-SECRET-123" } } };
  const a = makeEnv({ replies: [ok({ challenge: "abc" }), internal], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(a.env);
  fireEvent.click(screen.getByRole("button", { name: "用通行密钥验证" }));
  assert.equal((await screen.findByRole("alert")).textContent, "出了点问题，请稍后再试。");
  cleanup();
  const b = makeEnv({ replies: [ok({ challenge: "abc" }), errorReply(401, "invalid_mfa_code")], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(b.env);
  fireEvent.click(screen.getByRole("button", { name: "用通行密钥验证" }));
  assert.equal((await screen.findByRole("alert")).textContent, "通行密钥没有验证通过，请再试一次。");
});

test("login turnstile_failed (e.g. hostname mismatch on the server): SPEC copy, widget reset, the retry carries a fresh token", async () => {
  const t = makeEnv({ replies: [errorReply(400, "turnstile_failed"), errorReply(401, "invalid_credentials")] });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  assert.equal((await screen.findByRole("alert")).textContent, "人机验证没通过，请刷新页面再试。");
  await waitFor(() => assert.equal(submitButton("登录").disabled, false));
  fireEvent.click(submitButton("登录"));
  await waitFor(() => assert.equal(t.net.calls.length, 2));
  assert.equal(JSON.parse(t.net.calls[0].body!).turnstileToken, "tok-1");
  assert.equal(JSON.parse(t.net.calls[1].body!).turnstileToken, "tok-2");
});

test("6-digit code: 401 invalid_mfa_code stays on the second step, shows 验证码不对。, no redirect to 04e", async () => {
  const t = makeEnv({ replies: [errorReply(401, "invalid_mfa_code")], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "123456" } });
  fireEvent.click(submitButton("验证"));
  await screen.findByText("验证码不对。");
  assert.equal(screen.queryByText("这个恢复码不对，或者已经用过了。"), null);
  assert.deepEqual(t.navigations, []);
  assert.deepEqual(t.replaced, []);
  assert.ok(screen.getByRole("heading", { name: "两步验证" }));
  assert.equal(screen.queryByText("登录已过期，请重新登录。"), null);
  // the mfa_pending session is still there: the session endpoint is not asked again and the form still works
  fireEvent.change(screen.getByLabelText("6 位验证码"), { target: { value: "654321" } });
  assert.equal(submitButton("验证").disabled, false);
});

test("recovery code: 401 invalid_mfa_code stays on the recovery form, shows 这个恢复码不对，或者已经用过了。, no redirect to 04e", async () => {
  const t = makeEnv({ replies: [errorReply(401, "invalid_mfa_code")], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByText("用恢复码"));
  fireEvent.change(screen.getByLabelText("恢复码"), { target: { value: "A7K2-9QXM" } });
  fireEvent.click(submitButton("验证"));
  await screen.findByText("这个恢复码不对，或者已经用过了。");
  assert.equal(screen.queryByText("验证码不对。"), null);
  assert.equal(t.net.calls.at(-1)!.url, "/api/auth/mfa/recovery");
  assert.deepEqual(t.navigations, []);
  assert.deepEqual(t.replaced, []);
  assert.ok(screen.getByRole("heading", { name: "用恢复码" }));
  assert.equal(screen.queryByText("登录已过期，请重新登录。"), null);
  assert.equal((screen.getByLabelText("恢复码") as HTMLInputElement).value, "A7K2-9QXM", "the typed code stays so it can be corrected");
});

test("login: heading and subtitle follow the language switcher live (en-GB -> zh-HK -> hi -> zh-CN)", async () => {
  const { LOCAL_LOCALE_KEY } = await import("../locale");
  window.localStorage.setItem(LOCAL_LOCALE_KEY, "en-GB");
  try {
    const t = makeEnv();
    await renderRecovered(t.env);
    const lede = () => document.querySelector(".head .lede")?.textContent;
    const heading = () => document.querySelector(".head h1")?.textContent;
    assert.equal(heading(), "Sign in");
    assert.equal(lede(), "Sign in with your email and password.");
    const steps: [string, string, string][] = [
      ["繁體中文", "登入", "使用電郵及密碼登入。"],
      ["हिन्दी", "लॉग इन", "ईमेल और पासवर्ड से लॉग इन करें।"],
      ["简体中文", "登录", "用邮箱和密码登录。"],
    ];
    for (const [option, title, sub] of steps) {
      fireEvent.click(document.querySelector(".langbtn")!);
      const item = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')).find((el) =>
        (el.textContent ?? "").includes(option),
      );
      assert.ok(item, "language option " + option);
      fireEvent.click(item!);
      await waitFor(() => assert.equal(heading(), title));
      assert.equal(lede(), sub, option + " subtitle");
    }
  } finally {
    window.localStorage.removeItem(LOCAL_LOCALE_KEY);
  }
});

test("second step: passkey verify rejected with mfa_invalid gets the passkey line, not the generic one", async () => {
  // The Rust backend answers a failed passkey verification with mfa_invalid (HTTP 500 today).
  const rejected = { status: 500, json: { error: { code: "mfa_invalid", message: "服务器出错了，请稍后再试", requestId: "REQ-SECRET-123" } } };
  const t = makeEnv({ replies: [ok({ challenge: "abc" }), rejected], location: { pathname: "/login", search: "?step=mfa" } });
  await renderRecovered(t.env);
  fireEvent.click(screen.getByRole("button", { name: "用通行密钥验证" }));
  assert.equal((await screen.findByRole("alert")).textContent, "通行密钥没有验证通过，请再试一次。");
  assert.ok(!document.body.textContent!.includes("REQ-SECRET-123"));
  assert.ok(!document.body.textContent!.includes("服务器出错了"));
  assert.deepEqual(t.navigations, []);
});

async function pickLanguage(option: string) {
  fireEvent.click(document.querySelector(".langbtn")!);
  const item = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')).find((el) =>
    (el.textContent ?? "").includes(option),
  );
  assert.ok(item, "language option " + option);
  fireEvent.click(item!);
}

test("a shown error follows a later language switch (login, passkey mfa_invalid, TOTP field error, 429 countdown)", async () => {
  const { LOCAL_LOCALE_KEY } = await import("../locale");
  const { AUTH_COPY_BY_LOCALE: A } = await import("./copy");
  const alertText = () => screen.getByRole("alert").textContent;
  try {
    // Login failure in Hindi, then switch to Traditional Chinese.
    window.localStorage.setItem(LOCAL_LOCALE_KEY, "hi");
    const a = makeEnv({ replies: [errorReply(401, "invalid_credentials")] });
    render(() => LoginPage({ env: a.env }));
    type(A.hi.emailLabel, "member.b@example.test");
    type(A.hi.passwordLabel, "wrong password");
    await waitFor(() => assert.equal(submitButton(A.hi.loginBtn).disabled, false));
    fireEvent.click(submitButton(A.hi.loginBtn));
    await waitFor(() => assert.equal(alertText(), A.hi.invalidCredentials));
    await pickLanguage("繁體中文");
    await waitFor(() => assert.equal(alertText(), A["zh-HK"].invalidCredentials));
    cleanup();

    // Passkey rejected with mfa_invalid, in Hindi, then switch to English.
    window.localStorage.setItem(LOCAL_LOCALE_KEY, "hi");
    const rejected = { status: 500, json: { error: { code: "mfa_invalid", message: "x", requestId: "r" } } };
    const b = makeEnv({ replies: [ok({ challenge: "abc" }), rejected], location: { pathname: "/login", search: "?step=mfa" } });
    await renderRecovered(b.env);
    fireEvent.click(screen.getByRole("button", { name: A.hi.verifyPasskeyBtn }));
    await waitFor(() => assert.equal(alertText(), A.hi.passkeyFailed));
    await pickLanguage("English");
    await waitFor(() => assert.equal(alertText(), "Passkey verification failed. Please try again."));
    cleanup();

    // Wrong 6-digit code: field error in English, then switch to Simplified Chinese.
    window.localStorage.setItem(LOCAL_LOCALE_KEY, "en-GB");
    const c = makeEnv({ replies: [errorReply(401, "invalid_mfa_code")], location: { pathname: "/login", search: "?step=mfa" } });
    await renderRecovered(c.env);
    fireEvent.change(screen.getByLabelText(A["en-GB"].otpLabel), { target: { value: "123456" } });
    fireEvent.click(submitButton(A["en-GB"].verifyBtn));
    await screen.findByText(A["en-GB"].invalidMfaCode);
    await pickLanguage("简体中文");
    await screen.findByText(A["zh-CN"].invalidMfaCode);
    assert.equal(screen.queryByText(A["en-GB"].invalidMfaCode), null);
    cleanup();

    // 429 countdown text in Simplified Chinese, then switch to English.
    window.localStorage.setItem(LOCAL_LOCALE_KEY, "zh-CN");
    const d = makeEnv({ replies: [errorReply(429, "too_many_attempts", { retryAfterSeconds: 258 })] });
    render(() => LoginPage({ env: d.env }));
    await fillAndLogin();
    await waitFor(() => assert.match(alertText()!, /^尝试太频繁，请 5 分钟后再试。/));
    await pickLanguage("English");
    await waitFor(() => assert.match(alertText()!, /^Too many attempts\. Please try again in 5 minutes\./));
  } finally {
    window.localStorage.removeItem(LOCAL_LOCALE_KEY);
  }
});

test("login: invalid_credentials with the real Turnstile widget keeps the error and the entered email", async () => {
  const resets: string[] = [];
  let issue: ((token: string) => void) | undefined;
  let tokenCount = 0;
  (window as { turnstile?: unknown }).turnstile = {
    render: (_el: HTMLElement, o: Record<string, unknown>) => {
      issue = (token: string) => (o.callback as (t: string) => void)(token);
      issue("real-tok-1");
      return "w1";
    },
    remove: () => {},
    reset: (id: string) => {
      resets.push(id);
      tokenCount += 1;
      issue?.("real-tok-" + (tokenCount + 1));
    },
  };
  try {
    const t = makeEnv({
      replies: [errorReply(401, "invalid_credentials")],
      Turnstile: (props) => Turnstile({ ...props, loadConfig: async () => ({ turnstileSiteKey: "site-key", appName: "MKPM" }) }),
    });
    render(() => LoginPage({ env: t.env }));
    await waitFor(() => assert.ok(document.head.querySelector('script[src*="challenges.cloudflare.com"]')));
    await act(async () => {
      (document.head.querySelector('script[src*="challenges.cloudflare.com"]') as unknown as { onload(): void }).onload();
    });
    const formBefore = document.querySelector("form.form");
    type("邮箱", "member.b@example.test");
    type("密码", "wrong password");
    await waitFor(() => assert.equal(submitButton("登录").disabled, false));
    fireEvent.click(submitButton("登录"));
    await waitFor(() => assert.equal(t.net.calls.filter((c) => c.url === "/api/auth/login").length, 1));
    await waitFor(() => assert.deepEqual(resets, ["w1"]));
    await new Promise((r) => setTimeout(r, 50));

    const alert = document.querySelector('[role="alert"]');
    assert.equal(alert?.textContent, "账号或密码不对。");
    assert.equal((screen.getByLabelText("邮箱") as HTMLInputElement).value, "member.b@example.test");
    assert.equal(document.querySelector("form.form"), formBefore);
  } finally {
    delete (window as { turnstile?: unknown }).turnstile;
    document.head.querySelectorAll('script[src*="challenges.cloudflare.com"]').forEach((s) => s.remove());
  }
});

test("second step in Android WebView (no PublicKeyCredential, passkey-only + recovery): shows warn notice and opens recovery form directly", async () => {
  const t = makeEnv({
    replies: [
      ok({ state: "mfa_pending", methods: ["webauthn", "recovery"], csrfToken: "c1" }),
      ok({ state: "active", csrfToken: "c2" }),
    ],
    webauthn: fakeWebauthn({ supported: () => false }),
  });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByText(/当前客户端不支持通行密钥，请使用恢复码或改用系统浏览器登录/);
  assert.ok(screen.getByLabelText("恢复码"), "recovery code input is directly expanded with no blank gap");
  assert.ok(screen.getByRole("link", { name: "返回登录" }));
  fireEvent.change(screen.getByLabelText("恢复码"), { target: { value: "ABCD-1234" } });
  fireEvent.click(submitButton("验证"));
  await waitFor(() => assert.deepEqual(t.navigations, ["/"]));
});

test("second step in Android WebView (passkey-only, 0 TOTP, 0 recovery codes): shows browser setup guidance and recovery input, never blank", async () => {
  const t = makeEnv({
    replies: [ok({ state: "mfa_pending", methods: ["webauthn"], csrfToken: "c1" })],
    webauthn: fakeWebauthn({ supported: () => false }),
  });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByText(/尚未配置验证器或恢复码/);
  assert.ok(screen.getByLabelText("恢复码"));
  assert.ok(screen.getByRole("link", { name: "返回登录" }));
});

test("second step with empty methods []: shows fallback notice and recovery input, never blank", async () => {
  const t = makeEnv({
    replies: [ok({ state: "mfa_pending", methods: [], csrfToken: "c1" })],
    webauthn: fakeWebauthn({ supported: () => false }),
  });
  render(() => LoginPage({ env: t.env }));
  await fillAndLogin();
  await screen.findByText(/无法加载验证方式，请使用恢复码或联系管理员/);
  assert.ok(screen.getByLabelText("恢复码"));
});
