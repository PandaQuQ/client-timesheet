import type { ShareResponse } from "@shared/contract";

export interface ShareReceiptItem {
  fileId: string;
  kind?: string;
  mime: string;
}

export interface ShareReimbursement {
  userKey: string;
  displayName: string;
  expenseDate: string;
  category: string;
  transportMode?: string | null;
  transportFrom?: string | null;
  transportTo?: string | null;
  currency: string;
  amountMinor: number;
  description: string;
  status: string;
  receiptCount: number;
  receiptItems?: ShareReceiptItem[];
}

export type ShareData = ShareResponse & {
  reimbursements?: ShareReimbursement[];
};

/** Public read of GET /api/share/:token (contract §6.2 + password-lock cookie). */
export type ShareResult =
  | { kind: "ok"; data: ShareData }
  | { kind: "locked" }
  | { kind: "invalid" }
  | { kind: "limited"; retryAfterSeconds?: number }
  | { kind: "error" };

export type ShareUnlockResult =
  | { kind: "ok" }
  | { kind: "wrong_password" }
  | { kind: "invalid" }
  | { kind: "limited"; retryAfterSeconds?: number }
  | { kind: "error" };

export type ShareExportResult =
  | { kind: "ok"; blob: Blob; filename: string }
  | { kind: "locked" }
  | { kind: "disabled" }
  | { kind: "invalid" }
  | { kind: "limited"; retryAfterSeconds?: number }
  | { kind: "error" };

/** "/s/<token>" -> token, or null when the path has no token. */
export function tokenFromPath(pathname: string): string | null {
  const m = /^\/s\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** Public photo URL for GET /api/share/:token/photos/:photoId (v1.12). */
export function sharePhotoUrl(token: string, photoId: string): string {
  return "/api/share/" + encodeURIComponent(token) + "/photos/" + encodeURIComponent(photoId);
}

/** Public export ZIP URL for GET /api/share/:token/export.zip. */
export function shareExportZipUrl(token: string): string {
  return "/api/share/" + encodeURIComponent(token) + "/export.zip";
}

function retryAfter(res: Response, body: unknown): number | undefined {
  const err = (body as { error?: { retryAfter?: unknown; details?: { retryAfterSeconds?: unknown } } } | null)?.error;
  if (typeof err?.retryAfter === "number" && Number.isInteger(err.retryAfter) && err.retryAfter >= 1) return err.retryAfter;
  const d = err?.details?.retryAfterSeconds;
  if (typeof d === "number" && Number.isInteger(d) && d >= 1) return d;
  const h = Number(res.headers.get("Retry-After"));
  return Number.isInteger(h) && h >= 1 ? h : undefined;
}

function parseDownloadFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header);
  if (utf8) {
    try {
      const dec = decodeURIComponent(utf8[1].trim());
      if (dec) return dec;
    } catch {
      /* fallback below */
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(header) ?? /filename\s*=\s*([^;\r\n]+)/i.exec(header);
  const name = plain?.[1]?.trim();
  return name || fallback;
}

export async function fetchShare(token: string, f: typeof fetch = (...a) => fetch(...a)): Promise<ShareResult> {
  let res: Response;
  try {
    res = await f("/api/share/" + encodeURIComponent(token), {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
    });
  } catch {
    return { kind: "error" };
  }
  if (res.ok) {
    try {
      const data = (await res.json()) as ShareData;
      if (
        !data ||
        typeof data !== "object" ||
        !data.page ||
        typeof data.page.timezone !== "string" ||
        typeof data.page.generatedAt !== "string" ||
        !Number.isFinite(Date.parse(data.page.generatedAt)) ||
        !Array.isArray(data.users) ||
        !data.totals ||
        !Array.isArray(data.totals.days)
      ) {
        return { kind: "error" };
      }
      return { kind: "ok", data };
    } catch {
      return { kind: "error" };
    }
  }
  if (res.status === 401) return { kind: "locked" };
  // Unknown, revoked and expired tokens share one 404 (§6.2): one page, no hint which.
  if (res.status === 404) return { kind: "invalid" };
  if (res.status === 429) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* no body */
    }
    return { kind: "limited", retryAfterSeconds: retryAfter(res, body) };
  }
  return { kind: "error" };
}

export async function unlockShare(
  token: string,
  password: string,
  f: typeof fetch = (...a) => fetch(...a),
): Promise<ShareUnlockResult> {
  let res: Response;
  try {
    res = await f("/api/share/" + encodeURIComponent(token) + "/unlock", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ password }),
    });
  } catch {
    return { kind: "error" };
  }
  if (res.ok) return { kind: "ok" };
  if (res.status === 401) return { kind: "wrong_password" };
  if (res.status === 404) return { kind: "invalid" };
  if (res.status === 429) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* no body */
    }
    return { kind: "limited", retryAfterSeconds: retryAfter(res, body) };
  }
  return { kind: "error" };
}

export async function exportShareZip(
  token: string,
  f: typeof fetch = (...a) => fetch(...a),
): Promise<ShareExportResult> {
  let res: Response;
  try {
    res = await f(shareExportZipUrl(token), {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/zip, application/json" },
    });
  } catch {
    return { kind: "error" };
  }
  if (res.ok) {
    try {
      const blob = await res.blob();
      const filename = parseDownloadFilename(res.headers.get("Content-Disposition"), "share-export.zip");
      return { kind: "ok", blob, filename };
    } catch {
      return { kind: "error" };
    }
  }
  if (res.status === 401) return { kind: "locked" };
  if (res.status === 403) return { kind: "disabled" };
  if (res.status === 404) return { kind: "invalid" };
  if (res.status === 429) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      /* no body */
    }
    return { kind: "limited", retryAfterSeconds: retryAfter(res, body) };
  }
  return { kind: "error" };
}
