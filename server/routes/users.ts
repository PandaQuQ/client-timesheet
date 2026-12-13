import { Router } from "express";
import type { PasswordResetCodeResponse, Role, UserStatus, UserSummary } from "../../shared/contract";
import { activeResetCodes, createCode, revokeCode } from "../codes/registration-codes";
import { run, tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { decodeCursor, page, parseLimit } from "../http/pagination";
import { parseQuery } from "../http/validate";
import { isoSeconds } from "../lib/time";
import { hasSecondFactor, mfaState, resetMfa } from "../mfa/mfa";
import type { Services } from "../services";
import { activeAdminCount, cleanDisplayName, findUserById, toUserSummary, updateDisplayName, type UserRow } from "../users/users";
import { audit } from "./shared";

/** Reset codes: default 24 h, at most 72 h (not fixed by the contract; see PR notes). */
const RESET_DEFAULT_HOURS = 24;
const RESET_MAX_HOURS = 72;

export function userRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];

  const summary = (u: UserRow): UserSummary => toUserSummary(u, hasSecondFactor(mfaState(s.db, u.id)));

  /** Admins see everyone; an employee sees only themself (contract section 4 matrix). */
  r.get("/users", requireSession(s), h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["status", "role", "limit", "cursor"]);
    if (q.status !== undefined && q.status !== "active" && q.status !== "disabled") throw validationFailed("status");
    if (q.role !== undefined && q.role !== "admin" && q.role !== "employee") throw validationFailed("role");
    const limit = parseLimit(q.limit);
    const after = decodeCursor(q.cursor);
    const { user } = authed(res);
    const where: string[] = [];
    const params: Record<string, string | number> = { lim: limit + 1 };
    if (user.role !== "admin") {
      where.push("id = :self");
      params.self = user.id;
    }
    if (q.status) {
      where.push("status = :status");
      params.status = q.status;
    }
    if (q.role) {
      where.push("role = :role");
      params.role = q.role;
    }
    if (after) {
      where.push("(created_at < :ck OR (created_at = :ck AND id < :cid))");
      params.ck = after.sortKey;
      params.cid = after.id;
    }
    const rows = s.db
      .prepare("SELECT * FROM users" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY created_at DESC, id DESC LIMIT :lim")
      .all(params) as unknown as UserRow[];
    const p = page(rows, limit, (u) => [u.created_at, u.id]);
    res.json({ items: p.items.map(summary), nextCursor: p.nextCursor });
  }));

  r.patch("/users/:id", ...admin, h((req, res) => {
    const b = body<{ role?: Role; status?: UserStatus; displayName?: string }>(req, res, {
      role: { type: "enum", values: ["admin", "employee"], optional: true },
      status: { type: "enum", values: ["active", "disabled"], optional: true },
      displayName: { type: "string", max: 200, optional: true },
    });
    if (b.role === undefined && b.status === undefined && b.displayName === undefined) throw validationFailed("body");
    const name = b.displayName !== undefined ? cleanDisplayName(b.displayName) : undefined;
    // Contract 5.2: last_admin check and write in the same BEGIN IMMEDIATE.
    const updated = tx(s.db, () => {
      const now = s.now();
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      const role = b.role ?? target.role;
      const status = b.status ?? target.status;
      const wasActiveAdmin = target.role === "admin" && target.status === "active";
      if (wasActiveAdmin && (role !== "admin" || status !== "active") && activeAdminCount(s.db) <= 1) throw new ApiError("last_admin");
      if (name !== undefined && name !== target.display_name) {
        updateDisplayName(s.db, now, target.id, name);
        audit(s, res, { action: "user.display_name_changed", targetKind: "user", targetId: target.id, before: { displayName: target.display_name }, after: { displayName: name } });
      }
      let revokeReason: string | null = null;
      if (role !== target.role) {
        run(s.db, "UPDATE users SET role=?, mfa_required=?, updated_at=? WHERE id=?", role, role === "admin" ? 1 : 0, isoSeconds(now), target.id);
        audit(s, res, { action: "user.role_changed", targetKind: "user", targetId: target.id, before: { role: target.role }, after: { role } });
        revokeReason = "role_changed";
      }
      if (status !== target.status) {
        run(s.db, "UPDATE users SET status=?, updated_at=? WHERE id=?", status, isoSeconds(now), target.id);
        audit(s, res, { action: status === "disabled" ? "user.disabled" : "user.enabled", targetKind: "user", targetId: target.id, before: { status: target.status }, after: { status } });
        if (status === "disabled") revokeReason = "disabled";
      }
      if (revokeReason) {
        const count = s.sessions.revokeAll(target.id);
        audit(s, res, { action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count, reason: revokeReason } });
      }
      return findUserById(s.db, target.id)!;
    });
    res.json(summary(updated));
  }));

  r.post("/users/:id/mfa/reset", ...admin, h((req, res) => {
    body(req, res, {});
    tx(s.db, () => {
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      resetMfa(s.db, s.now(), target.id);
      const count = s.sessions.revokeAll(target.id);
      audit(s, res, { action: "mfa.reset_by_admin", targetKind: "user", targetId: target.id, meta: { target_user_id: target.id } });
      audit(s, res, { action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count, reason: "mfa_reset" } });
    });
    res.status(204).end();
  }));

  r.post("/users/:id/sessions/revoke", ...admin, h((req, res) => {
    body(req, res, {});
    tx(s.db, () => {
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      const count = s.sessions.revokeAll(target.id);
      audit(s, res, { action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count, reason: "admin" } });
    });
    res.status(204).end();
  }));

  r.post("/users/:id/password-reset-code", ...admin, h((req, res) => {
    const b = body<{ expiresInHours?: number }>(req, res, { expiresInHours: { type: "int", min: 1, max: RESET_MAX_HOURS, optional: true } });
    const { user } = authed(res);
    const out = tx(s.db, () => {
      const now = s.now();
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      // Only one live reset code per user: issuing a new one revokes the old ones.
      for (const old of activeResetCodes(s.db, now, target.id)) {
        revokeCode(s.db, now, old.id, user.id);
        audit(s, res, { action: "regcode.revoked", targetKind: "registration_code", targetId: old.id, meta: { kind: "password_reset", target_user_id: target.id, reason: "superseded" } });
      }
      const c = createCode(s.db, now, { kind: "password_reset", targetUserId: target.id, expiresInHours: b.expiresInHours ?? RESET_DEFAULT_HOURS, createdBy: user.id });
      audit(s, res, { action: "regcode.created", targetKind: "registration_code", targetId: c.id, meta: { kind: "password_reset", target_user_id: target.id, expiresAt: c.expiresAt } });
      return { code: c.code, expiresAt: c.expiresAt } satisfies PasswordResetCodeResponse;
    });
    res.status(201).json(out);
  }));

  return r;
}
