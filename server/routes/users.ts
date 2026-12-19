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
import { assertAssignablePosition } from "../positions/positions";
import { activeAdminCount, cleanDisplayName, findUserById, hasOpenEntry, toUserSummary, updateDisplayName, type UserRow } from "../users/users";
import { audit } from "./shared";

/** Reset codes: default 24 h, at most 72 h (PM 2026-12-13). */
const RESET_DEFAULT_HOURS = 24;
const RESET_MAX_HOURS = 72;

export function userRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];

  const summary = (u: UserRow, open: boolean): UserSummary => toUserSummary(u, hasSecondFactor(mfaState(s.db, u.id)), open, s.db);

  /** A users row plus the correlated EXISTS result for hasOpenEntry (contract 5.2 v1.7, B5). */
  type UserListRow = UserRow & { has_open_entry: number };

  /** Admin-only (contract 5.2; PM 2026-12-13): employees get 404 and read their own profile via GET /api/me. */
  r.get("/users", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["status", "role", "limit", "cursor"]);
    if (q.status !== undefined && q.status !== "active" && q.status !== "disabled" && q.status !== "deleted" && q.status !== "all") throw validationFailed("status");
    if (q.role !== undefined && q.role !== "admin" && q.role !== "employee") throw validationFailed("role");
    const limit = parseLimit(q.limit);
    const after = decodeCursor(q.cursor);
    const where: string[] = [];
    const params: Record<string, string | number> = { lim: limit + 1 };
    if (q.status === undefined) {
      where.push("status <> 'deleted'");
    } else if (q.status !== "all") {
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
      .prepare(
        "SELECT users.*, EXISTS(SELECT 1 FROM time_entries WHERE time_entries.user_id = users.id AND time_entries.status = 'open') AS has_open_entry FROM users" +
          (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY created_at DESC, id DESC LIMIT :lim")
      .all(params) as unknown as UserListRow[];
    const p = page(rows, limit, (u) => [u.created_at, u.id]);
    res.json({ items: p.items.map((u) => summary(u, u.has_open_entry === 1)), nextCursor: p.nextCursor });
  }));

  r.patch("/users/:id", ...admin, h((req, res) => {
    const b = body<{ role?: Role; status?: UserStatus; displayName?: string; positionId?: string | null }>(req, res, {
      role: { type: "enum", values: ["admin", "employee"], optional: true },
      status: { type: "enum", values: ["active", "disabled"], optional: true },
      displayName: { type: "string", max: 200, optional: true },
      positionId: { type: "string", min: 1, max: 64, optional: true, nullable: true },
    });
    if (b.role === undefined && b.status === undefined && b.displayName === undefined && b.positionId === undefined) throw validationFailed("body");
    const name = b.displayName !== undefined ? cleanDisplayName(b.displayName) : undefined;
    // Contract 5.2: last_admin check and write in the same BEGIN IMMEDIATE.
    const updated = tx(s.db, () => {
      const now = s.now();
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      if (target.status === "deleted") throw new ApiError("user_deleted");
      const role = b.role ?? target.role;
      const status = b.status ?? target.status;
      // v1.7 (B3): no role change on a disabled member, also not together with restoring them; nothing is written.
      if (target.status === "disabled" && role !== target.role) throw validationFailed("status");
      const wasActiveAdmin = target.role === "admin" && target.status === "active";
      if (wasActiveAdmin && (role !== "admin" || status !== "active") && activeAdminCount(s.db) <= 1) throw new ApiError("last_admin");
      if (b.positionId !== undefined) {
        assertAssignablePosition(s.db, b.positionId);
      }
      if (name !== undefined && name !== target.display_name) {
        updateDisplayName(s.db, now, target.id, name);
        audit(s, res, { action: "user.display_name_changed", targetKind: "user", targetId: target.id, before: { displayName: target.display_name }, after: { displayName: name } });
      }
      if (b.positionId !== undefined && b.positionId !== (target.position_id ?? null)) {
        run(s.db, "UPDATE users SET position_id=?, updated_at=? WHERE id=?", b.positionId, isoSeconds(now), target.id);
        audit(s, res, { action: "user.profile_updated", targetKind: "user", targetId: target.id, before: { positionId: target.position_id ?? null }, after: { positionId: b.positionId } });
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
    res.json(summary(updated, hasOpenEntry(s.db, updated.id)));
  }));

  r.post("/users/:id/mfa/reset", ...admin, h((req, res) => {
    body(req, res, {});
    tx(s.db, () => {
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      if (target.status === "deleted") throw new ApiError("user_deleted");
      // v1.7 (B2): sessions are always revoked; each audit row is written only when something really changed.
      // revokeAll also marks expired sessions, so the audited count is the number of sessions that were still valid.
      const hadSecondFactor = resetMfa(s.db, s.now(), target.id);
      const count = s.sessions.revokeAllLive(target.id);
      if (hadSecondFactor) audit(s, res, { action: "mfa.reset_by_admin", targetKind: "user", targetId: target.id, meta: { target_user_id: target.id } });
      if (count > 0) audit(s, res, { action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count, reason: "mfa_reset" } });
    });
    res.status(204).end();
  }));

  r.post("/users/:id/sessions/revoke", ...admin, h((req, res) => {
    body(req, res, {});
    tx(s.db, () => {
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      if (target.status === "deleted") throw new ApiError("user_deleted");
      const count = s.sessions.revokeAllLive(target.id);
      // v1.8: when no valid session was revoked, still 204 but no user.sessions_revoked row.
      if (count > 0) audit(s, res, { action: "user.sessions_revoked", targetKind: "user", targetId: target.id, meta: { count, reason: "admin" } });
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
      if (target.status === "deleted") throw new ApiError("user_deleted");
      // v1.6 item 8: a disabled member cannot get a reset code. Issuing one to yourself is allowed (v1.7 B8).
      if (target.status === "disabled") throw validationFailed("status");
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


  /** v1.15: soft-delete a member account; revokes sessions and active reset codes in one transaction. */
  r.delete("/users/:id", ...admin, h((req, res) => {
    const { user: actor } = authed(res);
    tx(s.db, () => {
      const now = s.now();
      const target = findUserById(s.db, String(req.params.id));
      if (!target) throw new ApiError("not_found");
      if (target.id === actor.id) throw new ApiError("cannot_delete_self");
      if (target.status === "deleted") throw new ApiError("user_deleted");
      if (target.role === "admin" && target.status === "active" && activeAdminCount(s.db) <= 1) throw new ApiError("last_admin");
      const at = isoSeconds(now);
      run(s.db, "UPDATE users SET status='deleted', deleted_at=?, updated_at=? WHERE id=?", at, at, target.id);
      run(s.db, "DELETE FROM sessions WHERE user_id = ?", target.id);
      for (const old of activeResetCodes(s.db, now, target.id)) {
        revokeCode(s.db, now, old.id, actor.id);
        audit(s, res, { action: "regcode.revoked", targetKind: "registration_code", targetId: old.id, meta: { kind: "password_reset", target_user_id: target.id, reason: "user_deleted" } });
      }
      audit(s, res, {
        action: "user.deleted",
        targetKind: "user",
        targetId: target.id,
        before: { status: target.status },
        after: { status: "deleted", deletedAt: at },
      });
    });
    res.status(204).end();
  }));

  return r;
}
