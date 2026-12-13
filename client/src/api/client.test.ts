import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./errors";
import { errorReply, jsonReply, setup } from "./test-support";

test("GET is same-origin JSON with no CSRF header and no content type", async () => {
  const { api, calls } = setup([jsonReply(200, { ok: true })]);
  await api.get("/api/clock/status", { query: { a: 1, b: undefined } });
  assert.equal(calls[0].url, "/api/clock/status?a=1");
  assert.equal(calls[0].credentials, "same-origin");
  assert.equal(calls[0].headers["X-CSRF-Token"], undefined);
  assert.equal(calls[0].headers["Content-Type"], undefined);
});

test("rejects non-/api paths (never leaves the origin)", async () => {
  const { api } = setup([]);
  await assert.rejects(() => api.get("https://evil.example/api/x"), /api paths must start/);
});

test("CSRF token is kept in memory from /api/me and login/mfa responses and sent on writes only", async () => {
  const { api, calls } = setup([
    jsonReply(200, { user: {}, csrfToken: "t1" }),
    jsonReply(200, { ok: 1 }),
    jsonReply(200, { state: "active", csrfToken: "t2" }),
    jsonReply(200, { ok: 1 }),
  ]);
  assert.equal(api.getCsrfToken(), null);
  await api.get("/api/me");
  assert.equal(api.getCsrfToken(), "t1");
  await api.post("/api/auth/logout-all", { x: 1 });
  await api.post("/api/auth/mfa/totp", { code: "123456" });
  assert.equal(api.getCsrfToken(), "t2");
  await api.patch("/api/me", { displayName: "A" });
  assert.equal(calls[1].headers["X-CSRF-Token"], "t1");
  assert.equal(calls[1].headers["Content-Type"], "application/json");
  assert.equal(calls[1].body, JSON.stringify({ x: 1 }));
  assert.equal(calls[3].headers["X-CSRF-Token"], "t2");
});

test("csrf_invalid: refetch /api/me once, retry once with the new token", async () => {
  const { api, calls, remaining } = setup([
    jsonReply(200, { csrfToken: "old" }),
    errorReply(403, "csrf_invalid"),
    jsonReply(200, { csrfToken: "new" }),
    jsonReply(200, { done: true }),
  ]);
  await api.get("/api/me");
  const out = await api.post<{ done: boolean }>("/api/auth/logout-all", {});
  assert.deepEqual(out, { done: true });
  assert.deepEqual(calls.map((c) => c.method + " " + c.url), [
    "GET /api/me",
    "POST /api/auth/logout-all",
    "GET /api/me",
    "POST /api/auth/logout-all",
  ]);
  assert.equal(calls[1].headers["X-CSRF-Token"], "old");
  assert.equal(calls[3].headers["X-CSRF-Token"], "new");
  assert.equal(remaining(), 0);
});

test("csrf_invalid twice: throws after exactly one refetch and one retry (no loop)", async () => {
  const { api, calls } = setup([
    errorReply(403, "csrf_invalid"),
    jsonReply(200, { csrfToken: "n" }),
    errorReply(403, "csrf_invalid"),
  ]);
  await assert.rejects(
    () => api.post("/api/auth/logout-all", {}),
    (e: unknown) => e instanceof ApiError && e.code === "csrf_invalid",
  );
  assert.equal(calls.length, 3);
});

test("csrf_invalid with a failing refetch throws the original csrf error", async () => {
  const { api, calls } = setup([errorReply(403, "csrf_invalid"), errorReply(500, "internal")]);
  await assert.rejects(
    () => api.post("/api/x", {}),
    (e: unknown) => e instanceof ApiError && e.code === "csrf_invalid",
  );
  assert.equal(calls.length, 2);
});

test("other 403s (mfa_required, self_approval_forbidden) do not trigger a CSRF retry", async () => {
  const a = setup([errorReply(403, "self_approval_forbidden")]);
  await assert.rejects(() => a.api.post("/api/change-requests/x/approve", {}));
  assert.equal(a.calls.length, 1);
  const b = setup([errorReply(403, "mfa_required", { state: "mfa_pending" })]);
  await assert.rejects(() => b.api.post("/api/x", {}));
  assert.equal(b.calls.length, 1);
});

test("401 unauthenticated: full-page redirect to /login and the call still rejects", async () => {
  const { api, navigations } = setup([errorReply(401, "unauthenticated")], { pathname: "/", search: "" });
  await assert.rejects(
    () => api.get("/api/me"),
    (e: unknown) => e instanceof ApiError && e.code === "unauthenticated" && e.status === 401,
  );
  assert.deepEqual(navigations, ["/login?reason=expired"]);
});

test("401 unauthenticated while already on /login does not reload in a loop", async () => {
  const { api, navigations } = setup([errorReply(401, "unauthenticated")], { pathname: "/login", search: "?reason=expired&next=%2Freports" });
  await assert.rejects(() => api.get("/api/me"));
  assert.deepEqual(navigations, []);
});

test("401 on a deep page carries the page as a safe next param", async () => {
  const { api, navigations } = setup([errorReply(401, "unauthenticated")], { pathname: "/records", search: "?month=2026-12" });
  await assert.rejects(() => api.get("/api/me"));
  assert.deepEqual(navigations, ["/login?reason=expired&next=" + encodeURIComponent("/records?month=2026-12")]);
});

test("401 on the mfa step leaves the mfa page for a fresh login and keeps next", async () => {
  const { api, navigations } = setup([errorReply(401, "unauthenticated")], { pathname: "/login", search: "?step=mfa&next=%2Frecords" });
  await assert.rejects(() => api.post("/api/auth/mfa/totp", { code: "123456" }));
  assert.deepEqual(navigations, ["/login?reason=expired&next=%2Frecords"]);
});

test("403 mfa_required keeps next when moving from the mfa step to the enrol step", async () => {
  const { api, navigations } = setup([errorReply(403, "mfa_required", { state: "enroll_required" })], { pathname: "/login", search: "?step=mfa&next=%2Frecords" });
  await assert.rejects(() => api.get("/api/me"));
  assert.deepEqual(navigations, ["/login?step=enroll&next=%2Frecords"]);
});

test("401 invalid_credentials is a normal error, not a redirect", async () => {
  const { api, navigations } = setup([errorReply(401, "invalid_credentials")]);
  await assert.rejects(() => api.post("/api/auth/login", {}));
  assert.deepEqual(navigations, []);
});

test("403 mfa_required routes by details.state", async () => {
  const pending = setup([errorReply(403, "mfa_required", { state: "mfa_pending" })]);
  await assert.rejects(() => pending.api.get("/api/me"));
  assert.deepEqual(pending.navigations, ["/login?step=mfa"]);

  const enrol = setup([errorReply(403, "mfa_required", { state: "enroll_required" })]);
  await assert.rejects(() => enrol.api.get("/api/me"));
  assert.deepEqual(enrol.navigations, ["/login?step=enroll"]);

  const here = setup([errorReply(403, "mfa_required", { state: "enroll_required" })], {
    pathname: "/login/",
    search: "?step=enroll",
  });
  await assert.rejects(() => here.api.get("/api/me"));
  assert.deepEqual(here.navigations, []);

  const unknownState = setup([errorReply(403, "mfa_required", { state: "wat" })]);
  await assert.rejects(() => unknownState.api.get("/api/me"));
  assert.deepEqual(unknownState.navigations, []);
});

test("ApiError carries code, status, requestId and details", async () => {
  const { api } = setup([errorReply(409, "already_clocked_in", { entryId: "e1", startedAt: "2026-12-13T09:00:00Z", serverNow: "2026-12-13T09:30:00.250Z" })]);
  await assert.rejects(
    () => api.post("/api/clock/in", {}),
    (e: unknown) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.code, "already_clocked_in");
      assert.equal(e.status, 409);
      assert.equal(e.requestId, "req-1");
      assert.equal(e.details?.entryId, "e1");
      return true;
    },
  );
});

test("network failure becomes ApiError network_error; non-JSON error body becomes http_error", async () => {
  const net = setup([new TypeError("failed to fetch")]);
  await assert.rejects(() => net.api.get("/api/me"), (e: unknown) => e instanceof ApiError && e.code === "network_error" && e.status === 0);
  const bad = setup([{ status: 502, text: "<html>bad gateway</html>" }]);
  await assert.rejects(() => bad.api.get("/api/me"), (e: unknown) => e instanceof ApiError && e.code === "http_error" && e.status === 502);
});

test("204 resolves to undefined", async () => {
  const { api } = setup([{ status: 204 }]);
  assert.equal(await api.post("/api/auth/logout", {}), undefined);
});

test("serverNow is reported from success bodies and from error details, with the receive time", async () => {
  const { api, serverNows } = setup([
    jsonReply(200, { open: null, serverNow: "2026-12-13T09:00:00.000Z" }),
    errorReply(409, "entry_too_short", { entryId: "e", startedAt: "2026-12-13T09:00:00Z", serverNow: "2026-12-13T09:00:50.000Z" }),
  ]);
  await api.get("/api/clock/status");
  await assert.rejects(() => api.post("/api/clock/out", {}));
  assert.deepEqual(serverNows, [
    { iso: "2026-12-13T09:00:00.000Z", at: 1000 },
    { iso: "2026-12-13T09:00:50.000Z", at: 1000 },
  ]);
});

test("FormData bodies are passed through without a JSON content type", async () => {
  const { api, calls } = setup([jsonReply(201, { id: "f" })]);
  await api.post("/api/files", new FormData());
  assert.equal(calls[0].headers["Content-Type"], undefined);
  assert.equal(calls[0].body, undefined);
});

test("429 too_many_attempts exposes retryAfterSeconds from details", async () => {
  const { api } = setup([errorReply(429, "too_many_attempts", { retryAfterSeconds: 540 })]);
  await assert.rejects(
    () => api.post("/api/auth/login", {}),
    (e: unknown) => e instanceof ApiError && e.code === "too_many_attempts" && e.retryAfterSeconds === 540,
  );
});

test("429 falls back to the Retry-After header; details win when both are present", async () => {
  const header = setup([{ ...errorReply(429, "too_many_attempts"), headers: { "Retry-After": "90" } } as never]);
  await assert.rejects(() => header.api.post("/api/auth/login", {}), (e: unknown) => e instanceof ApiError && e.retryAfterSeconds === 90);

  const both = setup([{ status: 429, json: { error: { code: "too_many_attempts", message: "m", details: { retryAfterSeconds: 30 } } }, headers: { "Retry-After": "90" } }]);
  await assert.rejects(() => both.api.post("/api/auth/login", {}), (e: unknown) => e instanceof ApiError && e.retryAfterSeconds === 30);
});

test("429 header as HTTP date, junk header, and no hint at all", async () => {
  const date = setup([{ status: 429, json: { error: { code: "too_many_attempts", message: "m" } }, headers: { "Retry-After": new Date(1_000 + 120_000).toUTCString() } }]);
  await assert.rejects(() => date.api.post("/api/x", {}), (e: unknown) => e instanceof ApiError && e.retryAfterSeconds === 120);

  const junk = setup([{ status: 429, json: { error: { code: "too_many_attempts", message: "m", details: { retryAfterSeconds: 0 } } }, headers: { "Retry-After": "soon" } }]);
  await assert.rejects(() => junk.api.post("/api/x", {}), (e: unknown) => e instanceof ApiError && e.retryAfterSeconds === undefined);

  const none = setup([errorReply(429, "too_many_attempts")]);
  await assert.rejects(() => none.api.post("/api/x", {}), (e: unknown) => e instanceof ApiError && e.code === "too_many_attempts" && e.retryAfterSeconds === undefined);
});

test("other errors never carry retryAfterSeconds; 429 never triggers a redirect or retry", async () => {
  const a = setup([errorReply(409, "entry_overlap", { conflicting: { id: "e2", startedAt: "2026-12-13T09:00:00Z", endedAt: "2026-12-13T10:00:00Z" } })]);
  await assert.rejects(() => a.api.post("/api/x", {}), (e: unknown) => e instanceof ApiError && e.retryAfterSeconds === undefined && (e.details?.conflicting as { id: string }).id === "e2");
  const b = setup([errorReply(429, "too_many_attempts", { retryAfterSeconds: 5 })]);
  await assert.rejects(() => b.api.post("/api/x", {}));
  assert.equal(b.calls.length, 1);
  assert.deepEqual(b.navigations, []);
});

test("DELETE sends an optional JSON body with CSRF and Content-Type, like other mutations", async () => {
  const { api, calls } = setup([jsonReply(200, { csrfToken: "csrf-9" }), { status: 204 }, { status: 204 }]);
  await api.get("/api/me");
  await api.delete("/api/auth/totp", { currentPassword: "pw-123456789" });
  assert.equal(calls[1].method, "DELETE");
  assert.equal(calls[1].url, "/api/auth/totp");
  assert.equal(calls[1].body, JSON.stringify({ currentPassword: "pw-123456789" }));
  assert.equal(calls[1].headers["Content-Type"], "application/json");
  assert.equal(calls[1].headers["X-CSRF-Token"], "csrf-9");

  await api.delete("/api/auth/webauthn/credentials/c1");
  assert.equal(calls[2].method, "DELETE");
  assert.equal(calls[2].body, undefined, "no body, no Content-Type when none is given");
  assert.equal(calls[2].headers["Content-Type"], undefined);
  assert.equal(calls[2].headers["X-CSRF-Token"], "csrf-9");
});

test("DELETE with a body: csrf_invalid refetches /api/me once and replays the same body; extra headers pass through", async () => {
  const { api, calls } = setup([
    errorReply(403, "csrf_invalid"),
    jsonReply(200, { csrfToken: "fresh" }),
    { status: 204 },
  ]);
  await api.delete("/api/auth/totp", { currentPassword: "pw-123456789" }, { headers: { "Idempotency-Key": "k-1" } });
  assert.deepEqual(calls.map((c) => c.method + " " + c.url), ["DELETE /api/auth/totp", "GET /api/me", "DELETE /api/auth/totp"]);
  assert.equal(calls[2].body, JSON.stringify({ currentPassword: "pw-123456789" }));
  assert.equal(calls[2].headers["X-CSRF-Token"], "fresh");
  assert.equal(calls[2].headers["Idempotency-Key"], "k-1");
});

test("401 invalid_mfa_code (wrong TOTP or recovery code) is not an expired session: no redirect, the error is thrown as is", async () => {
  const { api, navigations } = setup([errorReply(401, "invalid_mfa_code")], { pathname: "/login", search: "?step=mfa" });
  await assert.rejects(api.post("/api/auth/mfa/recovery", { code: "A7K2-9QXM" }), (e: unknown) => e instanceof ApiError && e.code === "invalid_mfa_code" && e.status === 401);
  assert.deepEqual(navigations, []);
});
