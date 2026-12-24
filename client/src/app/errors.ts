import { ApiError } from "../api/errors";
import { APP_COPY, rateLimitText } from "./copy";
import { WORK_SCHEDULE_COPY } from "./workScheduleCopy";

/** The API client is already redirecting (04e or the second step); the page shows nothing for these. */
export function isRedirecting(err: unknown): boolean {
  return err instanceof ApiError && (err.code === "unauthenticated" || err.code === "mfa_required");
}

/**
 * Page-level text for an error that has no field-specific place. Never the backend message or requestId:
 * internal_error, unreadable responses and network failures all give the one generic sentence.
 * Returns null while a redirect is under way.
 */
export function pageErrorText(err: unknown): string | null {
  if (!(err instanceof ApiError)) return APP_COPY.generic;
  switch (err.code) {
    case "unauthenticated":
    case "mfa_required":
      return null;
    case "not_found":
      return APP_COPY.notFound;
    case "too_many_attempts":
      return rateLimitText(err.retryAfterSeconds);
    case "already_clocked_in":
      return APP_COPY.alreadyClockedIn;
    case "not_clocked_in":
      return APP_COPY.notClockedIn;
    case "entry_too_short":
      return APP_COPY.tooShort;
    case "entry_overlap":
      return APP_COPY.entryOverlap;
    case "change_request_pending":
      return APP_COPY.inReview;
    case "change_request_not_pending":
      return APP_COPY.crNotPending;
    case "void_window_expired":
      return APP_COPY.voidWindowExpired;
    case "version_conflict":
      return APP_COPY.versionConflict;
    case "file_too_large":
      return APP_COPY.fileTooLarge;
    case "unsupported_file_type":
      return APP_COPY.unsupportedFileType;
    case "idempotency_key_required":
      return APP_COPY.idempotencyRequired;
    case "idempotency_key_reuse":
      return APP_COPY.idempotencyReuse;
    case "project_not_assigned":
      return APP_COPY.noAssignedProjects;
    case "project_archived":
      return APP_COPY.projectArchivedError;
    case "project_name_taken":
      return APP_COPY.projectNameTaken;
    case "cannot_delete_self":
      return APP_COPY.cannotDeleteSelf;
    case "user_deleted":
      return APP_COPY.userDeleted;
    case "code_not_deletable":
      return APP_COPY.codeNotDeletable;
    case "position_reimbursement_not_allowed":
      return APP_COPY.positionReimbursementNotAllowed;
    case "position_name_taken":
      return APP_COPY.positionNameTaken;
    case "position_archived":
      return APP_COPY.positionArchivedError;
    case "direct_edit_not_allowed":
      return APP_COPY.directEditNotAllowed;
    case "record_settled":
      return APP_COPY.recordSettled;
    case "settlement_empty":
      return APP_COPY.settlementEmpty;
    case "settlement_already_undone":
      return APP_COPY.settlementAlreadyUndone;
    case "entry_still_open":
      return WORK_SCHEDULE_COPY.errEntryStillOpen;
    case "split_not_needed":
      return WORK_SCHEDULE_COPY.errSplitNotNeeded;
    case "validation_failed":
      if (err.details && (err.details as { field?: unknown }).field === "receiptFileId") {
        return APP_COPY.chargingFuelPhotoRequired;
      }
      return APP_COPY.fieldInvalid;
    default:
      return APP_COPY.generic;
  }
}

/** details.field of a 422 validation_failed, if any. */
export function failedField(err: unknown): string | undefined {
  if (!(err instanceof ApiError) || err.code !== "validation_failed") return undefined;
  const f = err.details?.field;
  return typeof f === "string" ? f : undefined;
}

/** details.conflicting of a 409 entry_overlap; endedAt may be null (G2: in-progress entry). */
export function overlapOf(err: unknown): { id: string; startedAt: string; endedAt: string | null } | undefined {
  if (!(err instanceof ApiError) || err.code !== "entry_overlap") return undefined;
  const c = err.details?.conflicting as Record<string, unknown> | undefined;
  if (!c || typeof c.id !== "string" || typeof c.startedAt !== "string") return undefined;
  return { id: c.id, startedAt: c.startedAt, endedAt: typeof c.endedAt === "string" ? c.endedAt : null };
}

/** v1.5 + v1.12: copy for a 422 on startedAt / endedAt / at chosen from details.reason. */
export function timeErrorText(err: unknown): string {
  const reason = err instanceof ApiError && err.is("validation_failed") ? err.details?.reason : undefined;
  if (reason === "after_now") return APP_COPY.notInFuture;
  if (reason === "before_start") return APP_COPY.endBeforeStart;
  if (reason === "before_lookback") return APP_COPY.beforeLookback;
  if (reason === "too_long") return APP_COPY.entryTooLong;
  return APP_COPY.fieldInvalid;
}

/** v1.12: exact wireframe copy for custom clock time & manual entry 422 validation reasons. */
export function v112TimeErrorText(err: unknown): string {
  const reason = err instanceof ApiError && err.is("validation_failed") ? err.details?.reason : undefined;
  if (reason === "after_now") return APP_COPY.futureTime;
  if (reason === "before_start") return APP_COPY.endBeforeStartV112;
  if (reason === "before_lookback") return APP_COPY.beforeLookback;
  if (reason === "too_long") return APP_COPY.entryTooLong;
  return APP_COPY.fieldInvalid;
}

/**
 * A message computed when it is rendered. Error and notice signals store a LiveText instead of an already translated
 * string, so a message on screen follows a later language change.
 */
export type LiveText = () => string;
