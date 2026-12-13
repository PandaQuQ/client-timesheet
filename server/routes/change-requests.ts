import { Router } from "express";
import type { ChangeRequest } from "../../shared/contract";
import {
  approveChangeRequest,
  createChangeRequest,
  crJson,
  findCr,
  listChangeRequests,
  rejectChangeRequest,
  withdrawChangeRequest,
  type CrRow,
  type CrStatus,
} from "../change-requests/change-requests";
import type { TargetKind } from "../change-requests/latest";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { page, parseLimit } from "../http/pagination";
import { canRead, scopeUserId } from "../http/scope";
import { parseQuery } from "../http/validate";
import type { Services } from "../services";
import { parseReason } from "./admin-shared";
import { audit } from "./shared";

const STATUSES: CrStatus[] = ["pending", "approved", "rejected", "withdrawn"];
const KINDS: TargetKind[] = ["time_entry", "reimbursement"];

/** Contract 5.5 and 5.8. v1.5: every single-request response is {changeRequest}; lists are {items, nextCursor}. Audit rows point at the record (time_entry / reimbursement), so its history shows them. */
export function changeRequestRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);
  const admin = [session, requireAdmin()];

  const auditCr = (res: Parameters<typeof audit>[1], action: string, cr: CrRow, extra: { before?: Record<string, unknown>; after?: Record<string, unknown>; meta?: Record<string, unknown> } = {}) =>
    audit(s, res, {
      action,
      targetKind: cr.target_kind,
      targetId: cr.target_id,
      before: extra.before ?? null,
      after: extra.after ?? null,
      meta: { change_request_id: cr.id, op: cr.op, ...(extra.meta ?? {}) },
    });

  r.post("/change-requests", session, h((req, res) => {
    const { user } = authed(res);
    // v1.4 D3: admins edit directly and never file requests.
    if (user.role === "admin") throw new ApiError("not_found");
    const b = body<{ targetKind: TargetKind; targetId: string; op: "update" | "void"; proposedDiff: unknown; reason: string }>(req, res, {
      targetKind: { type: "enum", values: KINDS },
      targetId: { type: "string", min: 1, max: 64 },
      op: { type: "enum", values: ["update", "void"] },
      proposedDiff: { type: "json" },
      reason: { type: "json" },
    });
    const reason = parseReason(b.reason);
    const out = tx(s.db, () => {
      const cr = createChangeRequest(s.db, s.now(), user.id, { ...b, reason });
      auditCr(res, "change_request.created", cr, { meta: { reason } });
      return { changeRequest: crJson(cr) };
    });
    res.status(201).json(out);
  }));

  r.get("/change-requests", session, h((req, res) => {
    const { user } = authed(res);
    const q = parseQuery(req.query as Record<string, unknown>, ["status", "targetKind", "targetId", "requesterId", "limit", "cursor"]);
    if (q.status !== undefined && !STATUSES.includes(q.status as CrStatus)) throw validationFailed("status");
    if (q.targetKind !== undefined && !KINDS.includes(q.targetKind as TargetKind)) throw validationFailed("targetKind");
    const limit = parseLimit(q.limit);
    const rows = listChangeRequests(s.db, {
      requesterId: scopeUserId(user, q.requesterId),
      status: q.status as CrStatus | undefined,
      targetKind: q.targetKind as TargetKind | undefined,
      targetId: q.targetId,
      limit,
      cursor: q.cursor,
    });
    const p = page(rows, limit, (c) => [c.created_at, c.id]);
    res.json({ items: p.items.map(crJson), nextCursor: p.nextCursor });
  }));

  r.get("/change-requests/:id", session, h((req, res) => {
    const { user } = authed(res);
    const cr = findCr(s.db, String(req.params.id));
    if (!cr || !canRead(user, cr.requester_id)) throw new ApiError("not_found");
    res.json({ changeRequest: crJson(cr) } satisfies { changeRequest: ChangeRequest });
  }));

  r.post("/change-requests/:id/withdraw", session, h((req, res) => {
    const { user } = authed(res);
    body(req, res, {});
    const out = tx(s.db, () => {
      const cr = withdrawChangeRequest(s.db, s.now(), user.id, String(req.params.id));
      auditCr(res, "change_request.withdrawn", cr);
      return { changeRequest: crJson(cr) };
    });
    res.json(out);
  }));

  r.post("/change-requests/:id/approve", ...admin, h((req, res) => {
    const { user } = authed(res);
    const b = body<{ note?: string }>(req, res, { note: { type: "string", max: 500, optional: true, trim: true } });
    const out = tx(s.db, () => {
      const { cr, before, after } = approveChangeRequest(s.db, s.now(), user.id, String(req.params.id), b.note ? b.note : null);
      auditCr(res, "change_request.approved", cr, { before, after });
      return { changeRequest: crJson(cr) };
    });
    res.json(out);
  }));

  r.post("/change-requests/:id/reject", ...admin, h((req, res) => {
    const { user } = authed(res);
    const b = body<{ note: unknown }>(req, res, { note: { type: "json" } });
    const note = parseReason(b.note, "note");
    const out = tx(s.db, () => {
      const cr = rejectChangeRequest(s.db, s.now(), user.id, String(req.params.id), note);
      auditCr(res, "change_request.rejected", cr, { meta: { note } });
      return { changeRequest: crJson(cr) };
    });
    res.json(out);
  }));

  return r;
}
