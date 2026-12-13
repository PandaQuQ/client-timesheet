import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "./db";
import { runCli } from "./cli";

test("CLI: usage errors, bootstrap prints a grouped 30-char admin code once, reset-mfa needs a known user", () => {
  const db = openDb(":memory:");
  assert.equal(runCli(db, []).ok, false);
  assert.equal(runCli(db, ["bootstrap-admin"]).ok, false);
  const r = runCli(db, ["bootstrap-admin", "--email", "a@example.test"]);
  assert.ok(r.ok);
  assert.match(r.out.split("\n")[1], /^([0-9A-Z]{5}-){5}[0-9A-Z]{5}$/);
  const row = db.prepare("SELECT preset_role, created_by, expires_at, created_at, code_hash FROM registration_codes").get() as Record<string, string | null>;
  assert.equal(row.preset_role, "admin");
  assert.equal(row.created_by, null);
  assert.equal(Date.parse(row.expires_at!) - Date.parse(row.created_at!), 24 * 3600_000);
  assert.ok(!r.out.includes(row.code_hash!));
  assert.equal(runCli(db, ["reset-mfa", "--email", "nobody@example.test"]).ok, false);
});
