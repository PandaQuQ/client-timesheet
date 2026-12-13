import type { Db } from "../db";
import { all, get, run } from "../db";
import { groupCode, normalizeCode, randomCrockford } from "../lib/crockford";
import { sha256Hex } from "../lib/crypto";
import { ulid } from "../lib/ids";
import { HOUR, isoSeconds } from "../lib/time";
import type { RegistrationCodeItem, RegistrationCodeStatus, Role } from "../../shared/contract";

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
  note: string | null;
  expires_at: string;
  created_by: string | null;
  created_at: string;
  used_at: string | null;
  used_by: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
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
    "INSERT INTO registration_codes(id, code_hash, kind, target_user_id, preset_role, preset_display_name, note, expires_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, sha256Hex(plain), c.kind, c.targetUserId ?? null, c.presetRole ?? null, c.presetDisplayName ?? null, c.note ?? null, expiresAt, c.createdBy, isoSeconds(nowMs),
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

export function toCodeItem(row: CodeRow, nowMs: number): RegistrationCodeItem {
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
  };
}

const STATUS_SQL: Record<RegistrationCodeStatus, string> = {
  active: "used_at IS NULL AND revoked_at IS NULL AND expires_at > :now",
  used: "used_at IS NOT NULL",
  revoked: "used_at IS NULL AND revoked_at IS NOT NULL",
  expired: "used_at IS NULL AND revoked_at IS NULL AND expires_at <= :now",
};

/** created_at DESC, id DESC; fetches limit+1 rows for the cursor. */
export interface CodeListFilter {
  status?: RegistrationCodeStatus;
  /** v1.6 item 10: only codes of this kind. */
  kind?: CodeKind;
}

export function listCodes(db: Db, nowMs: number, filter: CodeListFilter, limit: number, after: { sortKey: string; id: string } | null): CodeRow[] {
  const where: string[] = [];
  const params: Record<string, string | number> = {};
  const { status, kind } = filter;
  if (status) {
    where.push(STATUS_SQL[status]);
    if (STATUS_SQL[status].includes(":now")) params.now = isoSeconds(nowMs);
  }
  if (kind) {
    where.push("kind = :kind");
    params.kind = kind;
  }
  if (after) {
    where.push("(created_at < :ck OR (created_at = :ck AND id < :cid))");
    params.ck = after.sortKey;
    params.cid = after.id;
  }
  params.lim = limit + 1;
  const sql = "SELECT * FROM registration_codes" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY created_at DESC, id DESC LIMIT :lim";
  return db.prepare(sql).all(params) as unknown as CodeRow[];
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
