import { ERROR_CODES, type ErrorCode, type ErrorDetailsMap } from "@shared/contract";

/** Codes produced by the client itself, never by the server. */
export type ClientErrorCode = "network_error" | "http_error";

const KNOWN = new Set<string>(ERROR_CODES);
export function isErrorCode(code: unknown): code is ErrorCode {
  return typeof code === "string" && KNOWN.has(code);
}

/** Thrown for every non-2xx response and for network failures. Callers branch on `code`, never on `status`. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | ClientErrorCode,
    readonly status: number,
    message: string,
    readonly requestId?: string,
    readonly details?: Record<string, unknown>,
    /** Seconds to wait before retrying, only for 429 too_many_attempts (details.retryAfterSeconds, else Retry-After header). */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }

  is<C extends ErrorCode>(code: C): this is ApiError & { code: C; details?: C extends keyof ErrorDetailsMap ? ErrorDetailsMap[C] : never } {
    return this.code === code;
  }
}
