import { Router } from "express";
import type { AdminProjectsResponse, AuditAction, MyProjectsResponse, ProjectResponse, ProjectStatus } from "../../shared/contract";
import { tx } from "../db";
import { authed, h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { parseQuery } from "../http/validate";
import {
  createProject,
  findProject,
  listAdminProjects,
  listMyProjects,
  parseMemberIds,
  parseProjectDescription,
  parseProjectName,
  parseProjectStatus,
  projectJson,
  projectMemberIds,
  projectsJson,
  replaceProjectMembers,
  updateProject,
} from "../projects/projects";
import type { Services } from "../services";
import { audit } from "./shared";

const PROJECT_AUDIT = {
  created: "project.created",
  updated: "project.updated",
  archived: "project.archived",
  restored: "project.restored",
  membersUpdated: "project.members_updated",
} as const satisfies Record<string, AuditAction>;

const PROJECT_TARGET_KIND = "project";

/** Contract v1.13 items 2 & 3: admin project management and member project listing. */
export function projectRoutes(s: Services): Router {
  const r = Router();
  const session = requireSession(s);
  const admin = [session, requireAdmin()];

  r.get("/projects", session, h((req, res) => {
    const { user } = authed(res);
    const q = parseQuery(req.query as Record<string, unknown>, ["includeArchived"]);
    if (q.includeArchived !== undefined && q.includeArchived !== "1" && q.includeArchived !== "0") {
      throw validationFailed("includeArchived");
    }
    res.json(listMyProjects(s.db, user.id, q.includeArchived === "1") satisfies MyProjectsResponse);
  }));

  r.get("/admin/projects", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["status"]);
    const status = q.status ?? "all";
    if (status !== "active" && status !== "archived" && status !== "all") throw validationFailed("status");
    const rows = listAdminProjects(s.db, status);
    res.json({ projects: projectsJson(s.db, rows) } satisfies AdminProjectsResponse);
  }));

  r.post("/admin/projects", ...admin, h((req, res) => {
    const { user } = authed(res);
    const b = body<{ name: unknown; description?: unknown; memberIds?: unknown }>(req, res, {
      name: { type: "json" },
      description: { type: "json", optional: true },
      memberIds: { type: "json", optional: true },
    });
    const { name, norm } = parseProjectName(b.name);
    const description = b.description === undefined ? null : parseProjectDescription(b.description);
    const out = tx(s.db, () => {
      const memberIds = b.memberIds === undefined ? [] : parseMemberIds(s.db, b.memberIds, "memberIds");
      const row = createProject(s.db, s.now(), { name, norm, description, memberIds, createdBy: user.id });
      const proj = projectJson(s.db, row);
      audit(s, res, {
        action: PROJECT_AUDIT.created,
        targetKind: PROJECT_TARGET_KIND,
        targetId: row.id,
        after: { name: proj.name, description: proj.description, memberIds: proj.memberIds },
      });
      return { project: proj } satisfies ProjectResponse;
    });
    res.status(201).json(out);
  }));

  r.patch("/admin/projects/:id", ...admin, h((req, res) => {
    const b = body<{ name?: unknown; description?: unknown; status?: unknown }>(req, res, {
      name: { type: "json", optional: true },
      description: { type: "json", optional: true },
      status: { type: "json", optional: true },
    });
    if (b.name === undefined && b.description === undefined && b.status === undefined) throw validationFailed("body");
    const parsedName = b.name === undefined ? undefined : parseProjectName(b.name);
    const parsedDesc = b.description === undefined ? undefined : parseProjectDescription(b.description);
    const parsedStatus: ProjectStatus | undefined = b.status === undefined ? undefined : parseProjectStatus(b.status);

    const out = tx(s.db, () => {
      const row = findProject(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      const metaBefore: Record<string, unknown> = {};
      const metaAfter: Record<string, unknown> = {};
      const patch: { name?: string; norm?: string; description?: string | null; status?: ProjectStatus } = {};
      if (parsedName !== undefined && (parsedName.name !== row.name || parsedName.norm !== row.name_norm)) {
        patch.name = parsedName.name;
        patch.norm = parsedName.norm;
        metaBefore.name = row.name;
        metaAfter.name = parsedName.name;
      }
      if (parsedDesc !== undefined && parsedDesc !== row.description) {
        patch.description = parsedDesc;
        metaBefore.description = row.description;
        metaAfter.description = parsedDesc;
      }
      const statusChanged = parsedStatus !== undefined && parsedStatus !== row.status;
      if (statusChanged) patch.status = parsedStatus;

      if (Object.keys(metaAfter).length === 0 && !statusChanged) {
        return { project: projectJson(s.db, row) } satisfies ProjectResponse;
      }
      const next = updateProject(s.db, s.now(), row, patch);
      if (Object.keys(metaAfter).length > 0) {
        audit(s, res, {
          action: PROJECT_AUDIT.updated,
          targetKind: PROJECT_TARGET_KIND,
          targetId: row.id,
          before: metaBefore,
          after: metaAfter,
        });
      }
      if (statusChanged) {
        audit(s, res, {
          action: parsedStatus === "archived" ? PROJECT_AUDIT.archived : PROJECT_AUDIT.restored,
          targetKind: PROJECT_TARGET_KIND,
          targetId: row.id,
          before: { status: row.status },
          after: { status: parsedStatus },
        });
      }
      return { project: projectJson(s.db, next) } satisfies ProjectResponse;
    });
    res.json(out);
  }));

  r.put("/admin/projects/:id/members", ...admin, h((req, res) => {
    const { user } = authed(res);
    const b = body<{ userIds: unknown }>(req, res, {
      userIds: { type: "json" },
    });
    const out = tx(s.db, () => {
      const row = findProject(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      const userIds = parseMemberIds(s.db, b.userIds, "userIds");
      const prev = projectMemberIds(s.db, row.id);
      const prevSet = new Set(prev);
      const same = prevSet.size === userIds.length && userIds.every((id) => prevSet.has(id));
      if (same) return { project: projectJson(s.db, row) } satisfies ProjectResponse;
      replaceProjectMembers(s.db, s.now(), row.id, userIds, user.id);
      const nextRow = findProject(s.db, row.id)!;
      const proj = projectJson(s.db, nextRow);
      audit(s, res, {
        action: PROJECT_AUDIT.membersUpdated,
        targetKind: PROJECT_TARGET_KIND,
        targetId: row.id,
        before: { memberIds: prev },
        after: { memberIds: proj.memberIds },
      });
      return { project: proj } satisfies ProjectResponse;
    });
    res.json(out);
  }));

  return r;
}
