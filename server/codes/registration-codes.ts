import type { Db } from "../db";
import { all, get, run } from "../db";
import { groupCode, normalizeCode, randomCrockford } from "../lib/crockford";
import { sha256Hex } from "../lib/crypto";
import { ulid } from "../lib/ids";
import { HOUR, isoSeconds } from "../lib/time";
import type { PositionBrief, RegistrationCodeItem, RegistrationCodeStatus, Role, UserStatus } from "../../shared/contract";
import { findPositionBrief } from "../positions/positions";

/** 30 Crockford characters = 150 bits (contract section 2), shown in groups of 5. */
export const CODE_LENGTH = 30;

export type CodeKind = "signup" | "password_reset";

export interface CodeRow {
  id: string;
  code_hash: string;
  kind: CodeKind;
  target_user_id: string | null;
  preset_role: Role | null;
  preset_display_name: string | null;
  preset_position_id: string | null;
  note: string | null;
  expires_at: string;
  created_by: string | null;
  created_at: string;
  used_at: string | null;
  used_by: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

export interface CodeListRow extends CodeRow {
  target_user_status: UserStatus | null;
  target_user_display_name: string | null;
  used_by_status: UserStatus | null;
  used_by_display_name: string | null;
}

/** SHA-256 of the normalised plaintext; null when the input cannot be a code at all. */
export function hashCodeInput(input: string): string | null {
  const n = normalizeCode(input, CODE_LENGTH);
  return n ? sha256Hex(n) : null;
}

export interface NewCode {
  kind: CodeKind;
  targetUserId?: string | null;
  presetRole?: Role | null;
  presetDisplayName?: string | null;
  presetPositionId?: string | null;
  note?: string | null;
  expiresInHours: number;
  createdBy: string | null;
}

/** Creates a code; the plaintext is returned here once and never stored. */
export function createCode(db: Db, nowMs: number, c: NewCode): { id: string; code: string; expiresAt: string } {
  const plain = randomCrockford(CODE_LENGTH);
  const id = ulid(nowMs);
  const expiresAt = isoSeconds(nowMs + c.expiresInHours * HOUR);
  run(
    db,
    "INSERT INTO registration_codes(id, code_hash, kind, target_user_id, preset_role, preset_display_name, preset_position_id, note, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    id, sha256Hex(plain), c.kind, c.targetUserId ?? null, c.presetRole ?? null, c.presetDisplayName ?? null, c.presetPositionId ?? null, c.note ?? null, expiresAt, c.createdBy, isoSeconds(nowMs),
  );
  return { id, code: groupCode(plain, 5), expiresAt };
}

/** A usable code (not used, not revoked, not expired) for this input, any kind; reset codes need an active target. */
export function findUsableCode(db: Db, nowMs: number, input: string): CodeRow | null {
  const hash = hashCodeInput(input);
  if (!hash) return null;
  const row = get<CodeRow>(
    db,
    "SELECT * FROM registration_codes WHERE code_hash=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
    hash, isoSeconds(nowMs),
  );
  if (!row) return null;
  if (row.kind === "password_reset") {
    const target = get<{ status: string }>(db, "SELECT status FROM users WHERE id=?", row.target_user_id ?? "");
    if (target?.status !== "active") return null;
  }
  return row;
}

/** Atomic consume (contract section 2 step 1): true only when exactly one usable row of that kind was marked used. */
export function consumeCode(db: Db, nowMs: number, input: string, kind: CodeKind): CodeRow | null {
  const hash = hashCodeInput(input);
  if (!hash) return null;
  const at = isoSeconds(nowMs);
  const n = run(
    db,
    "UPDATE registration_codes SET used_at=? WHERE code_hash=? AND kind=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
    at, hash, kind, at,
  );
  if (n !== 1) return null;
  return get<CodeRow>(db, "SELECT * FROM registration_codes WHERE code_hash=?", hash) ?? null;
}

export function codeStatus(row: CodeRow, nowMs: number): RegistrationCodeStatus {
  if (row.used_at) return "used";
  if (row.revoked_at) return "revoked";
  if (row.expires_at <= isoSeconds(nowMs)) return "expired";
  return "active";
}

export function toCodeItem(row: CodeListRow, nowMs: number, db?: Db): RegistrationCodeItem & { presetPositionId: string | null; presetPosition: PositionBrief | null } {
  const presetPositionId = row.preset_position_id ?? null;
  return {
    id: row.id,
    kind: row.kind,
    status: codeStatus(row, nowMs),
    targetUserId: row.target_user_id,
    presetRole: row.preset_role,
    presetDisplayName: row.preset_display_name,
    note: row.note,
    expiresAt: row.expires_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    usedAt: row.used_at,
    usedBy: row.used_by,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by,
    targetUserStatus: row.target_user_status ?? null,
    targetUserDisplayName: row.target_user_display_name ?? null,
    usedByStatus: row.used_by_status ?? null,
    usedByDisplayName: row.used_by_display_name ?? null,
    presetPositionId,
    presetPosition: db ? findPositionBrief(db, presetPositionId) : null,
  };
}

const STATUS_SQL: Record<RegistrationCodeStatus, string> = {
  active: "rc.used_at IS NULL AND rc.revoked_at IS NULL AND rc.expires_at > :now",
  used: "rc.used_at IS NOT NULL",
  revoked: "rc.used_at IS NULL AND rc.revoked_at IS NOT NULL",
  expired: "rc.used_at IS NULL AND rc.revoked_at IS NULL AND rc.expires_at <= :now",
};

/** created_at DESC, id DESC; fetches limit+1 rows for the cursor. */
export interface CodeListFilter {
  status?: RegistrationCodeStatus;
  /** v1.6 item 10: only codes of this kind. */
  kind?: CodeKind;
}

export function listCodes(db: Db, nowMs: number, filter: CodeListFilter, limit: number, after: { sortKey: string; id: string } | null): CodeListRow[] {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  const { status, kind } = filter;
  if (status) {
    where.push(STATUS_SQL[status]);
    if (STATUS_SQL[status].includes(":now")) params.now = isoSeconds(nowMs);
  }
  if (kind) {
    where.push("rc.kind = :kind");
    params.kind = kind;
  }
  if (after) {
    where.push("(rc.created_at < :ck OR (rc.created_at = :ck AND rc.id < :cid))");
    params.ck = after.sortKey;
    params.cid = after.id;
  }
  params.lim = limit + 1;
  const sql =
    "SELECT rc.*, tu.status AS target_user_status, tu.display_name AS target_user_display_name, uu.status AS used_by_status, uu.display_name AS used_by_display_name FROM registration_codes rc LEFT JOIN users tu ON tu.id = rc.target_user_id LEFT JOIN users uu ON uu.id = rc.used_by" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    " ORDER BY rc.created_at DESC, rc.id DESC LIMIT :lim";
  return db.prepare(sql).all(params) as unknown as CodeListRow[];
}

export function findCodeById(db: Db, id: string): CodeRow | undefined {
  return get<CodeRow>(db, "SELECT * FROM registration_codes WHERE id=?", id);
}

/** Active password_reset codes of a user (revoked when a new one is issued). */
export function activeResetCodes(db: Db, nowMs: number, userId: string): CodeRow[] {
  return all<CodeRow>(
    db,
    "SELECT * FROM registration_codes WHERE kind='password_reset' AND target_user_id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
    userId, isoSeconds(nowMs),
  );
}

export function revokeCode(db: Db, nowMs: number, id: string, by: string | null): void {
  run(db, "UPDATE registration_codes SET revoked_at=?, revoked_by=? WHERE id=?", isoSeconds(nowMs), by, id);
}

export function deleteCode(db: Db, id: string): void {
  run(db, "DELETE FROM registration_codes WHERE id=?", id);
}
