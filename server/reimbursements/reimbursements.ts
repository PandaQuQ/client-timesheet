import type { ReceiptMeta, Reimbursement, ReimbursementCategory } from "../../shared/contract";
import { latestChangeRequests } from "../change-requests/latest";
import { all, get, run, type Db } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { userAllowsChargingFuel } from "../positions/positions";
import { decodeCursor } from "../http/pagination";
import { charLength } from "../http/validate";
import { findFile } from "../files/files";
import { isValidDate } from "../lib/ledger-time";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";

/** reimbursements repository and rules (contract 1.5, 5.4, v1.4 G1/D5/D9, v1.5). Callers own the transaction. */

/** v1.5: expense categories, required on create (shared type ReimbursementCategory). */
export const CATEGORIES: readonly ReimbursementCategory[] = ["transport", "meals", "lodging", "supplies", "other", "charging", "fuel"];
const CHARGING_FUEL_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
export function isChargingOrFuel(category: ReimbursementCategory): boolean {
  return category === "charging" || category === "fuel";
}

export type ReimbursementStatus = Reimbursement["status"];

export interface ReimbursementRow {
  id: string;
  user_id: string;
  amount_minor: number;
  currency: string;
  expense_date: string;
  description: string;
  category: ReimbursementCategory;
  receipt_file_id: string | null;
  status: ReimbursementStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export const AMOUNT_MAX = 100_000_000;
export const DESCRIPTION_MAX = 300;
const CURRENCY_RE = /^[A-Z]{3}$/;

export type ReimbursementSnapshot = Omit<Reimbursement, "latestChangeRequest" | "receipt">;

export function reimbursementSnapshot(r: ReimbursementRow): ReimbursementSnapshot {
  return {
    id: r.id,
    userId: r.user_id,
    amountMinor: r.amount_minor,
    currency: r.currency,
    expenseDate: r.expense_date,
    description: r.description,
    category: r.category,
    receiptFileId: r.receipt_file_id,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
    version: r.version,
    createdAt: r.created_at,
  };
}

export function reimbursementsJson(db: Db, rows: readonly ReimbursementRow[]): Reimbursement[] {
  const latest = latestChangeRequests(db, "reimbursement", rows.map((r) => r.id));
  const receipt = (id: string | null): ReceiptMeta | null => {
    const f = id ? findFile(db, id) : undefined;
    return f ? { mime: f.mime, sizeBytes: f.size_bytes } : null;
  };
  return rows.map((r) => ({ ...reimbursementSnapshot(r), receipt: receipt(r.receipt_file_id), latestChangeRequest: latest.get(r.id) ?? null }));
}

export function reimbursementJson(db: Db, row: ReimbursementRow): Reimbursement {
  return reimbursementsJson(db, [row])[0];
}

export function findReimbursement(db: Db, id: string): ReimbursementRow | undefined {
  return get<ReimbursementRow>(db, "SELECT * FROM reimbursements WHERE id = ?", id);
}

/** The editable fields (contract 5.5 whitelist). */
export interface ReimbursementFields {
  amountMinor: number;
  currency: string;
  expenseDate: string;
  description: string;
  category: ReimbursementCategory;
  receiptFileId: string | null;
}
export type ReimbursementDiff = Partial<ReimbursementFields>;

/**
 * Validates a whitelist object. With partial=false every field but receiptFileId is required (create);
 * with partial=true only given keys are checked (diffs). Unknown keys -> 422 with that key (or unknownField).
 */
export function parseReimbursementFields(input: Record<string, unknown>, partial: boolean, unknownField?: string): ReimbursementDiff {
  const out: ReimbursementDiff = {};
  for (const [k, v] of Object.entries(input)) {
    switch (k) {
      case "amountMinor":
        if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > AMOUNT_MAX) throw validationFailed(k);
        out.amountMinor = v;
        break;
      case "currency":
        if (typeof v !== "string" || !CURRENCY_RE.test(v)) throw validationFailed(k);
        out.currency = v;
        break;
      case "expenseDate":
        if (typeof v !== "string" || !isValidDate(v)) throw validationFailed(k);
        out.expenseDate = v;
        break;
      case "description": {
        if (typeof v !== "string") throw validationFailed(k);
        const t = v.trim();
        if (t === "" || charLength(t) > DESCRIPTION_MAX) throw validationFailed(k);
        out.description = t;
        break;
      }
      case "category":
        if (typeof v !== "string" || !(CATEGORIES as readonly string[]).includes(v)) throw validationFailed(k);
        out.category = v as ReimbursementCategory;
        break;
      case "receiptFileId":
        if (v === null && partial) {
          out.receiptFileId = null;
          break;
        }
        if (typeof v !== "string" || v.length === 0 || v.length > 64) throw validationFailed(k);
        out.receiptFileId = v;
        break;
      default:
        throw validationFailed(unknownField ?? k);
    }
  }
  if (!partial) for (const k of ["amountMinor", "currency", "expenseDate", "description", "category"] as const) if (out[k] === undefined) throw validationFailed(k);
  return out;
}

/** v1.4 D5: a receipt must be a file uploaded by the reimbursement's owner. */
export function assertReceiptOwned(db: Db, fileId: string | null | undefined, ownerId: string): void {
  if (fileId === undefined || fileId === null) return;
  const f = findFile(db, fileId);
  if (!f || f.owner_user_id !== ownerId) throw validationFailed("receiptFileId");
  if (get<{ ok: number }>(db, "SELECT 1 AS ok FROM time_entry_photos WHERE file_id = ?", fileId)) throw validationFailed("receiptFileId");
}

/** v2.1: charging/fuel reimbursements require allowChargingFuel position + image receipt (JPEG/PNG/WebP). */
export function assertChargingFuelAllowed(
  db: Db,
  ownerId: string,
  category: ReimbursementCategory,
  receiptFileId: string | null | undefined,
): void {
  if (!isChargingOrFuel(category)) return;
  if (!userAllowsChargingFuel(db, ownerId)) throw new ApiError("position_reimbursement_not_allowed");
  if (!receiptFileId) throw validationFailed("receiptFileId");
  const f = findFile(db, receiptFileId);
  if (!f || f.owner_user_id !== ownerId || !CHARGING_FUEL_IMAGE_MIMES.has(f.mime)) {
    throw validationFailed("receiptFileId");
  }
}

export function insertReimbursement(db: Db, nowMs: number, userId: string, f: ReimbursementFields): ReimbursementRow {
  const id = ulid(nowMs);
  const at = isoSeconds(nowMs);
  run(
    db,
    "INSERT INTO reimbursements(id, user_id, amount_minor, currency, expense_date, description, category, receipt_file_id, status, version, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'submitted',1,?,?)",
    id,
    userId,
    f.amountMinor,
    f.currency,
    f.expenseDate,
    f.description,
    f.category,
    f.receiptFileId,
    at,
    at,
  );
  return findReimbursement(db, id)!;
}

export function fieldsOf(r: ReimbursementRow): ReimbursementFields {
  return { amountMinor: r.amount_minor, currency: r.currency, expenseDate: r.expense_date, description: r.description, category: r.category, receiptFileId: r.receipt_file_id };
}

export function reimbursementDiffChanges(r: ReimbursementRow, d: ReimbursementDiff): boolean {
  const cur = fieldsOf(r);
  return (Object.keys(d) as (keyof ReimbursementFields)[]).some((k) => d[k] !== cur[k]);
}

/** The part of an admin PATCH diff whose values differ from the reimbursement (PM 2026-12-13). */
export function changedReimbursementDiff(r: ReimbursementRow, d: ReimbursementDiff): ReimbursementDiff {
  const cur = fieldsOf(r);
  const out: ReimbursementDiff = {};
  for (const k of Object.keys(d) as (keyof ReimbursementFields)[]) {
    if (d[k] !== cur[k]) (out as Record<string, unknown>)[k] = d[k];
  }
  return out;
}

/** Audit before/after holding only the listed fields. */
export function reimbursementFieldAudit(r: ReimbursementRow, fields: readonly string[]): Record<string, unknown> {
  const snap = reimbursementSnapshot(r) as unknown as Record<string, unknown>;
  return Object.fromEntries(fields.filter((k) => k in snap).map((k) => [k, snap[k]]));
}

/** Writes new field values; version + 1. */
export function writeReimbursementFields(db: Db, nowMs: number, r: ReimbursementRow, d: ReimbursementDiff): ReimbursementRow {
  const f = { ...fieldsOf(r), ...d };
  run(
    db,
    "UPDATE reimbursements SET amount_minor = ?, currency = ?, expense_date = ?, description = ?, category = ?, receipt_file_id = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
    f.amountMinor,
    f.currency,
    f.expenseDate,
    f.description,
    f.category,
    f.receiptFileId,
    isoSeconds(nowMs),
    r.id,
    r.version,
  );
  return findReimbursement(db, r.id)!;
}

/** Admin decision (repeatable, v1.4 D8); version + 1. */
export function writeDecision(db: Db, nowMs: number, r: ReimbursementRow, decision: "approved" | "rejected", adminId: string, note: string | null): ReimbursementRow {
  run(
    db,
    "UPDATE reimbursements SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
    decision,
    adminId,
    isoSeconds(nowMs),
    note,
    isoSeconds(nowMs),
    r.id,
    r.version,
  );
  return findReimbursement(db, r.id)!;
}

/** v1.4 G1: approving a void change request voids the reimbursement; version + 1. */
export function voidReimbursement(db: Db, nowMs: number, r: ReimbursementRow): ReimbursementRow {
  run(db, "UPDATE reimbursements SET status = 'void', version = version + 1, updated_at = ? WHERE id = ? AND version = ?", isoSeconds(nowMs), r.id, r.version);
  return findReimbursement(db, r.id)!;
}

/** Sorted created_at DESC, id DESC; void only when asked for (v1.4); returns limit+1 rows. */
export function listReimbursements(db: Db, q: { userId?: string; status?: ReimbursementStatus; limit: number; cursor?: string }): ReimbursementRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.userId !== undefined) {
    where.push("user_id = ?");
    params.push(q.userId);
  }
  if (q.status !== undefined) {
    where.push("status = ?");
    params.push(q.status);
  } else where.push("status <> 'void'");
  const c = decodeCursor(q.cursor);
  if (c) {
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(c.sortKey, c.sortKey, c.id);
  }
  return all<ReimbursementRow>(db, "SELECT * FROM reimbursements WHERE " + where.join(" AND ") + " ORDER BY created_at DESC, id DESC LIMIT ?", ...params, q.limit + 1);
}
