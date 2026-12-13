import { validationFailed } from "./errors";

/** Cursor pagination (contract 5.7): limit 1–200, default 50; cursor = base64url of [sortKey, id]. */
export function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return 50;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > 200) throw validationFailed("limit");
  return n;
}

export function encodeCursor(sortKey: string, id: string): string {
  return Buffer.from(JSON.stringify([sortKey, id])).toString("base64url");
}

export function decodeCursor(raw: string | undefined): { sortKey: string; id: string } | null {
  if (raw === undefined) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "string") return { sortKey: v[0], id: v[1] };
  } catch {
    // fall through
  }
  throw validationFailed("cursor");
}

/** Fetch limit+1 rows, return the page and the next cursor. */
export function page<T>(rows: T[], limit: number, key: (row: T) => [string, string]): { items: T[]; nextCursor: string | null } {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  const items = rows.slice(0, limit);
  const [k, id] = key(items[items.length - 1]);
  return { items, nextCursor: encodeCursor(k, id) };
}
