import type { CreateReimbursementRequestV210 } from "../app/reimbursementV210";
import type {
  ChangeRequestResponse,
  ChangeRequest,
  CreateChangeRequestRequest,
  CreatePayRateRequestBody,
  CreateReimbursementRequest,
  MyPayRatesResponse,
  PayRateRequest,
  CreateReimbursementResponse,
  DateString,
  EntryRevisionsResponse,
  Id,
  MeResponse,
  MyProjectsResponse,
  ChangePasswordRequest,
  PatchMePreferencesRequest,
  PatchMePreferencesResponse,
  PatchMeRequest,
  PatchTimeEntryRequest,
  PatchTimeEntryResponse,
  SessionUser,
  Paged,
  Reimbursement,
  ContractLocale,
  ReimbursementQuery,
  ConfirmSettlementRequest,
  SettlementDetailResponse,
  SettlementExportRequest,
  SettlementListQuery,
  SettlementPreviewRequest,
  SettlementPreviewResponse,
  SettlementRecord,
  SettlementResponse,
  UndoSettlementRequest,
  TimeEntry,
  TimeEntryQuery,
  UploadedFile,
  UserTotals,
  DeleteTotpRequest,
  RecoveryCodesRegenerateRequest,
  RecoveryCodesRegenerateResponse,
  TotpConfirmResponse,
  TotpEnrollResponse,
  WebauthnAuthenticateOptionsResponse,
  WebauthnCredentialsResponse,
  WebauthnJson,
  WebauthnOptionsRequest,
  WebauthnRegisterOptionsResponse,
  WebauthnRegisterVerifyRequest,
  WebauthnRegisterVerifyResponse,
} from "@shared/contract";
import type { ApiClient } from "./client";

export interface ChangeRequestQuery {
  status?: ChangeRequest["status"];
  targetKind?: ChangeRequest["targetKind"];
  targetId?: Id;
  limit?: number;
  cursor?: string;
}

/**
 * Contract 5.5 wraps the create response as {changeRequest}; for withdraw / approve / reject it only says "200 returns
 * changeRequest". Accept both the bare object and the wrapper until the contract pins it (PR notes).
 */
/** v1.5: every single-change-request response is {changeRequest}; lists stay Paged<ChangeRequest>. */
export function unwrapChangeRequest(body: ChangeRequestResponse): ChangeRequest {
  return body.changeRequest;
}

const seg = (id: string) => encodeURIComponent(id);

/** M2 employee endpoints (contract 5.3 lists, 5.4, 5.5, 5.6 /api/me/totals). Clock in/out live in clock.ts. */
export interface SettlementDetailReceipt {
  id: Id;
  mime: string;
  sizeBytes: number;
}

export interface SettlementDetailTimeEntry {
  id: Id;
  userId: Id;
  userDisplayName: string;
  projectId: Id | null;
  projectName: string | null;
  date: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number;
  isOvertime: boolean;
  note: string | null;
}

export interface SettlementDetailReimbursement {
  id: Id;
  userId: Id;
  userDisplayName: string;
  expenseDate: string;
  category: string;
  currency: string;
  amountMinor: number;
  description: string;
  receiptFileId: Id | null;
  receiptCount: number;
  receipts: SettlementDetailReceipt[];
}

export interface SettlementDetailWithLines extends SettlementDetailResponse {
  timeEntries?: SettlementDetailTimeEntry[];
  reimbursements?: SettlementDetailReimbursement[];
}


// v2.8 personal work schedules & one-click overtime split (aligned 1:1 with contract #169)
export type TimeOfDay = string;
export type Workday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface WorkSchedule {
  startTime: TimeOfDay;
  endTime: TimeOfDay;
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
  updatedAt: string;
}

export interface WorkScheduleResponse {
  defaultSchedule: WorkSchedule | null;
  systemFallback: WorkSchedule;
  projectOverrides: ProjectWorkScheduleOverride[];
}

export interface UpdateWorkScheduleRequest {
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
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  isOvertime: boolean;
  kind: SplitOvertimeSegmentKind;
}

export interface SplitOvertimeRequest {
  dryRun?: boolean;
  expectedVersion?: number;
}

export interface SplitOvertimeResponse {
  dryRun: boolean;
  sourceEntryId: Id;
  effectiveSchedule: WorkSchedule;
  scheduleSource: WorkScheduleSource;
  segments: SplitOvertimeSegment[];
  entries?: TimeEntry[];
}

export function createTimesheetApi(api: ApiClient) {
  return {
    me: () => api.get<MeResponse>("/api/me"),
    /** v1.11: PATCH /api/me/preferences (session timeout and/or locale). Returns the saved preferences. */
    patchPreferences: (body: PatchMePreferencesRequest) => api.patch<PatchMePreferencesResponse>("/api/me/preferences", body),
    /** PATCH /api/me: own display name. */
    patchMe: (body: PatchMeRequest) => api.patch<SessionUser>("/api/me", body),
    /** POST /api/auth/password: changes own password and revokes other sessions. */
    changePassword: (body: ChangePasswordRequest) => api.post<void>("/api/auth/password", body),
    /** POST /api/auth/logout or /logout-all. */
    logout: (all = false) => api.post<void>(all ? "/api/auth/logout-all" : "/api/auth/logout", {}),
    // ---- 2FA management (contract 3.1 / 3.2 v1.3) ----
    totpEnroll: async (): Promise<TotpEnrollResponse> => {
      const r = await api.post<TotpEnrollResponse & { otpauthUrl?: string }>("/api/auth/totp/enroll", {});
      return { secret: r.secret, otpauthUri: r.otpauthUri || r.otpauthUrl || "" };
    },
    totpConfirm: (code: string) => api.post<TotpConfirmResponse>("/api/auth/totp/confirm", { code }),
    totpRemove: (currentPassword: string) =>
      api.delete<void>("/api/auth/totp", { currentPassword } satisfies DeleteTotpRequest),
    listPasskeys: async (): Promise<WebauthnCredentialsResponse> => {
      const r = await api.get<WebauthnCredentialsResponse & { credentials?: WebauthnCredentialsResponse["items"] }>("/api/auth/webauthn/credentials");
      const items = Array.isArray(r?.items) ? r.items : Array.isArray(r?.credentials) ? r.credentials : [];
      return { items, nextCursor: r?.nextCursor ?? null };
    },
    webauthnRegisterOptions: () =>
      api.post<WebauthnRegisterOptionsResponse>("/api/auth/webauthn/register/options", {} satisfies WebauthnOptionsRequest),
    webauthnRegisterVerify: (response: WebauthnJson, name?: string | null) =>
      api.post<WebauthnRegisterVerifyResponse>("/api/auth/webauthn/register/verify", {
        response,
        name,
      } satisfies WebauthnRegisterVerifyRequest),
    deletePasskey: (id: Id) => api.delete<void>("/api/auth/webauthn/credentials/" + seg(id)),
    webauthnAuthenticateOptions: () =>
      api.post<WebauthnAuthenticateOptionsResponse>("/api/auth/webauthn/authenticate/options", {} satisfies WebauthnOptionsRequest),
    regenerateRecoveryCodes: (body: RecoveryCodesRegenerateRequest) =>
      api.post<RecoveryCodesRegenerateResponse>("/api/auth/recovery-codes/regenerate", body),
    /** v1.13: GET /api/projects (assigned active projects, or includeArchived=1 for record filters). */
    myProjects: (opts?: { includeArchived?: boolean }) =>
      api.get<MyProjectsResponse>("/api/projects", { query: opts?.includeArchived ? { includeArchived: 1 } : {} }),
    meTotals: (from: DateString, to: DateString, projectId?: Id | "none") =>
      api.get<UserTotals>("/api/me/totals", { query: { from, to, ...(projectId ? { projectId } : {}) } }),
    listEntries: (q: TimeEntryQuery = {}) => api.get<Paged<TimeEntry>>("/api/time-entries", { query: { ...q } }),
    getEntry: (id: Id) => api.get<TimeEntry>("/api/time-entries/" + seg(id)),
    selfVoidEntry: (id: Id, expectedVersion: number) => api.post<TimeEntry>("/api/time-entries/" + seg(id) + "/self-void", { expectedVersion }),
    /** v2.6: employee same-day direct edit (no approval) or admin direct edit. */
    patchEntry: (id: Id, body: PatchTimeEntryRequest) => api.patch<PatchTimeEntryResponse>("/api/time-entries/" + seg(id), body),
    /** v2.6: immutable revision history for a time entry. */
    entryRevisions: (id: Id) => api.get<EntryRevisionsResponse>("/api/time-entries/" + seg(id) + "/revisions"),
    /** v2.6: immutable revision history for a reimbursement. */
    reimbursementRevisions: (id: Id) => api.get<EntryRevisionsResponse>("/api/reimbursements/" + seg(id) + "/revisions"),
    listReimbursements: (q: ReimbursementQuery = {}) => api.get<Paged<Reimbursement>>("/api/reimbursements", { query: { ...q } }),
    getReimbursement: (id: Id) => api.get<Reimbursement>("/api/reimbursements/" + seg(id)),
    createReimbursement: async (body: CreateReimbursementRequest | CreateReimbursementRequestV210) =>
      (await api.post<CreateReimbursementResponse>("/api/reimbursements", body)).reimbursement,
    /** G3 (approved): multipart/form-data with a single file field named "file". */
    uploadFile: (file: Blob, name: string) => {
      const form = new FormData();
      form.append("file", file, name);
      return api.post<UploadedFile>("/api/files", form);
    },
    createChangeRequest: async (body: CreateChangeRequestRequest) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests", body)),
    listChangeRequests: (q: ChangeRequestQuery = {}) => api.get<Paged<ChangeRequest>>("/api/change-requests", { query: { ...q } }),
    getChangeRequest: async (id: Id) => unwrapChangeRequest(await api.get<ChangeRequestResponse>("/api/change-requests/" + seg(id))),
    withdrawChangeRequest: async (id: Id) => unwrapChangeRequest(await api.post<ChangeRequestResponse>("/api/change-requests/" + seg(id) + "/withdraw", {})),
    // ---- v2.7.1 employee self-service settlements & ZIP export ----
    previewMySettlement: (body: SettlementPreviewRequest) =>
      api.post<SettlementPreviewResponse>("/api/me/settlements/preview", body),
    confirmMySettlement: (body: ConfirmSettlementRequest, idempotencyKey: string) =>
      api.post<SettlementResponse>("/api/me/settlements", body, {
        headers: { "Idempotency-Key": idempotencyKey },
      }),
    getMySettlement: (id: Id) =>
      api.get<SettlementDetailWithLines>("/api/me/settlements/" + seg(id)),
    undoMySettlement: (id: Id, body: UndoSettlementRequest = {}) =>
      api.post<SettlementResponse>("/api/me/settlements/" + seg(id) + "/undo", body),
    listMySettlements: (q: SettlementListQuery = {}) =>
      api.get<Paged<SettlementRecord>>("/api/me/settlements", {
        query: {
          from: q.from,
          to: q.to,
          includeUndone: q.includeUndone === false ? 0 : undefined,
          limit: q.limit,
          cursor: q.cursor,
        },
      }),
    exportMySettlementZip: (body: SettlementExportRequest) =>
      api.download("POST", "/api/me/exports/settlement.zip", body),
    workSchedule: () => api.get<WorkScheduleResponse>("/api/me/work-schedule"),
    updateWorkSchedule: (body: UpdateWorkScheduleRequest) =>
      api.put<WorkScheduleResponse>("/api/me/work-schedule", body),
    updateProjectWorkSchedule: (projectId: Id, body: UpdateProjectWorkScheduleRequest) =>
      api.put<WorkScheduleResponse>("/api/me/work-schedule/projects/" + seg(projectId), body),
    deleteProjectWorkSchedule: (projectId: Id) =>
      api.delete<WorkScheduleResponse>("/api/me/work-schedule/projects/" + seg(projectId)),
    splitOvertime: (entryId: Id, body: SplitOvertimeRequest = {}) =>
      api.post<SplitOvertimeResponse>("/api/time-entries/" + seg(entryId) + "/split-overtime", body),
    // ---- v2.8.2 member pay rates & change requests ----
    myPayRates: () => api.get<MyPayRatesResponse>("/api/me/pay-rates"),
    createPayRateRequest: (body: CreatePayRateRequestBody) =>
      api.post<{ request: PayRateRequest }>("/api/me/pay-rate-requests", body),
    exportMySettlementByIdZip: (id: Id, locale?: ContractLocale) =>
      api.download("GET", "/api/me/settlements/" + seg(id) + "/export.zip", undefined, {
        query: locale ? { locale } : undefined,
      }),
  };
}

export type TimesheetApi = ReturnType<typeof createTimesheetApi>;
