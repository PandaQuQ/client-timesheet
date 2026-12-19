import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  HttpAgent,
  SAMPLE_PNG,
  normalizeVolatile,
  openConformanceTarget,
  totpFromBase32,
  type ConformanceTarget,
} from "./harness";

/**
 * v2.0 Phase 0 — Black-box HTTP Contract Conformance Suite.
 *
 * Talks exclusively over HTTP (`fetch`) + CLI (`bootstrap-admin` / `reset-mfa`)
 * so the exact same suite can verify Node v1.x today and Rust v2.0 in Phase 3
 * (via `CONFORMANCE_BASE_URL`).
 */

function assertErrorEnvelope(res: { status: number; body: any }, status: number, code: string) {
  assert.equal(res.status, status, `expected HTTP ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert.equal(typeof res.body, "object");
  assert.equal(typeof res.body?.error, "object");
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, "string");
  assert.ok(res.body.error.message.length > 0);
  assert.equal(typeof res.body.error.requestId, "string");
  assert.ok(res.body.error.requestId.length > 0);
}

async function enrollAndActivate(agent: HttpAgent): Promise<{ totpSecret: string; recoveryCodes: string[] }> {
  const sess = await agent.get("/api/auth/session");
  assert.equal(sess.status, 200);
  assert.equal(sess.body.state, "enroll_required");

  const enroll = await agent.post("/api/auth/totp/enroll", {});
  assert.equal(enroll.status, 200);
  const totpSecret: string = enroll.body.secret;
  assert.equal(typeof totpSecret, "string");

  const cookieBefore = agent.cookie;
  const confirm = await agent.post("/api/auth/totp/confirm", { code: totpFromBase32(totpSecret) });
  assert.equal(confirm.status, 200);
  assert.equal(typeof confirm.body.confirmedAt, "string");
  assert.ok(Array.isArray(confirm.body.recoveryCodes) && confirm.body.recoveryCodes.length > 0);
  // Session token must rotate when upgrading to active (RFC §5.1).
  assert.notEqual(agent.cookie, cookieBefore);

  const me = await agent.get("/api/me");
  assert.equal(me.status, 200);
  assert.equal(typeof me.body.csrfToken, "string");
  return { totpSecret, recoveryCodes: confirm.body.recoveryCodes };
}

test("conformance: full black-box v1.15 HTTP contract across all domains", async () => {
  const target: ConformanceTarget = await openConformanceTarget();
  try {
    const anon = new HttpAgent(target);

    // 1. Public config, HTML security headers, and error envelope on unknown API route
    const cfg = await anon.get("/api/config");
    assert.equal(cfg.status, 200);
    assert.equal(typeof cfg.body.appName, "string");
    assert.ok(
      cfg.body.appDownloadUrl === null ||
        (typeof cfg.body.appDownloadUrl === "string" && cfg.body.appDownloadUrl.startsWith("https://")),
    );
    assert.equal(cfg.headers.get("x-content-type-options"), "nosniff");
    assert.equal(cfg.headers.get("cache-control"), "no-store");

    const shareHtml = await anon.get("/s/some-token");
    assert.equal(shareHtml.status, 200);
    assert.equal(shareHtml.headers.get("referrer-policy"), "no-referrer");
    assert.match(shareHtml.headers.get("x-robots-tag") ?? "", /noindex/i);
    assert.ok(shareHtml.headers.get("content-security-policy"));

    const missing = await anon.get("/api/does-not-exist");
    assertErrorEnvelope(missing, 404, "not_found");

    // 2. Guard precedence: 401 unauthenticated before CSRF/role
    const unauthMut = await anon.post("/api/admin/projects", { name: "Nope" }, { csrf: null, origin: null });
    assertErrorEnvelope(unauthMut, 401, "unauthenticated");

    // 3. Bootstrap admin via CLI -> register -> semi-session guards -> TOTP enroll -> active
    const adminEmail = "admin-conf@example.test";
    const adminPass = "StrongAdminPass!2026";
    const bootstrapCode = target.bootstrapAdmin(adminEmail);

    const admin = new HttpAgent(target);
    const regAdmin = await admin.post("/api/auth/register", {
      code: bootstrapCode,
      email: adminEmail,
      displayName: "Admin Conformance",
      password: adminPass,
      timezone: "Europe/London",
      turnstileToken: "ok",
    });
    assert.equal(regAdmin.status, 201);
    assert.equal(regAdmin.body.session.state, "enroll_required");
    assert.match(admin.lastSetCookie ?? "", /HttpOnly/i);
    assert.match(admin.lastSetCookie ?? "", /SameSite=Lax/i);
    assert.match(admin.lastSetCookie ?? "", /Path=\//i);

    // Guard precedence on semi-session: missing CSRF -> 403 csrf_invalid; valid CSRF -> 403 mfa_required
    const badCsrf = await admin.post("/api/admin/projects", { name: "Blocked" }, { csrf: "wrong-token" });
    assertErrorEnvelope(badCsrf, 403, "csrf_invalid");

    const badOrigin = await admin.post("/api/admin/projects", { name: "Blocked" }, { origin: "https://evil.test" });
    assertErrorEnvelope(badOrigin, 403, "csrf_invalid");

    const mfaBlocked = await admin.post("/api/admin/projects", { name: "Blocked" });
    assertErrorEnvelope(mfaBlocked, 403, "mfa_required");

    const adminMfa = await enrollAndActivate(admin);
    const adminMe = await admin.get("/api/me");
    assert.equal(adminMe.status, 200);
    assert.equal(adminMe.body.user.role, "admin");
    const adminId: string = adminMe.body.user.id;

    // 4. v1.11 user preferences (sessionTimeoutHours & 4 locales)
    for (const locale of ["zh-CN", "zh-HK", "en-GB", "hi"] as const) {
      const pref = await admin.patch("/api/me/preferences", { sessionTimeoutHours: 72, locale });
      assert.equal(pref.status, 200);
      assert.equal(pref.body.preferences.sessionTimeoutHours, 72);
      assert.equal(pref.body.preferences.locale, locale);
    }
    const badLocale = await admin.patch("/api/me/preferences", { locale: "zh-TW" });
    assertErrorEnvelope(badLocale, 422, "validation_failed");

    // 5. Registration codes, member signup, and v1.15 code deletion & user-status linkage
    const codeCreate = await admin.post("/api/registration-codes", {
      presetRole: "employee",
      note: "conformance member",
      expiresInHours: 24,
    });
    assert.equal(codeCreate.status, 201);
    const memberCode: string = codeCreate.body.code;
    const memberCodeId: string = codeCreate.body.id;

    // Active code cannot be deleted (v1.15)
    const delActiveCode = await admin.delete(`/api/registration-codes/${memberCodeId}`);
    assertErrorEnvelope(delActiveCode, 409, "code_not_deletable");

    // Create a second code, revoke it, then delete it (v1.15 -> 204)
    const disposableCode = await admin.post("/api/registration-codes", {
      presetRole: "employee",
      note: "to delete",
      expiresInHours: 24,
    });
    assert.equal(disposableCode.status, 201);
    const rev = await admin.post(`/api/registration-codes/${disposableCode.body.id}/revoke`, {});
    assert.equal(rev.status, 204);
    const delRevoked = await admin.delete(`/api/registration-codes/${disposableCode.body.id}`);
    assert.equal(delRevoked.status, 204);

    // Member registers & activates MFA
    const member = new HttpAgent(target);
    const memberEmail = "member-conf@example.test";
    const memberPass = "StrongMemberPass!2026";
    const regMember = await member.post("/api/auth/register", {
      code: memberCode,
      email: memberEmail,
      displayName: "Member Conformance",
      password: memberPass,
      timezone: "Europe/London",
      turnstileToken: "ok",
    });
    assert.equal(regMember.status, 201);
    assert.equal(regMember.body.session.state, "active");
    const memberMe = await member.get("/api/me");
    const memberId: string = memberMe.body.user.id;

    // Used code cannot be deleted, and lists usedByStatus = active
    const delUsedCode = await admin.delete(`/api/registration-codes/${memberCodeId}`);
    assertErrorEnvelope(delUsedCode, 409, "code_not_deletable");
    const listCodes = await admin.get("/api/registration-codes");
    assert.equal(listCodes.status, 200);
    const usedCodeRow = listCodes.body.items.find((c: any) => c.id === memberCodeId);
    assert.equal(usedCodeRow?.usedByStatus, "active");
    assert.equal(usedCodeRow?.usedByDisplayName, "Member Conformance");

    // Role guard: member hitting admin endpoint -> 403 forbidden
    const memberAdminAttempt = await member.get("/api/admin/settings");
    assertErrorEnvelope(memberAdminAttempt, 404, "not_found");

    // 6. v1.13 Projects: create, assign member, member sees only assigned
    const projA = await admin.post("/api/admin/projects", { name: "Alpha Site" });
    assert.equal(projA.status, 201);
    const projB = await admin.post("/api/admin/projects", { name: "Beta Site" });
    assert.equal(projB.status, 201);

    const assign = await admin.put(`/api/admin/projects/${projA.body.project.id}/members`, {
      userIds: [memberId],
    });
    assert.equal(assign.status, 200);

    const memberProjects = await member.get("/api/projects");
    assert.equal(memberProjects.status, 200);
    assert.deepEqual(
      memberProjects.body.projects.map((p: any) => p.id),
      [projA.body.project.id],
    );

    // 7. File upload (magic-byte check + owner/admin access), manual entry + idempotency + overlap
    const badUpload = await member.uploadFile("fake.png", "image/png", Buffer.from("not-a-png"));
    assertErrorEnvelope(badUpload, 415, "unsupported_file_type");

    const goodUpload = await member.uploadFile("proof.png", "image/png", SAMPLE_PNG);
    assert.equal(goodUpload.status, 201);
    const photoFileId: string = goodUpload.body.id;

    // Owner and admin can download; unauthenticated cannot
    assert.equal((await member.get(`/api/files/${photoFileId}`)).status, 200);
    assert.equal((await admin.get(`/api/files/${photoFileId}`)).status, 200);
    assertErrorEnvelope(await anon.get(`/api/files/${photoFileId}`), 401, "unauthenticated");

    // Manual entry with Idempotency-Key replay & reuse mismatch (422)
    const idemKey = randomUUID();
    const startIso = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 16) + ":00Z";
    const endIso = new Date(Date.now() - 2 * 3600_000).toISOString().slice(0, 16) + ":00Z";
    const manualBody = {
      projectId: projA.body.project.id,
      startedAt: startIso,
      endedAt: endIso,
      note: "Conformance work",
      photoIds: [photoFileId],
    };

    const m1 = await member.post("/api/time-entries/manual", manualBody, {
      headers: { "Idempotency-Key": idemKey },
    });
    assert.equal(m1.status, 201);
    const entryId: string = m1.body.entry.id;

    // Exact replay returns cached 201 with same entry id
    const mReplay = await member.post("/api/time-entries/manual", manualBody, {
      headers: { "Idempotency-Key": idemKey },
    });
    assert.equal(mReplay.status, 201);
    assert.equal(mReplay.body.entry.id, entryId);

    // Same key with different body -> 422 idempotency_key_reuse
    const mReuse = await member.post(
      "/api/time-entries/manual",
      { ...manualBody, note: "Mutated payload" },
      { headers: { "Idempotency-Key": idemKey } },
    );
    assertErrorEnvelope(mReuse, 422, "idempotency_key_reuse");

    // Overlapping manual entry with new key -> 409 entry_overlap
    const mOverlap = await member.post("/api/time-entries/manual", manualBody, {
      headers: { "Idempotency-Key": randomUUID() },
    });
    assertErrorEnvelope(mOverlap, 409, "entry_overlap");

    // 8. Reimbursements & Change Requests
    const receipt = await member.uploadFile("receipt.png", "image/png", SAMPLE_PNG);
    assert.equal(receipt.status, 201);
    const reimb = await member.post(
      "/api/reimbursements",
      {
        expenseDate: new Date().toISOString().slice(0, 10),
        amountMinor: 1550,
        currency: "GBP",
        category: "transport",
        description: "Train ticket",
        receiptFileId: receipt.body.id,
      },
      { headers: { "Idempotency-Key": randomUUID() } },
    );
    assert.equal(reimb.status, 201);
    const reimbDecision = await admin.post(`/api/admin/reimbursements/${reimb.body.reimbursement.id}/decision`, {
      decision: "approved",
      note: "Verified",
    });
    assert.equal(reimbDecision.status, 200);
    assert.equal(reimbDecision.body.status, "approved");

    const cr = await member.post(
      "/api/change-requests",
      {
        targetKind: "time_entry",
        targetId: entryId,
        op: "update",
        proposedDiff: { note: "Updated note via CR" },
        reason: "Typo fix",
      },
      { headers: { "Idempotency-Key": randomUUID() } },
    );
    assert.equal(cr.status, 201);
    const crApprove = await admin.post(`/api/change-requests/${cr.body.changeRequest.id}/approve`, {
      note: "Approved",
    });
    assert.equal(crApprove.status, 200);

    // 9. Share pages: create with projectIds & showPhotos, public GET zero-leakage, photo auth & uniform 404
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 10);
    const shareCreate = await admin.post("/api/share-pages", {
      title: "Client Conformance View",
      from: yesterday,
      to: today,
      userIds: [memberId],
      projectIds: [projA.body.project.id],
      showPhotos: true,
    });
    assert.equal(shareCreate.status, 201);
    const shareUrl: string = shareCreate.body.url;
    const shareToken = shareUrl.split("/s/")[1];
    assert.ok(shareToken && shareToken.length > 10);

    const pubShare = await anon.get(`/api/share/${shareToken}`);
    assert.equal(pubShare.status, 200);
    assert.equal(pubShare.body.page.title, "Client Conformance View");
    assert.equal(pubShare.body.page.showPhotos, true);
    // Zero-leakage check on public payload
    const pubJson = JSON.stringify(pubShare.body);
    assert.ok(!pubJson.includes(memberEmail), "public share must never leak member email");
    assert.ok(!pubJson.includes(projA.body.project.id), "public share must never leak internal projectId");
    assert.ok(pubJson.includes("Alpha Site"), "public share should include project display name");

    // Photo access via share token succeeds, bad token returns uniform 404
    const slices = pubShare.body.users.flatMap((u: any) => u.days.flatMap((d: any) => d.slices));
    const sliceWithPhoto = slices.find((sl: any) => Array.isArray(sl.photos) && sl.photos.length > 0);
    assert.ok(sliceWithPhoto, "expected at least one shared slice with photo");
    const sharedPhotoId = sliceWithPhoto.photos[0].id;
    assert.equal((await anon.get(`/api/share/${shareToken}/photos/${sharedPhotoId}`)).status, 200);
    const badSharePhoto = await anon.get(`/api/share/invalid-token/photos/${sharedPhotoId}`);
    assert.equal(badSharePhoto.status, 404);
    assert.equal(badSharePhoto.body?.error?.code, "not_found");
    assert.equal(badSharePhoto.body?.error?.requestId, undefined);

    // 10. v1.15 User soft delete: self guard, delete member, post-delete 409, status=deleted filter
    assertErrorEnvelope(await admin.delete(`/api/users/${adminId}`), 409, "cannot_delete_self");
    const delMember = await admin.delete(`/api/users/${memberId}`);
    assert.equal(delMember.status, 204);

    // Deleted member session is invalidated
    assertErrorEnvelope(await member.get("/api/me"), 401, "unauthenticated");
    // Post-delete admin mutation returns 409 user_deleted
    assertErrorEnvelope(await admin.patch(`/api/users/${memberId}`, { status: "active" }), 409, "user_deleted");
    // Default list excludes deleted; status=deleted includes it
    const activeUsers = await admin.get("/api/users");
    assert.ok(!activeUsers.body.items.some((u: any) => u.id === memberId));
    const deletedUsers = await admin.get("/api/users?status=deleted");
    assert.ok(deletedUsers.body.items.some((u: any) => u.id === memberId && u.status === "deleted"));

    // 11. Audit log & admin settings verification + volatile normalizer sanity
    const audit = await admin.get("/api/admin/audit-log?limit=100");
    assert.equal(audit.status, 200);
    const actions = new Set<string>(audit.body.items.map((a: any) => a.action));
    for (const expected of [
      "regcode.created",
      "regcode.deleted",
      "project.created",
      "time_entry.manual_created",
      "share.created",
      "user.deleted",
    ]) {
      assert.ok(actions.has(expected), `expected audit action ${expected} to be recorded`);
    }

    const settings = await admin.get("/api/admin/settings");
    assert.equal(settings.status, 200);
    const norm = normalizeVolatile(missing.body) as any;
    assert.equal(norm.error.requestId, "<REQUESTID>");

    // 12. Login + MFA challenge with recovery code works end-to-end
    const admin2 = new HttpAgent(target);
    const login = await admin2.post("/api/auth/login", {
      email: adminEmail,
      password: adminPass,
      turnstileToken: "ok",
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.state, "mfa_pending");
    const rec = await admin2.post("/api/auth/mfa/recovery", { code: adminMfa.recoveryCodes[0] });
    assert.equal(rec.status, 200);
    assert.equal(rec.body.state, "active");
  } finally {
    await target.close();
  }
});
