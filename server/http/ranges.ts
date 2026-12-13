import { ApiError, validationFailed } from "./errors";
import { daySpan, isValidDate } from "../lib/ledger-time";

/** Longest inclusive local-date range (contract section 7). */
export const MAX_RANGE_DAYS = 366;

/**
 * from/to as ledger-local dates (contract section 7). Each is optional unless required; malformed dates are 422
 * validation_failed; 400 range_invalid (from after to, or more than 366 days) only when both are given (v1.4 D7).
 */
export function parseDateRange(from: string | undefined, to: string | undefined, required = false): { from?: string; to?: string } {
  if (required && from === undefined) throw validationFailed("from");
  if (required && to === undefined) throw validationFailed("to");
  if (from !== undefined && !isValidDate(from)) throw validationFailed("from");
  if (to !== undefined && !isValidDate(to)) throw validationFailed("to");
  if (from !== undefined && to !== undefined && (from > to || daySpan(from, to) > MAX_RANGE_DAYS)) throw new ApiError("range_invalid");
  return { from, to };
}
