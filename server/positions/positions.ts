import { CONTRACT_LOCALES, type ContractLocale, type Position, type PositionBrief, type PositionI18n } from "../../shared/contract";
import { all, get, isUniqueViolation, run, type Db } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { charLength } from "../http/validate";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";

export interface PositionRow {
  id: string;
  code: string | null;
  name: string;
  name_norm: string;
  name_i18n_json: string | null;
  allow_charging_fuel: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

const LOCALE_SET = new Set<string>(CONTRACT_LOCALES);

export function normalizePositionName(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

export function parsePositionName(raw: unknown, field = "name"): string {
  if (typeof raw !== "string") throw validationFailed(field);
  const t = raw.trim();
  const len = charLength(t);
  // eslint-disable-next-line no-control-regex
  if (len < 1 || len > 60 || /[\u0000-\u001f\u007f]/.test(t) || !normalizePositionName(t)) {
    throw validationFailed(field);
  }
  return t;
}

export function parsePositionI18n(raw: unknown, field = "nameI18n"): PositionI18n | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw validationFailed(field);
  const out: PositionI18n = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!LOCALE_SET.has(k)) throw validationFailed(field);
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") throw validationFailed(field);
    const t = v.trim();
    if (!t) continue;
    // eslint-disable-next-line no-control-regex
    if (charLength(t) > 60 || /[\u0000-\u001f\u007f]/.test(t)) throw validationFailed(field);
    out[k as ContractLocale] = t;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function decodeI18n(raw: string | null): PositionI18n | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const out: PositionI18n = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (LOCALE_SET.has(k) && typeof v === "string" && v.trim()) {
        out[k as ContractLocale] = v;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

export function toPositionBrief(row: PositionRow): PositionBrief {
  const i18n = decodeI18n(row.name_i18n_json);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    ...(i18n ? { nameI18n: i18n } : {}),
    allowChargingFuel: row.allow_charging_fuel === 1,
    archivedAt: row.archived_at,
  };
}

export function toPosition(row: PositionRow): Position {
  return {
    ...toPositionBrief(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function findPosition(db: Db, id: string): PositionRow | undefined {
  return get<PositionRow>(db, "SELECT * FROM positions WHERE id = ?", id);
}

export function findPositionBrief(db: Db, id: string | null | undefined): PositionBrief | null {
  if (!id) return null;
  const row = findPosition(db, id);
  return row ? toPositionBrief(row) : null;
}

export function listPositions(db: Db, includeArchived: boolean): PositionRow[] {
  const sql = includeArchived
    ? "SELECT * FROM positions ORDER BY archived_at IS NOT NULL, created_at ASC, id ASC"
    : "SELECT * FROM positions WHERE archived_at IS NULL ORDER BY created_at ASC, id ASC";
  return all<PositionRow>(db, sql);
}

export function positionNameTaken(db: Db, name: string, exceptId?: string): boolean {
  const row = get<{ id: string }>(db, "SELECT id FROM positions WHERE name_norm = ?", normalizePositionName(name));
  return !!row && row.id !== exceptId;
}

export function createPosition(
  db: Db,
  nowMs: number,
  input: { name: string; nameI18n?: PositionI18n | null; allowChargingFuel: boolean },
): PositionRow {
  if (positionNameTaken(db, input.name)) throw new ApiError("position_name_taken");
  const id = ulid(nowMs);
  const at = isoSeconds(nowMs);
  const i18nJson = input.nameI18n ? JSON.stringify(input.nameI18n) : null;
  try {
    run(
      db,
      "INSERT INTO positions(id, code, name, name_norm, name_i18n_json, allow_charging_fuel, archived_at, created_at, updated_at) VALUES (?, NULL, ?, ?, ?, ?, NULL, ?, ?)",
      id,
      input.name,
      normalizePositionName(input.name),
      i18nJson,
      input.allowChargingFuel ? 1 : 0,
      at,
      at,
    );
  } catch (e) {
    if (isUniqueViolation(e, "positions.name_norm")) throw new ApiError("position_name_taken");
    throw e;
  }
  return findPosition(db, id)!;
}

export function updatePosition(
  db: Db,
  nowMs: number,
  row: PositionRow,
  patch: { name?: string; nameI18n?: PositionI18n | null; allowChargingFuel?: boolean; archived?: boolean },
): PositionRow {
  const nextName = patch.name !== undefined ? patch.name : row.name;
  if (patch.name !== undefined && positionNameTaken(db, nextName, row.id)) {
    throw new ApiError("position_name_taken");
  }
  const nextI18n =
    patch.nameI18n === undefined ? row.name_i18n_json : patch.nameI18n ? JSON.stringify(patch.nameI18n) : null;
  const nextAllow =
    patch.allowChargingFuel !== undefined ? (patch.allowChargingFuel ? 1 : 0) : row.allow_charging_fuel;
  const at = isoSeconds(nowMs);
  const nextArchived =
    patch.archived === undefined ? row.archived_at : patch.archived ? (row.archived_at ?? at) : null;
  try {
    run(
      db,
      "UPDATE positions SET name=?, name_norm=?, name_i18n_json=?, allow_charging_fuel=?, archived_at=?, updated_at=? WHERE id=?",
      nextName,
      normalizePositionName(nextName),
      nextI18n,
      nextAllow,
      nextArchived,
      at,
      row.id,
    );
  } catch (e) {
    if (isUniqueViolation(e, "positions.name_norm")) throw new ApiError("position_name_taken");
    throw e;
  }
  return findPosition(db, row.id)!;
}

/** Validates an optional positionId being assigned to a user or registration code. */
export function assertAssignablePosition(db: Db, positionId: string | null | undefined): void {
  if (positionId === undefined || positionId === null) return;
  const row = findPosition(db, positionId);
  if (!row) throw new ApiError("not_found");
  if (row.archived_at !== null) throw new ApiError("position_archived");
}

export function userAllowsChargingFuel(db: Db, userId: string): boolean {
  const row = get<{ allow_charging_fuel: number }>(
    db,
    "SELECT p.allow_charging_fuel AS allow_charging_fuel FROM users u JOIN positions p ON p.id = u.position_id WHERE u.id = ?",
    userId,
  );
  return row?.allow_charging_fuel === 1;
}
