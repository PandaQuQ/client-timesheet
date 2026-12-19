import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { all, get, run } from "./db";
import { PNG_BYTES, at, clockIn, clockOut, defaultProjectFor, errCode, errField, pdfOfSize, upload, uploadPng, withM2 } from "./m2-test-helpers";
import { allKeys, createShare, rawFetch, shareGet, withShare } from "./m4-test-helpers";
import type { Client } from "./test-support";

const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("fake-jpeg")]);
const WEBP_BYTES = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);

const manual = (c: Client, b: Record<string, unknown>, key: string = randomUUID()) => {
  const def = defaultProjectFor(c);
  const body = "projectId" in b || !def ? b : { projectId: def, ...b };
  return c.post("/api/time-entries/manual", body, { headers: { "Idempotency-Key": key } });
};

const errReason = (r: { body?: any }) => r.body?.error?.details?.reason as string | undefined;

test("v1.12 custom clock-in and clock-out: truncation, lookback 30d, 24h cap, overlap, audit meta", async () => {
  await withM2(async ({ h, amy }) => {
    at(h, "2026-12-18T12:00:35.999Z");

    // Invalid format -> 422 at
    const badFmt = await clockIn(amy.client, { at: "2026-12-18 10:00:00" });
    assert.deepEqual([badFmt.status, errCode(badFmt), errField(badFmt)], [422, "validation_failed", "at"]);

    // Future minute -> 422 after_now
    const future = await clockIn(amy.client, { at: "2026-12-18T12:01:00Z" });
    assert.deepEqual([future.status, errField(future), errReason(future)], [422, "at", "after_now"]);

    // Beyond 30 days -> 422 before_lookback
    const tooOld = await clockIn(amy.client, { at: "2026-11-18T11:59:00Z" });
    assert.deepEqual([tooOld.status, errField(tooOld), errReason(tooOld)], [422, "at", "before_lookback"]);

    // Exactly 30 days ago (with seconds truncated to minute) -> 201
    const exact30 = await clockIn(amy.client, { at: "2026-11-18T12:00:59.500Z" });
    assert.equal(exact30.status, 201);
    assert.equal(exact30.body.entry.startedAt, "2026-11-18T12:00:00Z");
    assert.equal(exact30.body.entry.source, "clock");

    // Custom clock-out <= startedAt -> 409 entry_too_short
    const shortOut = await clockOut(amy.client, { at: "2026-11-18T12:00:45Z" });
    assert.deepEqual([shortOut.status, errCode(shortOut)], [409, "entry_too_short"]);

    // Custom clock-out > 24h -> 422 endedAt too_long
    const longOut = await clockOut(amy.client, { at: "2026-11-19T12:01:00Z" });
    assert.deepEqual([longOut.status, errField(longOut), errReason(longOut)], [422, "endedAt", "too_long"]);

    // Custom clock-out exactly 24h (cross-day) -> 200
    const okOut = await clockOut(amy.client, { at: "2026-11-19T12:00:40Z" });
    assert.equal(okOut.status, 200);
    assert.equal(okOut.body.entry.endedAt, "2026-11-19T12:00:00Z");
    assert.equal(okOut.body.entry.durationMinutes, 1440);

    // Custom clock-in overlapping existing closed entry -> 409 entry_overlap
    const overlap = await clockIn(amy.client, { at: "2026-11-19T11:00:00Z" });
    assert.deepEqual([overlap.status, errCode(overlap)], [409, "entry_overlap"]);

    // Audit meta has customTime, startedAt/endedAt, submittedAt
    const audits = all<{ action: string; meta: string | null }>(
      h.s.db,
      "SELECT action, meta FROM audit_log WHERE action IN ('time_entry.clock_in','time_entry.clock_out') ORDER BY at, id",
    );
    assert.equal(audits.length, 2);
    const byAction = new Map(audits.map((x) => [x.action, JSON.parse(x.meta!)]));
    const { requestId: _r1, ...ciMeta } = byAction.get("time_entry.clock_in");
    const { requestId: _r2, ...coMeta } = byAction.get("time_entry.clock_out");
    assert.deepEqual(ciMeta, {
      customTime: true,
      startedAt: "2026-11-18T12:00:00Z",
      submittedAt: "2026-12-18T12:00:35Z",
    });
    assert.deepEqual(coMeta, {
      customTime: true,
      endedAt: "2026-11-19T12:00:00Z",
      submittedAt: "2026-12-18T12:00:35Z",
    });

    // One-click clock-in/out without `at` still allows > 24h shifts
    at(h, "2026-12-10T09:00:00Z");
    assert.equal((await clockIn(amy.client)).status, 201);
    at(h, "2026-12-12T09:00:00Z");
    const longOneClick = await clockOut(amy.client);
    assert.equal(longOneClick.status, 200);
    assert.equal(longOneClick.body.entry.durationMinutes, 2880);
  });
});

test("v1.12 POST /api/time-entries/manual: validation order, idempotency, open-entry coexistence, audit", async () => {
  await withM2(async ({ h, amy }) => {
    at(h, "2026-12-18T12:00:20Z");

    // Missing Idempotency-Key -> 422
    const noKey = await amy.client.post("/api/time-entries/manual", { startedAt: "2026-12-13T09:00:00Z", endedAt: "2026-12-13T10:00:00Z" });
    assert.equal(noKey.status, 400);

    // Validation cases
    const badStart = await manual(amy.client, { startedAt: "nope", endedAt: "2026-12-17T10:00:00Z" });
    assert.deepEqual([badStart.status, errField(badStart)], [422, "startedAt"]);

    const futureEnd = await manual(amy.client, { startedAt: "2026-12-18T11:00:00Z", endedAt: "2026-12-18T12:01:00Z" });
    assert.deepEqual([futureEnd.status, errField(futureEnd), errReason(futureEnd)], [422, "endedAt", "after_now"]);

    const oldStart = await manual(amy.client, { startedAt: "2026-11-18T11:59:00Z", endedAt: "2026-11-18T13:00:00Z" });
    assert.deepEqual([oldStart.status, errField(oldStart), errReason(oldStart)], [422, "startedAt", "before_lookback"]);

    const beforeStart = await manual(amy.client, { startedAt: "2026-12-17T10:00:00Z", endedAt: "2026-12-17T10:00:59Z" });
    assert.deepEqual([beforeStart.status, errField(beforeStart), errReason(beforeStart)], [422, "endedAt", "before_start"]);

    const tooLong = await manual(amy.client, { startedAt: "2026-12-16T09:00:00Z", endedAt: "2026-12-17T09:01:00Z" });
    assert.deepEqual([tooLong.status, errField(tooLong), errReason(tooLong)], [422, "endedAt", "too_long"]);

    // Open entry at 11:00 does NOT block a manual past segment [08:00, 11:00) (half-open touching)
    assert.equal((await clockIn(amy.client, { at: "2026-12-18T11:00:00Z" })).status, 201);
    const key = randomUUID();
    const ok = await manual(amy.client, { startedAt: "2026-12-18T08:00:15Z", endedAt: "2026-12-18T11:00:45Z", note: "补录上午" }, key);
    assert.equal(ok.status, 201);
    assert.equal(ok.body.entry.status, "closed");
    assert.equal(ok.body.entry.source, "manual");
    assert.equal(ok.body.entry.startedAt, "2026-12-18T08:00:00Z");
    assert.equal(ok.body.entry.endedAt, "2026-12-18T11:00:00Z");
    assert.equal(ok.body.entry.durationMinutes, 180);
    assert.equal(ok.body.entry.note, "补录上午");
    assert.deepEqual(ok.body.entry.photos, []);

    // Idempotent replay
    const replay = await manual(amy.client, { startedAt: "2026-12-18T08:00:15Z", endedAt: "2026-12-18T11:00:45Z", note: "补录上午" }, key);
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get("idempotent-replay"), "true");
    assert.deepEqual(replay.body, ok.body);

    // Overlap with open entry [11:00, +inf) -> 409 entry_overlap
    const overlapOpen = await manual(amy.client, { startedAt: "2026-12-18T10:30:00Z", endedAt: "2026-12-18T11:30:00Z" });
    assert.deepEqual([overlapOpen.status, errCode(overlapOpen)], [409, "entry_overlap"]);

    // Audit row time_entry.manual_created
    const a = get<{ action: string; target_id: string; meta: string }>(
      h.s.db,
      "SELECT action, target_id, meta FROM audit_log WHERE action = 'time_entry.manual_created'",
    );
    assert.ok(a);
    assert.equal(a.target_id, ok.body.entry.id);
    const { requestId: _rm, ...mMeta } = JSON.parse(a.meta);
    assert.deepEqual(mMeta, {
      customTime: true,
      startedAt: "2026-12-18T08:00:00Z",
      endedAt: "2026-12-18T11:00:00Z",
      submittedAt: "2026-12-18T12:00:20Z",
    });
  });
});

test("v1.12 clock photos: upload, 1-3 cap, append on clock-out, PDF/dup/other-user/reimb rejection, access control", async () => {
  await withM2(async ({ h, admin, amy, ben }) => {
    at(h, "2026-12-14T09:05:00Z");

    const png1 = await uploadPng(h, amy.client);
    const jpgRes = await upload(h, amy.client, [{ name: "file", filename: "a.jpg", contentType: "image/jpeg", data: JPEG_BYTES }]);
    assert.equal(jpgRes.status, 201);
    const jpgId = jpgRes.body.id as string;

    const webpRes = await upload(h, amy.client, [{ name: "file", filename: "a.webp", contentType: "image/webp", data: WEBP_BYTES }]);
    assert.equal(webpRes.status, 201);
    const webpId = webpRes.body.id as string;

    const png4 = await uploadPng(h, amy.client);
    const pdfRes = await upload(h, amy.client, [{ name: "file", filename: "r.pdf", contentType: "application/pdf", data: pdfOfSize(100) }]);
    assert.equal(pdfRes.status, 201);
    const pdfId = pdfRes.body.id as string;

    const benPng = await uploadPng(h, ben.client);

    // Reject PDF, duplicate, other user's file, > 3
    for (const bad of [[pdfId], [png1, png1], [benPng], [png1, jpgId, webpId, png4]]) {
      const r = await clockIn(amy.client, { photoIds: bad });
      assert.deepEqual([r.status, errField(r)], [422, "photoIds"], JSON.stringify(bad));
    }

    // Attach 2 photos on clock-in
    const ci = await clockIn(amy.client, { photoIds: [png1, jpgId] });
    assert.equal(ci.status, 201);
    assert.deepEqual(ci.body.entry.photos.map((p: any) => [p.id, p.mime]), [
      [png1, "image/png"],
      [jpgId, "image/jpeg"],
    ]);

    // Clock-status returns photos in order
    const st = await amy.client.get("/api/clock/status");
    assert.deepEqual(st.body.open.photos.map((p: any) => p.id), [png1, jpgId]);

    // Clock-out: appending 2 more exceeds 3 -> 422
    at(h, "2026-12-14T09:15:00Z");
    const overCap = await clockOut(amy.client, { photoIds: [webpId, png4] });
    assert.deepEqual([overCap.status, errField(overCap)], [422, "photoIds"]);

    // Clock-out: re-using already attached photo -> 422
    const reused = await clockOut(amy.client, { photoIds: [png1] });
    assert.deepEqual([reused.status, errField(reused)], [422, "photoIds"]);

    // Clock-out: appending 1 more (total 3) -> 200
    const co = await clockOut(amy.client, { photoIds: [webpId] });
    assert.equal(co.status, 200);
    assert.deepEqual(co.body.entry.photos.map((p: any) => p.id), [png1, jpgId, webpId]);

    // File already attached to time_entry cannot be used as reimbursement receipt
    const reimbWithPhoto = await amy.client.post("/api/reimbursements", {
      amountMinor: 500,
      currency: "GBP",
      expenseDate: "2026-12-14",
      description: "lunch",
      category: "meals",
      receiptFileId: png1,
    });
    assert.deepEqual([reimbWithPhoto.status, errField(reimbWithPhoto)], [422, "receiptFileId"]);

    // File already attached to reimbursement cannot be used as clock photo
    const reimb = await amy.client.post("/api/reimbursements", {
      amountMinor: 500,
      currency: "GBP",
      expenseDate: "2026-12-18",
      description: "lunch",
      category: "meals",
      receiptFileId: png4,
    });
    assert.equal(reimb.status, 201);
    const manualWithReceipt = await manual(amy.client, {
      startedAt: "2026-12-13T09:00:00Z",
      endedAt: "2026-12-13T10:00:00Z",
      photoIds: [png4],
    });
    assert.deepEqual([manualWithReceipt.status, errField(manualWithReceipt)], [422, "photoIds"]);

    // GET /api/files/:id: owner & admin can read, other employee gets 404
    const getFile = (c: Client, fid: string) => fetch(h.base + "/api/files/" + fid, { headers: { Cookie: c.cookie ?? "" } });
    assert.equal((await getFile(amy.client, png1)).status, 200);
    assert.equal((await getFile(admin.client, png1)).status, 200);
    assert.equal((await getFile(ben.client, png1)).status, 404);
  });
});

test("v1.12 share page persistent shareUrl (token_enc) and showPhotos + GET /api/share/:token/photos/:photoId", async () => {
  await withShare(async (t) => {
    at(t.h, "2026-12-14T09:00:00Z");

    // Amy: closed entry inside [2026-12-08, 2026-12-13] with 1 PNG photo
    const inRangePhoto = await uploadPng(t.h, t.amy.client);
    const m1 = await manual(t.amy.client, {
      startedAt: "2026-12-10T09:00:00Z",
      endedAt: "2026-12-10T11:00:00Z",
      photoIds: [inRangePhoto],
    });
    assert.equal(m1.status, 201);

    // Amy: closed entry OUTSIDE range with photo
    const outRangePhoto = await uploadPng(t.h, t.amy.client);
    const m2 = await manual(t.amy.client, {
      startedAt: "2026-12-01T09:00:00Z",
      endedAt: "2026-12-01T11:00:00Z",
      photoIds: [outRangePhoto],
    });
    assert.equal(m2.status, 201);

    // Amy: open entry inside range with photo
    const openPhoto = await uploadPng(t.h, t.amy.client);
    assert.equal((await clockIn(t.amy.client, { at: "2026-12-12T09:00:00Z", photoIds: [openPhoto] })).status, 201);

    // Ben: closed entry inside range with photo, NOT included in share page
    const benPhoto = await uploadPng(t.h, t.ben.client);
    assert.equal(
      (await manual(t.ben.client, { startedAt: "2026-12-10T09:00:00Z", endedAt: "2026-12-10T10:00:00Z", photoIds: [benPhoto] })).status,
      201,
    );

    // Invalid showPhotos rejected
    const badShow = await createShare(t, { userIds: [t.amy.userId], from: "2026-12-08", to: "2026-12-13", showPhotos: "yes" });
    assert.deepEqual([badShow.status, errField(badShow)], [422, "showPhotos"]);

    // Create share page with default showPhotos = false
    const created = await createShare(t, { userIds: [t.amy.userId], from: "2026-12-08", to: "2026-12-13" });
    assert.equal(created.status, 201);
    const { id, token, url } = created.body as { id: string; token: string; url: string };

    // DB stores token_enc (encrypted, never plaintext token)
    const row = get<{ token_enc: string | null; show_photos: number }>(t.h.s.db, "SELECT token_enc, show_photos FROM share_pages WHERE id = ?", id)!;
    assert.ok(row.token_enc && !row.token_enc.includes(token));
    assert.equal(row.show_photos, 0);

    // GET /api/share-pages returns shareUrl matching created url and showPhotos: false
    const list1 = await t.admin.client.get("/api/share-pages");
    assert.equal(list1.body.items[0].shareUrl, url);
    assert.equal(list1.body.items[0].showPhotos, false);

    // When showPhotos is false: GET /api/share/:token omits slice.photos, photo endpoint returns 404
    const pubOff = await shareGet(t.h, token);
    assert.equal(pubOff.status, 200);
    assert.equal(pubOff.json.page.showPhotos, false);
    assert.equal("photos" in pubOff.json.users[0].days[0].slices[0], false);

    const photoOff = await rawFetch(t.h, `/api/share/${token}/photos/${inRangePhoto}`);
    const unknown404 = await shareGet(t.h, "nonexistent-token-123");
    assert.equal(photoOff.status, 404);
    assert.equal(photoOff.text, unknown404.text);

    // PATCH showPhotos -> true (audited)
    const patched = await t.admin.client.req("PATCH", "/api/share-pages/" + id, { showPhotos: true });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.showPhotos, true);
    assert.equal(patched.body.shareUrl, url);

    const pubOn = await shareGet(t.h, token);
    assert.equal(pubOn.status, 200);
    assert.equal(pubOn.json.page.showPhotos, true);
    assert.deepEqual(pubOn.json.users[0].days[0].slices[0].photos, [{ id: inRangePhoto, mime: "image/png" }]);
    // Key-name contract check (no money/email/etc.)
    const badKeys = allKeys(pubOn.json).filter((k) => /amount|rate|currency|pay|cost|price|money|email|reimb/i.test(k) && k !== "generatedAt");
    assert.deepEqual(badKeys, []);

    // GET /api/share/:token/photos/:photoId succeeds for in-range closed photo with exact headers
    const photoOk = await fetch(t.h.base + `/api/share/${token}/photos/${inRangePhoto}`);
    assert.equal(photoOk.status, 200);
    assert.equal(photoOk.headers.get("content-type"), "image/png");
    assert.equal(photoOk.headers.get("content-disposition"), "inline");
    assert.equal(photoOk.headers.get("cache-control"), "no-store");
    assert.equal(photoOk.headers.get("referrer-policy"), "no-referrer");
    assert.equal(photoOk.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(photoOk.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await photoOk.arrayBuffer()), PNG_BYTES);

    // Out-of-range, open entry, unselected user, unknown photo -> all 404
    for (const pid of [outRangePhoto, openPhoto, benPhoto, "01NONEXISTENT0000000000000"]) {
      const r = await rawFetch(t.h, `/api/share/${token}/photos/${pid}`);
      assert.equal(r.status, 404, pid);
      assert.equal(r.text, unknown404.text);
    }

    // Revoke page -> photo immediately 404, but admin list STILL returns shareUrl
    assert.equal((await t.admin.client.post(`/api/share-pages/${id}/revoke`, {})).status, 204);
    assert.equal((await rawFetch(t.h, `/api/share/${token}/photos/${inRangePhoto}`)).status, 404);
    const listAfterRevoke = await t.admin.client.get("/api/share-pages");
    assert.equal(listAfterRevoke.body.items[0].shareUrl, url);

    // Legacy page with token_enc = NULL -> shareUrl is null
    run(t.h.s.db, "UPDATE share_pages SET token_enc = NULL WHERE id = ?", id);
    const listLegacy = await t.admin.client.get("/api/share-pages");
    assert.equal(listLegacy.body.items[0].shareUrl, null);
  });
});
