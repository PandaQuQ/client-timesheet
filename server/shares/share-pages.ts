import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { SharePageItem, SharePageStatus } from "../../shared/contract";
import type { Db } from "../db";
import { all, get, run } from "../db";
import { sha256Hex, randomToken } from "../lib/crypto";
import { ulid } from "../lib/ids";
import { DAY, MINUTE, isoSeconds } from "../lib/time";

/** Share pages (contract 1.8, 6.1, v1.12). Tokens are stored hashed for lookup and AES-256-GCM encrypted for admin viewing. */
export const SHARE_TITLE_MAX = 80;
/** The same cap as GET /api/admin/totals userIds (v1.5 item 11); the share contract names no cap of its own. */
export const SHARE_USER_IDS_MAX = 200;
export const SHARE_PROJECT_IDS_MAX = 200;
export const SHARE_DEFAULT_EXPIRY_MS = 30 * DAY;
/** access_count and last_accessed_at are written at most once a minute per page (contract 1.8). */
export const ACCESS_WRITE_EVERY_MS = MINUTE;
/** 32 random bytes = 256 bits, base64url (contract 1.8). */
const TOKEN_BYTES = 32;
const SHARE_TOKEN_HKDF_INFO = Buffer.from("share-token-enc-v1");

export interface SharePageRow {
  id: string;
  token_hash: string;
  title: string;
  range_start: string;
  range_end: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  created_by: string;
  created_at: string;
  last_accessed_at: string | null;
  access_count: number;
  show_photos: number;
  token_enc: string | null;
}

export const hashShareToken = (token: string): string => sha256Hex(token);

/** Derives the 32-byte AES-256-GCM key for share_pages.token_enc from TOTP_ENC_KEY via HKDF-SHA256 (v1.12). */
export function deriveShareTokenKey(totpEncKey: Uint8Array): Buffer {
  return Buffer.from(hkdfSync("sha256", totpEncKey, Buffer.alloc(0), SHARE_TOKEN_HKDF_INFO, 32));
}

/** AES-256-GCM with the share page id as AAD; stored as base64(iv | tag | ciphertext). */
export function encryptShareToken(key: Uint8Array, pageId: string, token: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(pageId));
  const ct = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decryptShareToken(key: Uint8Array, pageId: string, stored: string): string {
  const raw = Buffer.from(stored, "base64");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(pageId));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

/** Derived from the columns: revoked wins over expired. */
export function sharePageStatus(row: Pick<SharePageRow, "revoked_at" | "expires_at">, nowMs: number): SharePageStatus {
  if (row.revoked_at) return "revoked";
  if (row.expires_at !== null && row.expires_at <= isoSeconds(nowMs)) return "expired";
  return "active";
}

export interface NewSharePage {
  title: string;
  /** Distinct, already checked to exist; the order is the page order (sort_order). */
  userIds: readonly string[];
  projectIds?: readonly string[];
  from: string;
  to: string;
  /** ISO instant, or null for never. */
  expiresAt: string | null;
  showPhotos: boolean;
  createdBy: string;
  tokenKey: Uint8Array;
}

/** Inserts the page and its people; call inside a transaction. Returns the plaintext token. */
export function createSharePage(db: Db, nowMs: number, p: NewSharePage): { id: string; token: string } {
  const id = ulid(nowMs);
  const token = randomToken(TOKEN_BYTES);
  const tokenEnc = encryptShareToken(p.tokenKey, id, token);
  run(
    db,
    "INSERT INTO share_pages(id, token_hash, title, range_start, range_end, expires_at, created_by, created_at, show_photos, token_enc) VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, hashShareToken(token), p.title, p.from, p.to, p.expiresAt, p.createdBy, isoSeconds(nowMs), p.showPhotos ? 1 : 0, tokenEnc,
  );
  p.userIds.forEach((userId, i) => run(db, "INSERT INTO share_page_users(share_page_id, user_id, sort_order) VALUES (?,?,?)", id, userId, i));
  (p.projectIds ?? []).forEach((projectId, i) => run(db, "INSERT INTO share_page_projects(share_page_id, project_id, sort_order) VALUES (?,?,?)", id, projectId, i));
  return { id, token };
}

export const findShareByTokenHash = (db: Db, hash: string) => get<SharePageRow>(db, "SELECT * FROM share_pages WHERE token_hash = ?", hash);
export const findShareById = (db: Db, id: string) => get<SharePageRow>(db, "SELECT * FROM share_pages WHERE id = ?", id);

/** The page's people in sort order. */
export function shareUserIds(db: Db, shareId: string): string[] {
  return all<{ user_id: string }>(db, "SELECT user_id FROM share_page_users WHERE share_page_id = ? ORDER BY sort_order", shareId).map((r) => r.user_id);
}

/** The page's selected projects in sort order. Empty array means no project filter. */
export function shareProjects(db: Db, shareId: string): { id: string; name: string }[] {
  return all<{ id: string; name: string }>(
    db,
    "SELECT p.id, p.name FROM share_page_projects spp JOIN projects p ON p.id = spp.project_id WHERE spp.share_page_id = ? ORDER BY spp.sort_order",
    shareId,
  );
}

function projectsByPage(db: Db, ids: readonly string[]): Map<string, { id: string; name: string }[]> {
  const out = new Map<string, { id: string; name: string }[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return out;
  const rows = all<{ share_page_id: string; id: string; name: string }>(
    db,
    "SELECT spp.share_page_id, p.id, p.name FROM share_page_projects spp JOIN projects p ON p.id = spp.project_id WHERE spp.share_page_id IN (" +
      ids.map(() => "?").join(",") +
      ") ORDER BY spp.share_page_id, spp.sort_order",
    ...ids,
  );
  for (const r of rows) out.get(r.share_page_id)!.push({ id: r.id, name: r.name });
  return out;
}

function userIdsByPage(db: Db, ids: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return out;
  const rows = all<{ share_page_id: string; user_id: string }>(
    db,
    "SELECT share_page_id, user_id FROM share_page_users WHERE share_page_id IN (" + ids.map(() => "?").join(",") + ") ORDER BY share_page_id, sort_order",
    ...ids,
  );
  for (const r of rows) out.get(r.share_page_id)!.push(r.user_id);
  return out;
}

export interface ShareUrlOpts {
  appOrigin: string;
  tokenKey: Uint8Array;
}

/** sharePage JSON (contract 6.1 v1.2 + v1.12): includes decrypted shareUrl (or null for pre-v1.12 rows) and showPhotos. */
export function toSharePageItem(row: SharePageRow, userIds: string[], projects: { id: string; name: string }[], nowMs: number, opts: ShareUrlOpts): SharePageItem {
  const shareUrl = row.token_enc ? opts.appOrigin + "/s/" + decryptShareToken(opts.tokenKey, row.id, row.token_enc) : null;
  return {
    id: row.id,
    shareUrl,
    showPhotos: Boolean(row.show_photos),
    projectIds: projects.map((p) => p.id),
    projects,
    title: row.title,
    status: sharePageStatus(row, nowMs),
    userIds,
    from: row.range_start,
    to: row.range_end,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastAccessedAt: row.last_accessed_at,
    accessCount: row.access_count,
  };
}

export function sharePageItem(db: Db, row: SharePageRow, nowMs: number, opts: ShareUrlOpts): SharePageItem {
  return toSharePageItem(row, shareUserIds(db, row.id), shareProjects(db, row.id), nowMs, opts);
}

/** One page of the admin list, newest first; status is derived at query time. */
export function listSharePages(db: Db, nowMs: number, status: SharePageStatus | undefined, limit: number, after: { sortKey: string; id: string } | null): SharePageRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const now = isoSeconds(nowMs);
  if (status === "revoked") where.push("revoked_at IS NOT NULL");
  else if (status === "expired") {
    where.push("revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?");
    params.push(now);
  } else if (status === "active") {
    where.push("revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)");
    params.push(now);
  }
  if (after) {
    where.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(after.sortKey, after.sortKey, after.id);
  }
  return all<SharePageRow>(db, "SELECT * FROM share_pages" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY created_at DESC, id DESC LIMIT ?", ...params, limit + 1);
}

export function itemsFor(db: Db, rows: SharePageRow[], nowMs: number, opts: ShareUrlOpts): SharePageItem[] {
  const pageIds = rows.map((r) => r.id);
  const users = userIdsByPage(db, pageIds);
  const projs = projectsByPage(db, pageIds);
  return rows.map((r) => toSharePageItem(r, users.get(r.id) ?? [], projs.get(r.id) ?? [], nowMs, opts));
}

/** Title, expires_at, show_photos and projectIds can change after creation (contract 1.8, v1.12, v1.13). */
export function updateSharePage(db: Db, id: string, patch: { title?: string; expiresAt?: string | null; showPhotos?: boolean; projectIds?: readonly string[] }): void {
  if (patch.title !== undefined) run(db, "UPDATE share_pages SET title = ? WHERE id = ?", patch.title, id);
  if (patch.expiresAt !== undefined) run(db, "UPDATE share_pages SET expires_at = ? WHERE id = ?", patch.expiresAt, id);
  if (patch.showPhotos !== undefined) run(db, "UPDATE share_pages SET show_photos = ? WHERE id = ?", patch.showPhotos ? 1 : 0, id);
  if (patch.projectIds !== undefined) {
    run(db, "DELETE FROM share_page_projects WHERE share_page_id = ?", id);
    patch.projectIds.forEach((projectId, i) => run(db, "INSERT INTO share_page_projects(share_page_id, project_id, sort_order) VALUES (?,?,?)", id, projectId, i));
  }
}

export function revokeSharePage(db: Db, nowMs: number, id: string, by: string): void {
  run(db, "UPDATE share_pages SET revoked_at = ?, revoked_by = ? WHERE id = ? AND revoked_at IS NULL", isoSeconds(nowMs), by, id);
}

/** A hit: access_count + 1 and last_accessed_at = now, but written at most once per minute per page. */
export function recordShareAccess(db: Db, nowMs: number, id: string): void {
  run(
    db,
    "UPDATE share_pages SET last_accessed_at = ?, access_count = access_count + 1 WHERE id = ? AND (last_accessed_at IS NULL OR last_accessed_at <= ?)",
    isoSeconds(nowMs), id, isoSeconds(nowMs - ACCESS_WRITE_EVERY_MS),
  );
}
