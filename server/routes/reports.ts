import { Router } from "express";
import type { AuditRow, UserTotals } from "../../shared/contract";
import { all, type Db } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { requireAdmin, requireSession } from "../http/guards";
import { decodeCursor, page, parseLimit } from "../http/pagination";
import { parseDateRange } from "../http/ranges";
import { parseQuery } from "../http/validate";
import { addDays, localMidnight } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";
import type { Services } from "../services";
import { isMemberAssigned } from "../projects/projects";
import { computeTotals, type TotalsProjectFilter } from "../time/totals";
import { ledgerTimezone } from "../users/onboarding";
import { findUserById } from "../users/users";

interface AuditDbRow {
  id: string;
  at: string;
  actor_user_id: string | null;
  actor_kind: AuditRow["actorKind"];
  action: string;
  target_kind: string | null;
  target_id: string | null;
  before: string | null;
  after: string | null;
  meta: string | null;
  ip: string | null;
  user_agent: string | null;
}

const obj = (s: string | null) => (s === null ? null : (JSON.parse(s) as Record<string, unknown>));

function auditRowJson(r: AuditDbRow): AuditRow {
  return {
    id: r.id,
    at: r.at,
    actorUserId: r.actor_user_id,
    actorKind: r.actor_kind,
    action: r.action,
    targetKind: r.target_kind,
    targetId: r.target_id,
    before: obj(r.before),
    after: obj(r.after),
    meta: obj(r.meta),
    ip: r.ip,
    userAgent: r.user_agent,
  };
}

function allUserIds(db: Db): string[] {
  return all<{ id: string }>(db, "SELECT id FROM users ORDER BY created_at, id").map((u) => u.id);
}

/** Totals (contract 6.3, v1.4: M2) and the admin audit-log query (5.6; the 25a edit log filters by target). */
export function reportRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);
  const admin = [session, requireAdmin()];

  r.get("/me/totals", session, h((req, res) => {
    const { user } = authed(res);
    const q = parseQuery(req.query as Record<string, unknown>, ["from", "to", "projectId"]);
    const { from, to } = parseDateRange(q.from, q.to, true);
    let projectFilter: TotalsProjectFilter | undefined;
    if (q.projectId !== undefined) {
      if (q.projectId === "none") projectFilter = { kind: "none" };
      else {
        if (user.role !== "admin" && !isMemberAssigned(s.db, user.id, q.projectId)) throw new ApiError("project_not_assigned");
        projectFilter = { kind: "ids", ids: [q.projectId] };
      }
    }
    res.json(computeTotals(s.db, [user.id], from!, to!, ledgerTimezone(s.db), projectFilter) satisfies UserTotals);
  }));

  r.get("/admin/totals", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["userIds", "projectId", "from", "to"]);
    const { from, to } = parseDateRange(q.from, q.to, true);
    let ids: string[];
    if (q.userIds === undefined) ids = allUserIds(s.db);
    else {
      ids = [...new Set(q.userIds.split(",").map((x) => x.trim()).filter(Boolean))];
      if (ids.length === 0 || ids.length > 200 || ids.some((id) => !findUserById(s.db, id))) throw validationFailed("userIds");
    }
    let projectFilter: TotalsProjectFilter | undefined;
    if (q.projectId !== undefined) {
      projectFilter = q.projectId === "none" ? { kind: "none" } : { kind: "ids", ids: [q.projectId] };
    }
    res.json(computeTotals(s.db, ids, from!, to!, ledgerTimezone(s.db), projectFilter) satisfies UserTotals);
  }));

  r.get("/admin/audit-log", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["actorUserId", "action", "targetKind", "targetId", "from", "to", "limit", "cursor"]);
    const range = parseDateRange(q.from, q.to);
    const limit = parseLimit(q.limit);
    const tz = ledgerTimezone(s.db);
    const where: string[] = [];
    const params: (string | number)[] = [];
    const eq = (col: string, v: string | undefined) => {
      if (v === undefined) return;
      where.push(col + " = ?");
      params.push(v);
    };
    eq("actor_user_id", q.actorUserId);
    eq("action", q.action);
    eq("target_kind", q.targetKind);
    eq("target_id", q.targetId);
    if (range.from) {
      where.push("at >= ?");
      params.push(isoSeconds(localMidnight(range.from, tz)));
    }
    if (range.to) {
      where.push("at < ?");
      params.push(isoSeconds(localMidnight(addDays(range.to, 1), tz)));
    }
    const c = decodeCursor(q.cursor);
    if (c) {
      where.push("(at < ? OR (at = ? AND id < ?))");
      params.push(c.sortKey, c.sortKey, c.id);
    }
    const rows = all<AuditDbRow>(s.db, "SELECT * FROM audit_log" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY at DESC, id DESC LIMIT ?", ...params, limit + 1);
    const p = page(rows, limit, (x) => [x.at, x.id]);
    res.json({ items: p.items.map(auditRowJson), nextCursor: p.nextCursor });
  }));

  return r;
}
