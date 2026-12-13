import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ERROR_CODES, ERROR_STATUS } from "./contract";

const doc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../docs/contract.md"), "utf8");

test("every error code in shared/contract.ts is documented in docs/contract.md", () => {
  for (const code of ERROR_CODES) assert.ok(doc.includes(code), code + " missing from docs/contract.md");
});

test("every 'STATUS code' pair written in docs/contract.md is known and its status is listed", () => {
  const seen = new Map<string, Set<number>>();
  for (const m of doc.matchAll(/\b([45]\d\d)\s+`?([a-z]+(?:_[a-z]+)+)`?/g)) {
    const [, status, code] = m;
    if (!seen.has(code)) seen.set(code, new Set());
    seen.get(code)!.add(Number(status));
  }
  assert.ok(seen.size > 15);
  for (const [code, statuses] of seen) {
    assert.ok(code in ERROR_STATUS, "docs/contract.md mentions " + code + " but shared/contract.ts does not know it");
    // weak_password is written as 400 in section 3 and 422 in section 5.1 and the SPEC; the table (422) wins.
    assert.ok(statuses.has(ERROR_STATUS[code as keyof typeof ERROR_STATUS]), code + " status mismatch: doc " + [...statuses]);
  }
});

test("the codes the frontend branches on exist with the documented status", () => {
  assert.equal(ERROR_STATUS.unauthenticated, 401);
  assert.equal(ERROR_STATUS.mfa_required, 403);
  assert.equal(ERROR_STATUS.csrf_invalid, 403);
  assert.equal(ERROR_STATUS.entry_too_short, 409);
  assert.equal(ERROR_STATUS.mfa_last_method, 409);
  assert.equal(ERROR_STATUS.validation_failed, 422);
  assert.equal(ERROR_STATUS.email_taken, 409);
  assert.equal(ERROR_STATUS.invalid_code, 400);
});
