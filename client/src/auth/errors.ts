import { ApiError } from "../api/errors";

/**
 * 500 internal_error, a response we could not read, or no response at all (all ApiError). The UI shows the one fallback sentence
 * (COPY.generic) for these and never the backend `message` or the requestId.
 */
export function isServerTrouble(err: unknown): boolean {
  return err instanceof ApiError && (err.code === "internal_error" || err.code === "network_error" || err.code === "http_error");
}
