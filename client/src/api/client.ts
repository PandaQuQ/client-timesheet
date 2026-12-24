import type { ErrorCode } from "@shared/contract";
import { ApiError, isErrorCode, isUnlistedServerErrorCode, type UnlistedServerErrorCode } from "./errors";
import { EXPIRED_PATH, isAtRoute, routeForMfaState, withNext, type MfaState } from "./routes";

export interface ApiClientDeps {
  fetch: typeof fetch;
  /** Full-page navigation (location.assign). */
  navigate(url: string): void;
  currentLocation(): { pathname: string; search: string };
  now?: () => number;
  /** Called for every serverNow seen in a response body or in error details. */
  onServerNow?(serverNowIso: string, receivedAtMs: number): void;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string | null;
}

export interface ApiClient {
  get<T>(path: string, opts?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  patch<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  /** DELETE with an optional JSON body (e.g. DELETE /api/auth/totp reads {currentPassword}); same CSRF handling as POST. */
  delete<T>(path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  /** Binary download (e.g. v2.7 streaming ZIP export) with the same CSRF and error handling. */
  download(method: "GET" | "POST", path: string, body?: unknown, opts?: RequestOptions): Promise<DownloadedFile>;
  getCsrfToken(): string | null;
  setCsrfToken(token: string | null): void;
}

const SAFE = new Set(["GET", "HEAD"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  if (!path.startsWith("/api/")) throw new Error("api paths must start with /api/ (same-origin only): " + path);
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
  const qs = params.toString();
  return qs ? path + "?" + qs : path;
}

/**
 * v1.1: details.retryAfterSeconds (integer >= 1) wins; otherwise the Retry-After header, either delta-seconds
 * or an HTTP date. Anything unusable gives undefined so the UI falls back to the generic message.
 */
export function parseRetryAfter(
  details: Record<string, unknown> | undefined,
  header: string | null,
  nowMs: number,
): number | undefined {
  const fromBody = details?.retryAfterSeconds;
  if (typeof fromBody === "number" && Number.isInteger(fromBody) && fromBody >= 1) return fromBody;
  if (header) {
    const h = header.trim();
    if (/^\d+$/.test(h)) return Math.max(1, Number(h));
    const at = Date.parse(h);
    if (!Number.isNaN(at)) return Math.max(1, Math.ceil((at - nowMs) / 1000));
  }
  return undefined;
}

/**
 * Same-origin JSON fetch wrapper (contract section 0 / 3):
 * - X-CSRF-Token on every non-GET request, token kept in memory only (never storage), taken from any
 *   response body that carries `csrfToken` (GET /api/me, login, register, mfa).
 * - 403 csrf_invalid (only): refetch /api/me once, retry the original request once.
 * - 401 unauthenticated: full-page redirect to /login?reason=expired (skipped when already there).
 * - 403 mfa_required: full-page redirect by details.state (mfa_pending / enroll_required).
 *   Both carry `next` (the page the user was on, same-origin paths only) so login can return there.
 * Redirecting calls still throw the ApiError so callers stop; ignore codes unauthenticated and mfa_required in UI.
 */
export function createApiClient(deps: ApiClientDeps): ApiClient {
  const now = deps.now ?? (() => Date.now());
  let csrfToken: string | null = null;

  function observeServerNow(value: unknown, receivedAt: number): void {
    if (isRecord(value) && typeof value.serverNow === "string") deps.onServerNow?.(value.serverNow, receivedAt);
  }

  function redirect(target: string): void {
    const loc = deps.currentLocation();
    if (!isAtRoute(loc, target)) deps.navigate(withNext(target, loc));
  }

  async function send(
    method: string,
    path: string,
    body: unknown,
    opts: RequestOptions | undefined,
    allowCsrfRetry: boolean,
  ): Promise<unknown> {
    const headers: Record<string, string> = { Accept: "application/json", ...opts?.headers };
    let payload: BodyInit | undefined;
    if (body !== undefined) {
      if (typeof FormData !== "undefined" && body instanceof FormData) payload = body;
      else {
        payload = JSON.stringify(body);
        headers["Content-Type"] = "application/json";
      }
    }
    if (!SAFE.has(method) && csrfToken) headers["X-CSRF-Token"] = csrfToken;

    const url = buildUrl(path, opts?.query);
    let res: Response;
    try {
      res = await deps.fetch(url, {
        method,
        headers,
        body: payload,
        credentials: "same-origin",
        signal: opts?.signal,
      });
    } catch {
      throw new ApiError("network_error", 0, "网络连接失败");
    }
    const receivedAt = now();

    let data: unknown;
    const text = await res.text().catch(() => "");
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }

    if (res.ok) {
      if (isRecord(data) && typeof data.csrfToken === "string") csrfToken = data.csrfToken;
      observeServerNow(data, receivedAt);
      return data;
    }

    const raw = isRecord(data) && isRecord(data.error) ? data.error : undefined;
    const code: ErrorCode | UnlistedServerErrorCode | "http_error" =
      raw && (isErrorCode(raw.code) || isUnlistedServerErrorCode(raw.code)) ? raw.code : "http_error";
    const details = raw && isRecord(raw.details) ? raw.details : undefined;
    observeServerNow(details, receivedAt);
    const retryAfterSeconds =
      code === "too_many_attempts" || res.status === 429 ? parseRetryAfter(details, res.headers.get("Retry-After"), receivedAt) : undefined;
    const err = new ApiError(
      code,
      res.status,
      raw && typeof raw.message === "string" ? raw.message : "请求失败（" + res.status + "）",
      raw && typeof raw.requestId === "string" ? raw.requestId : undefined,
      details,
      retryAfterSeconds,
    );

    if (code === "csrf_invalid" && allowCsrfRetry) {
      try {
        await send("GET", "/api/me", undefined, undefined, false);
      } catch {
        throw err;
      }
      return send(method, path, body, opts, false);
    }
    if (code === "unauthenticated") redirect(EXPIRED_PATH);
    if (code === "mfa_required") {
      const state = details?.state;
      if (state === "mfa_pending" || state === "enroll_required") redirect(routeForMfaState(state as MfaState));
    }
    throw err;
  }

  function parseFilename(header: string | null): string | null {
    if (!header) return null;
    const utf8 = header.match(/filename\*=UTF-8''([^;\s]+)/i);
    if (utf8) {
      try {
        return decodeURIComponent(utf8[1]);
      } catch {
        return utf8[1];
      }
    }
    const plain = header.match(/filename="([^"]+)"/i) ?? header.match(/filename=([^;\s]+)/i);
    return plain ? plain[1] : null;
  }

  async function downloadOnce(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    opts: RequestOptions | undefined,
    allowCsrfRetry: boolean,
  ): Promise<DownloadedFile> {
    const headers: Record<string, string> = { Accept: "application/zip, application/octet-stream, application/json", ...opts?.headers };
    let payload: BodyInit | undefined;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }
    if (!SAFE.has(method) && csrfToken) headers["X-CSRF-Token"] = csrfToken;

    const url = buildUrl(path, opts?.query);
    let res: Response;
    try {
      res = await deps.fetch(url, {
        method,
        headers,
        body: payload,
        credentials: "same-origin",
        signal: opts?.signal,
      });
    } catch {
      throw new ApiError("network_error", 0, "网络连接失败");
    }
    const receivedAt = now();
    if (res.ok) {
      const blob = await res.blob();
      return { blob, filename: parseFilename(res.headers.get("Content-Disposition")) };
    }
    let data: unknown;
    const text = await res.text().catch(() => "");
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
    }
    const raw = isRecord(data) && isRecord(data.error) ? data.error : undefined;
    const code: ErrorCode | UnlistedServerErrorCode | "http_error" =
      raw && (isErrorCode(raw.code) || isUnlistedServerErrorCode(raw.code)) ? raw.code : "http_error";
    const details = raw && isRecord(raw.details) ? raw.details : undefined;
    observeServerNow(details, receivedAt);
    const retryAfterSeconds =
      code === "too_many_attempts" || res.status === 429 ? parseRetryAfter(details, res.headers.get("Retry-After"), receivedAt) : undefined;
    const err = new ApiError(
      code,
      res.status,
      raw && typeof raw.message === "string" ? raw.message : "请求失败（" + res.status + "）",
      raw && typeof raw.requestId === "string" ? raw.requestId : undefined,
      details,
      retryAfterSeconds,
    );
    if (code === "csrf_invalid" && allowCsrfRetry) {
      try {
        await send("GET", "/api/me", undefined, undefined, false);
      } catch {
        throw err;
      }
      return downloadOnce(method, path, body, opts, false);
    }
    if (code === "unauthenticated") redirect(EXPIRED_PATH);
    if (code === "mfa_required") {
      const state = details?.state;
      if (state === "mfa_pending" || state === "enroll_required") redirect(routeForMfaState(state as MfaState));
    }
    throw err;
  }

  const call = <T>(method: string, path: string, body?: unknown, opts?: RequestOptions) =>
    send(method, path, body, opts, true) as Promise<T>;

  return {
    get: (path, opts) => call("GET", path, undefined, opts),
    post: (path, body, opts) => call("POST", path, body, opts),
    patch: (path, body, opts) => call("PATCH", path, body, opts),
    put: (path, body, opts) => call("PUT", path, body, opts),
    delete: (path, body, opts) => call("DELETE", path, body, opts),
    download: (method, path, body, opts) => downloadOnce(method, path, body, opts, true),
    getCsrfToken: () => csrfToken,
    setCsrfToken: (t) => {
      csrfToken = t;
    },
  };
}
