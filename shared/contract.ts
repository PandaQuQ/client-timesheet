/**
 * TypeScript types for the backend contract v2.8 (docs/contract.md, sha256 prefix a0ccaa91d505).
 * Types only plus the error-code table; no runtime logic. When the contract changes (PR + PM approval),
 * update this file in the same PR. Field names are the camelCase JSON names used on the wire.
 * shared/contract.test.ts checks the version line and the key lists of the documented JSON shapes against
 * docs/contract.md, so drift fails CI.
 */

// ---------- primitives ----------
/** ULID, 26 chars. */
export type Id = string;
/** UTC ISO-8601, seconds fixed at 00: YYYY-MM-DDTHH:MM:SSZ. */
export type IsoMinute = string;
/** UTC ISO-8601 timestamp (YYYY-MM-DDTHH:MM:SSZ) for audit-style columns such as createdAt, decidedAt, expiresAt. */
export type IsoTimestamp = string;
/** UTC ISO-8601 with milliseconds (serverNow only). */
export type IsoMillis = string;
/** Plain local date in the ledger timezone: YYYY-MM-DD. */
export type DateString = string;
export type Role = "admin" | "employee";
export type UserStatus = "active" | "disabled" | "deleted";
export type SessionState = "mfa_pending" | "enroll_required" | "active";
export type MfaMethod = "totp" | "webauthn" | "recovery";

// ---------- errors (contract section 0, section 5, SPEC section 11) ----------
/** code -> HTTP status. The frontend branches on code only; the status is informational. */
export const ERROR_STATUS = {
  invalid_code: 400,
  turnstile_failed: 400,
  range_invalid: 400,
  idempotency_key_required: 400,
  unauthenticated: 401,
  invalid_credentials: 401,
  invalid_mfa_code: 401,
  csrf_invalid: 403,
  mfa_required: 403,
  self_approval_forbidden: 403,
  not_found: 404,
  last_admin: 409,
  mfa_last_method: 409,
  already_clocked_in: 409,
  not_clocked_in: 409,
  entry_too_short: 409,
  entry_overlap: 409,
  change_request_pending: 409,
  change_request_not_pending: 409,
  target_changed: 409,
  version_conflict: 409,
  /** v1.10: POST /api/time-entries/:id/self-void on a closed entry more than 15 minutes after endedAt. */
  void_window_expired: 409,
  code_not_active: 409,
  email_taken: 409,
  display_name_taken: 409,
  /** v1.13: clock-in or manual entry projectId missing assignment (or caller has no assigned active project). */
  project_not_assigned: 403,
  /** v1.13: clock-in or manual entry on an archived project. */
  project_archived: 409,
  /** v1.13: project name already used (including archived projects). */
  project_name_taken: 409,
  /** v1.15: DELETE /api/users/:id on the caller's own account. */
  cannot_delete_self: 409,
  /** v1.15: operation on a soft-deleted account (delete again, re-enable, edit, issue reset code). */
  user_deleted: 409,
  /** v1.15: DELETE /api/registration-codes/:id on an active or used code. */
  code_not_deletable: 409,
  /** v2.1: position name already used (case-insensitive, including archived). */
  position_name_taken: 409,
  /** v2.1: assigning an archived position to a user or registration code. */
  position_archived: 409,
  /** v2.1: charging/fuel reimbursement when member position has allowChargingFuel=false. */
  position_reimbursement_not_allowed: 403,
  /** v2.6: PATCH /api/time-entries/:id by employee on a non-today entry (or moving startedAt off today in ledgerTimezone). */
  direct_edit_not_allowed: 409,
  /** v2.7: mutating a time entry or reimbursement that is locked by an active settlement. */
  record_settled: 409,
  /** v2.7: confirming a settlement when zero eligible unsettled items are selected. */
  settlement_empty: 409,
  /** v2.7: undoing or exporting a settlement that has already been undone. */
  settlement_already_undone: 409,
  /** v2.8: POST /api/time-entries/:id/split-overtime on an open (unclocked-out) entry. */
  entry_still_open: 409,
  /** v2.8: POST /api/time-entries/:id/split-overtime when the entry does not cross any schedule boundary. */
  split_not_needed: 409,
  /** v2.8.2: POST /api/me/pay-rate-requests when a pending request already exists for (userId, projectId). */
  pay_rate_request_pending: 409,
  /** v2.8.2: POST /api/admin/pay-rate-requests/:id/decision when the request was already approved or rejected. */
  pay_rate_request_already_decided: 409,
  file_too_large: 413,
  unsupported_file_type: 415,
  weak_password: 422,
  validation_failed: 422,
  idempotency_key_reuse: 422,
  /** v2.9: accessing a password-locked share page without a valid unlock cookie. */
  share_password_required: 401,
  /** v2.9: wrong password submitted to POST /api/share/:token/unlock. */
  invalid_share_password: 401,
  /** v2.9: GET /api/share/:token/export.zip when allowExport is false. */
  share_export_disabled: 403,
  too_many_attempts: 429,
  /** v2.9: share-page unlock brute-force limit, export rate limit, or export concurrency cap exceeded. */
  rate_limited: 429,
  /** v1.3: unexpected server error; standard error body, no stack or internal details. */
  internal_error: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;
export const ERROR_CODES = Object.keys(ERROR_STATUS) as ErrorCode[];

export interface ClockErrorDetails {
  entryId: Id;
  startedAt: IsoMinute;
  serverNow: IsoMillis;
}

/** Typed `details` per error code. Codes not listed have no documented details. */
export interface TimeEntryRange {
  id: Id;
  startedAt: IsoMinute;
  /** v1.4 (one-off loosening approved by the PM): null when the conflicting entry is still open (it counts as [startedAt, +inf)). */
  endedAt: IsoMinute | null;
}

/** v1.5: why a startedAt / endedAt time check failed with 422 validation_failed. */
export type TimeValidationReason =
  | "before_start"
  | "after_now"
  /** v1.12: custom clock time or manual entry earlier than server now minus 30 days. */
  | "before_lookback"
  /** v1.12: manual entry longer than 24 hours (1440 minutes). */
  | "too_long";

export interface ErrorDetailsMap {
  /** v1.1: integer seconds >= 1, rounded up, longest remaining lock. Also sent as the Retry-After header. */
  too_many_attempts: { retryAfterSeconds: number };
  /**
   * v1.1: the conflicting entry; always the same user's, so nothing about others leaks.
   * v1.4: conflicting.endedAt is null when the conflicting entry is open. Overlap uses half-open intervals, so touching
   * ends (one ends exactly when the other starts) do not overlap.
   */
  entry_overlap: { conflicting: TimeEntryRange };
  mfa_required: { state: "mfa_pending" | "enroll_required" };
  already_clocked_in: ClockErrorDetails;
  entry_too_short: ClockErrorDetails;
  not_clocked_in: { serverNow?: IsoMillis };
  /**
   * field names the offending field when known. v1.4: startedAt / endedAt when later than the server's current minute
   * (admin create/patch and change-request diffs); 'file' when POST /api/files lacks the file part or has extra parts;
   * 'receiptFileId' when the file is not the reimbursement owner's; 'targetId' when the change-request target is void.
   * v1.5: time checks on startedAt / endedAt (admin create/patch and change-request proposedDiff, including the
   * re-check on approval) add reason: endedAt <= startedAt gives 'before_start' (field 'endedAt'); startedAt or endedAt
   * later than the server's current minute gives 'after_now'. If both apply, 'after_now' is reported. The clock-out
   * 409 entry_too_short is not a 422 and carries no reason. Other validation_failed responses have no reason.
   */
  validation_failed: { field?: string; reason?: TimeValidationReason };
}

/**
 * v1.1 display_name_taken (409) can come from register, PATCH /api/me, PATCH /api/users/:id and
 * POST /api/registration-codes (presetDisplayName).
 */
export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; requestId?: string; details?: Record<string, unknown> };
}

// ---------- shared objects ----------
export interface SessionUser {
  id: Id;
  email: string;
  displayName: string;
  role: Role;
  timezone: string;
}

/** v1.1/v1.2: the newest change request (any status) for an entry or reimbursement. updatedAt = decided_at, or created_at while pending. */
/** v2.4: supported image MIME types (magic-byte verified; SVG stays forbidden). */
export type ImageMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/heic"
  | "image/heif"
  | "image/avif"
  | "image/gif"
  | "image/bmp";
/** v2.4: supported upload MIME types for POST /api/files (images + PDF for non-photo receipts). */
export type UploadedFileMime = ImageMime | "application/pdf";
/** v2.4: max file size for POST /api/files (50 MiB). */
export const FILE_MAX_BYTES = 50 * 1024 * 1024;

/** v1.12/v2.4: a photo attached to a time entry. The image is read with GET /api/files/:id (owner or admin). */
export interface TimeEntryPhoto {
  id: Id;
  mime: ImageMime;
  sizeBytes: number;
}

/** v1.12: POST /api/time-entries/manual. Header Idempotency-Key required. Returns 201 {entry, serverNow}. */
export interface ManualTimeEntryRequest {
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  note?: string;
  photoIds?: Id[];
  /** v1.13: required once the backend implements v1.13; optional here so current code still typechecks. */
  projectId?: Id;
  /** v2.3: whether this entry is overtime. Default false. */
  isOvertime?: boolean;
}
export const TIME_ENTRY_MAX_PHOTOS = 3;
export const MANUAL_ENTRY_LOOKBACK_DAYS = 30;
export const MANUAL_ENTRY_MAX_MINUTES = 1440;

export interface LatestChangeRequest {
  id: Id;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  updatedAt: IsoMinute;
}

export interface TimeEntry {
  id: Id;
  userId: Id;
  startedAt: IsoMinute;
  endedAt: IsoMinute | null;
  durationMinutes: number | null;
  project: string | null;
  note: string | null;
  status: "open" | "closed" | "void";
  /** v1.12: 'manual' = a past segment entered by hand (POST /api/time-entries/manual). */
  source: "clock" | "admin" | "manual";
  version: number;
  /** v1.12: clock-in photos, in the order attached (at most 3). Always present once the backend implements v1.12. */
  photos?: TimeEntryPhoto[];
  /** v1.13: project of the entry; null for entries created before v1.13. */
  projectId?: Id | null;
  /** v1.13: current name of the project; null when projectId is null. */
  projectName?: string | null;
  /** v2.3: whether this entry is overtime (default false). Optional here during transition. */
  isOvertime?: boolean;
  /** v2.6: server-computed flag: true when caller can directly edit via PATCH /api/time-entries/:id without approval. */
  canDirectEdit?: boolean;
  /** v2.7: true when this entry belongs to an active settlement and is locked from edits. */
  settled?: boolean;
  /** v2.7: timestamp of the active settlement locking this entry; null when unsettled. */
  settledAt?: IsoMinute | null;
  /** v2.7: id of the active settlement locking this entry; null when unsettled. */
  settlementId?: Id | null;
  /** v1.1: present on every endpoint that returns an entry (lists, detail, clock in/out, clock/status open, admin create/patch). */
  latestChangeRequest: LatestChangeRequest | null;
  createdAt: IsoMinute;
  updatedAt: IsoMinute;
}

/** v1.5: reimbursement category. Labels: transport 交通, meals 餐饮, lodging 住宿, supplies 办公用品, other 其他. */
export type ReimbursementCategory = "transport" | "meals" | "lodging" | "supplies" | "other" | "charging" | "fuel";

/** v2.5: max number of receipt files attached to one reimbursement (images and/or PDFs across all categories). */
export const REIMBURSEMENT_MAX_RECEIPTS = 10;

/** v2.10: minimum trimmed Unicode character count for reimbursement reason/description on new submissions. */
export const REIMBURSEMENT_DESCRIPTION_MIN_LEN = 4;

/** v2.10: structured transport mode required when category === "transport". */
export type TransportMode =
  | "train"
  | "flight"
  | "taxi"
  | "bus"
  | "subway"
  | "ferry"
  | "car_rental"
  | "parking"
  | "toll"
  | "fuel"
  | "other";

/** v2.10: receipt slot kind. Transport requires >=1 "invoice" and >=1 "platform_screenshot"; legacy/other receipts use "general". */
export type ReceiptKind = "invoice" | "platform_screenshot" | "general";

/** v2.10: typed receipt attachment item sent on create/edit. */
export interface ReceiptAttachmentInput {
  fileId: Id;
  kind: ReceiptKind;
}

/** v1.5: metadata of the attached receipt file; mime and sizeBytes as in UploadedFile (POST /api/files). */
export type ReceiptMeta = Pick<UploadedFile, "mime" | "sizeBytes">;

/** v2.5/v2.10: a receipt attached to a reimbursement (image or PDF). Read via GET /api/files/:id (owner or admin). */
export interface ReimbursementReceipt extends UploadedFile {
  /** v2.10: receipt slot kind; defaults to "general" for legacy/unclassified receipts. */
  kind?: ReceiptKind;
}

export interface Reimbursement {
  id: Id;
  userId: Id;
  amountMinor: number;
  currency: string;
  expenseDate: DateString;
  description: string;
  /** Backward-compatible primary receipt id: equals receipts[0]?.id ?? null (v2.5). */
  receiptFileId: Id | null;
  /** v1.5: required on create; never null. Present on every endpoint that returns a reimbursement. */
  category: ReimbursementCategory;
  /** v2.10: structured transport mode; required on new transport submissions, null for non-transport or legacy rows. */
  transportMode?: TransportMode | null;
  /** v2.10: transport origin (trimmed 1..=120 chars); required on new transport submissions, null for non-transport or legacy rows. */
  transportFrom?: string | null;
  /** v2.10: transport destination (trimmed 1..=120 chars); required on new transport submissions, null for non-transport or legacy rows. */
  transportTo?: string | null;
  /** v1.5: backward-compatible primary receipt metadata; equals receipts[0] {mime, sizeBytes} or null (v2.5). */
  receipt: ReceiptMeta | null;
  /** v2.5: attached receipts in submitted order (0..=10; 1..=10 for charging/fuel). Always present once v2.5 backend lands. */
  receipts?: ReimbursementReceipt[];
  /** v1.4: 'void' is the result of an approved op:'void' change request. Lists hide void unless ?status=void. */
  status: "submitted" | "approved" | "rejected" | "void";
  decidedBy: Id | null;
  decidedAt: IsoMinute | null;
  decisionNote: string | null;
  version: number;
  /**
   * v1.2: newest change request (any status) for this reimbursement; same semantics as TimeEntry. Present on every
   * endpoint that returns a reimbursement. Independent of `status`, which is the admin's decision on the claim.
   */
  /** v2.7: true when this reimbursement belongs to an active settlement and is locked from edits. */
  settled?: boolean;
  /** v2.7: timestamp of the active settlement locking this reimbursement; null when unsettled. */
  settledAt?: IsoMinute | null;
  /** v2.7: id of the active settlement locking this reimbursement; null when unsettled. */
  settlementId?: Id | null;
  latestChangeRequest: LatestChangeRequest | null;
  createdAt: IsoMinute;
}

export interface Paged<T> {
  items: T[];
  /** null = last page. Opaque; never parse. */
  nextCursor: string | null;
}

export interface ListQuery {
  limit?: number;
  cursor?: string;
}

// ---------- 5.1 auth ----------
export interface PublicConfig {
  turnstileSiteKey: string;
  appName: string;
  /** Optional HTTPS URL for native mobile app download (v2.0); null falls back to PWA install. */
  appDownloadUrl?: string | null;
  /**
   * Optional HTTPS URL for the signed HarmonyOS NEXT HAP download (v2.1), from HARMONY_DOWNLOAD_URL.
   * Only https:// is accepted; otherwise null. The HarmonyOS NEXT install prompt reads only this field;
   * null falls back to the web "add to home screen" flow and never offers the APK.
   */
  harmonyDownloadUrl?: string | null;
  /**
   * Optional HTTPS URL for the Ubuntu Touch (Ubuntu Phone) .click package download (v2.1), from UBUNTU_DOWNLOAD_URL.
   * Only https:// is accepted; otherwise null. The Ubuntu Phone install prompt reads only this field;
   * null falls back to the web "add to home screen" flow and never offers the APK or HAP.
   */
  ubuntuDownloadUrl?: string | null;
}

export interface RegisterCheckRequest {
  code: string;
  turnstileToken: string;
}
/**
 * v1.1: the precheck accepts signup and password_reset codes. Preset fields exist only for signup and are
 * omitted (not null) for password_reset. Narrow on `kind`.
 */
export type RegisterCheckResponse =
  | { kind: "signup"; presetRole: Role; presetDisplayName?: string | null }
  | { kind: "password_reset" };

export interface RegisterRequest {
  code: string;
  email: string;
  displayName: string;
  password: string;
  timezone: string;
  turnstileToken: string;
}
export interface RegisterResponse {
  user: SessionUser;
  session: { state: SessionState };
  csrfToken: string;
}

export interface LoginRequest {
  email: string;
  password: string;
  turnstileToken: string;
}
export interface LoginResponse {
  state: SessionState;
  methods: MfaMethod[];
  csrfToken: string;
}

/**
 * v1.3: 200 from GET /api/auth/session. Callable in all three session states; used after a page reload to restore the
 * login progress and the CSRF token. Carries no user profile. No session, expired or revoked: 401 unauthenticated.
 */
export interface SessionResponse {
  state: SessionState;
  /** Available second-step methods (same as the login response) in mfa_pending; [] in enroll_required and active. */
  methods: MfaMethod[];
  csrfToken: string;
}

export interface MfaCodeRequest {
  code: string;
}
export interface MfaResponse {
  state: "active";
  csrfToken: string;
}

export interface TotpEnrollResponse {
  secret: string;
  otpauthUri: string;
}
/**
 * v1.2: 200 from POST /api/auth/totp/confirm. An enroll_required session becomes active on success.
 * v1.3: always carries csrfToken. When the session is upgraded from enroll_required to active the session token is
 * rotated (new cookie) and csrfToken is computed from the new token; otherwise it is the current one.
 */
export interface TotpConfirmResponse {
  confirmedAt: IsoTimestamp;
  /** 10 plaintext codes, shown once, only when TOTP is the user's first second-step method; otherwise null. */
  recoveryCodes: string[] | null;
  csrfToken: string;
}

/** v1.2: 200 from POST /api/auth/webauthn/register/verify. `id` is the credential row id (same as DELETE /api/auth/webauthn/credentials/:id). */
export interface WebauthnRegisterVerifyResponse {
  id: Id;
  createdAt: IsoTimestamp;
  /** Same rule as TotpConfirmResponse. */
  recoveryCodes: string[] | null;
  /** v1.3: always present; same rotation rule as TotpConfirmResponse. */
  csrfToken: string;
}

// ---------- 3.1 / 3.2 v1.3: TOTP removal, WebAuthn and recovery codes ----------
/** v1.3: JSON body of DELETE /api/auth/totp (Content-Type application/json, CSRF as usual). */
export interface DeleteTotpRequest {
  currentPassword: string;
}

/**
 * WebAuthn JSON from the browser or @simplewebauthn/server. The contract refers to the standard structures
 * (PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON,
 * AuthenticationResponseJSON) without restating their fields, so they are typed as JSON objects here.
 */
export type WebauthnJson = Record<string, unknown>;

/** v1.3: POST /api/auth/webauthn/register/options and POST /api/auth/webauthn/authenticate/options take {}. */
export type WebauthnOptionsRequest = Record<string, never>;
/** v1.3: register/options response: standard PublicKeyCredentialCreationOptions JSON, binary fields base64url. */
export type WebauthnRegisterOptionsResponse = WebauthnJson;
/**
 * v1.3: authenticate/options response: standard PublicKeyCredentialRequestOptions JSON. Needs mfa_pending for login;
 * an active session may also call it to get a challenge for recovery-codes/regenerate.
 */
export type WebauthnAuthenticateOptionsResponse = WebauthnJson;

/** v1.3: POST /api/auth/webauthn/register/verify request. */
export interface WebauthnRegisterVerifyRequest {
  /** RegistrationResponseJSON from the browser. */
  response: WebauthnJson;
  /** Optional name for this passkey, at most 60 characters; may be null. */
  name?: string | null;
}
/** v1.3: POST /api/auth/webauthn/authenticate/verify request (needs mfa_pending). Response is MfaResponse. */
export interface WebauthnAuthenticateVerifyRequest {
  /** AuthenticationResponseJSON from the browser. */
  response: WebauthnJson;
}

/** v1.3: item of GET /api/auth/webauthn/credentials. Non-revoked credentials only, ordered created_at DESC, id DESC. */
export interface WebauthnCredentialItem {
  /** Credential row id. */
  id: Id;
  name: string | null;
  /** Empty array when there are none. */
  transports: string[];
  createdAt: IsoTimestamp;
  lastUsedAt: IsoTimestamp | null;
}
/** v1.3: GET /api/auth/webauthn/credentials. Not paginated, so nextCursor is always null. */
export interface WebauthnCredentialsResponse {
  items: WebauthnCredentialItem[];
  nextCursor: null;
}

/**
 * v1.3: POST /api/auth/recovery-codes/regenerate request (active session). Exactly one of totpCode / webauthnResponse,
 * otherwise 422 validation_failed. With a passkey, call authenticate/options with the active session first.
 */
export type RecoveryCodesRegenerateRequest =
  | { currentPassword: string; totpCode: string; webauthnResponse?: never }
  | { currentPassword: string; webauthnResponse: WebauthnJson; totpCode?: never };
/** v1.3: 10 plaintext codes, shown once; all old recovery codes are invalidated. */
export interface RecoveryCodesRegenerateResponse {
  recoveryCodes: string[];
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
/** POST /api/auth/password/reset: redeems a password_reset code. Responds 204. */
export interface PasswordResetRequest {
  code: string;
  newPassword: string;
  turnstileToken: string;
}

export interface MeResponse {
  user: SessionUser;
  csrfToken: string;
  mfa: { required: boolean; enrolled: boolean; methods: MfaMethod[] };
  onboarding: { mfaDone: boolean; hasClockedIn: boolean };
  ledgerTimezone: string;
  /** v1.11: always present once the backend implements v1.11; optional here so current server code still typechecks. */
  preferences?: UserPreferences;
}

// ---------- v1.11 user preferences (session timeout + locale) ----------
/** v1.11: users.locale. 'auto' follows the browser language (resolved in v1.12). */
export const USER_LOCALES = ["auto", "zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const;
/** v2.1: all 5 contract locales including RTL Urdu (ur). */
export const CONTRACT_LOCALES = ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const;
export type ContractLocale = (typeof CONTRACT_LOCALES)[number];
export type UserLocale = (typeof USER_LOCALES)[number];
export const DEFAULT_USER_LOCALE: UserLocale = "auto";
/** v1.12: the languages the UI is rendered in, after resolving 'auto'. */
export const RESOLVED_LOCALES = ["zh-CN", "zh-HK", "en-GB", "hi"] as const;
export type ResolvedLocale = (typeof RESOLVED_LOCALES)[number];
export const FALLBACK_LOCALE: ResolvedLocale = "zh-CN";

/** v1.11: sessionTimeoutHours is a whole number of hours in [MIN, MAX], or null for the role default. */
export const SESSION_TIMEOUT_MIN_HOURS = 1;
export const SESSION_TIMEOUT_MAX_HOURS = 720;
/** v1.11: quick choices in the UI: 4 h, 12 h, 24 h, 7 d, 30 d. Custom values within the range are allowed too. */
export const SESSION_TIMEOUT_PRESET_HOURS = [4, 12, 24, 168, 720] as const;
/** v1.11: when set to h hours, absolute lifetime = min(720, max(h, 168)) hours. */
export const SESSION_ABSOLUTE_MIN_HOURS = 168;

/** v1.11: GET /api/me preferences and PATCH /api/me/preferences response preferences. Stored values; null = role default. */
export interface UserPreferences {
  sessionTimeoutHours: number | null;
  locale: UserLocale;
}
/** v1.11: PATCH /api/me/preferences. At least one field is required. */
export interface PatchMePreferencesRequest {
  sessionTimeoutHours?: number | null;
  locale?: UserLocale;
}
export interface PatchMePreferencesResponse {
  preferences: UserPreferences;
}
export interface PatchMeRequest {
  displayName?: string;
  timezone?: string;
}

// ---------- 5.2 members and registration codes ----------
export interface UserSummary {
  id: Id;
  email: string;
  displayName: string;
  role: Role;
  status: UserStatus;
  mfaEnrolled: boolean;
  createdAt: IsoMinute;
  /** v1.7 (B5): true when the member currently has an open clock-in (status 'open'). */
  hasOpenEntry: boolean;
  /** v1.15: deletion time when status is 'deleted', otherwise null. Optional until the v1.15 backend lands. */
  deletedAt?: IsoTimestamp | null;
}
export interface PatchUserRequest {
  role?: Role;
  status?: UserStatus;
  displayName?: string;
}
export interface CreateRegistrationCodeRequest {
  presetRole?: Role;
  presetDisplayName?: string;
  /** Default 72, max 720. */
  expiresInHours?: number;
  note?: string;
}
/** `code` is plaintext and appears only in this response. */
export interface CreateRegistrationCodeResponse {
  id: Id;
  code: string;
  expiresAt: IsoMinute;
}
/** v1.3: expiresInHours defaults to 24, max 72. Issuing a new code revokes the user's older active reset codes. */
export interface PasswordResetCodeRequest {
  expiresInHours?: number;
}
export interface PasswordResetCodeResponse {
  code: string;
  expiresAt: IsoMinute;
}
export type RegistrationCodeStatus = "active" | "used" | "revoked" | "expired";
/** v1.2: list item of GET /api/registration-codes ({items, nextCursor}). Never carries the plaintext code or the hash. */
export interface RegistrationCodeItem {
  id: Id;
  kind: "signup" | "password_reset";
  status: RegistrationCodeStatus;
  /** Only password_reset codes have a target user. */
  targetUserId: Id | null;
  presetRole: Role | null;
  presetDisplayName: string | null;
  note: string | null;
  expiresAt: IsoTimestamp;
  /** null for codes created by the bootstrap CLI. */
  createdBy: Id | null;
  createdAt: IsoTimestamp;
  usedAt: IsoTimestamp | null;
  usedBy: Id | null;
  revokedAt: IsoTimestamp | null;
  revokedBy: Id | null;
  /** v1.15: current status of the reset code's target user; null for signup codes. Optional until the v1.15 backend lands. */
  targetUserStatus?: UserStatus | null;
  /** v1.15: current display name of the reset code's target user; null for signup codes. */
  targetUserDisplayName?: string | null;
  /** v1.15: current status of the user who redeemed the code; null when unused. */
  usedByStatus?: UserStatus | null;
  /** v1.15: current display name of the user who redeemed the code; null when unused. */
  usedByDisplayName?: string | null;
}

// ---------- 5.3 clock ----------
export interface ClockInRequest {
  project?: string;
  note?: string;
  /** v1.12: optional custom clock-in time (UTC ISO-8601, truncated to the minute). Omitted = server now. */
  at?: IsoMinute;
  /** v1.12: optional photos uploaded with POST /api/files; at most 3 per entry. */
  photoIds?: Id[];
  /** v1.13: required once the backend implements v1.13; optional here so current code still typechecks. */
  projectId?: Id;
  /** v2.3: whether this entry is overtime. Default false. */
  isOvertime?: boolean;
}
export interface ClockOutRequest {
  /** Written only when the entry's note is empty. */
  note?: string;
  /** v1.12: optional custom clock-out time (UTC ISO-8601, truncated to the minute). Omitted = server now. */
  at?: IsoMinute;
  /** v1.12: optional photos appended to the open entry; at most 3 per entry in total. */
  photoIds?: Id[];
}
/** 201 for clock/in, 200 for clock/out. */
export interface ClockResponse {
  entry: TimeEntry;
  serverNow: IsoMillis;
}
export interface ClockStatusResponse {
  open: TimeEntry | null;
  serverNow: IsoMillis;
}
export interface TimeEntryQuery extends ListQuery {
  /** admin only */
  userId?: Id;
  from?: DateString;
  to?: DateString;
  /** v1.4: lists exclude void entries by default; pass 'void' to list them. */
  status?: TimeEntry["status"];
}

/** v1.4: GET /api/reimbursements query. Lists exclude void reimbursements by default; pass status 'void' to list them. */
export interface ReimbursementQuery extends ListQuery {
  /** admin only */
  userId?: Id;
  status?: Reimbursement["status"];
}

// ---------- 5.4 reimbursements ----------
export interface CreateReimbursementRequest {
  amountMinor: number;
  currency: string;
  expenseDate: DateString;
  /** v2.10: concrete finance reason; trimmed 4..=500 Unicode chars on new submissions. */
  description: string;
  /** Legacy single-receipt field; superseded by receiptItems / receiptFileIds. */
  receiptFileId?: Id;
  /** v2.5: up to 10 uploaded file ids (all default to kind "general"); superseded by receiptItems when both are sent. */
  receiptFileIds?: Id[];
  /** v2.10: up to 10 typed receipts; required for category === "transport" (>=1 "invoice" and >=1 "platform_screenshot"). */
  receiptItems?: ReceiptAttachmentInput[];
  /** v1.5: required; missing or not in the enum gives 422 validation_failed {field:'category'}. */
  category: ReimbursementCategory;
  /** v2.10: required when category === "transport"; ignored/null for non-transport categories. */
  transportMode?: TransportMode | null;
  /** v2.10: transport origin (trimmed 1..=120 chars); required when category === "transport". */
  transportFrom?: string | null;
  /** v2.10: transport destination (trimmed 1..=120 chars); required when category === "transport". */
  transportTo?: string | null;
}
export interface CreateReimbursementResponse {
  reimbursement: Reimbursement;
}
/** 201 from POST /api/files. */
export interface UploadedFile {
  id: Id;
  mime: UploadedFileMime;
  sizeBytes: number;
}
/**
 * v1.4: POST /api/files is multipart/form-data with exactly one file part named "file" and no other parts (missing or
 * extra parts: 422 validation_failed {field:'file'}). It is the only exception to the CSRF rule that bodies must be
 * application/json; X-CSRF-Token and Origin are still required. Max 50 MiB (52,428,800 bytes; v2.4), else 413 file_too_large.
 * The type is detected from the file content, not the client Content-Type or filename, else 415 unsupported_file_type.
 */
export type UploadReceiptFieldName = "file";

// ---------- 5.5 change requests & v2.6 direct edit / revision attachments ----------
/** v2.6: max number of proof attachments (images or PDF) per direct edit or change request. */
export const CHANGE_ATTACHMENT_MAX_FILES = 10;

/** v2.6: attachment metadata returned on change requests and entry revisions. Read via GET /api/files/:id. */
export interface ChangeAttachment extends UploadedFile {
  filename?: string;
}

export type RevisionKind = "direct_edit" | "admin_edit" | "change_request";

/** v2.6: immutable modification history row returned by GET /api/time-entries/:id/revisions and /api/reimbursements/:id/revisions. */
export interface EntryRevision {
  id: Id;
  targetKind: "time_entry" | "reimbursement";
  targetId: Id;
  kind: RevisionKind;
  actorUserId: Id;
  actorDisplayName: string;
  reason: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  attachments: ChangeAttachment[];
  /** Non-null only when kind === "change_request". */
  changeRequestId: Id | null;
  createdAt: IsoTimestamp;
}

export interface EntryRevisionsResponse {
  items: EntryRevision[];
}

export type ChangeRequestStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type TimeEntryDiff = Partial<Pick<TimeEntry, "startedAt" | "endedAt" | "project" | "note" | "isOvertime">> & {
  /** v2.6: optional target project id (must be active & assigned to caller for employees). */
  projectId?: Id | null;
  /** v2.6: optional full-set replacement of segment clock-in photos (0..=3 image files). */
  photoFileIds?: Id[];
};
export type ReimbursementDiff = Partial<
  Pick<
    Reimbursement,
    | "amountMinor"
    | "currency"
    | "expenseDate"
    | "description"
    | "receiptFileId"
    /** v1.5: allowed in reimbursement proposedDiff and admin PATCH; must be in the enum and not null. */
    | "category"
    /** v2.10: transport structured fields; required when effective category becomes "transport". */
    | "transportMode"
    | "transportFrom"
    | "transportTo"
  >
> & {
  /** v2.5: replaces all attached receipts (0..=10; 1..=10 for charging/fuel). Supersedes receiptFileId when both are sent. */
  receiptFileIds?: Id[];
  /** v2.10: replaces all attached receipts with explicit kinds; supersedes receiptFileIds and receiptFileId. */
  receiptItems?: ReceiptAttachmentInput[];
};

/** v2.6: PATCH /api/time-entries/:id — employee same-day direct edit (no approval) or admin direct edit. */
export interface PatchTimeEntryRequest extends TimeEntryDiff {
  /** Optional for employee same-day direct edit (trimmed, max 500 chars). */
  reason?: string;
  expectedVersion?: number;
  /** v2.6: proof attachments for this modification record (0..=10, images or PDF, max 50 MiB each). */
  attachmentFileIds?: Id[];
}

export interface PatchTimeEntryResponse {
  entry: TimeEntry;
  /** v2.6: structured revision row written atomically with this direct edit. */
  revision?: EntryRevision;
}

export interface CreateChangeRequestRequest {
  targetKind: "time_entry" | "reimbursement";
  targetId: Id;
  op: "update" | "void";
  /** {} for void. */
  proposedDiff: TimeEntryDiff | ReimbursementDiff;
  reason: string;
  /** v2.6: proof attachments for this change request (0..=10, images or PDF, max 50 MiB each). */
  attachmentFileIds?: Id[];
}
/** v1.2: returned by every change-request endpoint (create, list items, detail, withdraw, approve, reject). */
export interface ChangeRequest {
  id: Id;
  requesterId: Id;
  targetKind: "time_entry" | "reimbursement";
  targetId: Id;
  op: "update" | "void";
  /** JSON object (not a string); {} for void. */
  proposedDiff: Record<string, unknown>;
  baseVersion: number;
  reason: string;
  status: ChangeRequestStatus;
  /** Set when approved or rejected. */
  reviewerId: Id | null;
  /** Set when rejected (and optionally on approve). */
  reviewNote: string | null;
  /** JSON objects, non-null only when approved. */
  appliedBefore: Record<string, unknown> | null;
  appliedAfter: Record<string, unknown> | null;
  createdAt: IsoTimestamp;
  decidedAt: IsoTimestamp | null;
  /** v2.6: attached proof files (always an array once v2.6 backend lands; optional during transition). */
  attachments?: ChangeAttachment[];
}
export interface ReviewRequest {
  /** Required for reject. */
  note?: string;
}
/**
 * v1.5: every successful single-change-request response is wrapped: 201 from create, 200 from detail
 * (GET /api/change-requests/:id), withdraw, approve and reject. The list stays Paged<ChangeRequest> with plain items.
 */
export interface ChangeRequestResponse {
  changeRequest: ChangeRequest;
}

// ---------- 5.6 admin ----------
export interface AdminCreateTimeEntryRequest {
  userId: Id;
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  project?: string;
  note?: string;
  reason: string;
  /** v1.13: any project; not limited by assignment. */
  projectId?: Id | null;
  /** v2.3: whether this entry is overtime. Default false. */
  isOvertime?: boolean;
}
export interface AdminPatchTimeEntryRequest extends TimeEntryDiff {
  reason: string;
  expectedVersion?: number;
  /** v1.13: any project, or null to clear. */
  projectId?: Id | null;
  /** v2.6: proof attachments recorded on this admin edit revision (0..=10, images or PDF). */
  attachmentFileIds?: Id[];
}
export interface AdminPatchReimbursementRequest extends ReimbursementDiff {
  reason: string;
  expectedVersion?: number;
  /** v2.6: proof attachments recorded on this admin edit revision (0..=10, images or PDF). */
  attachmentFileIds?: Id[];
}
/** v1.6 (M3): GET and PATCH /api/admin/settings. ledgerTimezone is the canonical name stored by the server. */
export interface AdminSettings {
  ledgerTimezone: string;
}

/** v1.6 (M3): GET /api/admin/settings/timezones. The server's Intl.supportedValuesOf('timeZone') list, in that order. */
export interface AdminTimezonesResponse {
  timezones: string[];
}

// ---------- 6 share pages and totals ----------
export interface CreateSharePageRequest {
  title: string;
  userIds: Id[];
  from: DateString;
  to: DateString;
  /** Default now+30d; null = never expires. */
  expiresAt?: IsoMinute | null;
  /** v1.12: show clock-in photos on the share page. Default false. */
  showPhotos?: boolean;
  /** v1.13: project filter; omitted or [] = all projects (including entries without a project). */
  projectIds?: Id[];
  /** Optional access password (4-128 chars); omitted or null = no password. */
  password?: string | null;
  /** Allow viewers to export in-scope Excel & receipt ZIP. Default true. */
  allowExport?: boolean;
}
/** `token` and `url` appear only in this response. */
export interface CreateSharePageResponse {
  id: Id;
  token: string;
  url: string;
  expiresAt: IsoMinute | null;
  hasPassword?: boolean;
  allowExport?: boolean;
}
export type SharePageStatus = "active" | "expired" | "revoked";
/** v1.2: list item of GET /api/share-pages ({items, nextCursor}); PATCH returns the same shape. Never carries the token or url. */
export interface SharePageItem {
  id: Id;
  /** v1.12: full link <APP_ORIGIN>/s/<token>; null for pages created before v1.12 (token not kept). */
  shareUrl?: string | null;
  /** v1.12 */
  showPhotos?: boolean;
  /** Whether an access password is set (never returns plaintext or hash). */
  hasPassword?: boolean;
  /** Whether in-scope ZIP/Excel export is enabled (default true). */
  allowExport?: boolean;
  /** v1.13: selected projects, by sort_order; [] = no project filter. */
  projectIds?: Id[];
  /** v1.13 */
  projects?: { id: Id; name: string }[];
  title: string;
  /** Derived from expiresAt / revokedAt. */
  status: SharePageStatus;
  /** Ordered by sort_order. */
  userIds: Id[];
  from: DateString;
  to: DateString;
  expiresAt: IsoTimestamp | null;
  revokedAt: IsoTimestamp | null;
  revokedBy: Id | null;
  createdBy: Id;
  createdAt: IsoTimestamp;
  lastAccessedAt: IsoTimestamp | null;
  accessCount: number;
}
export interface PatchSharePageRequest {
  title?: string;
  expiresAt?: IsoMinute | null;
  /** v1.12 */
  showPhotos?: boolean;
  /** v1.13: replaces the project filter; [] clears it. */
  projectIds?: Id[];
  /** Set/change password (4-128 chars), or null/"" to clear. Omit to leave unchanged. */
  password?: string | null;
  /** Toggle in-scope ZIP/Excel export. */
  allowExport?: boolean;
}

export interface ShareSlice {
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  minutes: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
  /** v1.12: photos of the entry this slice belongs to; present only when page.showPhotos is true. */
  photos?: { id: Id; mime: ImageMime }[];
  /** v1.13: project name of the entry; null when it has no project. No project id is exposed. */
  projectName?: string | null;
  /** v2.3: whether the entry is overtime (default false). */
  isOvertime?: boolean;
}
export interface ShareDay {
  date: DateString;
  minutes: number;
  slices: ShareSlice[];
}
export interface ShareUser {
  /** Page-local key such as "u1"; never a real user id. */
  key: string;
  displayName: string;
  totalMinutes: number;
  /** Only days that have minutes. */
  days: ShareDay[];
}
export interface ShareTotals {
  perUser: { key: string; totalMinutes: number }[];
  /** Every day in the range, zero days included. */
  days: { date: DateString; byUser: Record<string, number>; totalMinutes: number }[];
  grandTotalMinutes: number;
}
/** GET /api/share/:token. Minutes only: no money, email, ids, notes, projects or reimbursements. */
export interface ShareResponse {
  page: {
    title: string;
    from: DateString;
    to: DateString;
    timezone: string;
    generatedAt: IsoMinute;
    /** v1.12 */
    showPhotos?: boolean;
    /** v1.13: selected project names for the header; [] = no project filter. */
    projects?: { name: string }[];
    /** Whether this share page is password-protected. */
    hasPassword?: boolean;
    /** Whether in-scope ZIP/Excel export is enabled (default true). */
    allowExport?: boolean;
  };
  users: ShareUser[];
  totals: ShareTotals;
}
/**
 * v1.2: GET /api/admin/totals and GET /api/me/totals return this object directly (no wrapper, no page/users).
 * Same calculation as the share page's `totals`, but with real user ids instead of page-local keys. No money.
 * /api/me/totals has exactly one perUser entry (the caller).
 */
export interface UserTotals {
  perUser: { userId: Id; totalMinutes: number }[];
  /** Every day in the range, zero days included. byUser keys are real user ids. */
  days: { date: DateString; byUser: Record<Id, number>; totalMinutes: number }[];
  grandTotalMinutes: number;
}

// ---------- 1.10 audit ----------
/** v1.2: GET /api/admin/audit-log item. Admin only; never contains secrets (contract 1.10). */
export interface AuditRow {
  id: Id;
  at: IsoTimestamp;
  actorUserId: Id | null;
  actorKind: "user" | "cli" | "system" | "anonymous";
  action: string;
  targetKind: string | null;
  targetId: Id | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  meta: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
}

/**
 * v1.5 item 12: every `action` value that GET /api/admin/audit-log can return, as written by server/ on main 7d51df8.
 * The list only grows (add-only). AuditRow.action stays `string`, so clients must handle unknown actions by falling
 * back to showing before/after only.
 */
export const AUDIT_ACTIONS = [
  // time entries
  "time_entry.clock_in",
  "time_entry.clock_out",
  "time_entry.admin_created",
  "time_entry.admin_edited",
  "time_entry.voided",
  // v1.10: self-void of one's own entry (open, or closed within 15 minutes of endedAt)
  "time_entry.self_voided",
  // reimbursements
  "reimbursement.submitted",
  "reimbursement.admin_edited",
  "reimbursement.approved",
  "reimbursement.rejected",
  // change requests (targetKind is the target record)
  "change_request.created",
  "change_request.withdrawn",
  "change_request.approved",
  "change_request.rejected",
  // login and sessions
  "auth.login.success",
  "auth.login.failure",
  "auth.lockout",
  "auth.logout",
  "auth.logout_all",
  "auth.password_changed",
  "auth.mfa.success",
  "auth.mfa.failure",
  // second factor
  "mfa.totp.enrolled",
  "mfa.totp.removed",
  "mfa.passkey.added",
  "mfa.passkey.removed",
  "mfa.recovery.regenerated",
  "mfa.recovery.used",
  "mfa.reset_by_admin",
  // registration and reset codes
  "regcode.created",
  "regcode.redeemed",
  "regcode.failed",
  "regcode.revoked",
  // users
  "user.created",
  "user.display_name_changed",
  "user.profile_updated",
  "user.role_changed",
  "user.password_reset",
  "user.sessions_revoked",
  "user.disabled",
  "user.enabled",
  // settings (v1.6, M3): before/after are {ledgerTimezone}
  "settings.ledger_timezone_changed",
  // share pages (v1.9, M4): targetKind share_page, targetId = share page id
  "share.created",
  "share.updated",
  "share.revoked",
  // user preferences (v1.11): targetKind user, targetId = caller id; before/after {sessionTimeoutHours} / {locale}
  "user.session_timeout_changed",
  "user.locale_changed",
  // time entries (v1.12): manual entry of a past segment; targetKind time_entry
  "time_entry.manual_created",
  // projects (v1.13): targetKind project, targetId = project id
  "project.created",
  "project.updated",
  "project.archived",
  "project.restored",
  "project.members_updated",
  // v1.15: soft delete of an account; targetKind user
  "user.deleted",
  // v1.15: deletion of an expired or revoked registration / reset code; targetKind registration_code
  "regcode.deleted",
  // v2.1: custom member positions; targetKind position
  "position.created",
  "position.updated",
  "position.archived",
  "position.restored",
  // v2.2: deletion of a share page; targetKind share_page, targetId = share page id
  "share.deleted",
  // v2.6: employee same-day direct edit of own time entry; targetKind time_entry
  "time_entry.self_edited",
  // v2.7: multi-user settlements; targetKind settlement
  "settlement.confirmed",
  "settlement.undone",
  // v2.8: personal work schedules & one-click overtime split
  "work_schedule.updated",
  "time_entry.overtime_split",
  "pay_rate.updated",
  "pay_rate.requested",
  "pay_rate.approved",
  "pay_rate.rejected",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// ---------- v1.13 projects ----------
export type ProjectStatus = "active" | "archived";
export const PROJECT_NAME_MAX = 80;
export const PROJECT_DESCRIPTION_MAX = 300;

/** v1.13: admin project JSON (GET/POST/PATCH /api/admin/projects, PUT .../members). */
export interface Project {
  id: Id;
  name: string;
  description: string | null;
  status: ProjectStatus;
  /** Ordered by member display name. */
  memberIds: Id[];
  createdBy: Id;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}
export interface AdminProjectsResponse {
  projects: Project[];
}
export interface ProjectResponse {
  project: Project;
}
export interface CreateProjectRequest {
  name: string;
  description?: string | null;
  memberIds?: Id[];
}
export interface PatchProjectRequest {
  name?: string;
  description?: string | null;
  status?: ProjectStatus;
}
/** v1.13: PUT /api/admin/projects/:id/members; full-set replacement. */
export interface PutProjectMembersRequest {
  userIds: Id[];
}
/** v1.13: GET /api/projects. status is present only with ?includeArchived=1. */
export interface MyProjectsResponse {
  projects: { id: Id; name: string; status?: ProjectStatus }[];
  defaultProjectId: Id | null;
}

// ---------- v2.1 custom member positions + charging/fuel reimbursement ----------
export type PositionI18n = Partial<Record<ContractLocale, string>>;

export interface PositionBrief {
  id: string;
  code: string | null;
  name: string;
  nameI18n?: PositionI18n;
  allowChargingFuel: boolean;
  archivedAt: IsoMinute | null;
}

export interface Position extends PositionBrief {
  createdAt: IsoMinute;
  updatedAt: IsoMinute;
}

export interface CreatePositionRequest {
  name: string;
  nameI18n?: PositionI18n;
  allowChargingFuel?: boolean;
}

export interface PatchPositionRequest {
  name?: string;
  nameI18n?: PositionI18n;
  allowChargingFuel?: boolean;
  archived?: boolean;
}

// ---------- v2.7 multi-user settlements & streaming ZIP export ----------
export const SETTLEMENT_MAX_RANGE_DAYS = 366;
export const SETTLEMENT_NOTE_MAX = 500;

/** Currency code (ISO 4217 uppercase) -> integer minor units. Never summed across currencies. */
export type CurrencyMinorTotals = Record<string, number>;

export interface SettlementProjectChoice {
  /** null = legacy entries without a projectId. */
  projectId: Id | null;
  includeRegular: boolean;
  includeOvertime: boolean;
}

export interface SettlementUserChoice {
  userId: Id;
  /** Per-project toggles for this user's closed time entries. Omitted projects default to true/true. */
  projects?: SettlementProjectChoice[];
  /** Whether to include this user's approved unsettled reimbursements (default true). */
  includeReimbursements?: boolean;
}

export interface SettlementPreviewRequest {
  from: DateString;
  to: DateString;
  /** Optional member filter; omitted/empty means all members with eligible items in [from, to]. */
  userIds?: Id[];
  /** Optional project filter for time entries; omitted/empty means all projects (including unassigned). */
  projectIds?: Id[];
  /** When projectIds is non-empty, whether to also include legacy entries with projectId === null (default false). */
  includeUnassignedProject?: boolean;
  /** Optional per-user granular selection toggles. */
  choices?: SettlementUserChoice[];
}

export interface ConfirmSettlementRequest extends SettlementPreviewRequest {
  /** Optional settlement memo (trimmed, <= 500 chars). */
  note?: string | null;
}

export interface UndoSettlementRequest {
  /** Optional undo reason (trimmed, <= 500 chars). */
  reason?: string | null;
}

export interface SettlementExportRequest extends SettlementPreviewRequest {
  /** Optional locale for workbook labels; defaults to caller's active locale. */
  locale?: ContractLocale;
}

export interface SettlementListQuery extends ListQuery {
  userId?: Id;
  from?: DateString;
  to?: DateString;
  /** Default true (include undone settlements); pass false / 0 to hide undone rows. */
  includeUndone?: boolean;
}

export interface SettlementProjectRow {
  userId: Id;
  userDisplayName: string;
  projectId: Id | null;
  projectName: string | null;
  includeRegular: boolean;
  includeOvertime: boolean;
  regularSelectable: boolean;
  overtimeSelectable: boolean;
  entryCount: number;
  workedDays: number;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  withheldRegularMinutes: number;
  withheldOvertimeMinutes: number;
  settledRegularMinutes: number;
  settledOvertimeMinutes: number;
}

export interface SettlementUserRow {
  userId: Id;
  userDisplayName: string;
  positionName: string | null;
  workedDays: number;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  withheldMinutes: number;
  settledMinutes: number;
  includeReimbursements: boolean;
  reimbursementSelectable: boolean;
  reimbursementCount: number;
  reimbursementByCurrency: CurrencyMinorTotals;
  withheldReimbursementByCurrency: CurrencyMinorTotals;
  settledReimbursementByCurrency: CurrencyMinorTotals;
  /** v2.8.2: regular wage totals by ISO currency (minor units), computed from user×project pay rates. */
  regularPayByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: overtime wage totals by ISO currency (minor units), computed from overtimeHourlyRateMinor. */
  overtimePayByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: submitted/pending reimbursements in range for this member (display-only, excluded from total). */
  pendingReimbursementCount?: number;
  /** v2.8.2: submitted/pending reimbursement totals by currency (display-only, excluded from totalPayableByCurrency). */
  pendingReimbursementByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: regularPay + overtimePay + approved reimbursementByCurrency per currency (never summed across currencies). */
  totalPayableByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: true when at least one selected regular or overtime entry lacks a configured pay rate. */
  hasMissingRate?: boolean;
}

export interface SettlementSummaryTotals {
  calendarDays: number;
  memberCount: number;
  selectedTimeEntryCount: number;
  selectedReimbursementCount: number;
  regularMinutes: number;
  overtimeMinutes: number;
  totalMinutes: number;
  withheldRegularMinutes: number;
  withheldOvertimeMinutes: number;
  reimbursementByCurrency: CurrencyMinorTotals;
  withheldReimbursementByCurrency: CurrencyMinorTotals;
  /** v2.8.2: regular wage totals by ISO currency (minor units). */
  regularPayByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: overtime wage totals by ISO currency (minor units). */
  overtimePayByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: submitted/pending reimbursement totals by currency (display-only, excluded from totalPayableByCurrency). */
  pendingReimbursementByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: regularPay + overtimePay + approved reimbursementByCurrency per currency. */
  totalPayableByCurrency?: CurrencyMinorTotals;
  /** v2.8.2: true when any member row has hasMissingRate === true. */
  hasMissingRate?: boolean;
}

export interface SettlementPreviewResponse {
  from: DateString;
  to: DateString;
  ledgerTimezone: string;
  totals: SettlementSummaryTotals;
  /** Open (unclocked-out) time entries in range; excluded from settlement, shown as UI warning. */
  openEntryCount: number;
  /** Submitted (not yet approved) reimbursements in range; excluded from settlement, shown as UI warning. */
  pendingReimbursementCount: number;
  /** Selected items that currently have a pending change request (blocks confirm with 409 change_request_pending). */
  pendingChangeRequestCount: number;
  byUser: SettlementUserRow[];
  byProject: SettlementProjectRow[];
}

export interface SettlementRecord {
  id: Id;
  from: DateString;
  to: DateString;
  note: string | null;
  createdBy: Id;
  createdByDisplayName: string;
  createdAt: IsoMinute;
  undoneAt: IsoMinute | null;
  undoneBy: Id | null;
  undoneByDisplayName: string | null;
  undoReason: string | null;
  /** v2.7.1: true when the current caller is permitted to undo this settlement (admin: active; member: active, self-created, single-user). */
  canUndo?: boolean;
  totals: SettlementSummaryTotals;
  byUser: SettlementUserRow[];
  byProject: SettlementProjectRow[];
}

export interface SettlementResponse {
  settlement: SettlementRecord;
}

export interface SettlementDetailTimeEntry {
  id: Id;
  userId: Id;
  userDisplayName: string;
  projectId: Id | null;
  projectName: string | null;
  date: DateString;
  startedAt: IsoMinute | null;
  endedAt: IsoMinute | null;
  durationMinutes: number;
  isOvertime: boolean;
  note: string | null;
}

export interface SettlementDetailReceiptFile {
  id: Id;
  mime: string;
  sizeBytes: number;
}

export interface SettlementDetailReimbursement {
  id: Id;
  userId: Id;
  userDisplayName: string;
  expenseDate: DateString;
  category: string;
  currency: string;
  amountMinor: number;
  description: string;
  receiptFileId: Id | null;
  receiptCount: number;
  receipts: SettlementDetailReceiptFile[];
}

export interface SettlementDetailResponse {
  settlement: SettlementRecord;
  timeEntryIds: Id[];
  reimbursementIds: Id[];
  /** v2.7.2: inline settled time-entry rows (date DESC, startedAt DESC, id DESC; /api/me strictly sliced to caller.id). */
  timeEntries?: SettlementDetailTimeEntry[];
  /** v2.7.2: inline settled reimbursement rows with receipt file metadata (expenseDate DESC, id DESC; /api/me strictly sliced to caller.id). */
  reimbursements?: SettlementDetailReimbursement[];
}

// ---------- v2.8 personal work schedules & one-click overtime split ----------
/** 24-hour local time of day: HH:MM (00:00..23:59). */
export type TimeOfDay = string;
/** ISO weekday: 1 = Monday .. 7 = Sunday. */
export type Workday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface WorkSchedule {
  startTime: TimeOfDay;
  endTime: TimeOfDay;
  /** Non-empty, deduplicated, ascending ISO weekdays (1..7). */
  workdays: Workday[];
}

export const SYSTEM_DEFAULT_WORK_SCHEDULE: Readonly<WorkSchedule> = {
  startTime: "09:00",
  endTime: "18:00",
  workdays: [1, 2, 3, 4, 5],
};

export type WorkScheduleSource = "project_override" | "user_default" | "system_fallback";

export interface ProjectWorkScheduleOverride {
  projectId: Id;
  schedule: WorkSchedule;
  updatedAt: IsoTimestamp;
}

export interface WorkScheduleResponse {
  defaultSchedule: WorkSchedule | null;
  systemFallback: WorkSchedule;
  projectOverrides: ProjectWorkScheduleOverride[];
}

export interface UpdateWorkScheduleRequest {
  /** null clears the personal default so the caller falls back to systemFallback. */
  schedule: WorkSchedule | null;
}

export interface UpdateProjectWorkScheduleRequest {
  schedule: WorkSchedule;
}

export type SplitOvertimeSegmentKind =
  | "early_overtime"
  | "regular"
  | "late_overtime"
  | "non_workday_overtime";

export interface SplitOvertimeSegment {
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  durationMinutes: number;
  isOvertime: boolean;
  kind: SplitOvertimeSegmentKind;
}

export interface SplitOvertimeRequest {
  /** When true, computes and returns segments without mutating the database. */
  dryRun?: boolean;
  /** Optional optimistic-locking version check against TimeEntry.version. */
  expectedVersion?: number;
}

export interface SplitOvertimeResponse {
  dryRun: boolean;
  sourceEntryId: Id;
  effectiveSchedule: WorkSchedule;
  scheduleSource: WorkScheduleSource;
  segments: SplitOvertimeSegment[];
  /** Present when dryRun is false/omitted; ordered by startedAt ascending. */
  entries?: TimeEntry[];
}

// ---------- v2.8.2 member × project pay rates & approval requests ----------

export const PAY_TYPES = ["daily", "hourly"] as const;
export type PayType = (typeof PAY_TYPES)[number];

export const PAY_RATE_REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export type PayRateRequestStatus = (typeof PAY_RATE_REQUEST_STATUSES)[number];

export const DEFAULT_PAY_CURRENCY = "GBP";
export const PAY_RATE_REASON_MAX = 300;
export const PAY_RATE_DECISION_NOTE_MAX = 300;

/** Active pay rate configured for one (userId, projectId) pair. */
export interface UserProjectPayRate {
  userId: Id;
  projectId: Id;
  projectName: string;
  payType: PayType;
  /** Daily wage in integer minor units; non-null when payType === "daily", null otherwise. */
  dailyRateMinor: number | null;
  /** Regular hourly wage in integer minor units; non-null when payType === "hourly", null otherwise. */
  hourlyRateMinor: number | null;
  /** Independent overtime hourly wage in integer minor units (aligned with Worklog); null if not set. */
  overtimeHourlyRateMinor: number | null;
  /** ISO 4217 uppercase currency code (default "GBP"). */
  currency: string;
  updatedAt: IsoMinute;
  updatedBy: Id;
  updatedByDisplayName: string;
}

/** PUT /api/admin/users/:userId/projects/:projectId/pay-rate request body. */
export interface AdminSetPayRateRequest {
  payType: PayType;
  dailyRateMinor: number | null;
  hourlyRateMinor: number | null;
  overtimeHourlyRateMinor: number | null;
  /** ISO 4217 uppercase currency code; defaults to "GBP" when omitted. */
  currency?: string;
}

/** POST /api/me/pay-rate-requests request body (member submits for admin approval). */
export interface CreatePayRateRequestBody extends AdminSetPayRateRequest {
  projectId: Id;
  reason?: string | null;
}

/** Member-submitted pay-rate change request awaiting or resolved by admin review. */
export interface PayRateRequest {
  id: Id;
  userId: Id;
  userDisplayName: string;
  projectId: Id;
  projectName: string;
  payType: PayType;
  dailyRateMinor: number | null;
  hourlyRateMinor: number | null;
  overtimeHourlyRateMinor: number | null;
  currency: string;
  reason: string | null;
  status: PayRateRequestStatus;
  createdAt: IsoMinute;
  decidedAt: IsoMinute | null;
  decidedBy: Id | null;
  decidedByDisplayName: string | null;
  decisionNote: string | null;
}

/** POST /api/admin/pay-rate-requests/:id/decision request body. */
export interface PayRateRequestDecisionBody {
  decision: "approved" | "rejected";
  note?: string | null;
}

export interface MyPayRatesResponse {
  rates: UserProjectPayRate[];
  pendingRequests: PayRateRequest[];
}

export interface AdminUserPayRatesResponse {
  userId: Id;
  rates: UserProjectPayRate[];
}

export interface PayRateRequestListResponse {
  requests: PayRateRequest[];
}

export interface PayRateRequestDecisionResponse {
  request: PayRateRequest;
  /** Upserted active pay rate when decision === "approved"; null when rejected. */
  rate: UserProjectPayRate | null;
}


// ---------------------------------------------------------------------------
// Server / Client Probe (GET /api/probe)
// ---------------------------------------------------------------------------

/** Canonical service identifier returned by GET /api/probe. */
export const PROBE_SERVICE_ID = "client-timesheet" as const;

/**
 * Unauthenticated GET /api/probe response used by mobile shells and clients
 * to verify that a user-supplied domain or IP:port hosts this service and to
 * display its version. Never includes secrets, hostnames, or internal paths.
 */
export interface ProbeResponse {
  service: typeof PROBE_SERVICE_ID;
  ok: true;
  version: string;
  apiVersion: string;
}

/** Runtime type guard for validating a parsed GET /api/probe JSON payload. */
export function isProbeResponse(value: unknown): value is ProbeResponse {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.service === PROBE_SERVICE_ID &&
    v.ok === true &&
    typeof v.version === "string" &&
    v.version.length > 0 &&
    typeof v.apiVersion === "string" &&
    v.apiVersion.length > 0
  );
}
