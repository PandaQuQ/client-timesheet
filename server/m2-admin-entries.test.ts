import { test } from "node:test";
import assert from "node:assert/strict";
import { adminCreate, at, clockIn, errCode, errField, withM2 } from "./m2-test-helpers";

const why = (r: { body: { error?: { details?: { field?: string; reason?: string } } } }) => [r.body.error?.details?.field, r.body.error?.details?.reason];

test("admin create: times not after the current minute, endedAt after startedAt, reason required", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:30Z");
    const u = t.amy.userId;
    let r = await adminCreate(t, u, "2026-12-14T11:00:00Z", "2026-12-14T12:01:00Z");
    assert.deepEqual([r.status, ...why(r)], [422, "endedAt", "after_now"]);
    assert.equal((await adminCreate(t, u, "2026-12-14T11:00:00Z", "2026-12-14T12:00:00Z", { reason: "now is fine" })).status, 201, "the current minute itself is allowed");
    r = await adminCreate(t, u, "2026-12-14T12:01:00Z", "2026-12-14T12:02:00Z");
    assert.deepEqual([r.status, ...why(r)], [422, "startedAt", "after_now"]);
    r = await adminCreate(t, u, "2026-12-14T10:00:00Z", "2026-12-14T10:00:00Z");
    assert.deepEqual([r.status, ...why(r)], [422, "endedAt", "before_start"]);
    r = await adminCreate(t, u, "2026-12-14T11:00:30Z", "2026-12-14T11:30:00Z");
    assert.deepEqual([r.status, errField(r)], [422, "startedAt"], "seconds must be 00");
    r = await adminCreate(t, u, "2026-12-14T11:00:00Z", "2026-12-14T11:30:00Z", { reason: " " });
    assert.deepEqual([r.status, errField(r)], [422, "reason"]);
    r = await adminCreate(t, u, "2026-12-14T11:00:00Z", "2026-12-14T11:30:00Z", { reason: "x".repeat(501) });
    assert.deepEqual([r.status, errField(r)], [422, "reason"]);
    r = await adminCreate(t, "01NOPE", "2026-12-14T11:00:00Z", "2026-12-14T11:30:00Z");
    assert.deepEqual([r.status, errField(r)], [422, "userId"]);
    r = await adminCreate(t, u, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z", { project: "P", note: "n" });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.source, r.body.status, r.body.durationMinutes, r.body.version, r.body.latestChangeRequest], ["admin", "closed", 60, 1, null]);
  }));

test("overlap: half-open, void excluded, open entry counts as +infinity with conflicting.endedAt null", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const u = t.amy.userId;
    const a = (await adminCreate(t, u, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z")).body;
    assert.equal((await adminCreate(t, u, "2026-12-14T10:00:00Z", "2026-12-14T10:30:00Z")).status, 201, "touching after");
    assert.equal((await adminCreate(t, u, "2026-12-14T08:00:00Z", "2026-12-14T09:00:00Z")).status, 201, "touching before");
    for (const [s, e] of [["2026-12-14T09:59:00Z", "2026-12-14T10:00:00Z"], ["2026-12-14T08:30:00Z", "2026-12-14T11:00:00Z"], ["2026-12-14T09:10:00Z", "2026-12-14T09:20:00Z"]]) {
      const r = await adminCreate(t, u, s, e);
      assert.equal(errCode(r), "entry_overlap", s);
      assert.ok(r.body.error.details.conflicting.id);
    }
    const inside = await adminCreate(t, u, "2026-12-14T09:10:00Z", "2026-12-14T09:20:00Z");
    assert.deepEqual(inside.body.error.details.conflicting, { id: a.id, startedAt: a.startedAt, endedAt: a.endedAt });
    assert.equal((await adminCreate(t, t.ben.userId, "2026-12-14T09:10:00Z", "2026-12-14T09:20:00Z")).status, 201, "other users never conflict");
    await t.admin.client.post("/api/admin/time-entries/" + a.id + "/void", { reason: "wrong" });
    assert.equal((await adminCreate(t, u, "2026-12-14T09:10:00Z", "2026-12-14T09:20:00Z")).status, 201, "void entries do not count");

    // Open entry from 11:00: anything after 11:00 conflicts, with endedAt null.
    at(t.h, "2026-12-14T11:00:20Z");
    const open = (await clockIn(t.amy.client)).body.entry;
    at(t.h, "2026-12-14T11:45:00Z");
    const r = await adminCreate(t, u, "2026-12-14T11:20:00Z", "2026-12-14T11:30:00Z");
    assert.deepEqual(r.body.error.details.conflicting, { id: open.id, startedAt: "2026-12-14T11:00:00Z", endedAt: null });
    assert.equal((await adminCreate(t, u, "2026-12-14T10:30:00Z", "2026-12-14T11:00:00Z")).status, 201, "touching the open entry's start");
  }));

test("admin patch: endedAt = startedAt is 422 and nothing changes; version_conflict; void records give 422 status", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = (await adminCreate(t, t.amy.userId, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z")).body;
    const path = "/api/admin/time-entries/" + e.id;
    const bad = await t.admin.client.req("PATCH", path, { endedAt: e.startedAt, reason: "r" });
    assert.deepEqual([bad.status, ...why(bad)], [422, "endedAt", "before_start"]);
    assert.deepEqual((await t.admin.client.get("/api/time-entries/" + e.id)).body, e, "record unchanged");
    assert.equal(errField(await t.admin.client.req("PATCH", path, { reason: "r" })), "body");
    assert.deepEqual(why(await t.admin.client.req("PATCH", path, { endedAt: "2026-12-14T12:01:00Z", reason: "r" })), ["endedAt", "after_now"]);
    assert.deepEqual(why(await t.admin.client.req("PATCH", path, { startedAt: "2026-12-14T10:00:00Z", reason: "r" })), ["endedAt", "before_start"]);
    assert.deepEqual(
      why(await t.admin.client.req("PATCH", path, { startedAt: "2026-12-14T12:30:00Z", endedAt: "2026-12-14T12:10:00Z", reason: "r" }))[1],
      "after_now",
      "both rules broken: after_now wins (v1.5)",
    );
    assert.equal(errCode(await t.admin.client.req("PATCH", path, { note: "n", reason: "r", expectedVersion: 7 })), "version_conflict");
    t.h.clock.advance(60_000);
    const ok = await t.admin.client.req("PATCH", path, { endedAt: "2026-12-14T10:30:00Z", note: "fixed", reason: "forgot", expectedVersion: 1 });
    assert.deepEqual([ok.status, ok.body.version, ok.body.durationMinutes, ok.body.note], [200, 2, 90, "fixed"]);

    const log = await t.admin.client.get("/api/admin/audit-log?targetKind=time_entry&targetId=" + e.id);
    const edited = log.body.items.find((x: { action: string }) => x.action === "time_entry.admin_edited");
    assert.equal(edited.before.endedAt, "2026-12-14T10:00:00Z");
    assert.equal(edited.after.endedAt, "2026-12-14T10:30:00Z");
    assert.equal(edited.meta.reason, "forgot");
    assert.equal(edited.actorUserId, t.admin.userId);
    assert.equal(log.body.items[log.body.items.length - 1].action, "time_entry.admin_created");

    const voided = await t.admin.client.post(path + "/void", { reason: "dup" });
    assert.deepEqual([voided.status, voided.body.status, voided.body.version], [200, "void", 3]);
    assert.equal(errField(await t.admin.client.post(path + "/void", { reason: "again" })), "status");
    assert.equal(errField(await t.admin.client.req("PATCH", path, { note: "x", reason: "r" })), "status");
  }));

test("admin endpoints are 404 for employees; admins can clock in for themselves (10e)", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const amy = t.amy.client;
    assert.equal((await amy.post("/api/admin/time-entries", { userId: t.amy.userId, startedAt: "2026-12-14T09:00:00Z", endedAt: "2026-12-14T10:00:00Z", reason: "r" })).status, 404);
    assert.equal((await amy.req("PATCH", "/api/admin/time-entries/x", { note: "n", reason: "r" })).status, 404);
    assert.equal((await amy.post("/api/admin/time-entries/x/void", { reason: "r" })).status, 404);
    assert.equal((await amy.get("/api/admin/audit-log")).status, 404);
    assert.equal((await amy.get("/api/admin/totals?from=2026-12-01&to=2026-12-02")).status, 404);
    const self = await clockIn(t.admin.client);
    assert.deepEqual([self.status, self.body.entry.userId], [201, t.admin.userId]);
  }));

test("audit-log query: filters, newest first, cursor pages, date window", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    for (let i = 0; i < 3; i++) {
      t.h.clock.advance(60_000);
      await adminCreate(t, t.amy.userId, "2026-12-1" + i + "T09:00:00Z", "2026-12-1" + i + "T10:00:00Z");
    }
    const first = await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_created&limit=2");
    assert.equal(first.body.items.length, 2);
    assert.ok(first.body.items[0].at >= first.body.items[1].at);
    const rest = await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_created&limit=2&cursor=" + first.body.nextCursor);
    assert.deepEqual([rest.body.items.length, rest.body.nextCursor], [1, null]);
    assert.equal((await t.admin.client.get("/api/admin/audit-log?from=2026-12-15")).body.items.length, 0);
    assert.ok((await t.admin.client.get("/api/admin/audit-log?from=2026-12-14&to=2026-12-14&actorUserId=" + t.admin.userId)).body.items.length >= 3);
  }));

test("admin PATCH no-op: every submitted field equal to current -> 422 body, no audit row, no version bump; mixed -> audit only changed fields", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-14T12:00:00Z");
    const e = (await adminCreate(t, t.amy.userId, "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z", { project: "P", note: "n" })).body;
    const path = "/api/admin/time-entries/" + e.id;
    const edits = () => (t.h.s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'time_entry.admin_edited' AND target_id = ?").get(e.id) as { n: number }).n;
    const noop = await t.admin.client.req("PATCH", path, { startedAt: e.startedAt, endedAt: e.endedAt, project: "P", note: "n", reason: "same" });
    assert.deepEqual([noop.status, errField(noop)], [422, "body"]);
    assert.equal(edits(), 0);
    assert.equal((await t.admin.client.get("/api/time-entries/" + e.id)).body.version, 1);

    t.h.clock.advance(60_000);
    const mixed = await t.admin.client.req("PATCH", path, { project: "P", note: "changed", reason: "fix note" });
    assert.deepEqual([mixed.status, mixed.body.version, mixed.body.note], [200, 2, "changed"]);
    const row = (await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_edited&targetId=" + e.id)).body.items[0];
    assert.deepEqual(row.before, { note: "n" });
    assert.deepEqual(row.after, { note: "changed" });

    t.h.clock.advance(60_000);
    const time = await t.admin.client.req("PATCH", path, { endedAt: "2026-12-14T10:30:00Z", startedAt: e.startedAt, reason: "longer" });
    assert.equal(time.status, 200);
    const trow = (await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_edited&targetId=" + e.id)).body.items[0];
    assert.deepEqual(trow.before, { endedAt: "2026-12-14T10:00:00Z", durationMinutes: 60 });
    assert.deepEqual(trow.after, { endedAt: "2026-12-14T10:30:00Z", durationMinutes: 90 });
  }));

test("admin PATCH audit: derived durationMinutes and status only when their value changed (PM 2026-12-13)", () =>
  withM2(async (t) => {
    const latest = async (id: string) => (await t.admin.client.get("/api/admin/audit-log?action=time_entry.admin_edited&targetId=" + id)).body.items[0];

    // Setting endedAt on an open entry closes it: endedAt, status and durationMinutes all change.
    at(t.h, "2026-12-14T09:00:10Z");
    const open = (await clockIn(t.amy.client)).body.entry;
    at(t.h, "2026-12-14T10:30:00Z");
    const closed = await t.admin.client.req("PATCH", "/api/admin/time-entries/" + open.id, { endedAt: "2026-12-14T10:00:00Z", reason: "forgot to clock out" });
    assert.deepEqual([closed.status, closed.body.status, closed.body.durationMinutes], [200, "closed", 60]);
    const crow = await latest(open.id);
    assert.deepEqual(crow.before, { endedAt: null, status: "open", durationMinutes: null });
    assert.deepEqual(crow.after, { endedAt: "2026-12-14T10:00:00Z", status: "closed", durationMinutes: 60 });

    // Only the note changes: only note is audited.
    t.h.clock.advance(60_000);
    const noteOnly = await t.admin.client.req("PATCH", "/api/admin/time-entries/" + open.id, { note: "checked", reason: "add note" });
    assert.equal(noteOnly.status, 200);
    const nrow = await latest(open.id);
    assert.deepEqual(nrow.before, { note: null });
    assert.deepEqual(nrow.after, { note: "checked" });

    // Times move but the duration stays the same: durationMinutes is not audited.
    t.h.clock.advance(60_000);
    const shifted = await t.admin.client.req("PATCH", "/api/admin/time-entries/" + open.id, { startedAt: "2026-12-14T09:30:00Z", endedAt: "2026-12-14T10:30:00Z", reason: "shift" });
    assert.deepEqual([shifted.status, shifted.body.durationMinutes], [200, 60]);
    const srow = await latest(open.id);
    assert.deepEqual(srow.before, { startedAt: "2026-12-14T09:00:00Z", endedAt: "2026-12-14T10:00:00Z" });
    assert.deepEqual(srow.after, { startedAt: "2026-12-14T09:30:00Z", endedAt: "2026-12-14T10:30:00Z" });
  }));
