import { test } from "node:test";
import assert from "node:assert/strict";
import { withM2, at, clockIn, clockOut, type M2 } from "./m2-test-helpers";

/** Contract 5.2 v1.7 (B5): UserSummary.hasOpenEntry on GET /api/users and PATCH /api/users/:id. */

async function flags(t: M2): Promise<Record<string, boolean>> {
  const r = await t.admin.client.get("/api/users?limit=200");
  assert.equal(r.status, 200);
  const out: Record<string, boolean> = {};
  for (const u of r.body.items as { id: string; hasOpenEntry: boolean }[]) {
    assert.equal(typeof u.hasOpenEntry, "boolean");
    out[u.id] = u.hasOpenEntry;
  }
  return out;
}

test("hasOpenEntry is true for a member with an open clock-in and false for one without", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-01T09:00:00Z");
    assert.equal((await clockIn(t.amy.client)).status, 201);
    const f = await flags(t);
    assert.equal(f[t.amy.userId], true);
    assert.equal(f[t.ben.userId], false);
    assert.equal(f[t.admin.userId], false);
    const p = await t.admin.client.req("PATCH", "/api/users/" + t.amy.userId, { displayName: "Amy A" });
    assert.equal(p.status, 200);
    assert.equal(p.body.hasOpenEntry, true);
    const q = await t.admin.client.req("PATCH", "/api/users/" + t.ben.userId, { displayName: "Ben B" });
    assert.equal(q.status, 200);
    assert.equal(q.body.hasOpenEntry, false);
  }));

test("hasOpenEntry becomes false after the member clocks out", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-01T09:00:00Z");
    assert.equal((await clockIn(t.amy.client)).status, 201);
    assert.equal((await flags(t))[t.amy.userId], true);
    at(t.h, "2026-12-01T10:00:00Z");
    assert.equal((await clockOut(t.amy.client)).status, 200);
    assert.equal((await flags(t))[t.amy.userId], false);
    const p = await t.admin.client.req("PATCH", "/api/users/" + t.amy.userId, { displayName: "Amy C" });
    assert.equal(p.body.hasOpenEntry, false);
  }));

test("a void entry does not make hasOpenEntry true", () =>
  withM2(async (t) => {
    at(t.h, "2026-12-01T12:00:00Z");
    const c = await t.admin.client.post("/api/admin/time-entries", {
      userId: t.ben.userId,
      startedAt: "2026-12-01T09:00:00Z",
      endedAt: "2026-12-01T10:00:00Z",
      reason: "fix",
    });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const id = (c.body.entry ?? c.body).id as string;
    const v = await t.admin.client.post("/api/admin/time-entries/" + id + "/void", { reason: "mistake" });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal((await flags(t))[t.ben.userId], false);

    // An open clock-in that is then voided no longer counts either.
    assert.equal((await clockIn(t.amy.client)).status, 201);
    assert.equal((await flags(t))[t.amy.userId], true);
    const openId = (t.h.s.db.prepare("SELECT id FROM time_entries WHERE user_id = ? AND status = 'open'").get(t.amy.userId) as { id: string }).id;
    const v2 = await t.admin.client.post("/api/admin/time-entries/" + openId + "/void", { reason: "mistake" });
    assert.equal(v2.status, 200, JSON.stringify(v2.body));
    assert.equal((await flags(t))[t.amy.userId], false);
  }));
