import { Router } from "express";
import type { AuditAction, CreateSharePageResponse, SharePageItem, SharePageStatus } from "../../shared/contract";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { decodeCursor, page, parseLimit } from "../http/pagination";
import { parseDateRange } from "../http/ranges";
import { parseQuery } from "../http/validate";
import { floorMinute, parseIsoMinute } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";
import type { Services } from "../services";
import { findProject } from "../projects/projects";
import {
  SHARE_DEFAULT_EXPIRY_MS,
  SHARE_PROJECT_IDS_MAX,
  SHARE_TITLE_MAX,
  SHARE_USER_IDS_MAX,
  createSharePage,
  deriveShareTokenKey,
  findShareById,
  itemsFor,
  listSharePages,
  revokeSharePage,
  sharePageItem,
  shareProjects,
  updateSharePage,
} from "../shares/share-pages";
import { findUserById } from "../users/users";
import { audit } from "./shared";

/** Audit actions for share pages, checked against the contract's AUDIT_ACTIONS (v1.9). */
const SHARE_AUDIT = {
  created: "share.created",
  updated: "share.updated",
  revoked: "share.revoked",
} as const satisfies Record<string, AuditAction>;
/** Audit targetKind for share pages (contract v1.9 §1.10). */
const SHARE_TARGET_KIND = "share_page";

const STATUSES: SharePageStatus[] = ["active", "expired", "revoked"];

/** expiresAt as a minute-precision UTC instant in the future, or null (never); anything else is 422 expiresAt. */
function parseExpiresAt(v: unknown, nowMs: number): string | null {
  if (v === null) return null;
  const ms = typeof v === "string" ? parseIsoMinute(v) : null;
  if (ms === null || ms <= nowMs) throw validationFailed("expiresAt");
  return isoSeconds(ms);
}

/** Optional boolean showPhotos; any non-boolean value is 422 showPhotos. */
function parseShowPhotos(v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw validationFailed("showPhotos");
  return v;
}

/** Optional projectIds array: deduped preserving first occurrence, max 200; non-string or unknown id -> 422 projectIds. */
function parseShareProjectIds(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || x === "")) throw validationFailed("projectIds");
  const ids = [...new Set(v as string[])];
  if (ids.length > SHARE_PROJECT_IDS_MAX) throw validationFailed("projectIds");
  return ids;
}

/** Contract 6.1 + v1.12: creating and managing share pages. Admin only; employees and anonymous callers never see them. */
export function sharePageAdminRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];
  const tokenKey = deriveShareTokenKey(s.config.totpEncKey);
  const urlOpts = { appOrigin: s.config.appOrigin, tokenKey };

  r.post("/share-pages", ...admin, h((req, res) => {
    const b = body<{ title: string; userIds: unknown; from: unknown; to: unknown; expiresAt?: unknown; showPhotos?: unknown; projectIds?: unknown }>(req, res, {
      title: { type: "string", min: 1, max: SHARE_TITLE_MAX, trim: true },
      userIds: { type: "json" },
      from: { type: "json" },
      to: { type: "json" },
      expiresAt: { type: "json", optional: true },
      showPhotos: { type: "json", optional: true },
      projectIds: { type: "json", optional: true },
    });
    if (!Array.isArray(b.userIds) || b.userIds.some((x) => typeof x !== "string" || x === "")) throw validationFailed("userIds");
    const userIds = [...new Set(b.userIds as string[])];
    if (userIds.length === 0 || userIds.length > SHARE_USER_IDS_MAX) throw validationFailed("userIds");
    if (typeof b.from !== "string") throw validationFailed("from");
    if (typeof b.to !== "string") throw validationFailed("to");
    const { from, to } = parseDateRange(b.from, b.to, true);
    const showPhotos = parseShowPhotos(b.showPhotos) ?? false;
    const projectIds = parseShareProjectIds(b.projectIds) ?? [];
    const now = s.now();
    const expiresAt = b.expiresAt === undefined ? isoSeconds(floorMinute(now + SHARE_DEFAULT_EXPIRY_MS)) : parseExpiresAt(b.expiresAt, now);
    const { user } = authed(res);
    const out = tx(s.db, () => {
      if (projectIds.some((id) => !findProject(s.db, id))) throw validationFailed("projectIds");
      if (userIds.some((id) => !findUserById(s.db, id))) throw new ApiError("not_found");
      const created = createSharePage(s.db, now, { title: b.title, userIds, projectIds, from: from!, to: to!, expiresAt, showPhotos, createdBy: user.id, tokenKey });
      audit(s, res, {
        action: SHARE_AUDIT.created,
        targetKind: SHARE_TARGET_KIND,
        targetId: created.id,
        after: { title: b.title, userIds, projectIds, from, to, expiresAt, showPhotos },
      });
      return { id: created.id, token: created.token, url: s.config.appOrigin + "/s/" + created.token, expiresAt } satisfies CreateSharePageResponse;
    });
    res.status(201).json(out);
  }));

  r.get("/share-pages", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["status", "limit", "cursor"]);
    if (q.status !== undefined && !STATUSES.includes(q.status as SharePageStatus)) throw validationFailed("status");
    const limit = parseLimit(q.limit);
    const now = s.now();
    const rows = listSharePages(s.db, now, q.status as SharePageStatus | undefined, limit, decodeCursor(q.cursor));
    const p = page(rows, limit, (x) => [x.created_at, x.id]);
    res.json({ items: itemsFor(s.db, p.items, now, urlOpts), nextCursor: p.nextCursor });
  }));

  r.patch("/share-pages/:id", ...admin, h((req, res) => {
    // userIds, from and to are fixed at creation; sending them is an unknown field (422), the same as any other.
    const b = body<{ title?: string; expiresAt?: unknown; showPhotos?: unknown; projectIds?: unknown }>(req, res, {
      title: { type: "string", min: 1, max: SHARE_TITLE_MAX, trim: true, optional: true },
      expiresAt: { type: "json", optional: true },
      showPhotos: { type: "json", optional: true },
      projectIds: { type: "json", optional: true },
    });
    if (b.title === undefined && b.expiresAt === undefined && b.showPhotos === undefined && b.projectIds === undefined) throw validationFailed("body");
    const showPhotos = parseShowPhotos(b.showPhotos);
    const projectIds = parseShareProjectIds(b.projectIds);
    const now = s.now();
    const expiresAt = b.expiresAt === undefined ? undefined : parseExpiresAt(b.expiresAt, now);
    const out = tx(s.db, () => {
      const row = findShareById(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      if (projectIds !== undefined && projectIds.some((id) => !findProject(s.db, id))) throw validationFailed("projectIds");
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const patch: { title?: string; expiresAt?: string | null; showPhotos?: boolean; projectIds?: string[] } = {};
      if (b.title !== undefined && b.title !== row.title) {
        patch.title = b.title;
        before.title = row.title;
        after.title = b.title;
      }
      if (expiresAt !== undefined && expiresAt !== row.expires_at) {
        patch.expiresAt = expiresAt;
        before.expiresAt = row.expires_at;
        after.expiresAt = expiresAt;
      }
      if (showPhotos !== undefined && showPhotos !== Boolean(row.show_photos)) {
        patch.showPhotos = showPhotos;
        before.showPhotos = Boolean(row.show_photos);
        after.showPhotos = showPhotos;
      }
      if (projectIds !== undefined) {
        const curIds = shareProjects(s.db, row.id).map((p) => p.id);
        const same = curIds.length === projectIds.length && curIds.every((id, i) => id === projectIds[i]);
        if (!same) {
          patch.projectIds = projectIds;
          before.projectIds = curIds;
          after.projectIds = projectIds;
        }
      }
      // No change: 200 with the current metadata and no audit row.
      if (Object.keys(after).length > 0) {
        updateSharePage(s.db, row.id, patch);
        audit(s, res, { action: SHARE_AUDIT.updated, targetKind: SHARE_TARGET_KIND, targetId: row.id, before, after });
      }
      return sharePageItem(s.db, findShareById(s.db, row.id)!, now, urlOpts) satisfies SharePageItem;
    });
    res.json(out);
  }));

  r.post("/share-pages/:id/revoke", ...admin, h((req, res) => {
    body(req, res, {});
    const { user } = authed(res);
    tx(s.db, () => {
      const now = s.now();
      const row = findShareById(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      // Revoking again is a no-op: 204, the first revocation stays and no second audit row is written.
      if (row.revoked_at) return;
      revokeSharePage(s.db, now, row.id, user.id);
      audit(s, res, { action: SHARE_AUDIT.revoked, targetKind: SHARE_TARGET_KIND, targetId: row.id, after: { revokedAt: isoSeconds(now) } });
    });
    res.status(204).end();
  }));

  return r;
}
