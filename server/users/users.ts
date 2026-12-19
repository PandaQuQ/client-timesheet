import type { Db } from "../db";
import { get, isUniqueViolation, run } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { charLength } from "../http/validate";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";
import type { PositionBrief, Role, SessionUser, UserLocale, UserPreferences, UserStatus, UserSummary } from "../../shared/contract";
import { findPositionBrief } from "../positions/positions";

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  display_name_norm: string;
  role: Role;
  status: UserStatus;
  password_hash: string;
  timezone: string;
  mfa_required: number;
  created_at: string;
  updated_at: string;
  created_via_code_id: string | null;
  session_timeout_hours: number | null;
  locale: UserLocale;
  deleted_at: string | null;
  position_id: string | null;
}

/** display_name_norm = NFKC(trim(name)).toLowerCase(), computed in the app (contract 1.1 v1.2), never SQLite lower(). */
export function normalizeDisplayName(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

/** Trimmed display name, 1–60 code points, no control characters; else 422 (field = `field`). */
export function cleanDisplayName(name: string, field = "displayName"): string {
  const t = name.trim();
  const len = charLength(t);
  // eslint-disable-next-line no-control-regex
  if (len < 1 || len > 60 || /[\u0000-\u001f\u007f]/.test(t) || !normalizeDisplayName(t)) throw validationFailed(field);
  return t;
}

/** Unique among all non-deleted users, disabled ones included (contract v1.15). */
export function displayNameTaken(db: Db, name: string, exceptUserId?: string): boolean {
  const row = get<{ id: string }>(db, "SELECT id FROM users WHERE display_name_norm = ? AND status <> 'deleted'", normalizeDisplayName(name));
  return !!row && row.id !== exceptUserId;
}

export function findUserById(db: Db, id: string): UserRow | undefined {
  return get<UserRow>(db, "SELECT * FROM users WHERE id = ?", id);
}

/** Live (non-deleted) user with this email (contract v1.15). */
export function findUserByEmail(db: Db, email: string): UserRow | undefined {
  return get<UserRow>(db, "SELECT * FROM users WHERE email = ? AND status <> 'deleted'", email);
}

export interface NewUser {
  email: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  timezone: string;
  createdViaCodeId: string | null;
  positionId?: string | null;
}

/** Inserts a user; maps UNIQUE violations to 409 email_taken / display_name_taken. Call inside tx(). */
export function insertUser(db: Db, nowMs: number, u: NewUser): UserRow {
  if (findUserByEmail(db, u.email)) throw new ApiError("email_taken");
  if (displayNameTaken(db, u.displayName)) throw new ApiError("display_name_taken");
  const id = ulid(nowMs);
  const at = isoSeconds(nowMs);
  try {
    run(
      db,
      "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, created_via_code_id, position_id) VALUES (?,?,?,?,?,'active',?,?,?,?,?,?,?)",
      id, u.email, u.displayName, normalizeDisplayName(u.displayName), u.role, u.passwordHash, u.timezone, u.role === "admin" ? 1 : 0, at, at, u.createdViaCodeId, u.positionId ?? null,
    );
  } catch (e) {
    throw mapUserUniqueError(e);
  }
  return findUserById(db, id)!;
}

export function mapUserUniqueError(e: unknown): unknown {
  if (isUniqueViolation(e, "users.email")) return new ApiError("email_taken");
  if (isUniqueViolation(e, "users.display_name_norm")) return new ApiError("display_name_taken");
  return e;
}

export function updateDisplayName(db: Db, nowMs: number, userId: string, name: string): void {
  if (displayNameTaken(db, name, userId)) throw new ApiError("display_name_taken");
  try {
    run(db, "UPDATE users SET display_name=?, display_name_norm=?, updated_at=? WHERE id=?", name, normalizeDisplayName(name), isoSeconds(nowMs), userId);
  } catch (e) {
    throw mapUserUniqueError(e);
  }
}

export function toSessionUser(u: UserRow, db?: Db): SessionUser & { positionId: string | null; position: PositionBrief | null } {
  const positionId = u.position_id ?? null;
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    timezone: u.timezone,
    positionId,
    position: db ? findPositionBrief(db, positionId) : null,
  };
}

export function toUserPreferences(u: UserRow): UserPreferences {
  return { sessionTimeoutHours: u.session_timeout_hours, locale: u.locale };
}

export function toUserSummary(u: UserRow, mfaEnrolled: boolean, hasOpenEntry: boolean, db?: Db): UserSummary & { positionId: string | null; position: PositionBrief | null } {
  const positionId = u.position_id ?? null;
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    status: u.status,
    mfaEnrolled,
    createdAt: u.created_at,
    hasOpenEntry,
    deletedAt: u.deleted_at,
    positionId,
    position: db ? findPositionBrief(db, positionId) : null,
  };
}

/** Contract 5.2 v1.7 (B5): true when the user has an open clock-in (time_entries.status = 'open'). */
export function hasOpenEntry(db: Db, userId: string): boolean {
  return get<{ n: number }>(db, "SELECT EXISTS(SELECT 1 FROM time_entries WHERE user_id = ? AND status = 'open') AS n", userId)!.n === 1;
}

export function activeAdminCount(db: Db): number {
  return get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'")!.n;
}
