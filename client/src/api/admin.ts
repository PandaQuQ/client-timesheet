import type {
  AdminPatchTimeEntryRequest,
  AuditRow,
  ChangeRequest,
  ChangeRequestResponse,
  DateString,
  Id,
  Paged,
  ReviewRequest,
  TimeEntry,
  UserSummary,
  UserTotals,
} from "@shared/contract";
import type { ApiClient } from "./client";
import { unwrapChangeRequest } from "./timesheet";

export interface AuditQuery {
  actorUserId?: Id;
  action?: string;
  targetKind?: string;
  targetId?: Id;
  limit?: number;
  cursor?: string;
}

const seg = (id: string) => encodeURIComponent(id);

/** M2 admin endpoints: §5.5 approve / reject, §5.6 time-entry edit, audit log, admin totals, and GET /api/users for names. */
export function createAdminApi(api: ApiClient) {
  return {
    users: () => api.get<Paged<UserSummary>>("/api/users", { query: { limit: 200 } }),
    pendingChangeRequests: () => api.get<Paged<ChangeRequest>>("/api/change-requests", { query: { status: "pending", limit: 200 } }),
    approve: async (id: Id, body: ReviewRequest = {}) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests/" + seg(id) + "/approve", body)),
    reject: async (id: Id, body: ReviewRequest) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests/" + seg(id) + "/reject", body)),
    /** v1.4: void entries are excluded unless status 'void' is passed (admin lists too). */
    entries: (userId: Id, from: DateString, to: DateString) =>
      api.get<Paged<TimeEntry>>("/api/time-entries", { query: { userId, from, to, limit: 200 } }),
    patchEntry: (id: Id, body: AdminPatchTimeEntryRequest) => api.patch<TimeEntry>("/api/admin/time-entries/" + seg(id), body),
    auditLog: (q: AuditQuery) => api.get<Paged<AuditRow>>("/api/admin/audit-log", { query: { ...q } }),
    /** Never sends an empty \`?userIds=\`: no ids (null or []) means "all", so the param is omitted. Ids are de-duplicated and capped at 200. */
    totals: (userIds: Id[] | null, from: DateString, to: DateString) => {
      const ids = userIds ? [...new Set(userIds.filter(Boolean))].slice(0, 200) : [];
      return api.get<UserTotals>("/api/admin/totals", { query: { userIds: ids.length ? ids.join(",") : undefined, from, to } });
    },
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
