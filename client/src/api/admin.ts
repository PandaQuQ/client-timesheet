import type { SettlementDetailWithLines } from "./timesheet";
import type {
  AdminCreateTimeEntryRequest,
  AdminPatchReimbursementRequest,
  AdminSetPayRateRequest,
  AdminUserPayRatesResponse,
  PayRateRequestDecisionBody,
  PayRateRequestDecisionResponse,
  PayRateRequestListResponse,
  PayRateRequestStatus,
  UserProjectPayRate,
  AdminPatchTimeEntryRequest,
  AdminProjectsResponse,
  AdminSettings,
  AdminTimezonesResponse,
  CreatePositionRequest,
  CreateProjectRequest,
  CreateRegistrationCodeResponse,
  PasswordResetCodeRequest,
  PasswordResetCodeResponse,
  PatchPositionRequest,
  CreateSharePageRequest,
  CreateSharePageResponse,
  PatchProjectRequest,
  PatchSharePageRequest,
  ProjectResponse,
  ProjectStatus,
  SharePageItem,
  SharePageStatus,
  RegistrationCodeStatus,
  AuditRow,
  ChangeRequest,
  ChangeRequestResponse,
  DateString,
  Id,
  Paged,
  Reimbursement,
  ReviewRequest,
  TimeEntry,
  UserStatus,
  UserTotals,
  ConfirmSettlementRequest,
  ContractLocale,
  SettlementExportRequest,
  SettlementListQuery,
  SettlementPreviewRequest,
  SettlementPreviewResponse,
  SettlementRecord,
  SettlementResponse,
  UndoSettlementRequest,
} from "@shared/contract";
import type {
  AdminPositionsResponse,
  CreateRegistrationCodeRequestV21,
  PatchUserRequestV21,
  PositionResponse,
  RegistrationCodeItemV21,
  UserSummaryWithPosition,
} from "../app/positions";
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
    users: (status?: UserStatus | "all") => api.get<Paged<UserSummaryWithPosition>>("/api/users", { query: { status, limit: 200 } }),
    // ---- M3 (contract v1.6 / v1.7, §5.2 and §5.6) ----
    /** v1.7 (B4) + v2.1 positionId: the response is the updated UserSummary. */
    patchUser: (id: Id, body: PatchUserRequestV21) => api.patch<UserSummaryWithPosition>("/api/users/" + seg(id), body),
    /** v1.15: soft-delete a member account (204). */
    deleteUser: (id: Id) => api.delete<void>("/api/users/" + seg(id)),
    /** 204. On yourself the session ends after the response (v1.7 B7). */
    resetMfa: (id: Id) => api.post<void>("/api/users/" + seg(id) + "/mfa/reset"),
    revokeSessions: (id: Id) => api.post<void>("/api/users/" + seg(id) + "/sessions/revoke"),
    passwordResetCode: (id: Id, body: PasswordResetCodeRequest) => api.post<PasswordResetCodeResponse>("/api/users/" + seg(id) + "/password-reset-code", body),
    createCode: (body: CreateRegistrationCodeRequestV21) => api.post<CreateRegistrationCodeResponse>("/api/registration-codes", body),
    codes: (kind: RegistrationCodeItemV21["kind"], status?: RegistrationCodeStatus) =>
      api.get<Paged<RegistrationCodeItemV21>>("/api/registration-codes", { query: { kind, status, limit: 200 } }),
    revokeCode: (id: Id) => api.post<void>("/api/registration-codes/" + seg(id) + "/revoke"),
    /** v1.15: delete an expired or revoked registration/reset code (204). */
    deleteCode: (id: Id) => api.delete<void>("/api/registration-codes/" + seg(id)),
    settings: () => api.get<AdminSettings>("/api/admin/settings"),
    /** Sends the value as given; the response carries the stored (canonical) name, which the UI uses from then on. */
    patchSettings: (body: AdminSettings) => api.patch<AdminSettings>("/api/admin/settings", body),
    timezones: () => api.get<AdminTimezonesResponse>("/api/admin/settings/timezones"),
    pendingChangeRequests: () => api.get<Paged<ChangeRequest>>("/api/change-requests", { query: { status: "pending", limit: 200 } }),
    approve: async (id: Id, body: ReviewRequest = {}) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests/" + seg(id) + "/approve", body)),
    reject: async (id: Id, body: ReviewRequest) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests/" + seg(id) + "/reject", body)),
    /** v1.4: void entries are excluded unless status 'void' is passed (admin lists too). */
    entries: (userId: Id, from: DateString, to: DateString, cursor?: string, projectId?: Id | "none") =>
      api.get<Paged<TimeEntry>>("/api/time-entries", { query: { userId, from, to, limit: 200, cursor, ...(projectId ? { projectId } : {}) } }),
    createEntry: (body: AdminCreateTimeEntryRequest) => api.post<TimeEntry>("/api/admin/time-entries", body),
    patchEntry: (id: Id, body: AdminPatchTimeEntryRequest) => api.patch<TimeEntry>("/api/admin/time-entries/" + seg(id), body),
    patchReimbursement: (id: Id, body: AdminPatchReimbursementRequest) => api.patch<Reimbursement>("/api/admin/reimbursements/" + seg(id), body),
    decideReimbursement: (id: Id, body: { decision: "approved" | "rejected"; note?: string | null }) =>
      api.post<Reimbursement>("/api/admin/reimbursements/" + seg(id) + "/decision", body),
    voidEntry: (id: Id, reason: string) => api.post<TimeEntry>("/api/admin/time-entries/" + seg(id) + "/void", { reason }),
    auditLog: (q: AuditQuery) => api.get<Paged<AuditRow>>("/api/admin/audit-log", { query: { ...q } }),
    /** Never sends an empty `?userIds=`: no ids (null or []) means "all", so the param is omitted. Ids are de-duplicated and capped at 200. */
    totals: (userIds: Id[] | null, from: DateString, to: DateString, projectId?: Id | "none") => {
      const ids = userIds ? [...new Set(userIds.filter(Boolean))].slice(0, 200) : [];
      return api.get<UserTotals>("/api/admin/totals", { query: { userIds: ids.length ? ids.join(",") : undefined, from, to, ...(projectId ? { projectId } : {}) } });
    },
    // ---- M4 share pages (contract §6.1) ----
    sharePages: (status?: SharePageStatus, cursor?: string) =>
      api.get<Paged<SharePageItem>>("/api/share-pages", { query: { status, limit: 200, cursor } }),
    /** token and url come back only here, once (contract §6.1). userIds are de-duplicated, title trimmed. */
    createSharePage: (body: CreateSharePageRequest) =>
      api.post<CreateSharePageResponse>("/api/share-pages", { ...body, title: body.title.trim(), userIds: [...new Set(body.userIds)] }),
    patchSharePage: (id: Id, body: PatchSharePageRequest) =>
      api.patch<SharePageItem>("/api/share-pages/" + seg(id), body.title === undefined ? body : { ...body, title: body.title.trim() }),
    /** 204; revoking an already revoked page is 204 too (v1.9). */
    revokeSharePage: (id: Id) => api.post<void>("/api/share-pages/" + seg(id) + "/revoke"),
    /** v2.2: 204; removes an active, expired or revoked share page. Missing or already deleted: 404 not_found. */
    deleteSharePage: (id: Id) => api.delete<void>("/api/share-pages/" + seg(id)),
    // ---- v1.13 projects ----
    projects: (status?: ProjectStatus) =>
      api.get<AdminProjectsResponse>("/api/admin/projects", { query: status ? { status } : {} }),
    createProject: (body: CreateProjectRequest) => api.post<ProjectResponse>("/api/admin/projects", body),
    patchProject: (id: Id, body: PatchProjectRequest) => api.patch<ProjectResponse>("/api/admin/projects/" + seg(id), body),
    putProjectMembers: (id: Id, userIds: Id[]) =>
      api.put<ProjectResponse>("/api/admin/projects/" + seg(id) + "/members", { userIds: [...new Set(userIds)] }),
    // ---- v2.1 custom member positions ----
    positions: (opts?: { includeArchived?: boolean }) =>
      api.get<AdminPositionsResponse>("/api/admin/positions", { query: opts?.includeArchived === false ? { includeArchived: 0 } : {} }),
    createPosition: (body: CreatePositionRequest) => api.post<PositionResponse>("/api/admin/positions", body),
    patchPosition: (id: Id, body: PatchPositionRequest) => api.patch<PositionResponse>("/api/admin/positions/" + seg(id), body),
    // ---- v2.7 multi-user settlements & streaming ZIP export ----
    previewSettlement: (body: SettlementPreviewRequest) =>
      api.post<SettlementPreviewResponse>("/api/admin/settlements/preview", body),
    confirmSettlement: (body: ConfirmSettlementRequest, idempotencyKey: string) =>
      api.post<SettlementResponse>("/api/admin/settlements", body, {
        headers: { "Idempotency-Key": idempotencyKey },
      }),
    listSettlements: (q: SettlementListQuery = {}) =>
      api.get<Paged<SettlementRecord>>("/api/admin/settlements", {
        query: {
          userId: q.userId,
          from: q.from,
          to: q.to,
          includeUndone: q.includeUndone === false ? 0 : undefined,
          limit: q.limit,
          cursor: q.cursor,
        },
      }),
    getSettlement: (id: Id) =>
      api.get<SettlementDetailWithLines>("/api/admin/settlements/" + seg(id)),
    undoSettlement: (id: Id, body: UndoSettlementRequest = {}) =>
      api.post<SettlementResponse>("/api/admin/settlements/" + seg(id) + "/undo", body),
    exportSettlementZip: (body: SettlementExportRequest) =>
      api.download("POST", "/api/admin/exports/settlement.zip", body),
    // ---- v2.8.2 member × project pay rates & approval requests ----
    userPayRates: (userId: Id) =>
      api.get<AdminUserPayRatesResponse>("/api/admin/users/" + seg(userId) + "/pay-rates"),
    setUserProjectPayRate: (userId: Id, projectId: Id, body: AdminSetPayRateRequest) =>
      api.put<{ rate: UserProjectPayRate }>(
        "/api/admin/users/" + seg(userId) + "/projects/" + seg(projectId) + "/pay-rate",
        body,
      ),
    deleteUserProjectPayRate: (userId: Id, projectId: Id) =>
      api.delete<void>("/api/admin/users/" + seg(userId) + "/projects/" + seg(projectId) + "/pay-rate"),
    payRateRequests: (status: PayRateRequestStatus | "all" = "pending") =>
      api.get<PayRateRequestListResponse>("/api/admin/pay-rate-requests", { query: { status } }),
    decidePayRateRequest: (id: Id, body: PayRateRequestDecisionBody) =>
      api.post<PayRateRequestDecisionResponse>("/api/admin/pay-rate-requests/" + seg(id) + "/decision", body),
    exportSettlementByIdZip: (id: Id, locale?: ContractLocale) =>
      api.download("GET", "/api/admin/settlements/" + seg(id) + "/export.zip", undefined, {
        query: locale ? { locale } : undefined,
      }),
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
