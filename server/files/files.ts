import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { UploadedFile } from "../../shared/contract";
import { get, run, type Db } from "../db";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";

/** Receipt files (contract 1.6, 5.4, v1.4 G3). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

export type FileMime = UploadedFile["mime"];

export interface FileRow {
  id: string;
  owner_user_id: string;
  sha256: string;
  mime: FileMime;
  size_bytes: number;
  storage_key: string;
  created_at: string;
}

export const EXTENSION: Record<FileMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "application/pdf": "pdf",
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** Type from the content's magic bytes only; client Content-Type and filename are never trusted. */
export function sniffMime(b: Uint8Array): FileMime | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(b, PNG)) return "image/png";
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8)) return "image/webp";
  if (startsWith(b, ascii("%PDF-"))) return "application/pdf";
  return null;
}

const KEY_RE = /^files\/([0-9A-HJKMNP-TV-Z]{26})$/;

/** storage_key "files/<ULID>" -> absolute path inside filesDir (never a client-supplied name). */
export function storagePath(filesDir: string, storageKey: string): string {
  const m = KEY_RE.exec(storageKey);
  if (!m) throw new Error("bad storage key");
  return path.join(path.resolve(filesDir), m[1]);
}

/** Writes the bytes (mode 0600, directory 0700) and inserts the row. The caller has already sniffed the type. */
export function storeFile(db: Db, filesDir: string, nowMs: number, ownerId: string, bytes: Buffer, mime: FileMime): FileRow {
  const id = ulid(nowMs);
  const storageKey = "files/" + id;
  const file = storagePath(filesDir, storageKey);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, bytes, { mode: 0o600, flag: "wx" });
  try {
    run(
      db,
      "INSERT INTO files(id, owner_user_id, sha256, mime, size_bytes, storage_key, created_at) VALUES (?,?,?,?,?,?,?)",
      id,
      ownerId,
      createHash("sha256").update(bytes).digest("hex"),
      mime,
      bytes.length,
      storageKey,
      isoSeconds(nowMs),
    );
  } catch (e) {
    fs.rmSync(file, { force: true });
    throw e;
  }
  return findFile(db, id)!;
}

export function findFile(db: Db, id: string): FileRow | undefined {
  return get<FileRow>(db, "SELECT * FROM files WHERE id = ?", id);
}

export function toUploadedFile(f: FileRow): UploadedFile {
  return { id: f.id, mime: f.mime, sizeBytes: f.size_bytes };
}
