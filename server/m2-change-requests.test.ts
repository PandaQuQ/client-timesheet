import { test } from "node:test";
import assert from "node:assert/strict";
import { adminCreate, at, clockIn, clockOut, errCode, errField, withM2, type M2 } from "./m2-test-helpers";

const create = (t: M2, body: Record<string, unknown>, c = t.amy.client) => c.post("/api/change-requests", { targetKind: "time_entry", op: "update", reason: "wrong time", ...body });

async function amyEntry(t: M2, s = "2026-12-14T09:00:00Z", e = "2026-12-14T10:00:00Z") {
  return (await adminCreate(t, t.amy.userId, s, e)).body as { id: string; version: number; startedAt: string; endedAt: string };
}

test("create: 201 {changeRequest}; one pending per record (also under concurrency); latestChangeRequest follows", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const r = await create(t, { targetId: e.id, proposedDiff: { endedAt: "2026-12-14T10:30:00Z" } });
    assert.equal(r.status, 201);
    const cr = r.body.changeRequest;
    assert.deepEqual(
      [cr.status, cr.requesterId, cr.baseVersion, cr.proposedDiff, cr.reviewerId, cr.appliedBefore, cr.decidedAt],
      ["pending", t.amy.userId, 1, { endedAt: "2026-12-14T10:30:00Z" }, null, null, null],
    );
    assert.deepEqual((await t.amy.client.get("/api/time-entries/" + e.id)).body.latestChangeRequest, { id: cr.id, status: "pending", updatedAt: cr.createdAt });
    assert.equal(errCode(await create(t, { targetId: e.id, proposedDiff: { note: "x" } })), "change_request_pending");

    const e2 = await amyEntry(t, "2026-12-13T09:00:00Z", "2026-12-13T10:00:00Z");
    const both = await Promise.all([1, 2].map((i) => create(t, { targetId: e2.id, proposedDiff: { note: "n" + i } })));
    assert.deepEqual(both.map((x) => x.status).sort(), [201, 409]);
    // The partial unique index is the last guard.
    assert.throws(() =>
      t.h.s.db
        .prepare("INSERT INTO change_requests(id, requester_id, target_kind, target_id, op, proposed_diff, base_version, reason, status, created_at) VALUES ('X', ?, 'time_entry', ?, 'void', '{}', 1, 'r', 'pending', '2026-12-14T12:00:00Z')")
        .run(t.amy.userId, e2.id),
    /UNIQUE/);
  }));

test("create validation: not yours 404, admin 404, void target 422 targetId, whitelist, no-op, times, overlap", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const other = (await adminCreate(t, t.ben.userId, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z")).body;
    assert.equal((await create(t, { targetId: other.id, proposedDiff: { note: "x" } })).status, 404);
    assert.equal((await create(t, { targetId: "01NOPE", proposedDiff: { note: "x" } })).status, 404);
    assert.equal((await create(t, { targetId: e.id, proposedDiff: { note: "x" } }, t.admin.client)).status, 404, "admins edit directly");
    assert.equal(errField(await create(t, { targetId: e.id, op: "void", proposedDiff: { note: "x" } })), "proposedDiff");
    assert.equal(errField(await create(t, { targetId: e.id, proposedDiff: { durationMinutes: 5 } })), "proposedDiff");
    assert.equal(errField(await create(t, { targetId: e.id, proposedDiff: {} })), "proposedDiff");
    assert.equal(errField(await create(t, { targetId: e.id, proposedDiff: { endedAt: e.endedAt } })), "proposedDiff", "must change something");
    const late = await create(t, { targetId: e.id, proposedDiff: { endedAt: "2026-12-14T12:01:00Z" } });
    assert.deepEqual(late.body.error.details, { field: "endedAt", reason: "after_now" });
    const early = await create(t, { targetId: e.id, proposedDiff: { endedAt: "2026-12-14T09:00:00Z" } });
    assert.deepEqual(early.body.error.details, { field: "endedAt", reason: "before_start" });
    const lateStart = await create(t, { targetId: e.id, proposedDiff: { startedAt: "2026-12-14T12:01:00Z" } });
    assert.deepEqual(lateStart.body.error.details, { field: "startedAt", reason: "after_now" });
    assert.equal(errField(await create(t, { targetId: e.id, proposedDiff: { note: "x" }, reason: "" })), "reason");
    const e2 = await amyEntry(t, "2026-12-14T10:30:00Z", "2026-12-14T11:00:00Z");
    const ov = await create(t, { targetId: e.id, proposedDiff: { endedAt: "2026-12-14T10:45:00Z" } });
    assert.deepEqual([errCode(ov), ov.body.error.details.conflicting.id], ["entry_overlap", e2.id]);
    await t.admin.client.post("/api/admin/time-entries/" + e2.id + "/void", { reason: "dup" });
    assert.equal(errField(await create(t, { targetId: e2.id, op: "void", proposedDiff: {} })), "targetId");
  }));

test("withdraw: requester only, then withdrawn; terminal states are 409 change_request_not_pending", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const cr = (await create(t, { targetId: e.id, proposedDiff: { note: "x" } })).body.changeRequest;
    assert.equal((await t.ben.client.post("/api/change-requests/" + cr.id + "/withdraw")).status, 404);
    assert.equal((await t.ben.client.get("/api/change-requests/" + cr.id)).status, 404);
    const own = await t.amy.client.get("/api/change-requests/" + cr.id);
    assert.deepEqual(Object.keys(own.body), ["changeRequest"], "single responses are {changeRequest} (v1.5)");
    assert.equal(own.body.changeRequest.id, cr.id);
    assert.equal((await t.admin.client.post("/api/change-requests/" + cr.id + "/withdraw")).status, 404);
    t.h.clock.advance(60_000);
    const w = await t.amy.client.post("/api/change-requests/" + cr.id + "/withdraw");
    assert.deepEqual([w.status, w.body.changeRequest.status, w.body.changeRequest.decidedAt], [200, "withdrawn", "2026-12-14T12:01:00Z"]);
    assert.deepEqual((await t.amy.client.get("/api/time-entries/" + e.id)).body.latestChangeRequest, { id: cr.id, status: "withdrawn", updatedAt: "2026-12-14T12:01:00Z" });
    assert.equal(errCode(await t.amy.client.post("/api/change-requests/" + cr.id + "/withdraw")), "change_request_not_pending");
    assert.equal(errCode(await t.admin.client.post("/api/change-requests/" + cr.id + "/approve", {})), "change_request_not_pending");
    assert.equal(errCode(await t.admin.client.post("/api/change-requests/" + cr.id + "/reject", { note: "no" })), "change_request_not_pending");
  }));

test("reject needs a note; approve applies the diff in one step with applied_before/after and audit", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const cr1 = (await create(t, { targetId: e.id, proposedDiff: { note: "x" } })).body.changeRequest;
    assert.equal(errField(await t.admin.client.post("/api/change-requests/" + cr1.id + "/reject", {})), "note");
    t.h.clock.advance(60_000);
    const rej = await t.admin.client.post("/api/change-requests/" + cr1.id + "/reject", { note: "not needed" });
    assert.deepEqual([rej.body.changeRequest.status, rej.body.changeRequest.reviewerId, rej.body.changeRequest.reviewNote], ["rejected", t.admin.userId, "not needed"]);
    assert.equal((await t.amy.client.get("/api/time-entries/" + e.id)).body.latestChangeRequest.status, "rejected");

    t.h.clock.advance(60_000);
    const cr2 = (await create(t, { targetId: e.id, proposedDiff: { startedAt: "2026-12-14T08:30:00Z", project: "Site" } })).body.changeRequest;
    t.h.clock.advance(60_000);
    const ok = await t.admin.client.post("/api/change-requests/" + cr2.id + "/approve", { note: "ok" });
    assert.deepEqual([ok.status, ok.body.changeRequest.status, ok.body.changeRequest.reviewNote], [200, "approved", "ok"]);
    assert.equal(ok.body.changeRequest.appliedBefore.startedAt, "2026-12-14T09:00:00Z");
    assert.deepEqual([ok.body.changeRequest.appliedAfter.startedAt, ok.body.changeRequest.appliedAfter.durationMinutes, ok.body.changeRequest.appliedAfter.version, ok.body.changeRequest.appliedAfter.project], ["2026-12-14T08:30:00Z", 90, 2, "Site"]);
    const entry = (await t.amy.client.get("/api/time-entries/" + e.id)).body;
    assert.deepEqual([entry.version, entry.latestChangeRequest.id, entry.latestChangeRequest.status], [2, cr2.id, "approved"]);
    const log = (await t.admin.client.get("/api/admin/audit-log?targetKind=time_entry&targetId=" + e.id)).body.items.map((x: { action: string }) => x.action);
    for (const a of ["change_request.created", "change_request.rejected", "change_request.approved"]) assert.ok(log.includes(a), a);
    const mine = await t.amy.client.get("/api/change-requests?targetId=" + e.id);
    assert.deepEqual(mine.body.items.map((x: { id: string }) => x.id), [cr2.id, cr1.id]);
    assert.equal((await t.ben.client.get("/api/change-requests")).body.items.length, 0, "employees see only their own");
    assert.equal((await t.ben.client.get("/api/change-requests?requesterId=" + t.amy.userId)).status, 404);
    assert.equal((await t.admin.client.get("/api/change-requests?requesterId=" + t.amy.userId + "&status=approved")).body.items.length, 1);
  }));

test("approve re-checks: target_changed after a direct edit or void; entry_overlap keeps the request pending", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const cr = (await create(t, { targetId: e.id, proposedDiff: { note: "x" } })).body.changeRequest;
    await t.admin.client.req("PATCH", "/api/admin/time-entries/" + e.id, { project: "P", reason: "r" });
    assert.equal(errCode(await t.admin.client.post("/api/change-requests/" + cr.id + "/approve", {})), "target_changed");
    assert.equal((await t.admin.client.get("/api/change-requests/" + cr.id)).body.changeRequest.status, "pending");
    await t.admin.client.post("/api/change-requests/" + cr.id + "/reject", { note: "redo" });

    const v = await amyEntry(t, "2026-12-13T09:00:00Z", "2026-12-13T10:00:00Z");
    const crV = (await create(t, { targetId: v.id, proposedDiff: { note: "x" } })).body.changeRequest;
    await t.admin.client.post("/api/admin/time-entries/" + v.id + "/void", { reason: "dup" });
    assert.equal(errCode(await t.admin.client.post("/api/change-requests/" + crV.id + "/approve", {})), "target_changed", "void target");

    const a = await amyEntry(t, "2026-12-12T09:00:00Z", "2026-12-12T10:00:00Z");
    const crA = (await create(t, { targetId: a.id, proposedDiff: { endedAt: "2026-12-12T11:00:00Z" } })).body.changeRequest;
    const b = await amyEntry(t, "2026-12-12T10:15:00Z", "2026-12-12T10:45:00Z");
    const ov = await t.admin.client.post("/api/change-requests/" + crA.id + "/approve", {});
    assert.deepEqual([errCode(ov), ov.body.error.details.conflicting], ["entry_overlap", { id: b.id, startedAt: b.startedAt, endedAt: b.endedAt }]);
    assert.equal((await t.admin.client.get("/api/change-requests/" + crA.id)).body.changeRequest.status, "pending");
    assert.equal((await t.amy.client.get("/api/time-entries/" + a.id)).body.version, 1, "nothing applied");
  }));

test("self-approval: an admin cannot approve a request they filed (as an employee before promotion)", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = (await adminCreate(t, t.admin.userId, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z")).body;
    t.h.s.db
      .prepare("INSERT INTO change_requests(id, requester_id, target_kind, target_id, op, proposed_diff, base_version, reason, status, created_at) VALUES ('01OLDREQUEST0000000000000A', ?, 'time_entry', ?, 'update', '{\"note\":\"x\"}', 1, 'r', 'pending', '2026-12-01T09:00:00Z')")
      .run(t.admin.userId, e.id);
    const r = await t.admin.client.post("/api/change-requests/01OLDREQUEST0000000000000A/approve", {});
    assert.deepEqual([r.status, errCode(r)], [403, "self_approval_forbidden"]);
    const rj = await t.admin.client.post("/api/change-requests/01OLDREQUEST0000000000000A/reject", { note: "no" });
    assert.deepEqual([rj.status, errCode(rj)], [403, "self_approval_forbidden"], "own request: reject");
    assert.equal((await t.admin.client.get("/api/change-requests/01OLDREQUEST0000000000000A")).body.changeRequest.status, "pending");
    assert.equal((await t.admin.client.post("/api/change-requests/01OLDREQUEST0000000000000A/withdraw")).status, 200, "the requester can still withdraw");
  }));

test("void requests on entries; open entries: approving endedAt closes, clock-out first makes it target_changed", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = await amyEntry(t);
    const crv = (await create(t, { targetId: e.id, op: "void", proposedDiff: {} })).body.changeRequest;
    const ok = await t.admin.client.post("/api/change-requests/" + crv.id + "/approve", {});
    assert.deepEqual([ok.body.changeRequest.appliedAfter.status, ok.body.changeRequest.appliedAfter.version], ["void", 2]);
    assert.equal((await t.amy.client.get("/api/time-entries")).body.items.length, 0);

    at(t.h, "2026-12-14T13:00:00Z");
    const open = (await clockIn(t.amy.client)).body.entry;
    at(t.h, "2026-12-14T14:00:00Z");
    const cr = (await create(t, { targetId: open.id, proposedDiff: { endedAt: "2026-12-14T13:30:00Z" } })).body.changeRequest;
    await clockOut(t.amy.client);
    assert.equal(errCode(await t.admin.client.post("/api/change-requests/" + cr.id + "/approve", {})), "target_changed");
    await t.admin.client.post("/api/change-requests/" + cr.id + "/reject", { note: "redo" });

    at(t.h, "2026-12-14T15:00:00Z");
    const open2 = (await clockIn(t.amy.client)).body.entry;
    at(t.h, "2026-12-14T23:00:00Z");
    const cr2 = (await create(t, { targetId: open2.id, proposedDiff: { endedAt: "2026-12-14T17:00:00Z" } })).body.changeRequest;
    const ap = await t.admin.client.post("/api/change-requests/" + cr2.id + "/approve", {});
    assert.deepEqual([ap.body.changeRequest.appliedAfter.status, ap.body.changeRequest.appliedAfter.durationMinutes], ["closed", 120]);
    assert.equal((await t.amy.client.get("/api/clock/status")).body.open, null);
  }));
