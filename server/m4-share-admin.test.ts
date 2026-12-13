import { test } from "node:test";
import assert from "node:assert/strict";
import { at, createShare, errCode, errField, newShare, sha256, shareAudits, sharePageRow, withShare, type M2 } from "./m4-test-helpers";

/** Contract 6.1 (admin side of share pages), 1.8 (schema), 1.10 (audit): M4. */

const NOW = "2026-12-14T09:00:00Z";
const tokenHashes = (t: M2) => (t.h.s.db.prepare("SELECT token_hash FROM share_pages").all() as { token_hash: string }[]).map((r) => r.token_hash);

test("permissions: admin only; employees get 404, anonymous 401, writes need CSRF and Origin", () =>
  withShare(async (t) => {
    const s = await newShare(t);
    const calls: [string, string, unknown][] = [
      ["POST", "/api/share-pages", { title: "x", userIds: [t.amy.userId], from: "2026-12-01", to: "2026-12-02" }],
      ["GET", "/api/share-pages", undefined],
      ["PATCH", "/api/share-pages/" + s.id, { title: "y" }],
      ["POST", "/api/share-pages/" + s.id + "/revoke", {}],
    ];
    for (const [m, p, b] of calls) {
      const emp = await t.amy.client.req(m, p, b);
      assert.deepEqual([emp.status, errCode(emp)], [404, "not_found"], "employee " + m + " " + p);
      const { Client } = await import("./test-support");
      const anon = await new Client(t.h).req(m, p, b);
      assert.deepEqual([anon.status, errCode(anon)], [401, "unauthenticated"], "anonymous " + m + " " + p);
    }
    for (const [m, p, b] of calls.filter((c) => c[0] !== "GET")) {
      const noCsrf = await t.admin.client.req(m, p, b, { csrf: null });
      assert.deepEqual([noCsrf.status, errCode(noCsrf)], [403, "csrf_invalid"], "no CSRF " + m);
      const badOrigin = await t.admin.client.req(m, p, b, { origin: "https://evil.example.test" });
      assert.deepEqual([badOrigin.status, errCode(badOrigin)], [403, "csrf_invalid"], "bad origin " + m);
    }
    assert.equal((await t.admin.client.get("/api/share-pages")).status, 200);
    assert.equal(sharePageRow(t.h, s.id).revoked_at, null, "the rejected calls changed nothing");
  }));

test("create: 201 with a one-time token and url, a 30 day default expiry, and only the SHA-256 hash stored", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const r = await createShare(t);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(Object.keys(r.body).sort(), ["expiresAt", "id", "token", "url"]);
    assert.match(r.body.token, /^[A-Za-z0-9_-]{43}$/, "32 random bytes as base64url");
    assert.equal(r.body.url, "https://ts.example.test/s/" + r.body.token);
    assert.equal(r.body.expiresAt, "2027-01-13T09:00:00Z");
    const row = sharePageRow(t.h, r.body.id);
    assert.equal(row.token_hash, sha256(r.body.token));
    assert.equal(row.expires_at, "2027-01-13T09:00:00Z");
    assert.deepEqual([row.range_start, row.range_end, row.title, row.created_by, row.access_count, row.last_accessed_at], ["2026-12-01", "2026-12-31", "12 月工时", t.admin.userId, 0, null]);
    // The plaintext is nowhere in the database or the audit log.
    const dump = JSON.stringify([
      t.h.s.db.prepare("SELECT * FROM share_pages").all(),
      t.h.s.db.prepare("SELECT * FROM share_page_users").all(),
      t.h.s.db.prepare("SELECT * FROM audit_log").all(),
    ]);
    assert.ok(!dump.includes(r.body.token), "no plaintext token stored");
    // Two pages never share a token.
    const r2 = await createShare(t);
    assert.notEqual(r2.body.token, r.body.token);
    assert.equal(new Set(tokenHashes(t)).size, 2);
  }));

test("create: expiresAt null means never, an explicit minute instant is kept, the people keep the requested order and duplicates collapse", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const never = await createShare(t, { expiresAt: null });
    assert.deepEqual([never.status, never.body.expiresAt], [201, null]);
    const explicit = await createShare(t, { expiresAt: "2026-12-20T12:30:00Z", userIds: [t.ben.userId, t.amy.userId, t.ben.userId, t.admin.userId] });
    assert.deepEqual([explicit.status, explicit.body.expiresAt], [201, "2026-12-20T12:30:00Z"]);
    const list = (await t.admin.client.get("/api/share-pages")).body.items as { id: string; userIds: string[]; expiresAt: string | null }[];
    assert.deepEqual(list.find((i) => i.id === explicit.body.id)!.userIds, [t.ben.userId, t.amy.userId, t.admin.userId]);
    assert.equal(list.find((i) => i.id === never.body.id)!.expiresAt, null);
    // A disabled member can be on a page, like in the totals.
    assert.equal((await t.admin.client.req("PATCH", "/api/users/" + t.ben.userId, { status: "disabled" })).status, 200);
    assert.equal((await createShare(t, { userIds: [t.ben.userId] })).status, 201);
  }));

test("create: validation. title, userIds, dates and expiresAt are 422; a bad range is 400 range_invalid; an unknown user is 404 and writes nothing", () =>
  withShare(async (t) => {
    at(t.h, NOW);
    const bad = async (over: Record<string, unknown>, status: number, code: string, field?: string) => {
      const r = await createShare(t, over);
      assert.deepEqual([r.status, errCode(r), errField(r)], [status, code, field], JSON.stringify(over));
    };
    await bad({ title: "" }, 422, "validation_failed", "title");
    await bad({ title: "   " }, 422, "validation_failed", "title");
    await bad({ title: 5 }, 422, "validation_failed", "title");
    await bad({ title: "x".repeat(81) }, 422, "validation_failed", "title");
    await bad({ userIds: [] }, 422, "validation_failed", "userIds");
    await bad({ userIds: "abc" }, 422, "validation_failed", "userIds");
    await bad({ userIds: [1] }, 422, "validation_failed", "userIds");
    await bad({ userIds: [""] }, 422, "validation_failed", "userIds");
    await bad({ userIds: Array.from({ length: 201 }, (_, i) => "id" + i) }, 422, "validation_failed", "userIds");
    await bad({ from: "2026-02-30" }, 422, "validation_failed", "from");
    await bad({ to: "12/31/2026" }, 422, "validation_failed", "to");
    await bad({ from: 20261201 }, 422, "validation_failed", "from");
    await bad({ expiresAt: "2027-01-01" }, 422, "validation_failed", "expiresAt");
    await bad({ expiresAt: "2027-01-01T00:00:30Z" }, 422, "validation_failed", "expiresAt");
    await bad({ expiresAt: "2026-12-14T09:00:00Z" }, 422, "validation_failed", "expiresAt");
    await bad({ expiresAt: "2026-12-01T00:00:00Z" }, 422, "validation_failed", "expiresAt");
    await bad({ expiresAt: 5 }, 422, "validation_failed", "expiresAt");
    await bad({ token: "mine" }, 422, "validation_failed", "token");
    await bad({ from: "2026-12-31", to: "2026-12-01" }, 400, "range_invalid");
    await bad({ from: "2026-01-01", to: "2027-01-02" }, 400, "range_invalid");
    await bad({ userIds: [t.amy.userId, "nope"] }, 404, "not_found");
    const missing = await t.admin.client.post("/api/share-pages", { title: "x", from: "2026-12-01", to: "2026-12-02" });
    assert.deepEqual([missing.status, errField(missing)], [422, "userIds"]);
    assert.equal((t.h.s.db.prepare("SELECT COUNT(*) AS n FROM share_pages").get() as { n: number }).n, 0, "nothing created");
    assert.deepEqual(shareAudits(t.h), []);
    // Limits that are allowed: a 366 day range, a one day range, an 80 character title (code points), 200 people is the cap.
    assert.equal((await createShare(t, { from: "2026-01-01", to: "2026-12-31" })).status, 201, "365 days");
    assert.equal((await createShare(t, { from: "2026-01-01", to: "2027-01-01" })).status, 201, "366 days is allowed");
    assert.equal((await createShare(t, { from: "2026-12-05", to: "2026-12-05" })).status, 201, "one day");
    assert.equal((await createShare(t, { title: "工".repeat(80) })).status, 201, "80 code points");
    const trimmed = await createShare(t, { title: "  Dec  " });
    assert.equal(trimmed.status, 201);
    assert.equal(sharePageRow(t.h, trimmed.body.id).title, "Dec", "title is trimmed");
  }));
