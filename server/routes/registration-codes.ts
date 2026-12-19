import { Router } from "express";
import type { CreateRegistrationCodeResponse, RegistrationCodeStatus, Role } from "../../shared/contract";
import { codeStatus, createCode, deleteCode, findCodeById, listCodes, revokeCode, toCodeItem, type CodeKind } from "../codes/registration-codes";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { decodeCursor, page, parseLimit } from "../http/pagination";
import { parseQuery } from "../http/validate";
import type { Services } from "../services";
import { assertAssignablePosition } from "../positions/positions";
import { cleanDisplayName, displayNameTaken } from "../users/users";
import { audit } from "./shared";

const STATUSES: RegistrationCodeStatus[] = ["active", "used", "revoked", "expired"];
/** v1.6 item 10: optional ?kind= filter. */
const KINDS: CodeKind[] = ["signup", "password_reset"];

export function registrationCodeRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];

  r.post("/registration-codes", ...admin, h((req, res) => {
    const b = body<{ presetRole?: Role; presetDisplayName?: string; presetPositionId?: string | null; expiresInHours?: number; note?: string }>(req, res, {
      presetRole: { type: "enum", values: ["admin", "employee"], optional: true },
      presetDisplayName: { type: "string", max: 200, optional: true },
      presetPositionId: { type: "string", min: 1, max: 64, optional: true, nullable: true },
      expiresInHours: { type: "int", min: 1, max: 720, optional: true },
      note: { type: "string", max: 200, optional: true, trim: true },
    });
    const preset = b.presetDisplayName !== undefined ? cleanDisplayName(b.presetDisplayName, "presetDisplayName") : null;
    const { user } = authed(res);
    const out = tx(s.db, () => {
      if (preset && displayNameTaken(s.db, preset)) throw new ApiError("display_name_taken");
      assertAssignablePosition(s.db, b.presetPositionId);
      const c = createCode(s.db, s.now(), {
        kind: "signup",
        presetRole: b.presetRole ?? null,
        presetDisplayName: preset,
        presetPositionId: b.presetPositionId ?? null,
        note: b.note || null,
        expiresInHours: b.expiresInHours ?? 72,
        createdBy: user.id,
      });
      audit(s, res, { action: "regcode.created", targetKind: "registration_code", targetId: c.id, meta: { kind: "signup", presetRole: b.presetRole ?? null, expiresAt: c.expiresAt } });
      return { id: c.id, code: c.code, expiresAt: c.expiresAt } satisfies CreateRegistrationCodeResponse;
    });
    res.status(201).json(out);
  }));

  r.get("/registration-codes", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["status", "kind", "limit", "cursor"]);
    if (q.status !== undefined && !STATUSES.includes(q.status as RegistrationCodeStatus)) throw validationFailed("status");
    if (q.kind !== undefined && !KINDS.includes(q.kind as CodeKind)) throw validationFailed("kind");
    const limit = parseLimit(q.limit);
    const now = s.now();
    const rows = listCodes(s.db, now, { status: q.status as RegistrationCodeStatus | undefined, kind: q.kind as CodeKind | undefined }, limit, decodeCursor(q.cursor));
    const p = page(rows, limit, (c) => [c.created_at, c.id]);
    res.json({ items: p.items.map((c) => toCodeItem(c, now, s.db)), nextCursor: p.nextCursor });
  }));

  r.post("/registration-codes/:id/revoke", ...admin, h((req, res) => {
    body(req, res, {});
    const { user } = authed(res);
    tx(s.db, () => {
      const now = s.now();
      const row = findCodeById(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      if (codeStatus(row, now) !== "active") throw new ApiError("code_not_active");
      revokeCode(s.db, now, row.id, user.id);
      audit(s, res, { action: "regcode.revoked", targetKind: "registration_code", targetId: row.id, meta: { kind: row.kind, ...(row.target_user_id ? { target_user_id: row.target_user_id } : {}) } });
    });
    res.status(204).end();
  }));


  /** v1.15: delete an expired or revoked code row (audit written first in the same transaction). */
  r.delete("/registration-codes/:id", ...admin, h((req, res) => {
    tx(s.db, () => {
      const now = s.now();
      const row = findCodeById(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      const status = codeStatus(row, now);
      if (status !== "expired" && status !== "revoked") throw new ApiError("code_not_deletable");
      audit(s, res, {
        action: "regcode.deleted",
        targetKind: "registration_code",
        targetId: row.id,
        before: { kind: row.kind, status, expiresAt: row.expires_at },
        after: null,
        meta: { kind: row.kind, ...(row.target_user_id ? { target_user_id: row.target_user_id } : {}) },
      });
      deleteCode(s.db, row.id);
    });
    res.status(204).end();
  }));

  return r;
}
