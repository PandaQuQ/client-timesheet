import { test } from "node:test";
import assert from "node:assert/strict";
import { errCode, errField, withM2 } from "./m2-test-helpers";
import { Client, PASSWORD, TEST_ORIGIN } from "./test-support";

const PNG_1X1 = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082",
  "hex",
);
const PDF_MIN = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

async function uploadReceipt(base: string, client: Client, bytes: Buffer, filename: string, contentType: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(bytes)], { type: contentType }), filename);
  const res = await fetch(`${base}/api/files`, {
    method: "POST",
    headers: {
      Origin: TEST_ORIGIN,
      Cookie: client.cookie ?? "",
      "X-CSRF-Token": client.csrf ?? "",
    },
    body: form,
  });
  const body = (await res.json()) as { id: string };
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.id;
}

test("v2.1 positions: built-in seed, admin CRUD, duplicate name_norm, archive/restore", () =>
  withM2(async ({ admin, amy }) => {
    const listRes = await admin.client.get("/api/admin/positions");
    assert.equal(listRes.status, 200);
    const list = listRes.body as { positions: Array<Record<string, unknown>> };
    assert.equal(list.positions.length, 3);
    const driver = list.positions.find((p) => p.code === "driver_safety")!;
    assert.equal(driver.allowChargingFuel, true);
    assert.equal((driver.nameI18n as Record<string, string>)["ur"], "ڈرائیور / سیفٹی آپریٹر");
    assert.equal(list.positions.find((p) => p.code === "test_engineer")!.allowChargingFuel, false);
    assert.equal(list.positions.find((p) => p.code === "field_app_engineer")!.allowChargingFuel, false);

    // Employee denied on admin route
    const empRes = await amy.client.get("/api/admin/positions");
    assert.ok(empRes.status === 403 || empRes.status === 404, `got ${empRes.status}`);

    // Create custom position
    const createRes = await admin.client.post("/api/admin/positions", {
      name: "Fleet Ops",
      nameI18n: { "zh-CN": "车队运维", "en-GB": "Fleet Ops", ur: "فلیٹ آپس" },
      allowChargingFuel: true,
    });
    assert.equal(createRes.status, 201);
    const created = (createRes.body as { position: Record<string, unknown> }).position;
    assert.equal(created.name, "Fleet Ops");
    assert.equal(created.allowChargingFuel, true);
    assert.equal(created.code, null);

    // Duplicate name_norm -> 409 position_name_taken
    const dupRes = await admin.client.post("/api/admin/positions", { name: "  fleet ops  " });
    assert.equal(dupRes.status, 409);
    assert.equal(errCode(dupRes), "position_name_taken");

    // Archive and filter includeArchived=0
    const archRes = await admin.client.req("PATCH", `/api/admin/positions/${created.id}`, { archived: true });
    assert.equal(archRes.status, 200);
    assert.ok((archRes.body as { position: { archivedAt: string | null } }).position.archivedAt);

    const activeOnly = await admin.client.get("/api/admin/positions?includeArchived=0");
    assert.equal((activeOnly.body as { positions: unknown[] }).positions.length, 3);

    // Restore
    const restoreRes = await admin.client.req("PATCH", `/api/admin/positions/${created.id}`, { archived: false });
    assert.equal(restoreRes.status, 200);
    assert.equal((restoreRes.body as { position: { archivedAt: string | null } }).position.archivedAt, null);
  }));

test("v2.1 user position assignment, registration code preset inheritance, and ur locale", () =>
  withM2(async ({ h, admin, amy }) => {
    const positions = ((await admin.client.get("/api/admin/positions")).body as {
      positions: Array<{ id: string; code: string | null }>;
    }).positions;
    const driverId = positions.find((p) => p.code === "driver_safety")!.id;
    const testEngId = positions.find((p) => p.code === "test_engineer")!.id;

    // Create registration code with presetPositionId
    const codeRes = await admin.client.post("/api/registration-codes", {
      note: "driver invite",
      presetPositionId: driverId,
    });
    assert.equal(codeRes.status, 201, JSON.stringify(codeRes.body));
    const codeObj = codeRes.body as { id: string; code: string };
    const listedCodes = ((await admin.client.get("/api/registration-codes")).body as {
      items: Array<Record<string, unknown>>;
    }).items;
    const listed = listedCodes.find((x) => x.id === codeObj.id)!;
    assert.equal(listed.presetPositionId, driverId);
    assert.equal((listed.presetPosition as { code: string }).code, "driver_safety");

    // Archive position; existing registration code still inherits it on signup
    assert.equal((await admin.client.req("PATCH", `/api/admin/positions/${driverId}`, { archived: true })).status, 200);
    const anon = new Client(h);
    const regRes = await anon.post("/api/auth/register", {
      code: codeObj.code,
      email: "driver1@example.test",
      displayName: "Driver One",
      password: PASSWORD,
      timezone: "Europe/London",
      turnstileToken: "ok",
    });
    assert.equal(regRes.status, 201, JSON.stringify(regRes.body));
    assert.equal((regRes.body as { user: { positionId: string } }).user.positionId, driverId);

    // Cannot assign archived position via PATCH /api/users/:id
    const badAssign = await admin.client.req("PATCH", `/api/users/${amy.userId}`, { positionId: driverId });
    assert.equal(badAssign.status, 409);
    assert.equal(errCode(badAssign), "position_archived");

    // Assign active position and update locale to ur
    const goodAssign = await admin.client.req("PATCH", `/api/users/${amy.userId}`, { positionId: testEngId });
    assert.equal(goodAssign.status, 200);
    assert.equal((goodAssign.body as { positionId: string }).positionId, testEngId);

    const prefRes = await amy.client.req("PATCH", "/api/me/preferences", { locale: "ur" });
    assert.equal(prefRes.status, 200);
    const meRes = await amy.client.get("/api/me");
    assert.equal(meRes.status, 200);
    assert.equal((meRes.body as { preferences: { locale: string } }).preferences.locale, "ur");
    assert.equal((meRes.body as { user: { positionId: string } }).user.positionId, testEngId);
  }));

test("v2.1 charging/fuel dual validation (position permission + image receipt)", () =>
  withM2(async ({ h, admin, amy, ben }) => {
    const positions = ((await admin.client.get("/api/admin/positions")).body as {
      positions: Array<{ id: string; code: string | null }>;
    }).positions;
    const driverId = positions.find((p) => p.code === "driver_safety")!.id;
    const testEngId = positions.find((p) => p.code === "test_engineer")!.id;

    assert.equal((await admin.client.req("PATCH", `/api/users/${amy.userId}`, { positionId: driverId })).status, 200);
    assert.equal((await admin.client.req("PATCH", `/api/users/${ben.userId}`, { positionId: testEngId })).status, 200);

    const amyPng = await uploadReceipt(h.base, amy.client, PNG_1X1, "r.png", "image/png");
    const amyPdf = await uploadReceipt(h.base, amy.client, PDF_MIN, "r.pdf", "application/pdf");
    const benPng = await uploadReceipt(h.base, ben.client, PNG_1X1, "r.png", "image/png");

    // Non-driver cannot create charging/fuel -> 403 position_reimbursement_not_allowed
    const denied = await ben.client.post("/api/reimbursements", {
      expenseDate: "2026-12-19",
      category: "charging",
      amountMinor: 1500,
      currency: "GBP",
      description: "v2.1 test",
      receiptFileId: benPng,
    });
    assert.equal(denied.status, 403);
    assert.equal(errCode(denied), "position_reimbursement_not_allowed");

    // Driver without receipt -> 422 receiptFileId
    const noImg = await amy.client.post("/api/reimbursements", {
      expenseDate: "2026-12-19",
      category: "fuel",
      amountMinor: 4200,
      currency: "GBP",
      description: "v2.1 test",
    });
    assert.equal(noImg.status, 422);
    assert.equal(errField(noImg), "receiptFileId");

    // Driver with PDF receipt -> 422 receiptFileId
    const pdfImg = await amy.client.post("/api/reimbursements", {
      expenseDate: "2026-12-19",
      category: "charging",
      amountMinor: 2500,
      currency: "GBP",
      description: "v2.1 test",
      receiptFileId: amyPdf,
    });
    assert.equal(pdfImg.status, 422);
    assert.equal(errField(pdfImg), "receiptFileId");

    // Driver with PNG receipt -> 201
    const okRes = await amy.client.post("/api/reimbursements", {
      expenseDate: "2026-12-19",
      category: "charging",
      amountMinor: 2500,
      currency: "GBP",
      description: "v2.1 test",
      receiptFileId: amyPng,
    });
    assert.equal(okRes.status, 201, JSON.stringify(okRes.body));
    const { id: rId, version: rVer } = (okRes.body as { reimbursement: { id: string; version: number } }).reimbursement;

    // Admin cannot clear receipt on charging reimbursement -> 422
    const clearReceipt = await admin.client.req("PATCH", `/api/admin/reimbursements/${rId}`, { receiptFileId: null });
    assert.equal(clearReceipt.status, 422);

    // Change request clearing receipt on charging -> 422
    const badCr = await amy.client.post("/api/change-requests", {
      targetKind: "reimbursement",
      targetId: rId,
      baseVersion: rVer,
      op: "update",
      reason: "drop receipt",
      proposedDiff: { receiptFileId: null },
    });
    assert.equal(badCr.status, 422);
  }));
