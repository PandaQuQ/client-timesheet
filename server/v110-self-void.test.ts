import { test } from "node:test";
import assert from "node:assert/strict";
import type { Db } from "./db";
import { at, clockIn, clockOut, errCode, errField, withM2 } from "./m2-test-helpers";

type AuditRow = {
  action: string;
  actor_user_id: string | null;
  target_kind: string | null;
  target_id: string | null;
  before: string | null;
  after: string | null;
  meta: string | null;
};

const selfVoidAudits = (db: Db, id: string) =>
  db
    .prepare(
      "SELECT action, actor_user_id, target_kind, target_id, before, after, meta FROM audit_log WHERE action = 'time_entry.self_voided' AND target_id = ? ORDER BY rowid",
    )
    .all(id) as AuditRow[];

test("v1.10 self-void: employee voids open entry with no time limit, can clock in again, writes audit", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T08:00:00Z");
    const entry = (await clockIn(t.amy.client)).body.entry;
    // Hours later: open entries have no 15-minute limit.
    at(t.h, "2026-12-14T14:30:00Z");
    const r = await t.amy.client.post(`/api/time-entries/${entry.id}/self-void`, { expectedVersion: entry.version });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.id, r.body.status, r.body.version, r.body.latestChangeRequest], [entry.id, "void", 2, null]);

    const status = await t.amy.client.get("/api/clock/status");
    assert.equal(status.body.open, null);

    // Excluded from default list, visible with ?status=void, and user can clock in again immediately.
    const defList = await t.amy.client.get("/api/time-entries");
    assert.equal(defList.body.items.length, 0);
    const voidList = await t.amy.client.get("/api/time-entries?status=void");
    assert.equal(voidList.body.items.length, 1);
    assert.equal(voidList.body.items[0].id, entry.id);

    const nextClock = await clockIn(t.amy.client);
    assert.equal(nextClock.status, 201);

    const audits = selfVoidAudits(t.h.s.db, entry.id);
    assert.equal(audits.length, 1);
    assert.deepEqual([audits[0].actor_user_id, audits[0].target_kind, audits[0].target_id], [t.amy.userId, "time_entry", entry.id]);
    assert.equal(JSON.parse(audits[0].before!).status, "open");
    assert.equal(JSON.parse(audits[0].after!).status, "void");
    const meta = audits[0].meta ? JSON.parse(audits[0].meta) : {};
    assert.equal("reason" in meta, false);
  }));

test("v1.10 self-void: closed entry allowed at exact 15m boundary, rejected at 15m+1ms, excluded from totals", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T09:00:00Z");
    await clockIn(t.amy.client);
    at(t.h, "2026-12-14T10:00:00Z");
    const e1 = (await clockOut(t.amy.client)).body.entry;

    // Exact 15-minute boundary is allowed.
    at(t.h, "2026-12-14T10:15:00.000Z");
    const ok = await t.amy.client.post(`/api/time-entries/${e1.id}/self-void`, { expectedVersion: e1.version });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.status, ok.body.version], ["void", e1.version + 1]);

    const totals = await t.amy.client.get("/api/me/totals?from=2026-12-14&to=2026-12-14");
    assert.equal(totals.body.grandTotalMinutes, 0);

    // Second closed entry: 15m + 1ms is rejected with 409 void_window_expired.
    at(t.h, "2026-12-14T11:00:00Z");
    await clockIn(t.amy.client);
    at(t.h, "2026-12-14T12:00:00Z");
    const e2 = (await clockOut(t.amy.client)).body.entry;

    at(t.h, "2026-12-14T12:15:00.001Z");
    const expired = await t.amy.client.post(`/api/time-entries/${e2.id}/self-void`, { expectedVersion: e2.version });
    assert.deepEqual([expired.status, errCode(expired)], [409, "void_window_expired"]);
    assert.equal(selfVoidAudits(t.h.s.db, e2.id).length, 0);

    // Still eligible for a change request after window expiry.
    const cr = await t.amy.client.post("/api/change-requests", {
      targetKind: "time_entry",
      targetId: e2.id,
      op: "void",
      proposedDiff: {},
      reason: "forgot to stop",
    });
    assert.equal(cr.status, 201);
  }));

test("v1.10 self-void: contract check order (404 -> 422 body -> 422 void -> 409 version -> 409 pending -> 409 expired)", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T09:00:00Z");
    await clockIn(t.amy.client);
    at(t.h, "2026-12-14T10:00:00Z");
    const e = (await clockOut(t.amy.client)).body.entry;

    // 1. 404 before body validation: nonexistent, another employee, AND admin on employee's entry.
    for (const [client, id] of [
      [t.amy.client, "01NOPE"],
      [t.ben.client, e.id],
      [t.admin.client, e.id],
    ] as const) {
      const r = await client.post(`/api/time-entries/${id}/self-void`, {});
      assert.deepEqual([r.status, errCode(r)], [404, "not_found"]);
    }

    // 2. Body validation on own entry.
    for (const bad of [{}, { expectedVersion: 0 }, { expectedVersion: -1 }, { expectedVersion: 1.5 }, { expectedVersion: "1" }]) {
      const r = await t.amy.client.post(`/api/time-entries/${e.id}/self-void`, bad);
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", "expectedVersion"]);
    }

    // Create a pending change request and advance past 15m to verify precedence.
    const cr = await t.amy.client.post("/api/change-requests", {
      targetKind: "time_entry",
      targetId: e.id,
      op: "void",
      proposedDiff: {},
      reason: "test",
    });
    assert.equal(cr.status, 201);
    at(t.h, "2026-12-14T11:00:00Z");

    // 4. version_conflict before change_request_pending & void_window_expired.
    const vc = await t.amy.client.post(`/api/time-entries/${e.id}/self-void`, { expectedVersion: e.version + 99 });
    assert.deepEqual([vc.status, errCode(vc)], [409, "version_conflict"]);

    // 5. change_request_pending before void_window_expired.
    const pend = await t.amy.client.post(`/api/time-entries/${e.id}/self-void`, { expectedVersion: e.version });
    assert.deepEqual([pend.status, errCode(pend)], [409, "change_request_pending"]);

    // Withdraw pending CR -> now hits 6. void_window_expired.
    assert.equal((await t.amy.client.post(`/api/change-requests/${cr.body.changeRequest.id}/withdraw`, {})).status, 200);
    const exp = await t.amy.client.post(`/api/time-entries/${e.id}/self-void`, { expectedVersion: e.version });
    assert.deepEqual([exp.status, errCode(exp)], [409, "void_window_expired"]);

    // 3. Already void -> 422 status before version_conflict; repeat does not write another audit row.
    at(t.h, "2026-12-14T12:00:00Z");
    const open = (await clockIn(t.amy.client)).body.entry;
    assert.equal((await t.amy.client.post(`/api/time-entries/${open.id}/self-void`, { expectedVersion: open.version })).status, 200);
    const again = await t.amy.client.post(`/api/time-entries/${open.id}/self-void`, { expectedVersion: 999 });
    assert.deepEqual([again.status, errCode(again), errField(again)], [422, "validation_failed", "status"]);
    assert.equal(selfVoidAudits(t.h.s.db, open.id).length, 1);
  }));

test("v1.10 admin: can self-void own entries, view own records/reimbursements with ?userId, and cannot self-approve reimbursement", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T09:00:00Z");
    const ownOpen = (await clockIn(t.admin.client)).body.entry;
    at(t.h, "2026-12-14T10:00:00Z");
    const ownClosed = (await clockOut(t.admin.client)).body.entry;

    // Admin self-voids own closed entry within 15m.
    at(t.h, "2026-12-14T10:10:00Z");
    const sv = await t.admin.client.post(`/api/time-entries/${ownClosed.id}/self-void`, { expectedVersion: ownClosed.version });
    assert.equal(sv.status, 200);
    assert.equal(sv.body.status, "void");
    assert.equal(selfVoidAudits(t.h.s.db, ownOpen.id).length, 1);

    // Admin submits own reimbursement, lists via ?userId, cannot approve own reimbursement.
    const sub = await t.admin.client.post("/api/reimbursements", {
      amountMinor: 1250,
      currency: "GBP",
      category: "transport",
      expenseDate: "2026-12-14",
      description: "Train ticket",
    });
    assert.equal(sub.status, 201);
    const rid = sub.body.reimbursement.id;

    const list = await t.admin.client.get(`/api/reimbursements?userId=${t.admin.userId}`);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.items.map((i: { id: string }) => i.id), [rid]);

    const decide = await t.admin.client.post(`/api/admin/reimbursements/${rid}/decision`, { decision: "approved" });
    assert.deepEqual([decide.status, errCode(decide)], [403, "self_approval_forbidden"]);
  }));
