import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { all } from "./db";
import { adminCreate, at, clockOut, errCode, errField, uploadPng, withM2 } from "./m2-test-helpers";
import { allKeys, createShare, rawFetch, shareGet, withShare } from "./m4-test-helpers";
import type { Client } from "./test-support";

const manualRaw = (c: Client, b: Record<string, unknown>, key = randomUUID()) =>
  c.post("/api/time-entries/manual", b, { headers: { "Idempotency-Key": key } });

const clockInRaw = (c: Client, b: Record<string, unknown>, key = randomUUID()) =>
  c.post("/api/clock/in", b, { headers: { "Idempotency-Key": key } });

test("v1.13 admin project CRUD, uniqueness, archive/restore, member replacement and audit", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T10:00:00Z");

    // Non-admin gets 404 on admin project endpoints
    assert.equal((await t.amy.client.get("/api/admin/projects")).status, 404);
    assert.equal((await t.amy.client.post("/api/admin/projects", { name: "X" })).status, 404);

    // Create project with validation & memberIds dedupe
    const badName = await t.admin.client.post("/api/admin/projects", { name: "   " });
    assert.deepEqual([badName.status, errField(badName)], [422, "name"]);
    const badMem = await t.admin.client.post("/api/admin/projects", { name: "Alpha", memberIds: ["no-such-user"] });
    assert.deepEqual([badMem.status, errField(badMem)], [422, "memberIds"]);

    const p1Res = await t.admin.client.post("/api/admin/projects", {
      name: "  UKSEV Website  ",
      description: "  Official site  ",
      memberIds: [t.amy.userId, t.amy.userId, t.ben.userId],
    });
    assert.equal(p1Res.status, 201);
    const p1 = p1Res.body.project;
    assert.equal(p1.name, "UKSEV Website");
    assert.equal(p1.description, "Official site");
    assert.equal(p1.status, "active");
    assert.deepEqual(p1.memberIds, [t.amy.userId, t.ben.userId]);

    // Case-insensitive + whitespace-collapsed uniqueness -> 409 project_name_taken
    const dup = await t.admin.client.post("/api/admin/projects", { name: "uksev website" });
    assert.deepEqual([dup.status, errCode(dup)], [409, "project_name_taken"]);

    const p2Res = await t.admin.client.post("/api/admin/projects", { name: "Client Portal" });
    assert.equal(p2Res.status, 201);
    const p2 = p2Res.body.project;
    assert.equal(p2.description, null);
    assert.deepEqual(p2.memberIds, []);

    // PATCH rename + archive in one call writes both project.updated and project.archived; no-op writes no audit
    const auditsBefore = all<{ action: string }>(t.h.s.db, "SELECT action FROM audit_log WHERE target_kind = 'project' ORDER BY rowid").map((r) => r.action);
    assert.ok(auditsBefore.includes("project.created"));

    const noop = await t.admin.client.req("PATCH", `/api/admin/projects/${p2.id}`, { name: "Client Portal", status: "active" });
    assert.equal(noop.status, 200);
    assert.equal(all(t.h.s.db, "SELECT id FROM audit_log WHERE target_id = ?", p2.id).length, 1);

    const dupRename = await t.admin.client.req("PATCH", `/api/admin/projects/${p2.id}`, { name: "UKSEV website" });
    assert.deepEqual([dupRename.status, errCode(dupRename)], [409, "project_name_taken"]);

    const arch = await t.admin.client.req("PATCH", `/api/admin/projects/${p2.id}`, { name: "Client Portal v2", status: "archived" });
    assert.equal(arch.status, 200);
    assert.equal(arch.body.project.status, "archived");
    assert.equal(arch.body.project.name, "Client Portal v2");
    const p2Audits = all<{ action: string }>(t.h.s.db, "SELECT action FROM audit_log WHERE target_id = ? ORDER BY rowid", p2.id).map((r) => r.action);
    assert.deepEqual(p2Audits, ["project.created", "project.updated", "project.archived"]);

    // List filter: active (default), archived, all
    const activeList = await t.admin.client.get("/api/admin/projects?status=active");
    assert.equal(activeList.status, 200);
    assert.ok(!activeList.body.projects.some((x: any) => x.id === p2.id));
    const archList = await t.admin.client.get("/api/admin/projects?status=archived");
    assert.deepEqual(archList.body.projects.map((x: any) => x.id), [p2.id]);
    const allList = await t.admin.client.get("/api/admin/projects");
    assert.ok(allList.body.projects.some((x: any) => x.id === p2.id) && allList.body.projects.some((x: any) => x.id === p1.id));

    // Restore
    const rest = await t.admin.client.req("PATCH", `/api/admin/projects/${p2.id}`, { status: "active" });
    assert.equal(rest.status, 200);
    assert.equal(rest.body.project.status, "active");

    // PUT members idempotent replacement & no-op
    const put1 = await t.admin.client.req("PUT", `/api/admin/projects/${p1.id}/members`, { userIds: [t.amy.userId] });
    assert.equal(put1.status, 200);
    assert.deepEqual(put1.body.project.memberIds, [t.amy.userId]);
    const countAfterPut1 = all(t.h.s.db, "SELECT id FROM audit_log WHERE target_id = ?", p1.id).length;
    const putNoop = await t.admin.client.req("PUT", `/api/admin/projects/${p1.id}/members`, { userIds: [t.amy.userId] });
    assert.equal(putNoop.status, 200);
    assert.equal(all(t.h.s.db, "SELECT id FROM audit_log WHERE target_id = ?", p1.id).length, countAfterPut1);
    assert.ok(all<{ action: string }>(t.h.s.db, "SELECT action FROM audit_log WHERE target_id = ?", p1.id).some((r) => r.action === "project.members_updated"));

    const putClear = await t.admin.client.req("PUT", `/api/admin/projects/${p1.id}/members`, { userIds: [] });
    assert.equal(putClear.status, 200);
    assert.deepEqual(putClear.body.project.memberIds, []);
    assert.equal((await t.admin.client.req("PUT", "/api/admin/projects/missing/members", { userIds: [] })).status, 404);
  }));

test("v1.13 GET /api/projects defaultProjectId rules, clock-in/manual validation order, and archive/unassign fallback", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T10:00:00Z");

    // Remove Amy from defaultProjectId so she starts with 0 assigned projects
    await t.admin.client.req("PUT", `/api/admin/projects/${t.defaultProjectId}/members`, { userIds: [t.admin.userId, t.ben.userId] });
    const empty = await t.amy.client.get("/api/projects");
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body, { projects: [], defaultProjectId: null });

    // Create two projects: Alpha & Beta; assign both to Amy
    const alpha = (await t.admin.client.post("/api/admin/projects", { name: "Alpha", memberIds: [t.amy.userId] })).body.project;
    const beta = (await t.admin.client.post("/api/admin/projects", { name: "Beta", memberIds: [t.amy.userId] })).body.project;
    const gamma = (await t.admin.client.post("/api/admin/projects", { name: "Gamma", memberIds: [t.ben.userId] })).body.project;

    // With no entries yet, defaultProjectId falls back to first active by name_norm (Alpha)
    const pList1 = await t.amy.client.get("/api/projects");
    assert.deepEqual(pList1.body.projects.map((x: any) => x.name), ["Alpha", "Beta"]);
    assert.equal(pList1.body.defaultProjectId, alpha.id);

    // Validation order on clock/in: projectId checked BEFORE bad `at` and BEFORE already_clocked_in
    const noProj = await clockInRaw(t.amy.client, { at: "not-a-date" });
    assert.deepEqual([noProj.status, errField(noProj)], [422, "projectId"]);

    const notAssigned = await clockInRaw(t.amy.client, { projectId: gamma.id, at: "not-a-date" });
    assert.deepEqual([notAssigned.status, errCode(notAssigned)], [403, "project_not_assigned"]);

    // Archive Beta -> 409 project_archived even with bad `at`
    await t.admin.client.req("PATCH", `/api/admin/projects/${beta.id}`, { status: "archived" });
    const archClock = await clockInRaw(t.amy.client, { projectId: beta.id, at: "not-a-date" });
    assert.deepEqual([archClock.status, errCode(archClock)], [409, "project_archived"]);

    // includeArchived=1 shows Beta, default omits Beta
    assert.deepEqual((await t.amy.client.get("/api/projects")).body.projects.map((x: any) => x.id), [alpha.id]);
    assert.deepEqual((await t.amy.client.get("/api/projects?includeArchived=1")).body.projects.map((x: any) => x.id), [alpha.id, beta.id]);

    // Restore Beta, clock in on Beta, clock out -> defaultProjectId becomes Beta
    await t.admin.client.req("PATCH", `/api/admin/projects/${beta.id}`, { status: "active" });
    const ci = await clockInRaw(t.amy.client, { projectId: beta.id });
    assert.equal(ci.status, 201);
    assert.equal(ci.body.entry.projectId, beta.id);
    assert.equal(ci.body.entry.projectName, "Beta");

    // While clocked in, calling clock/in with unassigned project still returns 403 BEFORE already_clocked_in
    const unassWhileOpen = await clockInRaw(t.amy.client, { projectId: gamma.id });
    assert.deepEqual([unassWhileOpen.status, errCode(unassWhileOpen)], [403, "project_not_assigned"]);

    // Clock out rejects projectId and preserves Beta
    t.h.clock.advance(10 * 60_000);
    const badOut = await clockOut(t.amy.client, { projectId: alpha.id });
    assert.equal(badOut.status, 422);
    const co = await clockOut(t.amy.client);
    assert.equal(co.status, 200);
    assert.equal(co.body.entry.projectId, beta.id);
    assert.equal(co.body.entry.projectName, "Beta");

    assert.equal((await t.amy.client.get("/api/projects")).body.defaultProjectId, beta.id);

    // Archive Beta -> defaultProjectId falls back to Alpha; historical entry still shows projectName "Beta"
    await t.admin.client.req("PATCH", `/api/admin/projects/${beta.id}`, { status: "archived" });
    assert.equal((await t.amy.client.get("/api/projects")).body.defaultProjectId, alpha.id);
    const hist = await t.amy.client.get("/api/time-entries");
    assert.equal(hist.body.items[0].projectId, beta.id);
    assert.equal(hist.body.items[0].projectName, "Beta");

    // Manual entry validation order: projectId checked BEFORE startedAt
    const mNoProj = await manualRaw(t.amy.client, { startedAt: "bad", endedAt: "bad" });
    assert.deepEqual([mNoProj.status, errField(mNoProj)], [422, "projectId"]);
    const mUnass = await manualRaw(t.amy.client, { projectId: gamma.id, startedAt: "bad", endedAt: "bad" });
    assert.deepEqual([mUnass.status, errCode(mUnass)], [403, "project_not_assigned"]);
    const mArch = await manualRaw(t.amy.client, { projectId: beta.id, startedAt: "bad", endedAt: "bad" });
    assert.deepEqual([mArch.status, errCode(mArch)], [409, "project_archived"]);

    const mOk = await manualRaw(t.amy.client, {
      projectId: alpha.id,
      startedAt: "2026-12-13T09:00:00Z",
      endedAt: "2026-12-13T10:30:00Z",
    });
    assert.equal(mOk.status, 201);
    assert.equal(mOk.body.entry.projectId, alpha.id);
    assert.equal(mOk.body.entry.projectName, "Alpha");
  }));

test("v1.13 admin entry projectId create/edit and time-entries + totals projectId filtering", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const alpha = (await t.admin.client.post("/api/admin/projects", { name: "Alpha", memberIds: [t.amy.userId] })).body.project;
    const gamma = (await t.admin.client.post("/api/admin/projects", { name: "Gamma", memberIds: [t.ben.userId] })).body.project;

    // Admin creates 3 entries for Amy: Alpha (60m), null/none (120m), Gamma (90m)
    const e1 = await adminCreate(t, t.amy.userId, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z", { projectId: alpha.id });
    assert.equal(e1.status, 201);
    assert.equal(e1.body.projectId, alpha.id);
    assert.equal(e1.body.projectName, "Alpha");

    const e2 = await adminCreate(t, t.amy.userId, "2026-12-12T11:00:00Z", "2026-12-12T13:00:00Z");
    assert.equal(e2.status, 201);
    assert.equal(e2.body.projectId, null);
    assert.equal(e2.body.projectName, null);

    const e3 = await adminCreate(t, t.amy.userId, "2026-12-12T14:00:00Z", "2026-12-12T15:30:00Z", { projectId: gamma.id });
    assert.equal(e3.status, 201);

    // Unknown projectId on admin create -> 422
    const badCreate = await adminCreate(t, t.amy.userId, "2026-12-13T09:00:00Z", "2026-12-13T10:00:00Z", { projectId: "nope" });
    assert.deepEqual([badCreate.status, errField(badCreate)], [422, "projectId"]);

    // Admin PATCH projectId only (e2: null -> alpha -> null); same value -> 422 no-op
    const pEdit = await t.admin.client.req("PATCH", `/api/admin/time-entries/${e2.body.id}`, { projectId: alpha.id, reason: "assign" });
    assert.equal(pEdit.status, 200);
    assert.equal(pEdit.body.projectId, alpha.id);
    const pSame = await t.admin.client.req("PATCH", `/api/admin/time-entries/${e2.body.id}`, { projectId: alpha.id, reason: "same" });
    assert.equal(pSame.status, 422);
    const pNull = await t.admin.client.req("PATCH", `/api/admin/time-entries/${e2.body.id}`, { projectId: null, reason: "clear" });
    assert.equal(pNull.status, 200);
    assert.equal(pNull.body.projectId, null);

    // Employee GET /api/time-entries?projectId=
    const amyAlpha = await t.amy.client.get(`/api/time-entries?projectId=${alpha.id}`);
    assert.deepEqual(amyAlpha.body.items.map((x: any) => x.id), [e1.body.id]);
    const amyNone = await t.amy.client.get("/api/time-entries?projectId=none");
    assert.deepEqual(amyNone.body.items.map((x: any) => x.id), [e2.body.id]);
    const amyGamma = await t.amy.client.get(`/api/time-entries?projectId=${gamma.id}`);
    assert.deepEqual([amyGamma.status, errCode(amyGamma)], [403, "project_not_assigned"]);

    // Employee GET /api/me/totals?projectId=
    const totAlpha = await t.amy.client.get(`/api/me/totals?from=2026-12-12&to=2026-12-12&projectId=${alpha.id}`);
    assert.equal(totAlpha.body.grandTotalMinutes, 60);
    const totNone = await t.amy.client.get("/api/me/totals?from=2026-12-12&to=2026-12-12&projectId=none");
    assert.equal(totNone.body.grandTotalMinutes, 120);
    const totGamma = await t.amy.client.get(`/api/me/totals?from=2026-12-12&to=2026-12-12&projectId=${gamma.id}`);
    assert.deepEqual([totGamma.status, errCode(totGamma)], [403, "project_not_assigned"]);

    // Admin GET /api/admin/totals?projectId= works for any project and none
    const admGamma = await t.admin.client.get(`/api/admin/totals?userIds=${t.amy.userId}&from=2026-12-12&to=2026-12-12&projectId=${gamma.id}`);
    assert.equal(admGamma.body.grandTotalMinutes, 90);
    const admNone = await t.admin.client.get(`/api/admin/totals?userIds=${t.amy.userId}&from=2026-12-12&to=2026-12-12&projectId=none`);
    assert.equal(admNone.body.grandTotalMinutes, 120);
  }));

test("v1.13 share page projectIds filter, public view projectName/projects without IDs, and photo isolation", () =>
  withShare(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const alpha = (await t.admin.client.post("/api/admin/projects", { name: "Alpha", memberIds: [t.amy.userId] })).body.project;
    const beta = (await t.admin.client.post("/api/admin/projects", { name: "Beta", memberIds: [t.amy.userId] })).body.project;

    // Upload two photos for Amy: one on Alpha entry, one on Beta entry
    const photoAlpha = await uploadPng(t.h, t.amy.client);
    const photoBeta = await uploadPng(t.h, t.amy.client);

    const eAlpha = await manualRaw(t.amy.client, {
      projectId: alpha.id,
      startedAt: "2026-12-10T09:00:00Z",
      endedAt: "2026-12-10T11:00:00Z",
      photoIds: [photoAlpha],
    });
    assert.equal(eAlpha.status, 201);

    const eBeta = await manualRaw(t.amy.client, {
      projectId: beta.id,
      startedAt: "2026-12-10T13:00:00Z",
      endedAt: "2026-12-10T16:00:00Z",
      photoIds: [photoBeta],
    });
    assert.equal(eBeta.status, 201);

    // Also add an entry with project_id = null (should be excluded when projectIds is non-empty)
    const eNone = await adminCreate(t, t.amy.userId, "2026-12-10T17:00:00Z", "2026-12-10T18:00:00Z");
    assert.equal(eNone.status, 201);

    // Invalid projectIds on create -> 422
    const badShare = await createShare(t, { projectIds: ["unknown-proj"] });
    assert.deepEqual([badShare.status, errField(badShare)], [422, "projectIds"]);

    // Create share page filtered to [Alpha] with showPhotos: true
    const created = await createShare(t, {
      title: "Alpha Only",
      userIds: [t.amy.userId],
      from: "2026-12-10",
      to: "2026-12-10",
      showPhotos: true,
      projectIds: [alpha.id, alpha.id],
    });
    assert.equal(created.status, 201);
    const { id: shareId, token } = created.body;

    // Admin list shows projectIds & projects
    const list = await t.admin.client.get("/api/share-pages");
    const item = list.body.items.find((x: any) => x.id === shareId);
    assert.deepEqual(item.projectIds, [alpha.id]);
    assert.deepEqual(item.projects, [{ id: alpha.id, name: "Alpha" }]);

    // Public share response: only Alpha (120m), page.projects has name only, no projectId key anywhere
    const pub = await shareGet(t.h, token);
    assert.equal(pub.status, 200);
    assert.deepEqual(pub.json.page.projects, [{ name: "Alpha" }]);
    assert.equal(pub.json.totals.grandTotalMinutes, 120);
    assert.equal(pub.json.users[0].days[0].slices.length, 1);
    assert.equal(pub.json.users[0].days[0].slices[0].projectName, "Alpha");
    assert.ok(!allKeys(pub.json).includes("projectId"), "public share response must never expose projectId");
    assert.ok(!JSON.stringify(pub.json).includes(alpha.id), "public share response must never leak project ULID");

    // Photo isolation: Alpha photo -> 200, Beta photo -> 404!
    assert.equal((await rawFetch(t.h, `/api/share/${token}/photos/${photoAlpha}`)).status, 200);
    assert.equal((await rawFetch(t.h, `/api/share/${token}/photos/${photoBeta}`)).status, 404);

    // PATCH projectIds to [] -> now includes all 3 entries (120 + 180 + 60 = 360m) and Beta photo -> 200
    const patched = await t.admin.client.req("PATCH", `/api/share-pages/${shareId}`, { projectIds: [] });
    assert.equal(patched.status, 200);
    const pubAll = await shareGet(t.h, token);
    assert.deepEqual(pubAll.json.page.projects, []);
    assert.equal(pubAll.json.totals.grandTotalMinutes, 360);
    assert.deepEqual(pubAll.json.users[0].days[0].slices.map((s: any) => s.projectName), ["Alpha", "Beta", null]);
    assert.equal((await rawFetch(t.h, `/api/share/${token}/photos/${photoBeta}`)).status, 200);
  }));
