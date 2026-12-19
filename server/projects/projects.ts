import {
  PROJECT_DESCRIPTION_MAX,
  PROJECT_NAME_MAX,
  type MyProjectsResponse,
  type Project,
  type ProjectStatus,
} from "../../shared/contract";
import { all, get, run, type Db } from "../db";
import { ApiError, validationFailed } from "../http/errors";
import { charLength } from "../http/validate";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";
import { findUserById } from "../users/users";

export interface ProjectRow {
  id: string;
  name: string;
  name_norm: string;
  description: string | null;
  status: ProjectStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export function normalizeProjectName(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

export function parseProjectName(raw: unknown): { name: string; norm: string } {
  if (typeof raw !== "string") throw validationFailed("name");
  const name = raw.trim();
  const len = charLength(name);
  if (len < 1 || len > PROJECT_NAME_MAX) throw validationFailed("name");
  return { name, norm: normalizeProjectName(name) };
}

export function parseProjectDescription(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") throw validationFailed("description");
  const trimmed = raw.trim();
  if (charLength(trimmed) > PROJECT_DESCRIPTION_MAX) throw validationFailed("description");
  return trimmed === "" ? null : trimmed;
}

export function parseProjectStatus(raw: unknown): ProjectStatus {
  if (raw !== "active" && raw !== "archived") throw validationFailed("status");
  return raw;
}

export function parseMemberIds(db: Db, raw: unknown, field: "memberIds" | "userIds"): string[] {
  if (!Array.isArray(raw)) throw validationFailed(field);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0) throw validationFailed(field);
    if (!seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  for (const id of ids) {
    if (!findUserById(db, id)) throw validationFailed(field);
  }
  return ids;
}

export function findProject(db: Db, id: string): ProjectRow | undefined {
  return get<ProjectRow>(db, "SELECT * FROM projects WHERE id = ?", id);
}

export function findProjectByNorm(db: Db, norm: string): ProjectRow | undefined {
  return get<ProjectRow>(db, "SELECT * FROM projects WHERE name_norm = ?", norm);
}

export function isMemberAssigned(db: Db, userId: string, projectId: string): boolean {
  return Boolean(get<{ ok: number }>(db, "SELECT 1 AS ok FROM project_members WHERE project_id = ? AND user_id = ?", projectId, userId));
}

export function projectMemberIds(db: Db, projectId: string): string[] {
  return all<{ user_id: string }>(
    db,
    `SELECT pm.user_id
     FROM project_members pm
     JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id = ?
     ORDER BY u.display_name_norm, u.display_name, u.id`,
    projectId,
  ).map((r) => r.user_id);
}

function memberIdsByProject(db: Db, projectIds: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>(projectIds.map((id) => [id, []]));
  if (projectIds.length === 0) return out;
  const rows = all<{ project_id: string; user_id: string }>(
    db,
    `SELECT pm.project_id, pm.user_id
     FROM project_members pm
     JOIN users u ON u.id = pm.user_id
     WHERE pm.project_id IN (${projectIds.map(() => "?").join(",")})
     ORDER BY pm.project_id, u.display_name_norm, u.display_name, u.id`,
    ...projectIds,
  );
  for (const r of rows) out.get(r.project_id)!.push(r.user_id);
  return out;
}

export function projectsJson(db: Db, rows: readonly ProjectRow[]): Project[] {
  const members = memberIdsByProject(db, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    status: r.status,
    memberIds: members.get(r.id) ?? [],
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function projectJson(db: Db, row: ProjectRow): Project {
  return projectsJson(db, [row])[0];
}

export function listAdminProjects(db: Db, status: "active" | "archived" | "all"): ProjectRow[] {
  const where = status === "all" ? "" : " WHERE status = ?";
  const params = status === "all" ? [] : [status];
  return all<ProjectRow>(
    db,
    "SELECT * FROM projects" + where + " ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, name_norm, id",
    ...params,
  );
}

export function createProject(
  db: Db,
  nowMs: number,
  input: { name: string; norm: string; description: string | null; memberIds: readonly string[]; createdBy: string },
): ProjectRow {
  if (findProjectByNorm(db, input.norm)) throw new ApiError("project_name_taken");
  const id = ulid(nowMs);
  const at = isoSeconds(nowMs);
  run(
    db,
    "INSERT INTO projects(id, name, name_norm, description, status, created_by, created_at, updated_at) VALUES (?,?,?,?, 'active', ?, ?, ?)",
    id,
    input.name,
    input.norm,
    input.description,
    input.createdBy,
    at,
    at,
  );
  for (const uid of input.memberIds) {
    run(db, "INSERT INTO project_members(project_id, user_id, assigned_by, assigned_at) VALUES (?,?,?,?)", id, uid, input.createdBy, at);
  }
  return findProject(db, id)!;
}

export function updateProject(
  db: Db,
  nowMs: number,
  row: ProjectRow,
  patch: { name?: string; norm?: string; description?: string | null; status?: ProjectStatus },
): ProjectRow {
  const nextName = patch.name ?? row.name;
  const nextNorm = patch.norm ?? row.name_norm;
  const nextDesc = patch.description !== undefined ? patch.description : row.description;
  const nextStatus = patch.status ?? row.status;
  if (nextNorm !== row.name_norm) {
    const clash = findProjectByNorm(db, nextNorm);
    if (clash && clash.id !== row.id) throw new ApiError("project_name_taken");
  }
  run(
    db,
    "UPDATE projects SET name = ?, name_norm = ?, description = ?, status = ?, updated_at = ? WHERE id = ?",
    nextName,
    nextNorm,
    nextDesc,
    nextStatus,
    isoSeconds(nowMs),
    row.id,
  );
  return findProject(db, row.id)!;
}

export function replaceProjectMembers(db: Db, nowMs: number, projectId: string, userIds: readonly string[], assignedBy: string): void {
  const at = isoSeconds(nowMs);
  run(db, "DELETE FROM project_members WHERE project_id = ?", projectId);
  for (const uid of userIds) {
    run(db, "INSERT INTO project_members(project_id, user_id, assigned_by, assigned_at) VALUES (?,?,?,?)", projectId, uid, assignedBy, at);
  }
  run(db, "UPDATE projects SET updated_at = ? WHERE id = ?", at, projectId);
}

/**
 * Contract v1.13 item 4: validates projectId on POST /api/clock/in and POST /api/time-entries/manual.
 * Missing/non-string -> 422 {field:'projectId'}; unassigned or unknown -> 403 project_not_assigned;
 * archived -> 409 project_archived.
 */
export function assertCanClockProject(db: Db, userId: string, rawProjectId: unknown): ProjectRow {
  if (typeof rawProjectId !== "string" || rawProjectId.length === 0) throw validationFailed("projectId");
  const row = get<ProjectRow>(
    db,
    `SELECT p.*
     FROM projects p
     JOIN project_members pm ON pm.project_id = p.id
     WHERE p.id = ? AND pm.user_id = ?`,
    rawProjectId,
    userId,
  );
  if (!row) throw new ApiError("project_not_assigned");
  if (row.status === "archived") throw new ApiError("project_archived");
  return row;
}

/** Contract v1.13 item 3: GET /api/projects. */
export function listMyProjects(db: Db, userId: string, includeArchived: boolean): MyProjectsResponse {
  const rows = all<{ id: string; name: string; status: ProjectStatus }>(
    db,
    `SELECT p.id, p.name, p.status
     FROM projects p
     JOIN project_members pm ON pm.project_id = p.id
     WHERE pm.user_id = ?${includeArchived ? "" : " AND p.status = 'active'"}
     ORDER BY CASE p.status WHEN 'active' THEN 0 ELSE 1 END, p.name_norm, p.id`,
    userId,
  );
  const activeIds = rows.filter((r) => r.status === "active").map((r) => r.id);
  const activeSet = new Set(activeIds);
  let defaultProjectId: string | null = activeIds[0] ?? null;
  if (activeIds.length > 0) {
    const latest = get<{ project_id: string | null }>(
      db,
      "SELECT project_id FROM time_entries WHERE user_id = ? AND status <> 'void' ORDER BY started_at DESC, id DESC LIMIT 1",
      userId,
    );
    if (latest?.project_id && activeSet.has(latest.project_id)) {
      defaultProjectId = latest.project_id;
    }
  }
  const projects = includeArchived
    ? rows.map((r) => ({ id: r.id, name: r.name, status: r.status }))
    : rows.map((r) => ({ id: r.id, name: r.name }));
  return { projects, defaultProjectId };
}

/** Batch-loads project names by id. */
export function projectNamesById(db: Db, ids: readonly (string | null | undefined)[]): Map<string, string> {
  const unique = [...new Set(ids.filter((x): x is string => typeof x === "string" && x.length > 0))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const rows = all<{ id: string; name: string }>(
    db,
    "SELECT id, name FROM projects WHERE id IN (" + unique.map(() => "?").join(",") + ")",
    ...unique,
  );
  for (const r of rows) out.set(r.id, r.name);
  return out;
}
