import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuthApi } from "./auth";
import { jsonReply, setup } from "./test-support";

test("totpRemove is DELETE /api/auth/totp with {currentPassword} in the JSON body", async () => {
  const { api, calls } = setup([jsonReply(200, { csrfToken: "c1" }), { status: 204 }]);
  await api.get("/api/me");
  await createAuthApi(api).totpRemove("pw-123456789");
  assert.equal(calls[1].method, "DELETE");
  assert.equal(calls[1].url, "/api/auth/totp");
  assert.deepEqual(JSON.parse(calls[1].body!), { currentPassword: "pw-123456789" });
  assert.equal(calls[1].headers["X-CSRF-Token"], "c1");
});

test("v1.3: totp confirm and passkey register verify replace the stored CSRF token with the rotated one", async () => {
  const { api, calls } = setup([
    jsonReply(200, { csrfToken: "old" }),
    jsonReply(200, { confirmedAt: "2026-12-13T09:00:00Z", recoveryCodes: null, csrfToken: "rotated-1" }),
    jsonReply(200, { id: "c1", createdAt: "2026-12-13T09:00:00Z", recoveryCodes: null, csrfToken: "rotated-2" }),
    { status: 204 },
  ]);
  const auth = createAuthApi(api);
  await api.get("/api/me");
  assert.equal(api.getCsrfToken(), "old");
  await auth.totpConfirm("123456");
  assert.equal(calls[1].headers["X-CSRF-Token"], "old", "the request itself still carries the token it was issued with");
  assert.equal(api.getCsrfToken(), "rotated-1");
  await auth.webauthnRegisterVerify({ id: "x" });
  assert.deepEqual(JSON.parse(calls[2].body!), { response: { id: "x" } }, "verify wraps the browser credential as {response}");
  assert.equal(calls[2].headers["X-CSRF-Token"], "rotated-1");
  assert.equal(api.getCsrfToken(), "rotated-2");
  await auth.totpRemove("pw-123456789");
  assert.equal(calls[3].headers["X-CSRF-Token"], "rotated-2", "the next write uses the newest token");
});

test("v1.3: GET /api/auth/session stores the CSRF token it returns", async () => {
  const { api, calls } = setup([jsonReply(200, { state: "enroll_required", methods: [], csrfToken: "from-session" }), { status: 204 }]);
  const auth = createAuthApi(api);
  const s = await auth.session();
  assert.deepEqual(s, { state: "enroll_required", methods: [], csrfToken: "from-session" });
  assert.equal(calls[0].url, "/api/auth/session");
  await api.post("/api/auth/totp/enroll");
  assert.equal(calls[1].headers["X-CSRF-Token"], "from-session");
});
