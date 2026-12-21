import type { ShareResponse } from "@shared/contract";

/** Anonymous read of GET /api/share/:token (contract §6.2). No session, no cookie, no CSRF. */
export type ShareResult =
  | { kind: "ok"; data: ShareResponse }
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

function retryAfter(res: Response, body: unknown): number | undefined {
  const d = (body as { error?: { details?: { retryAfterSeconds?: unknown } } } | null)?.error?.details?.retryAfterSeconds;
  if (typeof d === "number" && Number.isInteger(d) && d >= 1) return d;
  const h = Number(res.headers.get("Retry-After"));
  return Number.isInteger(h) && h >= 1 ? h : undefined;
}

export async function fetchShare(token: string, f: typeof fetch = (...a) => fetch(...a)): Promise<ShareResult> {
  let res: Response;
  try {
    res = await f("/api/share/" + encodeURIComponent(token), {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
    });
  } catch {
    return { kind: "error" };
  }
  if (res.ok) {
    try {
      const data = (await res.json()) as ShareResponse;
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
