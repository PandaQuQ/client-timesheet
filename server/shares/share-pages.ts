import type { SharePageItem, SharePageStatus } from "../../shared/contract";
import type { Db } from "../db";
import { all, get, run } from "../db";
import { sha256Hex, randomToken } from "../lib/crypto";
import { ulid } from "../lib/ids";
import { DAY, MINUTE, isoSeconds } from "../lib/time";

/** Share pages (contract 1.8, 6.1). The plaintext token exists only in createSharePage's return value. */
export const SHARE_TITLE_MAX = 80;
/** The same cap as GET /api/admin/totals userIds (v1.5 item 11); the share contract names no cap of its own. */
export const SHARE_USER_IDS_MAX = 200;
export const SHARE_DEFAULT_EXPIRY_MS = 30 * DAY;
/** access_count and last_accessed_at are written at most once a minute per page (contract 1.8). */
export const ACCESS_WRITE_EVERY_MS = MINUTE;
/** 32 random bytes = 256 bits, base64url (contract 1.8). */
const TOKEN_BYTES = 32;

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
}

export const hashShareToken = (token: string): string => sha256Hex(token);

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
  from: string;
  to: string;
  /** ISO instant, or null for never. */
  expiresAt: string | null;
  createdBy: string;
}

/** Inserts the page and its people; call inside a transaction. Returns the one-time plaintext token. */
export function createSharePage(db: Db, nowMs: number, p: NewSharePage): { id: string; token: string } {
  const id = ulid(nowMs);
  const token = randomToken(TOKEN_BYTES);
  run(
    db,
    "INSERT INTO share_pages(id, token_hash, title, range_start, range_end, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)",
    id, hashShareToken(token), p.title, p.from, p.to, p.expiresAt, p.createdBy, isoSeconds(nowMs),
  );
  p.userIds.forEach((userId, i) => run(db, "INSERT INTO share_page_users(share_page_id, user_id, sort_order) VALUES (?,?,?)", id, userId, i));
  return { id, token };
}

export const findShareByTokenHash = (db: Db, hash: string) => get<SharePageRow>(db, "SELECT * FROM share_pages WHERE token_hash = ?", hash);
export const findShareById = (db: Db, id: string) => get<SharePageRow>(db, "SELECT * FROM share_pages WHERE id = ?", id);

/** The page's people in sort order. */
export function shareUserIds(db: Db, shareId: string): string[] {
  return all<{ user_id: string }>(db, "SELECT user_id FROM share_page_users WHERE share_page_id = ? ORDER BY sort_order", shareId).map((r) => r.user_id);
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

/** sharePage JSON (contract 6.1 v1.2): never the token, the token hash or the url. */
export function toSharePageItem(row: SharePageRow, userIds: string[], nowMs: number): SharePageItem {
  return {
    id: row.id,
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

export function sharePageItem(db: Db, row: SharePageRow, nowMs: number): SharePageItem {
  return toSharePageItem(row, shareUserIds(db, row.id), nowMs);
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

export function itemsFor(db: Db, rows: SharePageRow[], nowMs: number): SharePageItem[] {
  const users = userIdsByPage(db, rows.map((r) => r.id));
  return rows.map((r) => toSharePageItem(r, users.get(r.id) ?? [], nowMs));
}

/** Only the title and expires_at can change after creation (contract 1.8). */
export function updateSharePage(db: Db, id: string, patch: { title?: string; expiresAt?: string | null }): void {
  if (patch.title !== undefined) run(db, "UPDATE share_pages SET title = ? WHERE id = ?", patch.title, id);
  if (patch.expiresAt !== undefined) run(db, "UPDATE share_pages SET expires_at = ? WHERE id = ?", patch.expiresAt, id);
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
