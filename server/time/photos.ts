import type { TimeEntryPhoto } from "../../shared/contract";
import { all, get, run, type Db } from "../db";
import { findFile, type FileRow } from "../files/files";
import { validationFailed } from "../http/errors";
import { dateWindow } from "../lib/ledger-time";
import { isoSeconds } from "../lib/time";

/** Clock-in/out and manual entry photo attachments (contract v1.12 item 5 & 7). */
export const MAX_ENTRY_PHOTOS = 3;

export type PhotoMime = TimeEntryPhoto["mime"];

export const PHOTO_MIMES: ReadonlySet<string> = new Set<PhotoMime>(["image/jpeg", "image/png", "image/webp"]);

export function isPhotoMime(mime: string): mime is PhotoMime {
  return PHOTO_MIMES.has(mime);
}

/** Validates optional photoIds from a request body: array of unique non-empty strings, at most MAX_ENTRY_PHOTOS. */
export function parsePhotoIds(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw validationFailed("photoIds");
  if (raw.length > MAX_ENTRY_PHOTOS) throw validationFailed("photoIds");
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || seen.has(item)) throw validationFailed("photoIds");
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * Validates ownership, image MIME (PDF rejected), unattached status (neither time_entry_photos nor reimbursements),
 * and the per-entry cap (<= 3 including already attached photos), then attaches the photos in order. Call inside tx().
 */
export function attachEntryPhotos(db: Db, nowMs: number, entryId: string, ownerUserId: string, photoIds: readonly string[]): void {
  if (photoIds.length === 0) return;
  const existing = get<{ c: number }>(db, "SELECT COUNT(*) AS c FROM time_entry_photos WHERE time_entry_id = ?", entryId)?.c ?? 0;
  if (existing + photoIds.length > MAX_ENTRY_PHOTOS) throw validationFailed("photoIds");
  for (const fileId of photoIds) {
    const f = findFile(db, fileId);
    if (!f || f.owner_user_id !== ownerUserId || !isPhotoMime(f.mime)) throw validationFailed("photoIds");
    const inEntries = get<{ ok: number }>(db, "SELECT 1 AS ok FROM time_entry_photos WHERE file_id = ?", fileId);
    if (inEntries) throw validationFailed("photoIds");
    const inReimb = get<{ ok: number }>(db, "SELECT 1 AS ok FROM reimbursements WHERE receipt_file_id = ?", fileId);
    if (inReimb) throw validationFailed("photoIds");
  }
  const at = isoSeconds(nowMs);
  photoIds.forEach((fileId, i) => {
    run(
      db,
      "INSERT INTO time_entry_photos(time_entry_id, file_id, sort_order, created_at) VALUES (?,?,?,?)",
      entryId,
      fileId,
      existing + i,
      at,
    );
  });
}

/** Batch-loads photos for the given time entries, ordered by sort_order. */
export function photosByEntry(db: Db, entryIds: readonly string[]): Map<string, TimeEntryPhoto[]> {
  const out = new Map<string, TimeEntryPhoto[]>(entryIds.map((id) => [id, []]));
  if (entryIds.length === 0) return out;
  const unique = [...out.keys()];
  const rows = all<{ time_entry_id: string; id: string; mime: PhotoMime; size_bytes: number }>(
    db,
    "SELECT p.time_entry_id, f.id, f.mime, f.size_bytes FROM time_entry_photos p JOIN files f ON f.id = p.file_id WHERE p.time_entry_id IN (" +
      unique.map(() => "?").join(",") +
      ") ORDER BY p.time_entry_id, p.sort_order",
    ...unique,
  );
  for (const r of rows) out.get(r.time_entry_id)!.push({ id: r.id, mime: r.mime, sizeBytes: r.size_bytes });
  return out;
}

/**
 * Resolves a photo for GET /api/share/:token/photos/:photoId (contract v1.12 item 7):
 * the photo must belong to a closed entry of one of the share page's users that intersects [from, to] in tz.
 */
export function findSharePhoto(db: Db, sharePageId: string, photoId: string, from: string, to: string, tz: string): FileRow | undefined {
  const { start, end } = dateWindow(from, to, tz);
  const f = get<FileRow>(
    db,
    `SELECT f.*
     FROM time_entry_photos p
     JOIN time_entries te ON te.id = p.time_entry_id
     JOIN share_page_users spu ON spu.user_id = te.user_id AND spu.share_page_id = ?
     JOIN files f ON f.id = p.file_id
     WHERE p.file_id = ?
       AND te.status = 'closed'
       AND te.started_at < ?
       AND te.ended_at > ?
       AND (
         NOT EXISTS (SELECT 1 FROM share_page_projects spp WHERE spp.share_page_id = ?)
         OR te.project_id IN (SELECT spp.project_id FROM share_page_projects spp WHERE spp.share_page_id = ?)
       )
     LIMIT 1`,
    sharePageId,
    photoId,
    isoSeconds(end),
    isoSeconds(start),
    sharePageId,
    sharePageId,
  );
  if (!f || !isPhotoMime(f.mime)) return undefined;
  return f;
}
