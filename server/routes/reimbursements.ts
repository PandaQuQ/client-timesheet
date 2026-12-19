import fs from "node:fs";
import { Router } from "express";
import type { Reimbursement } from "../../shared/contract";
import { tx } from "../db";
import { EXTENSION, findFile, storagePath, storeFile, toUploadedFile } from "../files/files";
import { readReceiptUpload } from "../files/upload";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { page, parseLimit } from "../http/pagination";
import { canRead, scopeUserId } from "../http/scope";
import { parseQuery } from "../http/validate";
import {
  assertChargingFuelAllowed,
  assertReceiptOwned,
  changedReimbursementDiff,
  reimbursementFieldAudit,
  findReimbursement,
  insertReimbursement,
  listReimbursements,
  parseReimbursementFields,
  reimbursementJson,
  reimbursementSnapshot,
  reimbursementsJson,
  writeDecision,
  writeReimbursementFields,
  type ReimbursementFields,
  type ReimbursementStatus,
} from "../reimbursements/reimbursements";
import type { Services } from "../services";
import { parseReason } from "./admin-shared";
import { audit } from "./shared";

const STATUSES: ReimbursementStatus[] = ["submitted", "approved", "rejected", "void"];

/** Contract 5.4 (reimbursements, receipts) and the reimbursement half of 5.6 (admin edit and decision). */
export function reimbursementRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);
  const admin = [session, requireAdmin()];

  r.post("/reimbursements", session, h((req, res) => {
    const { user } = authed(res);
    const raw = body<Record<string, unknown>>(req, res, {
      amountMinor: { type: "json" },
      currency: { type: "json" },
      expenseDate: { type: "json" },
      description: { type: "json" },
      category: { type: "json", optional: true },
      receiptFileId: { type: "json", optional: true },
    });
    const f = parseReimbursementFields(raw, false) as ReimbursementFields;
    const out = tx(s.db, () => {
      assertReceiptOwned(s.db, f.receiptFileId, user.id);
      assertChargingFuelAllowed(s.db, user.id, f.category, f.receiptFileId ?? null);
      const now = s.now();
      const row = insertReimbursement(s.db, now, user.id, { ...f, receiptFileId: f.receiptFileId ?? null });
      audit(s, res, { action: "reimbursement.submitted", targetKind: "reimbursement", targetId: row.id, after: reimbursementSnapshot(row) });
      return { reimbursement: reimbursementJson(s.db, row) } satisfies { reimbursement: Reimbursement };
    });
    res.status(201).json(out);
  }));

  r.get("/reimbursements", session, h((req, res) => {
    const { user } = authed(res);
    const q = parseQuery(req.query as Record<string, unknown>, ["userId", "status", "limit", "cursor"]);
    if (q.status !== undefined && !STATUSES.includes(q.status as ReimbursementStatus)) throw validationFailed("status");
    const limit = parseLimit(q.limit);
    const rows = listReimbursements(s.db, { userId: scopeUserId(user, q.userId), status: q.status as ReimbursementStatus | undefined, limit, cursor: q.cursor });
    const p = page(rows, limit, (x) => [x.created_at, x.id]);
    res.json({ items: reimbursementsJson(s.db, p.items), nextCursor: p.nextCursor });
  }));

  r.get("/reimbursements/:id", session, h((req, res) => {
    const { user } = authed(res);
    const row = findReimbursement(s.db, String(req.params.id));
    if (!row || !canRead(user, row.user_id)) throw new ApiError("not_found");
    res.json(reimbursementJson(s.db, row) satisfies Reimbursement);
  }));

  // v1.4: the one multipart endpoint; only the JSON content-type rule is relaxed, CSRF token and Origin still apply.
  r.post("/files", requireSession(s, ["active"], { multipart: true }), h(async (req, res) => {
    const { user } = authed(res);
    const { bytes, mime } = await readReceiptUpload(req);
    let written: string | undefined;
    let row;
    try {
      row = tx(s.db, () => {
        const f = storeFile(s.db, s.config.filesDir, s.now(), user.id, bytes, mime);
        written = storagePath(s.config.filesDir, f.storage_key);
        return f;
      });
    } catch (e) {
      // The row is rolled back when COMMIT (or anything after the write) fails; remove the file written for it.
      if (written) fs.rmSync(written, { force: true });
      throw e;
    }
    res.status(201).json(toUploadedFile(row));
  }));

  r.get("/files/:id", session, h((req, res) => {
    const { user } = authed(res);
    const f = findFile(s.db, String(req.params.id));
    if (!f || !canRead(user, f.owner_user_id)) throw new ApiError("not_found");
    const bytes = fs.readFileSync(storagePath(s.config.filesDir, f.storage_key));
    res.set({
      "Content-Type": f.mime,
      "Content-Disposition": 'attachment; filename="receipt-' + f.id + "." + EXTENSION[f.mime] + '"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    res.status(200).end(bytes);
  }));

  r.patch("/admin/reimbursements/:id", ...admin, h((req, res) => {
    const raw = body<Record<string, unknown>>(req, res, {
      amountMinor: { type: "json", optional: true },
      currency: { type: "json", optional: true },
      expenseDate: { type: "json", optional: true },
      description: { type: "json", optional: true },
      category: { type: "json", optional: true },
      receiptFileId: { type: "json", optional: true },
      reason: { type: "json" },
    });
    const { reason: rawReason, ...fields } = raw;
    const reason = parseReason(rawReason);
    const diff = parseReimbursementFields(fields, true);
    if (Object.keys(diff).length === 0) throw validationFailed("body");
    const out = tx(s.db, () => {
      const row = findReimbursement(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      if (row.status === "void") throw validationFailed("status");
      const changed = changedReimbursementDiff(row, diff);
      if (Object.keys(changed).length === 0) throw validationFailed("body");
      assertReceiptOwned(s.db, changed.receiptFileId, row.user_id);
      const nextCategory = changed.category ?? row.category;
      const nextReceipt = changed.receiptFileId !== undefined ? changed.receiptFileId : row.receipt_file_id;
      assertChargingFuelAllowed(s.db, row.user_id, nextCategory, nextReceipt);
      const next = writeReimbursementFields(s.db, s.now(), row, changed);
      const fields = Object.keys(changed);
      audit(s, res, { action: "reimbursement.admin_edited", targetKind: "reimbursement", targetId: row.id, before: reimbursementFieldAudit(row, fields), after: reimbursementFieldAudit(next, fields), meta: { reason } });
      return reimbursementJson(s.db, next);
    });
    res.json(out);
  }));

  r.post("/admin/reimbursements/:id/decision", ...admin, h((req, res) => {
    const { user } = authed(res);
    const b = body<{ decision: "approved" | "rejected"; note?: string }>(req, res, {
      decision: { type: "enum", values: ["approved", "rejected"] },
      note: { type: "string", max: 500, optional: true, trim: true },
    });
    const out = tx(s.db, () => {
      const row = findReimbursement(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      // Permission matrix: admins cannot decide their own claims.
      if (row.user_id === user.id) throw new ApiError("self_approval_forbidden");
      if (row.status === "void") throw validationFailed("status");
      const next = writeDecision(s.db, s.now(), row, b.decision, user.id, b.note ? b.note : null);
      audit(s, res, { action: "reimbursement." + b.decision, targetKind: "reimbursement", targetId: row.id, before: reimbursementSnapshot(row), after: reimbursementSnapshot(next) });
      return reimbursementJson(s.db, next);
    });
    res.json(out);
  }));

  return r;
}
