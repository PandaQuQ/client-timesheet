import { test } from "node:test";
import assert from "node:assert/strict";
import { at, createShare, errCode, errField, newShare, shareAudits, shareGet, sharePageRow, withShare } from "./m4-test-helpers";

/** Contract 6.1 list, PATCH and revoke, 1.8 immutability, 1.10 audit, 1.8 schema: M4. */

const NOW = "2026-12-14T09:00:00Z";

test("list: sharePage items without token or url, newest first, status filter, cursor paging", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const a = await newShare(t, { title: "A" });
    t.h.clock.advance(60_000);
    const b = await newShare(t, { title: "B", expiresAt: "2026-12-14T10:00:00Z" });
    t.h.clock.advance(60_000);
    const c = await newShare(t, { title: "C", expiresAt: null });
    assert.equal((await t.admin.client.post("/api/share-pages/" + a.id + "/revoke", {})).status, 204);
    t.h.clock.advance(2 * 3600_000);
    const all = await t.admin.client.get("/api/share-pages");
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.items.map((i: { title: string }) => i.title), ["C", "B", "A"]);
    assert.equal(all.body.nextCursor, null);
    assert.deepEqual(Object.keys(all.body.items[0]).sort(), ["accessCount", "createdAt", "createdBy", "expiresAt", "from", "id", "lastAccessedAt", "projectIds", "projects", "revokedAt", "revokedBy", "shareUrl", "showPhotos", "status", "title", "to", "userIds"]);
    // v1.12: admin list includes decrypted shareUrl (<APP_ORIGIN>/s/<token>) and never exposes token_hash or a bare token key.
    assert.deepEqual(all.body.items.map((i: { shareUrl: string | null }) => i.shareUrl), [c.token, b.token, a.token].map((tok) => t.h.s.config.appOrigin + "/s/" + tok));
    assert.ok(!("token" in all.body.items[0]) && !("tokenHash" in all.body.items[0]));
    const byStatus = async (s: string) => (await t.admin.client.get("/api/share-pages?status=" + s)).body.items.map((i: { title: string }) => i.title);
    assert.deepEqual([await byStatus("active"), await byStatus("expired"), await byStatus("revoked")], [["C"], ["B"], ["A"]]);
    const item = (all.body.items as { title: string; status: string; revokedBy: string | null; userIds: string[]; from: string; to: string }[]).find((i) => i.title === "A")!;
    assert.deepEqual([item.status, item.revokedBy, item.userIds, item.from, item.to], ["revoked", t.admin.userId, [t.amy.userId, t.ben.userId], "2026-12-01", "2026-12-31"]);
    const p1 = await t.admin.client.get("/api/share-pages?limit=2");
    assert.deepEqual(p1.body.items.map((i: { title: string }) => i.title), ["C", "B"]);
    assert.ok(p1.body.nextCursor);
    const p2 = await t.admin.client.get("/api/share-pages?limit=2&cursor=" + p1.body.nextCursor);
    assert.deepEqual([p2.body.items.map((i: { title: string }) => i.title), p2.body.nextCursor], [["A"], null]);
    for (const q of ["status=gone", "limit=0", "limit=201", "cursor=!!", "bogus=1"]) {
      const r = await t.admin.client.get("/api/share-pages?" + q);
      assert.deepEqual([r.status, errCode(r)], [422, "validation_failed"], q);
    }
  }));

test("PATCH changes only the title and expiresAt; the people and the range are fixed after creation", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    const before = sharePageRow(t.h, s.id);
    for (const k of ["userIds", "from", "to", "token", "id", "status", "accessCount", "revokedAt"]) {
      const r = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { title: "z", [k]: k === "userIds" ? [t.amy.userId] : "2026-12-02" });
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", k], k);
    }
    assert.deepEqual(sharePageRow(t.h, s.id), before, "nothing changed");
    assert.deepEqual(shareAudits(t.h, "share.updated"), []);

    const ok = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { title: "  New title ", expiresAt: "2026-12-30T10:15:00Z" });
    assert.equal(ok.status, 200);
    assert.deepEqual([ok.body.id, ok.body.title, ok.body.expiresAt, ok.body.status, ok.body.from, ok.body.to, ok.body.userIds], [s.id, "New title", "2026-12-30T10:15:00Z", "active", "2026-12-01", "2026-12-31", [t.amy.userId, t.ben.userId]]);
    assert.ok(!("token" in ok.body) && !("url" in ok.body));
    const audits = shareAudits(t.h, "share.updated");
    assert.equal(audits.length, 1);
    assert.deepEqual([audits[0].before, audits[0].after], [{ title: "12 月工时", expiresAt: s.expiresAt }, { title: "New title", expiresAt: "2026-12-30T10:15:00Z" }]);

    // Title only, then never-expires, then a no-op: 200 each, audited only when something changed.
    assert.equal((await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { title: "T2" })).body.expiresAt, "2026-12-30T10:15:00Z");
    assert.equal((await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { expiresAt: null })).body.expiresAt, null);
    const same = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { title: "T2", expiresAt: null });
    assert.deepEqual([same.status, same.body.title, same.body.expiresAt], [200, "T2", null]);
    assert.equal(shareAudits(t.h, "share.updated").length, 3, "the no-op wrote no audit row");
    assert.deepEqual(shareAudits(t.h, "share.updated")[2].after, { expiresAt: null });

    const bad = async (b: unknown, field: string) => {
      const r = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, b);
      assert.deepEqual([r.status, errCode(r), errField(r)], [422, "validation_failed", field], JSON.stringify(b));
    };
    await bad({}, "body");
    await bad({ title: "" }, "title");
    await bad({ title: "x".repeat(81) }, "title");
    await bad({ expiresAt: "tomorrow" }, "expiresAt");
    await bad({ expiresAt: "2026-12-14T08:59:00Z" }, "expiresAt");
    assert.equal((await t.admin.client.req("PATCH", "/api/share-pages/nope", { title: "x" })).status, 404);
  }));

test("PATCH expiresAt extends an expired page back to active; a revoked page stays revoked", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t, { expiresAt: "2026-12-14T10:00:00Z" });
    t.h.clock.advance(2 * 3600_000);
    assert.equal((await shareGet(t.h, s.token)).status, 404);
    assert.equal((await t.admin.client.get("/api/share-pages")).body.items[0].status, "expired");
    const ext = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { expiresAt: "2026-12-20T00:00:00Z" });
    assert.deepEqual([ext.status, ext.body.status], [200, "active"]);
    assert.equal((await shareGet(t.h, s.token)).status, 200);
    assert.equal((await t.admin.client.post("/api/share-pages/" + s.id + "/revoke", {})).status, 204);
    const after = await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { expiresAt: null });
    assert.deepEqual([after.status, after.body.status], [200, "revoked"]);
    assert.equal((await shareGet(t.h, s.token)).status, 404);
  }));

test("revoke: 204, immediate, repeat is a 204 no-op with one audit row, unknown id is 404", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    assert.equal((await shareGet(t.h, s.token)).status, 200);
    const r = await t.admin.client.post("/api/share-pages/" + s.id + "/revoke", {});
    assert.deepEqual([r.status, r.body], [204, undefined]);
    assert.equal((await shareGet(t.h, s.token)).status, 404, "effective at once");
    const row = sharePageRow(t.h, s.id);
    assert.deepEqual([row.revoked_at, row.revoked_by], ["2026-12-14T09:00:00Z", t.admin.userId]);
    t.h.clock.advance(3600_000);
    assert.equal((await t.admin.client.post("/api/share-pages/" + s.id + "/revoke", {})).status, 204);
    assert.deepEqual([sharePageRow(t.h, s.id).revoked_at, shareAudits(t.h, "share.revoked").length], ["2026-12-14T09:00:00Z", 1]);
    assert.equal((await t.admin.client.post("/api/share-pages/nope/revoke", {})).status, 404);
    const withBody = await t.admin.client.post("/api/share-pages/" + s.id + "/revoke", { x: 1 });
    assert.deepEqual([withBody.status, errField(withBody)], [422, "x"]);
  }));

test("audit: share.created, share.updated and share.revoked name the actor and the page and never contain a token", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const s = await newShare(t);
    await t.admin.client.req("PATCH", "/api/share-pages/" + s.id, { title: "Renamed" });
    await t.admin.client.post("/api/share-pages/" + s.id + "/revoke", {});
    const rows = shareAudits(t.h);
    assert.deepEqual(rows.map((r) => r.action), ["share.created", "share.updated", "share.revoked"]);
    for (const r of rows) assert.deepEqual([r.actor_user_id, r.actor_kind, r.target_kind, r.target_id], [t.admin.userId, "user", "share_page", s.id]);
    assert.deepEqual(rows[0].after, { title: "12 月工时", userIds: [t.amy.userId, t.ben.userId], projectIds: [], from: "2026-12-01", to: "2026-12-31", expiresAt: s.expiresAt, showPhotos: false });
    assert.deepEqual([rows[1].before, rows[1].after], [{ title: "12 月工时" }, { title: "Renamed" }]);
    assert.deepEqual(rows[2].after, { revokedAt: "2026-12-14T09:00:00Z" });
    const log = await t.admin.client.get("/api/admin/audit-log?targetKind=share_page&targetId=" + s.id);
    assert.deepEqual(log.body.items.map((i: { action: string }) => i.action).sort(), ["share.created", "share.revoked", "share.updated"]);
    assert.ok(!JSON.stringify(t.h.s.db.prepare("SELECT * FROM audit_log").all()).includes(s.token));
    // Reading the share page is not audited (contract 9 item 6): only accessCount moves.
    await shareGet(t.h, s.token);
    assert.equal(shareAudits(t.h).length, 3);
  }));

test("schema (contract 1.8): ranges are checked by the database, a token hash is unique, people are unique per page", () =>
  withShare(async (t) => {
    const db = t.h.s.db;
    const ins = (id: string, hash: string, start: string, end: string, title = "t") =>
      db.prepare("INSERT INTO share_pages(id, token_hash, title, range_start, range_end, created_by, created_at) VALUES (?,?,?,?,?,?,?)").run(id, hash, title, start, end, t.admin.userId, "2026-12-14T09:00:00Z");
    ins("p1", "h1", "2026-12-01", "2026-12-31");
    ins("p366", "h366", "2026-01-01", "2027-01-01");
    assert.throws(() => ins("p2", "h1", "2026-12-01", "2026-12-02"), /UNIQUE/);
    assert.throws(() => ins("p3", "h3", "2026-12-02", "2026-12-01"), /CHECK/);
    assert.throws(() => ins("p4", "h4", "2026-01-01", "2027-01-02"), /CHECK/);
    assert.throws(() => ins("p5", "h5", "2026-12-01", "2026-12-02", ""), /CHECK/);
    assert.throws(() => ins("p6", "h6", "2026-12-01", "2026-12-02", "x".repeat(81)), /CHECK/);
    const link = (page: string, user: string, n: number) => db.prepare("INSERT INTO share_page_users(share_page_id, user_id, sort_order) VALUES (?,?,?)").run(page, user, n);
    link("p1", t.amy.userId, 0);
    assert.throws(() => link("p1", t.amy.userId, 1), /UNIQUE|PRIMARY/);
    assert.throws(() => link("nope", t.amy.userId, 0), /FOREIGN/);
    assert.throws(() => link("p1", "nobody", 1), /FOREIGN/);
    assert.deepEqual({ ...(db.prepare("SELECT access_count, last_accessed_at, revoked_at FROM share_pages WHERE id='p1'").get() as object) }, { access_count: 0, last_accessed_at: null, revoked_at: null });
  }));

test("create writes the page, its people and the audit row in one transaction: an unknown user leaves nothing behind", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    assert.equal((await createShare(t, { userIds: [t.amy.userId, "ghost"] })).status, 404);
    for (const table of ["share_pages", "share_page_users"]) assert.equal((t.h.s.db.prepare("SELECT COUNT(*) AS n FROM " + table).get() as { n: number }).n, 0);
    assert.deepEqual(shareAudits(t.h), []);
  }));
