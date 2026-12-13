/**
 * TypeScript types for the backend contract v1.2 (docs/contract.md, sha256 prefix df8204ed3f15).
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
export type UserStatus = "active" | "disabled";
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
  code_not_active: 409,
  email_taken: 409,
  display_name_taken: 409,
  file_too_large: 413,
  unsupported_file_type: 415,
  weak_password: 422,
  validation_failed: 422,
  idempotency_key_reuse: 422,
  too_many_attempts: 429,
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
  endedAt: IsoMinute;
}

export interface ErrorDetailsMap {
  /** v1.1: integer seconds >= 1, rounded up, longest remaining lock. Also sent as the Retry-After header. */
  too_many_attempts: { retryAfterSeconds: number };
  /** v1.1: the conflicting entry; always the same user's, so nothing about others leaks. */
  entry_overlap: { conflicting: TimeEntryRange };
  mfa_required: { state: "mfa_pending" | "enroll_required" };
  already_clocked_in: ClockErrorDetails;
  entry_too_short: ClockErrorDetails;
  not_clocked_in: { serverNow?: IsoMillis };
  validation_failed: { field?: string };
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
  source: "clock" | "admin";
  version: number;
  /** v1.1: present on every endpoint that returns an entry (lists, detail, clock in/out, clock/status open, admin create/patch). */
  latestChangeRequest: LatestChangeRequest | null;
  createdAt: IsoMinute;
  updatedAt: IsoMinute;
}

export interface Reimbursement {
  id: Id;
  userId: Id;
  amountMinor: number;
  currency: string;
  expenseDate: DateString;
  description: string;
  receiptFileId: Id | null;
  status: "submitted" | "approved" | "rejected";
  decidedBy: Id | null;
  decidedAt: IsoMinute | null;
  decisionNote: string | null;
  version: number;
  /**
   * v1.2: newest change request (any status) for this reimbursement; same semantics as TimeEntry. Present on every
   * endpoint that returns a reimbursement. Independent of `status`, which is the admin's decision on the claim.
   */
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
/** v1.2: 200 from POST /api/auth/totp/confirm. An enroll_required session becomes active on success. */
export interface TotpConfirmResponse {
  confirmedAt: IsoTimestamp;
  /** 10 plaintext codes, shown once, only when TOTP is the user's first second-step method; otherwise null. */
  recoveryCodes: string[] | null;
}

/** v1.2: 200 from POST /api/auth/webauthn/register/verify. `id` is the credential row id (same as DELETE /api/auth/webauthn/credentials/:id). */
export interface WebauthnRegisterVerifyResponse {
  id: Id;
  createdAt: IsoTimestamp;
  /** Same rule as TotpConfirmResponse. */
  recoveryCodes: string[] | null;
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
}

// ---------- 5.3 clock ----------
export interface ClockInRequest {
  project?: string;
  note?: string;
}
export interface ClockOutRequest {
  /** Written only when the entry's note is empty. */
  note?: string;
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
  status?: TimeEntry["status"];
}

// ---------- 5.4 reimbursements ----------
export interface CreateReimbursementRequest {
  amountMinor: number;
  currency: string;
  expenseDate: DateString;
  description: string;
  receiptFileId?: Id;
}
export interface CreateReimbursementResponse {
  reimbursement: Reimbursement;
}
export interface UploadedFile {
  id: Id;
  mime: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  sizeBytes: number;
}

// ---------- 5.5 change requests ----------
export type ChangeRequestStatus = "pending" | "approved" | "rejected" | "withdrawn";
export type TimeEntryDiff = Partial<Pick<TimeEntry, "startedAt" | "endedAt" | "project" | "note">>;
export type ReimbursementDiff = Partial<
  Pick<Reimbursement, "amountMinor" | "currency" | "expenseDate" | "description" | "receiptFileId">
>;
export interface CreateChangeRequestRequest {
  targetKind: "time_entry" | "reimbursement";
  targetId: Id;
  op: "update" | "void";
  /** {} for void. */
  proposedDiff: TimeEntryDiff | ReimbursementDiff;
  reason: string;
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
}
export interface ReviewRequest {
  /** Required for reject. */
  note?: string;
}

// ---------- 5.6 admin ----------
export interface AdminCreateTimeEntryRequest {
  userId: Id;
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  project?: string;
  note?: string;
  reason: string;
}
export interface AdminPatchTimeEntryRequest extends TimeEntryDiff {
  reason: string;
  expectedVersion?: number;
}
export interface AdminSettings {
  ledgerTimezone: string;
}

// ---------- 6 share pages and totals ----------
export interface CreateSharePageRequest {
  title: string;
  userIds: Id[];
  from: DateString;
  to: DateString;
  /** Default now+30d; null = never expires. */
  expiresAt?: IsoMinute | null;
}
/** `token` and `url` appear only in this response. */
export interface CreateSharePageResponse {
  id: Id;
  token: string;
  url: string;
  expiresAt: IsoMinute | null;
}
export type SharePageStatus = "active" | "expired" | "revoked";
/** v1.2: list item of GET /api/share-pages ({items, nextCursor}); PATCH returns the same shape. Never carries the token or url. */
export interface SharePageItem {
  id: Id;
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
}

export interface ShareSlice {
  startedAt: IsoMinute;
  endedAt: IsoMinute;
  minutes: number;
  continuesFromPrev: boolean;
  continuesToNext: boolean;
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
  page: { title: string; from: DateString; to: DateString; timezone: string; generatedAt: IsoMinute };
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
