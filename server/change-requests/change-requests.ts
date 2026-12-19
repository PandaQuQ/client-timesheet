import type { ChangeRequest } from "../../shared/contract";
import { all, get, isUniqueViolation, run, type Db } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { decodeCursor } from "../http/pagination";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";
import {
  assertChargingFuelAllowed,
  assertReceiptOwned,
  findReimbursement,
  parseReimbursementFields,
  reimbursementDiffChanges,
  reimbursementSnapshot,
  voidReimbursement,
  writeReimbursementFields,
  type ReimbursementDiff,
} from "../reimbursements/reimbursements";
import { applyEntryDiff, assertNoOverlap, entryDiffChanges, entrySnapshot, findEntry, parseEntryDiff, valuesOf, writeEntry, type EntryDiff } from "../time/entries";
import type { TargetKind } from "./latest";

/**
 * Change requests (contract 1.7, 5.5, 5.8, v1.4 G1/D3/D4). Every function runs inside the caller's transaction;
 * approve re-checks the target version and the overlap in that same transaction.
 */
export type CrStatus = ChangeRequest["status"];
export type CrOp = ChangeRequest["op"];

export interface CrRow {
  id: string;
  requester_id: string;
  target_kind: TargetKind;
  target_id: string;
  op: CrOp;
  proposed_diff: string;
  base_version: number;
  reason: string;
  status: CrStatus;
  reviewer_id: string | null;
  review_note: string | null;
  applied_before: string | null;
  applied_after: string | null;
  created_at: string;
  decided_at: string | null;
}

const parseJson = (s: string | null) => (s === null ? null : (JSON.parse(s) as Record<string, unknown>));

export function crJson(r: CrRow): ChangeRequest {
  return {
    id: r.id,
    requesterId: r.requester_id,
    targetKind: r.target_kind,
    targetId: r.target_id,
    op: r.op,
    proposedDiff: parseJson(r.proposed_diff) ?? {},
    baseVersion: r.base_version,
    reason: r.reason,
    status: r.status,
    reviewerId: r.reviewer_id,
    reviewNote: r.review_note,
    appliedBefore: parseJson(r.applied_before),
    appliedAfter: parseJson(r.applied_after),
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

export function findCr(db: Db, id: string): CrRow | undefined {
  return get<CrRow>(db, "SELECT * FROM change_requests WHERE id = ?", id);
}

/** The target as owner, version, void flag and snapshot; undefined when it does not exist. */
interface Target {
  ownerId: string;
  version: number;
  isVoid: boolean;
}

function loadTarget(db: Db, kind: TargetKind, id: string): Target | undefined {
  if (kind === "time_entry") {
    const e = findEntry(db, id);
    return e && { ownerId: e.user_id, version: e.version, isVoid: e.status === "void" };
  }
  const r = findReimbursement(db, id);
  return r && { ownerId: r.user_id, version: r.version, isVoid: r.status === "void" };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validates proposedDiff against the target with the same rules as a direct edit (contract 5.5): whitelist
 * (other keys -> 422 proposedDiff), at least one changed value, times not after the current minute, endedAt after
 * startedAt, no overlap, amount range, receipt owned by the target's owner. void -> {} only.
 */
function validateDiff(db: Db, nowMs: number, kind: TargetKind, targetId: string, op: CrOp, raw: unknown): EntryDiff | ReimbursementDiff {
  if (!isPlainObject(raw)) throw validationFailed("proposedDiff");
  if (op === "void") {
    if (Object.keys(raw).length > 0) throw validationFailed("proposedDiff");
    return {};
  }
  if (kind === "time_entry") {
    const row = findEntry(db, targetId)!;
    const diff = parseEntryDiff(raw, "proposedDiff");
    if (!entryDiffChanges(row, diff)) throw validationFailed("proposedDiff");
    const v = applyEntryDiff(valuesOf(row), diff, nowMs);
    assertNoOverlap(db, row.user_id, v.startedAt, v.endedAt, row.id);
    return diff;
  }
  const row = findReimbursement(db, targetId)!;
  const diff = parseReimbursementFields(raw, true, "proposedDiff");
  if (!reimbursementDiffChanges(row, diff)) throw validationFailed("proposedDiff");
  assertReceiptOwned(db, diff.receiptFileId, row.user_id);
  const nextCategory = diff.category ?? row.category;
  const nextReceipt = diff.receiptFileId !== undefined ? diff.receiptFileId : row.receipt_file_id;
  assertChargingFuelAllowed(db, row.user_id, nextCategory, nextReceipt);
  return diff;
}

export interface CreateInput {
  targetKind: TargetKind;
  targetId: string;
  op: CrOp;
  proposedDiff: unknown;
  reason: string;
}

export function createChangeRequest(db: Db, nowMs: number, requesterId: string, input: CreateInput): CrRow {
  const target = loadTarget(db, input.targetKind, input.targetId);
  if (!target || target.ownerId !== requesterId) throw new ApiError("not_found");
  if (target.isVoid) throw validationFailed("targetId");
  const diff = validateDiff(db, nowMs, input.targetKind, input.targetId, input.op, input.proposedDiff);
  if (pendingFor(db, input.targetKind, input.targetId)) throw new ApiError("change_request_pending");
  const id = ulid(nowMs);
  try {
    run(
      db,
      "INSERT INTO change_requests(id, requester_id, target_kind, target_id, op, proposed_diff, base_version, reason, status, created_at) VALUES (?,?,?,?,?,?,?,?,'pending',?)",
      id,
      requesterId,
      input.targetKind,
      input.targetId,
      input.op,
      JSON.stringify(diff),
      target.version,
      input.reason,
      isoSeconds(nowMs),
    );
  } catch (e) {
    // The partial unique index is the final guard for "one pending request per target".
    if (isUniqueViolation(e, "change_requests.target_kind")) throw new ApiError("change_request_pending");
    throw e;
  }
  return findCr(db, id)!;
}

export function pendingFor(db: Db, kind: TargetKind, id: string): boolean {
  return !!get(db, "SELECT 1 AS x FROM change_requests WHERE target_kind = ? AND target_id = ? AND status = 'pending'", kind, id);
}

function requirePending(cr: CrRow): void {
  if (cr.status !== "pending") throw new ApiError("change_request_not_pending");
}

export function withdrawChangeRequest(db: Db, nowMs: number, actorId: string, id: string): CrRow {
  const cr = findCr(db, id);
  // v1.4 D3: only the requester (by requester_id, whatever their role now) can see this as withdrawable.
  if (!cr || cr.requester_id !== actorId) throw new ApiError("not_found");
  requirePending(cr);
  run(db, "UPDATE change_requests SET status = 'withdrawn', decided_at = ? WHERE id = ? AND status = 'pending'", isoSeconds(nowMs), id);
  return findCr(db, id)!;
}

export function rejectChangeRequest(db: Db, nowMs: number, adminId: string, id: string, note: string): CrRow {
  const cr = findCr(db, id);
  if (!cr) throw new ApiError("not_found");
  // PM final 2026-12-13: the requester cannot reject their own request, same as approve.
  if (cr.requester_id === adminId) throw new ApiError("self_approval_forbidden");
  requirePending(cr);
  run(db, "UPDATE change_requests SET status = 'rejected', reviewer_id = ?, review_note = ?, decided_at = ? WHERE id = ? AND status = 'pending'", adminId, note, isoSeconds(nowMs), id);
  return findCr(db, id)!;
}

export interface Applied {
  cr: CrRow;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

/**
 * Approve (contract 5.8): not your own (403), still pending (409), target version unchanged and not void (409
 * target_changed), then re-validate and apply the diff (times, overlap -> 409 entry_overlap; the request stays
 * pending because the caller's transaction rolls back), bump the target version and store applied_before/after.
 */
export function approveChangeRequest(db: Db, nowMs: number, adminId: string, id: string, note: string | null): Applied {
  const cr = findCr(db, id);
  if (!cr) throw new ApiError("not_found");
  if (cr.requester_id === adminId) throw new ApiError("self_approval_forbidden");
  requirePending(cr);
  const target = loadTarget(db, cr.target_kind, cr.target_id);
  if (!target || target.isVoid || target.version !== cr.base_version) throw new ApiError("target_changed");
  const diff = JSON.parse(cr.proposed_diff) as Record<string, unknown>;

  let before: Record<string, unknown>;
  let after: Record<string, unknown>;
  if (cr.target_kind === "time_entry") {
    const row = findEntry(db, cr.target_id)!;
    before = entrySnapshot(row);
    if (cr.op === "void") {
      after = entrySnapshot(writeEntry(db, nowMs, row, { ...valuesOf(row), status: "void" }));
    } else {
      const v = applyEntryDiff(valuesOf(row), parseEntryDiff(diff, "proposedDiff"), nowMs);
      assertNoOverlap(db, row.user_id, v.startedAt, v.endedAt, row.id);
      after = entrySnapshot(writeEntry(db, nowMs, row, v));
    }
  } else {
    const row = findReimbursement(db, cr.target_id)!;
    before = reimbursementSnapshot(row);
    if (cr.op === "void") {
      after = reimbursementSnapshot(voidReimbursement(db, nowMs, row));
    } else {
      const d = parseReimbursementFields(diff, true, "proposedDiff");
      assertReceiptOwned(db, d.receiptFileId, row.user_id);
      assertChargingFuelAllowed(
        db,
        row.user_id,
        d.category ?? row.category,
        d.receiptFileId !== undefined ? d.receiptFileId : row.receipt_file_id,
      );
      after = reimbursementSnapshot(writeReimbursementFields(db, nowMs, row, d));
    }
  }
  run(
    db,
    "UPDATE change_requests SET status = 'approved', reviewer_id = ?, review_note = ?, applied_before = ?, applied_after = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    adminId,
    note,
    JSON.stringify(before),
    JSON.stringify(after),
    isoSeconds(nowMs),
    id,
  );
  return { cr: findCr(db, id)!, before, after };
}

export interface CrListQuery {
  requesterId?: string;
  status?: CrStatus;
  targetKind?: TargetKind;
  targetId?: string;
  limit: number;
  cursor?: string;
}

/** Sorted created_at DESC, id DESC; returns limit+1 rows. */
export function listChangeRequests(db: Db, q: CrListQuery): CrRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const eq = (col: string, v: string | undefined) => {
    if (v === undefined) return;
    where.push(col + " = ?");
    params.push(v);
  };
  eq("requester_id", q.requesterId);
  eq("status", q.status);
  eq("target_kind", q.targetKind);
  eq("target_id", q.targetId);
  const c = decodeCursor(q.cursor);
  if (c) {
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(c.sortKey, c.sortKey, c.id);
  }
  return all<CrRow>(db, "SELECT * FROM change_requests" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY created_at DESC, id DESC LIMIT ?", ...params, q.limit + 1);
}
