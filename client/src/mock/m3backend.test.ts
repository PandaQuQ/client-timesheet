import { test } from "node:test";
import assert from "node:assert/strict";
import { backendFor, scenario, U_ADMIN, U_B, U_E } from "./scenarios";

/** The mock follows contract v1.7/v1.8 for the M3 endpoints, so the pages are tested against the same rules as the server. */
function mk(id = "m3-20a") {
  const sc = scenario(id);
  const b = backendFor(sc, () => Date.parse(sc.serverAt));
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await b.fetch(path, { method, headers: { "content-type": "application/json", "x-csrf-token": "csrf-mock" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  return { b, call };
}

test("mock M3: PATCH /api/users/:id rules (B3, B4, empty body, last_admin, name taken)", async () => {
  const { call } = mk();
  assert.deepEqual((await call("PATCH", "/api/users/" + U_B, {})).json.error.details, { field: "body" });
  assert.equal((await call("PATCH", "/api/users/" + U_E, { status: "active", role: "admin" })).json.error.details.field, "status");
  const ok = await call("PATCH", "/api/users/" + U_B, { displayName: "成员 B2" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.displayName, "成员 B2");
  assert.equal(typeof ok.json.hasOpenEntry, "boolean");
  assert.equal((await call("PATCH", "/api/users/" + U_B, { displayName: "成员 e" })).json.error.code, "display_name_taken");
});

test("mock M3: last_admin when the only active admin would go", async () => {
  const { call } = mk("m3-20d-last-admin");
  assert.equal((await call("PATCH", "/api/users/" + U_ADMIN, { role: "employee" })).json.error.code, "last_admin");
});

test("mock M3: revoking your own sessions answers 204, then every request is 401", async () => {
  const { call } = mk();
  assert.equal((await call("POST", "/api/users/" + U_ADMIN + "/sessions/revoke")).status, 204);
  assert.equal((await call("GET", "/api/me")).status, 401);
});

test("mock M3: reset code for a disabled member is 422 status; signup code list rejects a bad kind", async () => {
  const { call } = mk();
  assert.equal((await call("POST", "/api/users/" + U_E + "/password-reset-code", {})).json.error.details.field, "status");
  assert.equal((await call("GET", "/api/registration-codes?kind=nope")).json.error.details.field, "kind");
  const r = await call("POST", "/api/users/" + U_B + "/password-reset-code", {});
  assert.equal(r.status, 201);
  assert.equal(r.json.expiresAt, "2026-12-15T00:20:00Z");
});

test("mock M3: settings normalise names, refuse bad ones, audit only real changes under settings/ledger_timezone", async () => {
  const { b, call } = mk();
  for (const bad of ["UTC", "Etc/GMT+5x", "Mars/Base"]) assert.equal((await call("PATCH", "/api/admin/settings", { ledgerTimezone: bad })).json.error.details.field, "ledgerTimezone");
  assert.equal((await call("PATCH", "/api/admin/settings", { ledgerTimezone: "Europe/London" })).status, 200);
  assert.equal(b.state.audit.filter((a) => a.action === "settings.ledger_timezone_changed").length, 0);
  const r = await call("PATCH", "/api/admin/settings", { ledgerTimezone: "Asia/Shanghai" });
  assert.equal(r.json.ledgerTimezone, "Asia/Shanghai");
  const log = await call("GET", "/api/admin/audit-log?targetKind=settings&targetId=ledger_timezone");
  assert.equal(log.json.items.length, 1);
  assert.deepEqual(log.json.items[0].before, { ledgerTimezone: "Europe/London" });
  assert.equal((await call("GET", "/api/me")).json.ledgerTimezone, "Asia/Shanghai");
});
