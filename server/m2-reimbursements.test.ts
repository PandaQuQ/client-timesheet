import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PNG_BYTES, at, errCode, errField, pdfOfSize, upload, uploadPng, withM2, type M2 } from "./m2-test-helpers";

const claim = (t: M2, extra: Record<string, unknown> = {}, c = t.amy.client) =>
  c.post("/api/reimbursements", { amountMinor: 1250, currency: "GBP", expenseDate: "2026-12-10", description: "Train", category: "transport", ...extra });

test("create: 201 {reimbursement}, validation (amount range, currency, real dates, future allowed), receipts must be the owner's", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const r = await claim(t);
    assert.equal(r.status, 201);
    assert.deepEqual(
      [r.body.reimbursement.status, r.body.reimbursement.amountMinor, r.body.reimbursement.version, r.body.reimbursement.latestChangeRequest, r.body.reimbursement.receiptFileId],
      ["submitted", 1250, 1, null, null],
    );
    assert.deepEqual([r.body.reimbursement.category, r.body.reimbursement.receipt], ["transport", null]);
    assert.equal(errField(await t.amy.client.post("/api/reimbursements", { amountMinor: 1, currency: "GBP", expenseDate: "2026-12-10", description: "x" })), "category", "category is required (v1.5)");
    assert.equal(errField(await claim(t, { category: "fun" })), "category");
    for (const [k, v] of [["amountMinor", 0], ["amountMinor", 100_000_001], ["amountMinor", 1.5], ["currency", "gbp"], ["expenseDate", "2026-02-30"], ["description", " "], ["description", "x".repeat(301)]] as const) {
      assert.equal(errField(await claim(t, { [k]: v })), k, k + "=" + v);
    }
    assert.equal(errField(await claim(t, { status: "approved" })), "status", "no mass assignment");
    assert.equal((await claim(t, { expenseDate: "2027-01-31", amountMinor: 100_000_000 })).status, 201, "future date and max amount allowed");
    const benFile = await uploadPng(t.h, t.ben.client);
    assert.equal(errField(await claim(t, { receiptFileId: benFile })), "receiptFileId");
    assert.equal(errField(await claim(t, { receiptFileId: "01NOPE" })), "receiptFileId");
    const amyFile = await uploadPng(t.h, t.amy.client);
    const withReceipt = (await claim(t, { receiptFileId: amyFile })).body.reimbursement;
    assert.deepEqual([withReceipt.receiptFileId, withReceipt.receipt], [amyFile, { mime: "image/png", sizeBytes: 19 }]);
    assert.deepEqual((await t.amy.client.get("/api/reimbursements/" + withReceipt.id)).body.receipt, { mime: "image/png", sizeBytes: 19 });
  }));

test("amounts are only visible to the owner and admins", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const mine = (await claim(t)).body.reimbursement;
    await claim(t, {}, t.ben.client);
    assert.equal((await t.ben.client.get("/api/reimbursements/" + mine.id)).status, 404);
    assert.equal((await t.ben.client.get("/api/reimbursements?userId=" + t.amy.userId)).status, 404);
    const benList = await t.ben.client.get("/api/reimbursements");
    assert.ok(benList.body.items.every((x: { userId: string }) => x.userId === t.ben.userId));
    assert.equal((await t.amy.client.get("/api/reimbursements/" + mine.id)).body.amountMinor, 1250);
    assert.equal((await t.admin.client.get("/api/reimbursements")).body.items.length, 2);
    assert.equal((await t.admin.client.get("/api/reimbursements?userId=" + t.amy.userId)).body.items.length, 1);
    const totals = await t.amy.client.get("/api/me/totals?from=2026-12-01&to=2026-12-14");
    assert.ok(!/amount/i.test(JSON.stringify(totals.body)), "totals carry durations only");
  }));

test("void (G1): approving op=void sets status void, version+1, hidden by default; admin actions on void are 422 status", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const r = (await claim(t)).body.reimbursement;
    const cr = (await t.amy.client.post("/api/change-requests", { targetKind: "reimbursement", targetId: r.id, op: "void", proposedDiff: {}, reason: "duplicate" })).body.changeRequest;
    assert.equal((await t.amy.client.get("/api/reimbursements")).body.items[0].latestChangeRequest.status, "pending");
    const ok = await t.admin.client.post("/api/change-requests/" + cr.id + "/approve", {});
    assert.deepEqual([ok.body.changeRequest.appliedAfter.status, ok.body.changeRequest.appliedAfter.version], ["void", 2]);
    assert.equal((await t.amy.client.get("/api/reimbursements")).body.items.length, 0);
    assert.equal((await t.admin.client.get("/api/reimbursements")).body.items.length, 0);
    assert.equal((await t.amy.client.get("/api/reimbursements?status=void")).body.items[0].id, r.id);
    const own = await t.amy.client.get("/api/reimbursements/" + r.id);
    assert.deepEqual([own.status, own.body.status, own.body.latestChangeRequest.status], [200, "void", "approved"]);
    assert.equal(errField(await t.admin.client.req("PATCH", "/api/admin/reimbursements/" + r.id, { amountMinor: 5, reason: "r" })), "status");
    assert.equal(errField(await t.admin.client.post("/api/admin/reimbursements/" + r.id + "/decision", { decision: "approved" })), "status");
    assert.equal(errField(await t.amy.client.post("/api/change-requests", { targetKind: "reimbursement", targetId: r.id, op: "update", proposedDiff: { amountMinor: 5 }, reason: "r" })), "targetId");
  }));

test("update requests, admin edits and repeatable decisions (each audited, version+1); no self-decision", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const r = (await claim(t)).body.reimbursement;
    const bad = await t.amy.client.post("/api/change-requests", { targetKind: "reimbursement", targetId: r.id, op: "update", proposedDiff: { startedAt: "x" }, reason: "r" });
    assert.equal(errField(bad), "proposedDiff");
    const cr = (await t.amy.client.post("/api/change-requests", { targetKind: "reimbursement", targetId: r.id, op: "update", proposedDiff: { amountMinor: 1500 }, reason: "typo" })).body.changeRequest;
    const ap = await t.admin.client.post("/api/change-requests/" + cr.id + "/approve", {});
    assert.deepEqual([ap.body.changeRequest.appliedBefore.amountMinor, ap.body.changeRequest.appliedAfter.amountMinor], [1250, 1500]);
    const d1 = await t.admin.client.post("/api/admin/reimbursements/" + r.id + "/decision", { decision: "approved", note: "ok" });
    assert.deepEqual([d1.body.status, d1.body.decidedBy, d1.body.decisionNote, d1.body.version, d1.body.latestChangeRequest.status], ["approved", t.admin.userId, "ok", 3, "approved"]);
    const d2 = await t.admin.client.post("/api/admin/reimbursements/" + r.id + "/decision", { decision: "rejected" });
    assert.deepEqual([d2.body.status, d2.body.version, d2.body.decisionNote], ["rejected", 4, null]);
    const edit = await t.admin.client.req("PATCH", "/api/admin/reimbursements/" + r.id, { description: "Train to client", category: "other", reason: "clarify" });
    assert.deepEqual([edit.status, edit.body.description, edit.body.category, edit.body.version], [200, "Train to client", "other", 5]);
    assert.equal(errField(await t.admin.client.req("PATCH", "/api/admin/reimbursements/" + r.id, { category: "fun", reason: "r" })), "category");
    assert.equal(errField(await t.admin.client.req("PATCH", "/api/admin/reimbursements/" + r.id, { reason: "r" })), "body");
    assert.equal(errField(await t.admin.client.req("PATCH", "/api/admin/reimbursements/" + r.id, { amountMinor: 5 })), "reason");
    const actions = (await t.admin.client.get("/api/admin/audit-log?targetKind=reimbursement&targetId=" + r.id)).body.items.map((x: { action: string }) => x.action);
    for (const a of ["reimbursement.submitted", "change_request.approved", "reimbursement.approved", "reimbursement.rejected", "reimbursement.admin_edited"]) assert.ok(actions.includes(a), a);
    const own = (await claim(t, {}, t.admin.client)).body.reimbursement;
    for (const decision of ["approved", "rejected"]) {
      const self = await t.admin.client.post("/api/admin/reimbursements/" + own.id + "/decision", { decision });
      assert.deepEqual([self.status, errCode(self)], [403, "self_approval_forbidden"], "own reimbursement: " + decision);
    }
    assert.equal((await t.admin.client.get("/api/reimbursements/" + own.id)).body.status, "submitted", "nothing decided");
    assert.equal((await t.amy.client.post("/api/admin/reimbursements/" + r.id + "/decision", { decision: "approved" })).status, 404);
  }));

test("receipt upload (G3): stored as files/<ULID> with mode 0600, downloaded as receipt-<id>.<ext>, owner or admin only", () =>
  withM2(async (t) => {
    const up = await upload(t.h, t.amy.client, [{ name: "file", filename: "../../etc/passwd.png", contentType: "application/octet-stream", data: PNG_BYTES }]);
    assert.equal(up.status, 201);
    assert.deepEqual(Object.keys(up.body).sort(), ["id", "mime", "sizeBytes"]);
    assert.deepEqual([up.body.mime, up.body.sizeBytes], ["image/png", PNG_BYTES.length]);
    const row = t.h.s.db.prepare("SELECT storage_key FROM files WHERE id = ?").get(up.body.id) as { storage_key: string };
    assert.equal(row.storage_key, "files/" + up.body.id);
    const onDisk = path.join(t.h.s.config.filesDir, up.body.id);
    assert.equal(fs.statSync(onDisk).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(t.h.s.config.filesDir), [up.body.id], "client filename never used");

    const res = await fetch(t.h.base + "/api/files/" + up.body.id, { headers: { Cookie: t.amy.client.cookie! } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("content-disposition"), 'attachment; filename="receipt-' + up.body.id + '.png"');
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG_BYTES);
    assert.equal((await t.ben.client.get("/api/files/" + up.body.id)).status, 404);
    assert.equal((await fetch(t.h.base + "/api/files/" + up.body.id, { headers: { Cookie: t.admin.client.cookie! } })).status, 200);
  }));

test("receipt limits: 5 MiB exactly is fine, one byte more is 413; type by magic bytes (415); part rules (422 file)", () =>
  withM2(async (t) => {
    const c = t.amy.client;
    const exact = await upload(t.h, c, [{ name: "file", filename: "a.pdf", data: pdfOfSize(5_242_880) }]);
    assert.deepEqual([exact.status, exact.body.mime, exact.body.sizeBytes], [201, "application/pdf", 5_242_880]);
    const big = await upload(t.h, c, [{ name: "file", filename: "a.pdf", data: pdfOfSize(5_242_881) }]);
    assert.deepEqual([big.status, errCode(big)], [413, "file_too_large"]);
    const text = await upload(t.h, c, [{ name: "file", filename: "a.png", contentType: "image/png", data: "hello, not an image" }]);
    assert.deepEqual([text.status, errCode(text)], [415, "unsupported_file_type"]);
    assert.equal(errCode(await upload(t.h, c, [{ name: "file", filename: "e.png", data: "" }])), "unsupported_file_type");
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
    assert.equal((await upload(t.h, c, [{ name: "file", filename: "w", data: webp }])).body.mime, "image/webp");
    assert.equal((await upload(t.h, c, [{ name: "file", filename: "j", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) }])).body.mime, "image/jpeg");
    for (const parts of [
      [],
      [{ name: "note", data: "hi" }],
      [{ name: "receipt", filename: "a.png", data: PNG_BYTES }],
      [{ name: "file", filename: "a.png", data: PNG_BYTES }, { name: "file", filename: "b.png", data: PNG_BYTES }],
      [{ name: "file", filename: "a.png", data: PNG_BYTES }, { name: "note", data: "hi" }],
    ]) {
      const r = await upload(t.h, c, parts);
      assert.deepEqual([r.status, errField(r)], [422, "file"], JSON.stringify(parts.map((p) => p.name)));
    }
    const json = await c.post("/api/files", { file: "x" });
    assert.deepEqual([json.status, errField(json)], [422, "file"]);
  }));

test("oversized upload: 413 and nothing left in FILES_DIR; a large body is cut off early, not buffered whole", () =>
  withM2(async (t) => {
    const dir = t.h.s.config.filesDir;
    const before = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    const big = await upload(t.h, t.amy.client, [{ name: "file", filename: "big.pdf", data: pdfOfSize(5_242_881) }]);
    assert.deepEqual([big.status, errCode(big)], [413, "file_too_large"]);
    const huge = await upload(t.h, t.amy.client, [{ name: "file", filename: "huge.pdf", data: pdfOfSize(20 * 1024 * 1024) }]);
    assert.deepEqual([huge.status, errCode(huge)], [413, "file_too_large"]);
    const extra = await upload(t.h, t.amy.client, [
      { name: "file", filename: "a.png", data: PNG_BYTES },
      { name: "file", filename: "b.png", data: PNG_BYTES },
    ]);
    assert.deepEqual([extra.status, errField(extra)], [422, "file"], "extra part after the file");
    const field = await upload(t.h, t.amy.client, [
      { name: "file", filename: "a.png", data: PNG_BYTES },
      { name: "note", data: "hi" },
    ]);
    assert.deepEqual([field.status, errField(field)], [422, "file"], "extra field after the file");
    const after = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
    assert.deepEqual(after, before, "no file remains in FILES_DIR");
    assert.equal((t.h.s.db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n, 0);
  }));

test("admin reimbursement PATCH no-op -> 422 body, no audit row, no version bump; mixed -> audit only changed fields", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const r = (await claim(t)).body.reimbursement;
    const path = "/api/admin/reimbursements/" + r.id;
    const edits = () => (t.h.s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'reimbursement.admin_edited' AND target_id = ?").get(r.id) as { n: number }).n;
    const noop = await t.admin.client.req("PATCH", path, { amountMinor: 1250, currency: "GBP", description: "Train", category: "transport", reason: "same" });
    assert.deepEqual([noop.status, errField(noop)], [422, "body"]);
    assert.equal(edits(), 0);
    assert.equal((await t.amy.client.get("/api/reimbursements/" + r.id)).body.version, 1);
    t.h.clock.advance(60_000);
    const mixed = await t.admin.client.req("PATCH", path, { amountMinor: 1250, category: "meals", description: "Train", reason: "wrong category" });
    assert.deepEqual([mixed.status, mixed.body.category, mixed.body.version], [200, "meals", 2]);
    const row = (await t.admin.client.get("/api/admin/audit-log?action=reimbursement.admin_edited&targetId=" + r.id)).body.items[0];
    assert.deepEqual(row.before, { category: "transport" });
    assert.deepEqual(row.after, { category: "meals" });
  }));
