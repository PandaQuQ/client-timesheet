import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG_BYTES, errCode, upload, withM2 } from "./m2-test-helpers";

type Call = [method: string, path: string, body: unknown, who: "amy" | "admin"];

const CALLS: Call[] = [
  ["POST", "/api/clock/in", {}, "amy"],
  ["POST", "/api/clock/out", {}, "amy"],
  ["POST", "/api/reimbursements", { amountMinor: 1, currency: "GBP", expenseDate: "2026-12-01", description: "x", category: "other" }, "amy"],
  ["POST", "/api/change-requests", { targetKind: "time_entry", targetId: "x", op: "void", proposedDiff: {}, reason: "r" }, "amy"],
  ["POST", "/api/change-requests/x/withdraw", {}, "amy"],
  ["POST", "/api/change-requests/x/approve", {}, "admin"],
  ["POST", "/api/change-requests/x/reject", { note: "n" }, "admin"],
  ["POST", "/api/admin/time-entries", {}, "admin"],
  ["PATCH", "/api/admin/time-entries/x", {}, "admin"],
  ["POST", "/api/admin/time-entries/x/void", {}, "admin"],
  ["PATCH", "/api/admin/reimbursements/x", {}, "admin"],
  ["POST", "/api/admin/reimbursements/x/decision", {}, "admin"],
];

test("every M2 write needs X-CSRF-Token, the right Origin and a JSON body", () =>
  withM2(async (t) => {
    for (const [method, path, body, who] of CALLS) {
      const c = who === "amy" ? t.amy.client : t.admin.client;
      const headers = { "Idempotency-Key": "k" };
      assert.equal(errCode(await c.req(method, path, body, { csrf: null, headers })), "csrf_invalid", method + " " + path + " no token");
      assert.equal(errCode(await c.req(method, path, body, { csrf: "0".repeat(64), headers })), "csrf_invalid", method + " " + path + " bad token");
      assert.equal(errCode(await c.req(method, path, body, { origin: "https://evil.example", headers })), "csrf_invalid", method + " " + path + " origin");
      assert.equal(errCode(await c.req(method, path, body, { origin: null, headers })), "csrf_invalid", method + " " + path + " no origin");
      assert.equal(errCode(await c.req(method, path, JSON.stringify(body), { contentType: "text/plain", headers })), "csrf_invalid", method + " " + path + " text/plain");
    }
    assert.equal(t.h.s.db.prepare("SELECT COUNT(*) AS n FROM time_entries").get()!.n, 0);
  }));

test("POST /api/files: multipart only relaxes the JSON rule; token and Origin are still required", () =>
  withM2(async (t) => {
    const part = [{ name: "file", filename: "a.png", data: PNG_BYTES }];
    assert.equal(errCode(await upload(t.h, t.amy.client, part, { csrf: null })), "csrf_invalid");
    assert.equal(errCode(await upload(t.h, t.amy.client, part, { origin: "https://evil.example" })), "csrf_invalid");
    assert.equal(errCode(await upload(t.h, t.amy.client, part, { origin: null })), "csrf_invalid");
    assert.equal(errCode(await upload(t.h, t.amy.client, part, { contentType: "text/plain" })), "csrf_invalid");
    assert.equal((await upload(t.h, t.amy.client, part)).status, 201);
    // Multipart is not accepted anywhere else.
    const r = await fetch(t.h.base + "/api/reimbursements", {
      method: "POST",
      headers: { Origin: "https://ts.example.test", Cookie: t.amy.client.cookie!, "X-CSRF-Token": t.amy.client.csrf!, "Content-Type": "multipart/form-data; boundary=x" },
      body: "--x--\r\n",
    });
    assert.equal(r.status, 403);
  }));

test("unauthenticated M2 calls are 401", () =>
  withM2(async (t) => {
    for (const p of ["/api/clock/status", "/api/time-entries", "/api/reimbursements", "/api/change-requests", "/api/me/totals?from=2026-12-01&to=2026-12-01", "/api/files/x"]) {
      assert.equal((await fetch(t.h.base + p)).status, 401, p);
    }
  }));
