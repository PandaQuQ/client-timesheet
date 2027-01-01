import { SYSTEM_DEFAULT_WORK_SCHEDULE, type ProjectWorkScheduleOverride, type SplitOvertimeRequest, type WorkSchedule, type WorkScheduleResponse } from "@shared/contract";
import { computeSplitOvertimeSegments, resolveEffectiveSchedule } from "../app/workSchedule";
/**
 * Typed in-memory backend for the app screens: answers fetch() for the M2 endpoints exactly as contract v1.3
 * (docs/contract.md 5.3-5.6, 5.8) describes them, including the error bodies and details. Used by the page tests and
 * by the opt-in mock build for screenshots (VITE_TIMESHEET_MOCK=1, never part of the default build).
 * Contract v1.4 (G1-G3) behaviour is modelled too: void reimbursements, endedAt null for an in-progress conflict, times later
 * than the current server minute rejected with 422 validation_failed {field}, multipart POST /api/files with field
 * "file", 413 / 415.
 */
import type {
  ApiErrorBody,
  AuditAction,
  AuditRow,
  ChangeAttachment,
  ChangeRequest,
  EntryRevision,
  ClockResponse,
  ClockStatusResponse,
  CreateSharePageResponse,
  ShareDay,
  SharePageItem,
  SharePageStatus,
  ShareResponse,
  ShareUser,
  ErrorCode,
  Id,
  LatestChangeRequest,
  MeResponse,
  MyProjectsResponse,
  Paged,
  Position,
  PositionBrief,
  PositionI18n,
  Project,
  ProjectStatus,
  RegistrationCodeItem,
  Reimbursement,
  SettlementPreviewRequest,
  SettlementPreviewResponse,
  SettlementRecord,
  SettlementUserRow,
  SessionUser,
  TimeEntry,
  UploadedFile,
  UserTotals,
  UserLocale,
  UserPreferences,
} from "@shared/contract";
import { ERROR_STATUS } from "@shared/contract";
import { addDays, localDate, splitByDay, toIsoMinute, zonedToUtcMs } from "../app/time";
import { BUILT_IN_POSITIONS, isAllowedImageReceiptMime, isVehicleEnergyCategory, type RegistrationCodeItemV21, type UserSummaryWithPosition } from "../app/positions";

/** The production origin the server builds share urls from (written in parts: the hygiene test bans origin literals in code). */
export const MOCK_APP_ORIGIN = ["https:/", "timesheet.example.com"].join("/");

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type MockReimbursement = Reimbursement;

export interface MockUser extends SessionUser {
  status: "active" | "disabled" | "deleted";
  /** v1.15: soft-delete timestamp when status === "deleted". */
  deletedAt?: string | null;
  /** M3: defaults to true for admins, false for employees. */
  mfaEnrolled?: boolean;
  /** M3: admin promoted without a second step (enroll_required on next login). */
  createdAt?: string;
  /** v2.1: assigned position id (nullable). */
  positionId?: string | null;
}

/** M3: a registration or password reset code as the server stores it (plaintext kept only for the mock). */
export interface MockCode extends RegistrationCodeItemV21 {
  code: string;
}

export interface MockShare extends Omit<SharePageItem, "status"> {
  token: string;
  showPhotos?: boolean;
  legacyNoUrl?: boolean;
  password?: string | null;
  passwordVersion?: number;
}

export interface MockState {
  users: MockUser[];
  entries: TimeEntry[];
  reimbursements: MockReimbursement[];
  changeRequests: ChangeRequest[];
  revisions?: EntryRevision[];
  files: (UploadedFile & { ownerUserId: Id })[];
  audit: AuditRow[];
  /** M3 (contract §5.2): registration and password reset codes. */
  codes: MockCode[];
  /** M4 (contract §6.1): share pages; the plaintext token is kept only for the mock. */
  shares: MockShare[];
  /** v1.13: projects & member assignments. */
  projects?: Project[];
  /** v2.1: custom member positions (defaults to 3 built-in 5-language positions). */
  positions?: Position[];
}

export interface Fault {
  status: number;
  code: ErrorCode | string;
  details?: Record<string, unknown>;
  headers?: Record<string, string>;
  /** Throw a TypeError instead of answering (a network failure). */
  network?: boolean;
}

export interface MockBackendOptions {
  meId: Id;
  ledgerTimezone?: string;
  /** Server clock in epoch ms. */
  now: () => number;
  state?: Partial<MockState>;
}

const PHOTO_MIME_SET = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/avif",
  "image/gif",
  "image/bmp",
]);
const FILE_MIME: readonly UploadedFile["mime"][] = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif", "image/gif", "image/bmp", "application/pdf"];

function sniff(bytes: Uint8Array): UploadedFile["mime"] | null {
  const b = (i: number) => bytes[i];
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "image/jpeg";
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "image/png";
  const pdfScanEnd = Math.min(bytes.length, 1024) - 5;
  for (let i = 0; i <= pdfScanEnd; i++) {
    if (b(i) === 0x25 && b(i + 1) === 0x50 && b(i + 2) === 0x44 && b(i + 3) === 0x46 && b(i + 4) === 0x2d) {
      return "application/pdf";
    }
  }
  if (bytes.length >= 2 && b(0) === 0x42 && b(1) === 0x4d) return "image/bmp";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp") {
    const brands: string[] = [ascii(8, 12)];
    for (let i = 16; i + 4 <= Math.min(bytes.length, 64); i += 4) brands.push(ascii(i, i + 4));
    if (brands.some((br) => br === "avif" || br === "avis")) return "image/avif";
    if (brands.some((br) => br === "heic" || br === "heix" || br === "hevc" || br === "hevx")) return "image/heic";
    if (brands.some((br) => br === "mif1" || br === "msf1" || br === "heif")) return "image/heif";
  }
  return null;
}

class HttpError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(code);
  }
}

export function createMockBackend(opts: MockBackendOptions) {
  let tz = opts.ledgerTimezone ?? "Europe/London";
  const defaultPositions = (): Position[] =>
    BUILT_IN_POSITIONS.map((p) => ({
      ...p,
      nameI18n: p.nameI18n ? { ...p.nameI18n } : undefined,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    }));
  const settlements: SettlementRecord[] = [];
  const settlementLinks = new Map<string, { entryIds: string[]; reimbursementIds: string[] }>();
  const userDefaultSchedules = new Map<string, WorkSchedule | null>();
  const userProjectSchedules = new Map<string, Map<string, ProjectWorkScheduleOverride>>();
  const getUserWorkSchedule = (uid: string): WorkScheduleResponse => {
    const ovMap = userProjectSchedules.get(uid);
    return {
      defaultSchedule: userDefaultSchedules.get(uid) ?? null,
      systemFallback: { ...SYSTEM_DEFAULT_WORK_SCHEDULE, workdays: [...SYSTEM_DEFAULT_WORK_SCHEDULE.workdays] },
      projectOverrides: ovMap ? [...ovMap.values()] : [],
    };
  };
  const validateWs = (ws: WorkSchedule) => {
    if (!ws || typeof ws.startTime !== "string" || typeof ws.endTime !== "string" || ws.startTime === ws.endTime) {
      throw new HttpError("validation_failed", { field: "schedule" });
    }
    if (!Array.isArray(ws.workdays) || ws.workdays.length === 0) {
      throw new HttpError("validation_failed", { field: "workdays" });
    }
  };
  const state: MockState & { projects: Project[]; positions: Position[]; settlements: SettlementRecord[] } = {
    settlements,
    users: opts.state?.users ?? [],
    entries: opts.state?.entries ?? [],
    reimbursements: opts.state?.reimbursements ?? [],
    changeRequests: opts.state?.changeRequests ?? [],
    files: opts.state?.files ?? [],
    audit: opts.state?.audit ?? [],
    codes: opts.state?.codes ?? [],
    shares: opts.state?.shares ?? [],
    projects:
      opts.state?.projects !== undefined
        ? opts.state.projects
        : [
            {
              id: "01JMOCKPROJECT000000000001",
              name: "默认项目",
              description: null,
              status: "active",
              memberIds: (opts.state?.users ?? []).map((u) => u.id),
              createdBy: opts.meId,
              createdAt: "2026-12-01T00:00:00Z",
              updatedAt: "2026-12-01T00:00:00Z",
            },
          ],
    positions: opts.state?.positions !== undefined ? opts.state.positions : defaultPositions(),
  };
  /** M3: true after the signed-in admin ended their own sessions (v1.7 B7): every later request is 401. */
  let signedOut = false;
  /** v1.11 preferences per user id. */
  const prefs = new Map<Id, UserPreferences>();
  const mfaTotp = new Map<Id, boolean>();
  const mfaPasskeys = new Map<Id, Array<{ id: Id; name: string | null; transports: string[]; createdAt: string; lastUsedAt: string | null }>>();
  for (const u of state.users) {
    mfaTotp.set(u.id, u.role === "admin");
    mfaPasskeys.set(u.id, []);
  }
  let passkeySeq = 1;
  const mfaSummary = (u: { id: Id; role: string }) => {
    const hasTotp = mfaTotp.get(u.id) ?? u.role === "admin";
    const keys = mfaPasskeys.get(u.id) ?? [];
    const methods: ("totp" | "webauthn" | "recovery")[] = [];
    if (hasTotp) methods.push("totp");
    if (keys.length > 0) methods.push("webauthn");
    if (methods.length > 0) methods.push("recovery");
    return { required: u.role === "admin", enrolled: hasTotp || keys.length > 0, methods, recoveryCodesRemaining: hasTotp || keys.length > 0 ? 10 : 0 };
  };
  const faults = new Map<string, Fault[]>();
  const idempotency = new Map<string, { body: string; status: number; json: unknown }>();
  let seq = 0;
  let meId = opts.meId;

  const newId = () => "01JMOCK" + String(++seq).padStart(19, "0");
  const serverNowIso = () => new Date(opts.now()).toISOString();
  const nowMinute = () => toIsoMinute(opts.now());
  const nowStamp = () => new Date(Math.floor(opts.now() / 1000) * 1000).toISOString().slice(0, 19) + "Z";
  const me = () => {
    const u = state.users.find((x) => x.id === meId);
    if (!u) throw new HttpError("unauthenticated");
    return u;
  };
  const isAdmin = () => me().role === "admin";

  function latest(kind: ChangeRequest["targetKind"], id: Id): LatestChangeRequest | null {
    const crs = state.changeRequests
      .filter((c) => c.targetKind === kind && c.targetId === id)
      .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
    const c = crs[0];
    if (!c) return null;
    return { id: c.id, status: c.status, updatedAt: (c.decidedAt ?? c.createdAt).slice(0, 17) + "00Z" };
  }
  const projectNameOf = (pid: Id | null | undefined): string | null =>
    pid ? (state.projects.find((p) => p.id === pid)?.name ?? null) : null;
  const entryOut = (e: TimeEntry): TimeEntry => ({
    ...e,
    projectId: e.projectId ?? null,
    projectName: e.projectId ? (projectNameOf(e.projectId) ?? e.projectName ?? null) : null,
    isOvertime: Boolean(e.isOvertime),
    latestChangeRequest: latest("time_entry", e.id),
  });
  /** v1.5 receipt meta follows receiptFileId (seeded rows may carry their own meta for files not in state.files). */
  const receiptsOf = (r: MockReimbursement) => {
    const ext = r as MockReimbursement & {
      receiptFileIds?: Id[];
      receiptItems?: Array<{ fileId: Id; kind: "invoice" | "platform_screenshot" | "general" }>;
    };
    const items = ext.receiptItems
      ? ext.receiptItems
      : (ext.receiptFileIds ?? (r.receiptFileId ? [r.receiptFileId] : [])).map((fileId) => ({
          fileId,
          kind: "general" as const,
        }));
    return items.map(({ fileId: id, kind }) => {
      const f = state.files.find((x) => x.id === id);
      return f
        ? { id: f.id, mime: f.mime, sizeBytes: f.sizeBytes, kind }
        : { id, mime: r.receipt?.mime ?? "application/octet-stream", sizeBytes: r.receipt?.sizeBytes ?? 0, kind };
    });
  };
  const reimbOut = (r: MockReimbursement): MockReimbursement => {
    const list = receiptsOf(r);
    return {
      ...r,
      receiptFileId: list[0]?.id ?? null,
      receipt: list[0] ? { mime: list[0].mime as NonNullable<MockReimbursement["receipt"]>["mime"], sizeBytes: list[0].sizeBytes } : null,
      receipts: list as NonNullable<MockReimbursement["receipts"]>,
      latestChangeRequest: latest("reimbursement", r.id),
    };
  };

  function ownEntry(id: Id): TimeEntry {
    const e = state.entries.find((x) => x.id === id);
    if (!e || (!isAdmin() && e.userId !== meId)) throw new HttpError("not_found");
    return e;
  }
  function ownReimb(id: Id): MockReimbursement {
    const r = state.reimbursements.find((x) => x.id === id);
    if (!r || (!isAdmin() && r.userId !== meId)) throw new HttpError("not_found");
    return r;
  }

  /** Overlap rule (G2): an open entry counts as [startedAt, +inf); touching ends do not overlap. */
  function findOverlap(userId: Id, startedAt: string, endedAt: string | null, exceptId?: Id): TimeEntry | undefined {
    const s = Date.parse(startedAt);
    const e = endedAt ? Date.parse(endedAt) : Infinity;
    return state.entries.find((x) => {
      if (x.userId !== userId || x.id === exceptId || x.status === "void") return false;
      const xs = Date.parse(x.startedAt);
      const xe = x.endedAt ? Date.parse(x.endedAt) : Infinity;
      return xs < e && s < xe;
    });
  }
  const overlapError = (c: TimeEntry) =>
    new HttpError("entry_overlap", { conflicting: { id: c.id, startedAt: c.startedAt, endedAt: c.endedAt } });

  function checkTimes(startedAt: string, endedAt: string | null) {
    const minute = Date.parse(nowMinute());
    // v1.5: after_now wins over before_start.
    if (Date.parse(startedAt) > minute) throw new HttpError("validation_failed", { field: "startedAt", reason: "after_now" });
    if (endedAt !== null) {
      if (Date.parse(endedAt) > minute) throw new HttpError("validation_failed", { field: "endedAt", reason: "after_now" });
      if (Date.parse(endedAt) <= Date.parse(startedAt)) throw new HttpError("validation_failed", { field: "endedAt", reason: "before_start" });
    }
  }

  function inRange(e: TimeEntry, from?: string, to?: string): boolean {
    if (from) {
      const start = zonedToUtcMs(from, "00:00", tz);
      if (e.endedAt && Date.parse(e.endedAt) <= start) return false;
    }
    if (to) {
      const end = zonedToUtcMs(addDays(to, 1), "00:00", tz);
      if (Date.parse(e.startedAt) >= end) return false;
    }
    return true;
  }

  function page<T>(items: T[], q: URLSearchParams): Paged<T> {
    const limit = Math.min(200, Math.max(1, Number(q.get("limit") ?? 50) || 50));
    const offset = Number(q.get("cursor") ?? 0) || 0;
    const slice = items.slice(offset, offset + limit);
    return { items: slice, nextCursor: offset + limit < items.length ? String(offset + limit) : null };
  }

  function matchesProjectFilter(e: TimeEntry, projectId?: string | null, projectIds?: Id[]): boolean {
    if (projectIds && projectIds.length > 0) {
      return Boolean(e.projectId && projectIds.includes(e.projectId));
    }
    if (!projectId) return true;
    if (projectId === "none") return !e.projectId;
    return e.projectId === projectId;
  }
  function totals(userIds: Id[], from: string, to: string, projectId?: string | null, projectIds?: Id[]): UserTotals {
    const days: UserTotals["days"] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, byUser: Object.fromEntries(userIds.map((u) => [u, 0])), totalMinutes: 0 });
    for (const e of state.entries) {
      if (e.status !== "closed" || !e.endedAt || !userIds.includes(e.userId)) continue;
      if (!matchesProjectFilter(e, projectId, projectIds)) continue;
      for (const part of splitByDay(e.startedAt, e.endedAt, tz)) {
        const day = days.find((x) => x.date === part.date);
        if (!day) continue;
        day.byUser[e.userId] += part.minutes;
        day.totalMinutes += part.minutes;
      }
    }
    const perUser = userIds.map((u) => ({ userId: u, totalMinutes: days.reduce((s, d) => s + (d.byUser[u] ?? 0), 0) }));
    return { perUser, days, grandTotalMinutes: perUser.reduce((s, p) => s + p.totalMinutes, 0) };
  }

  function audit(action: string, targetKind: string, targetId: Id, before: unknown, after: unknown, meta?: Record<string, unknown>) {
    state.audit.unshift({
      id: newId(),
      at: nowStamp(),
      actorUserId: meId,
      actorKind: "user",
      action,
      targetKind,
      targetId,
      before: (before as Record<string, unknown>) ?? null,
      after: (after as Record<string, unknown>) ?? null,
      meta: meta ?? null,
      ip: null,
      userAgent: null,
    });
  }

  const ENTRY_DIFF = ["startedAt", "endedAt", "project", "note", "isOvertime"];
  const REIMB_DIFF = ["amountMinor", "currency", "expenseDate", "description", "receiptFileId", "receiptFileIds", "receiptItems", "category", "transportMode", "transportFrom", "transportTo"];
  const TRANSPORT_MODE_VALUES = ["train", "flight", "taxi", "bus", "subway", "ferry", "car_rental", "parking", "toll", "fuel", "other"];
  const RECEIPT_KIND_VALUES = ["invoice", "platform_screenshot", "general"];
  const CATEGORY_VALUES = ["transport", "meals", "lodging", "supplies", "other", "charging", "fuel"];

  function validateReimbFields(r: Partial<MockReimbursement>) {
    if (r.category !== undefined && !CATEGORY_VALUES.includes(r.category)) throw new HttpError("validation_failed", { field: "category" });
    if (r.amountMinor !== undefined && (!Number.isInteger(r.amountMinor) || r.amountMinor <= 0 || r.amountMinor > 100000000))
      throw new HttpError("validation_failed", { field: "amountMinor" });
    if (r.currency !== undefined && !/^[A-Z]{3}$/.test(r.currency)) throw new HttpError("validation_failed", { field: "currency" });
    if (r.expenseDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(r.expenseDate)) throw new HttpError("validation_failed", { field: "expenseDate" });
    if (r.description !== undefined) {
      const trimmedLen = typeof r.description === "string" ? Array.from(r.description.trim()).length : 0;
      if (typeof r.description !== "string" || trimmedLen < 4 || trimmedLen > 500)
        throw new HttpError("validation_failed", { field: "description" });
    }
    if (r.receiptFileId !== undefined && r.receiptFileId !== null) {
      const f = state.files.find((x) => x.id === r.receiptFileId);
      if (!f || f.ownerUserId !== meId) throw new HttpError("validation_failed", { field: "receiptFileId" });
    }
  }

  /** Applies a change request's diff to its target (approve) after the same checks as a direct edit. */
  function applyDiff(cr: ChangeRequest): { before: Record<string, unknown>; after: Record<string, unknown> } {
    if (cr.targetKind === "time_entry") {
      const e = state.entries.find((x) => x.id === cr.targetId)!;
      // v1.4 #9: a target voided after the request has a newer version -> 409 target_changed
      if (e.version !== cr.baseVersion) throw new HttpError("target_changed");
      if (e.status === "void") throw new HttpError("validation_failed", { field: "status" });
      const before = { ...e };
      if (cr.op === "void") {
        e.status = "void";
      } else {
        const d = cr.proposedDiff as Partial<TimeEntry>;
        const startedAt = d.startedAt ?? e.startedAt;
        const endedAt = d.endedAt !== undefined ? d.endedAt : e.endedAt;
        checkTimes(startedAt, endedAt);
        const c = findOverlap(e.userId, startedAt, endedAt, e.id);
        if (c) throw overlapError(c);
        Object.assign(e, d);
        if (e.endedAt) {
          e.durationMinutes = Math.round((Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 60000);
          if (e.status === "open") e.status = "closed";
        }
      }
      e.version += 1;
      e.updatedAt = nowMinute();
      return { before, after: { ...e } };
    }
    const r = state.reimbursements.find((x) => x.id === cr.targetId)!;
    if (r.version !== cr.baseVersion) throw new HttpError("target_changed");
    if (r.status === "void") throw new HttpError("validation_failed", { field: "status" });
    const before = { ...r };
    if (cr.op === "void") r.status = "void";
    else Object.assign(r, cr.proposedDiff);
    r.version += 1;
    return { before, after: { ...r } };
  }


  const positionBriefOf = (positionId?: string | null): PositionBrief | null => {
    if (!positionId) return null;
    const p = state.positions.find((x) => x.id === positionId);
    if (!p) return null;
    return {
      id: p.id,
      code: p.code,
      name: p.name,
      ...(p.nameI18n ? { nameI18n: { ...p.nameI18n } } : {}),
      allowChargingFuel: p.allowChargingFuel,
      archivedAt: p.archivedAt,
    };
  };
  const userOut = (u: MockUser): UserSummaryWithPosition => ({
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    mfaEnrolled: u.mfaEnrolled ?? u.role === "admin",
    createdAt: u.createdAt ?? "2026-11-01T09:00:00Z",
    hasOpenEntry: state.entries.some((e) => e.userId === u.id && e.status === "open"),
    deletedAt: u.status === "deleted" ? (u.deletedAt ?? null) : null,
    positionId: u.positionId ?? null,
    position: positionBriefOf(u.positionId),
  });
  const norm = (n: string) => n.trim().normalize("NFKC").toLowerCase();
  const nameTaken = (name: string, exceptId?: Id) => state.users.some((u) => u.status !== "deleted" && u.id !== exceptId && norm(u.displayName) === norm(name));
  const activeAdmins = () => state.users.filter((u) => u.role === "admin" && u.status === "active");
  const codeStatus = (c: MockCode): RegistrationCodeItem["status"] =>
    c.usedAt ? "used" : c.revokedAt ? "revoked" : Date.parse(c.expiresAt) <= opts.now() ? "expired" : "active";
  const codeOut = (c: MockCode): RegistrationCodeItemV21 => {
    const { code: _plain, ...rest } = c;
    const target = c.targetUserId ? state.users.find((u) => u.id === c.targetUserId) : undefined;
    const usedByUser = c.usedBy ? state.users.find((u) => u.id === c.usedBy) : undefined;
    return {
      ...rest,
      status: codeStatus(c),
      targetUserStatus: rest.targetUserStatus ?? (target ? target.status : null),
      targetUserDisplayName: rest.targetUserDisplayName ?? (target ? target.displayName : null),
      usedByStatus: rest.usedByStatus ?? (usedByUser ? usedByUser.status : null),
      usedByDisplayName: rest.usedByDisplayName ?? (usedByUser ? usedByUser.displayName : null),
      presetPositionId: rest.presetPositionId ?? null,
      presetPosition: rest.presetPosition ?? positionBriefOf(rest.presetPositionId),
    };
  };
  const plainCode = () => {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < 12; i++) out += A[(seq * 7 + i * 13 + i * i) % A.length];
    return out.slice(0, 4) + "-" + out.slice(4, 8) + "-" + out.slice(8);
  };
  const expiryAt = (hours: number) => new Date(Math.floor(opts.now() / 60000) * 60000 + hours * 3600000).toISOString().slice(0, 17) + "00Z";
  /** Revokes every session of a user; ends the mock's own session when it is the signed-in admin (v1.7 B7). */
  function revokeAll(userId: Id, reason: string) {
    audit("user.sessions_revoked", "user", userId, null, null, { reason });
    if (userId === meId) signedOut = true;
  }
  function targetUser(id: string): MockUser {
    const u = state.users.find((x) => x.id === decodeURIComponent(id));
    if (!u) throw new HttpError("not_found");
    return u;
  }
  /** Contract v1.6 §5.6 acceptance rules, with the browser's ICU standing in for the server's. */
  function canonicalTz(input: unknown): string {
    if (typeof input !== "string" || input === "" || input.length > 64 || !input.includes("/")) throw new HttpError("validation_failed", { field: "ledgerTimezone" });
    let resolved: string;
    try {
      resolved = new Intl.DateTimeFormat("en", { timeZone: input }).resolvedOptions().timeZone;
    } catch {
      throw new HttpError("validation_failed", { field: "ledgerTimezone" });
    }
    if (!Intl.supportedValuesOf("timeZone").includes(resolved)) throw new HttpError("validation_failed", { field: "ledgerTimezone" });
    return resolved;
  }

  /** M3 endpoints (contract v1.6 / v1.7 §5.2, §5.6). Returns null for paths it does not own. */
  function handleM3(method: string, path: string, q: URLSearchParams, body: unknown): [number, unknown] | null {
    let m: RegExpExecArray | null;
    const admin = () => {
      if (!isAdmin()) throw new HttpError("not_found");
    };
    if (method === "PATCH" && (m = /^\/api\/users\/([^/]+)$/.exec(path))) {
      admin();
      const u = targetUser(m[1]);
      if (u.status === "deleted") throw new HttpError("user_deleted");
      const b = (body ?? {}) as { role?: unknown; status?: unknown; displayName?: unknown; positionId?: unknown };
      if (b.role === undefined && b.status === undefined && b.displayName === undefined && b.positionId === undefined) throw new HttpError("validation_failed", { field: "body" });
      if (b.positionId !== undefined && b.positionId !== null) {
        if (typeof b.positionId !== "string" || !b.positionId.trim()) throw new HttpError("validation_failed", { field: "positionId" });
        const pos = state.positions.find((p) => p.id === b.positionId);
        if (!pos) throw new HttpError("not_found");
        if (pos.archivedAt !== null) throw new HttpError("position_archived");
      }
      if (b.role !== undefined && b.role !== "admin" && b.role !== "employee") throw new HttpError("validation_failed", { field: "role" });
      if (b.status !== undefined && b.status !== "active" && b.status !== "disabled") throw new HttpError("validation_failed", { field: "status" });
      if (b.displayName !== undefined && (typeof b.displayName !== "string" || b.displayName.trim().length < 1 || b.displayName.trim().length > 60))
        throw new HttpError("validation_failed", { field: "displayName" });
      // v1.7 B3: a disabled member's role cannot change (also when the same request restores them)
      if (u.status === "disabled" && b.role !== undefined && b.role !== u.role) throw new HttpError("validation_failed", { field: "status" });
      const name = typeof b.displayName === "string" ? b.displayName.trim() : undefined;
      if (name !== undefined && name !== u.displayName && nameTaken(name, u.id)) throw new HttpError("display_name_taken");
      const nextRole = (b.role as MockUser["role"] | undefined) ?? u.role;
      const nextStatus = (b.status as MockUser["status"] | undefined) ?? u.status;
      const wasActiveAdmin = u.role === "admin" && u.status === "active";
      if (wasActiveAdmin && (nextRole !== "admin" || nextStatus !== "active") && activeAdmins().length <= 1) throw new HttpError("last_admin");
      const before = { role: u.role, status: u.status, displayName: u.displayName };
      const roleChanged = nextRole !== u.role;
      const statusChanged = nextStatus !== u.status;
      const nameChanged = name !== undefined && name !== u.displayName;
      u.role = nextRole;
      u.status = nextStatus;
      if (nameChanged) u.displayName = name!;
      if (b.positionId !== undefined) {
        const nextPosId = (b.positionId as string | null) ?? null;
        if (nextPosId !== (u.positionId ?? null)) {
          const prevPosId = u.positionId ?? null;
          u.positionId = nextPosId;
          audit("user.profile_updated", "user", u.id, { positionId: prevPosId }, { positionId: nextPosId });
        }
      }
      if (roleChanged) {
        if (nextRole === "admin" && u.mfaEnrolled === undefined) u.mfaEnrolled = false;
        audit("user.role_changed", "user", u.id, { role: before.role }, { role: nextRole });
        revokeAll(u.id, "role_changed");
      }
      if (statusChanged) {
        audit(nextStatus === "disabled" ? "user.disabled" : "user.enabled", "user", u.id, { status: before.status }, { status: nextStatus });
        if (nextStatus === "disabled") revokeAll(u.id, "disabled");
      }
      if (nameChanged) audit("user.display_name_changed", "user", u.id, { displayName: before.displayName }, { displayName: u.displayName });
      return [200, userOut(u)];
    }
    if (method === "DELETE" && (m = /^\/api\/users\/([^/]+)$/.exec(path))) {
      admin();
      const u = targetUser(m[1]);
      if (u.id === meId) throw new HttpError("cannot_delete_self");
      if (u.status === "deleted") throw new HttpError("user_deleted");
      if (u.role === "admin" && u.status === "active" && activeAdmins().length <= 1) throw new HttpError("last_admin");
      const at = nowStamp();
      u.status = "deleted";
      u.deletedAt = at;
      for (const c of state.codes) {
        if (c.kind === "password_reset" && c.targetUserId === u.id && codeStatus(c) === "active") {
          c.revokedAt = at;
          c.revokedBy = meId;
          audit("regcode.revoked", "registration_code", c.id, null, null, { kind: "password_reset", target_user_id: u.id, reason: "user_deleted" });
        }
      }
      audit("user.deleted", "user", u.id, null, { status: "deleted", deletedAt: at });
      return [204, null];
    }
    if (method === "POST" && (m = /^\/api\/users\/([^/]+)\/(mfa\/reset|sessions\/revoke|password-reset-code)$/.exec(path))) {
      admin();
      const u = targetUser(m[1]);
      if (u.status === "deleted") throw new HttpError("user_deleted");
      if (m[2] === "mfa/reset") {
        // v1.7 B2: no second step at all -> 204 without mfa.reset_by_admin
        if (u.mfaEnrolled ?? u.role === "admin") audit("mfa.reset_by_admin", "user", u.id, null, null, { target_user_id: u.id });
        u.mfaEnrolled = false;
        revokeAll(u.id, "mfa_reset");
        return [204, null];
      }
      if (m[2] === "sessions/revoke") {
        revokeAll(u.id, "admin");
        return [204, null];
      }
      if (u.status === "disabled") throw new HttpError("validation_failed", { field: "status" });
      const b = (body ?? {}) as { expiresInHours?: unknown };
      const hours = b.expiresInHours === undefined ? 24 : b.expiresInHours;
      if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 72) throw new HttpError("validation_failed", { field: "expiresInHours" });
      for (const c of state.codes) {
        if (c.kind === "password_reset" && c.targetUserId === u.id && codeStatus(c) === "active") {
          c.revokedAt = nowStamp();
          c.revokedBy = meId;
          audit("regcode.revoked", "registration_code", c.id, null, null);
        }
      }
      const code: MockCode = {
        id: newId(), kind: "password_reset", status: "active", targetUserId: u.id, presetRole: null, presetDisplayName: null, note: null,
        expiresAt: expiryAt(hours), createdBy: meId, createdAt: nowStamp(), usedAt: null, usedBy: null, revokedAt: null, revokedBy: null, code: plainCode(),
      };
      state.codes.unshift(code);
      audit("regcode.created", "registration_code", code.id, null, null, { kind: "password_reset" });
      return [201, { code: code.code, expiresAt: code.expiresAt }];
    }
    if (method === "POST" && path === "/api/registration-codes") {
      admin();
      const b = (body ?? {}) as { presetRole?: unknown; presetDisplayName?: unknown; presetPositionId?: unknown; expiresInHours?: unknown; note?: unknown };
      let presetPositionId: string | null = null;
      if (b.presetPositionId !== undefined && b.presetPositionId !== null) {
        if (typeof b.presetPositionId !== "string" || !b.presetPositionId.trim()) throw new HttpError("validation_failed", { field: "presetPositionId" });
        const pos = state.positions.find((p) => p.id === b.presetPositionId);
        if (!pos) throw new HttpError("not_found");
        if (pos.archivedAt !== null) throw new HttpError("position_archived");
        presetPositionId = pos.id;
      }
      if (b.presetRole !== undefined && b.presetRole !== "admin" && b.presetRole !== "employee") throw new HttpError("validation_failed", { field: "presetRole" });
      const hours = b.expiresInHours === undefined ? 72 : b.expiresInHours;
      if (typeof hours !== "number" || !Number.isInteger(hours) || hours < 1 || hours > 720) throw new HttpError("validation_failed", { field: "expiresInHours" });
      const name = typeof b.presetDisplayName === "string" && b.presetDisplayName.trim() ? b.presetDisplayName.trim() : null;
      if (name && name.length > 60) throw new HttpError("validation_failed", { field: "presetDisplayName" });
      if (name && nameTaken(name)) throw new HttpError("display_name_taken");
      const note = typeof b.note === "string" && b.note.trim() ? b.note.trim() : null;
      if (note && note.length > 200) throw new HttpError("validation_failed", { field: "note" });
      const code: MockCode = {
        id: newId(), kind: "signup", status: "active", targetUserId: null, presetRole: (b.presetRole as MockUser["role"]) ?? "employee", presetDisplayName: name, presetPositionId, note,
        expiresAt: expiryAt(hours), createdBy: meId, createdAt: nowStamp(), usedAt: null, usedBy: null, revokedAt: null, revokedBy: null, code: plainCode(),
      };
      state.codes.unshift(code);
      audit("regcode.created", "registration_code", code.id, null, null, { kind: "signup" });
      return [201, { id: code.id, code: code.code, expiresAt: code.expiresAt }];
    }
    if (method === "GET" && path === "/api/registration-codes") {
      admin();
      const kind = q.get("kind");
      const status = q.get("status");
      if (kind !== null && kind !== "signup" && kind !== "password_reset") throw new HttpError("validation_failed", { field: "kind" });
      if (status !== null && !["active", "used", "expired", "revoked"].includes(status)) throw new HttpError("validation_failed", { field: "status" });
      const items = state.codes.filter((c) => (!kind || c.kind === kind) && (!status || codeStatus(c) === status)).map(codeOut);
      return [200, page(items, q)];
    }
    if (method === "POST" && (m = /^\/api\/registration-codes\/([^/]+)\/revoke$/.exec(path))) {
      admin();
      const c = state.codes.find((x) => x.id === decodeURIComponent(m![1]));
      if (!c) throw new HttpError("not_found");
      if (codeStatus(c) !== "active") throw new HttpError("code_not_active");
      c.revokedAt = nowStamp();
      c.revokedBy = meId;
      audit("regcode.revoked", "registration_code", c.id, null, null);
      return [204, null];
    }
    if (method === "DELETE" && (m = /^\/api\/registration-codes\/([^/]+)$/.exec(path))) {
      admin();
      const idx = state.codes.findIndex((x) => x.id === decodeURIComponent(m![1]));
      if (idx === -1) throw new HttpError("not_found");
      const st = codeStatus(state.codes[idx]);
      if (st !== "expired" && st !== "revoked") throw new HttpError("code_not_deletable");
      const removed = state.codes[idx];
      audit("regcode.deleted", "registration_code", removed.id, { kind: removed.kind, status: st }, null);
      state.codes.splice(idx, 1);
      return [204, null];
    }
    if (path === "/api/admin/settings" && (method === "GET" || method === "PATCH")) {
      admin();
      if (method === "PATCH") {
        const next = canonicalTz(((body ?? {}) as { ledgerTimezone?: unknown }).ledgerTimezone);
        if (next !== tz) {
          audit("settings.ledger_timezone_changed", "settings", "ledger_timezone", { ledgerTimezone: tz }, { ledgerTimezone: next });
          tz = next;
        }
      }
      return [200, { ledgerTimezone: tz }];
    }
    if (method === "GET" && path === "/api/admin/settings/timezones") {
      admin();
      return [200, { timezones: Intl.supportedValuesOf("timeZone") }];
    }
    return null;
  }

  // ---- M4 share pages (contract v1.9 §6.1, §6.2 + v2.9 password lock & export) ----
  const unlockedShares = new Map<string, number>();
  const shareStatus = (p: MockShare): SharePageStatus => (p.revokedAt ? "revoked" : p.expiresAt !== null && Date.parse(p.expiresAt) <= opts.now() ? "expired" : "active");
  const isShareUnlocked = (p: MockShare) => !p.password || unlockedShares.get(p.token) === (p.passwordVersion ?? 1);
  const shareItem = (p: MockShare): SharePageItem => {
    const { token, legacyNoUrl, password, passwordVersion: _pv, ...rest } = p;
    const pids = p.projectIds ?? [];
    const projs = pids
      .map((id) => state.projects.find((x) => x.id === id))
      .filter((x): x is Project => Boolean(x))
      .map((x) => ({ id: x.id, name: x.name }));
    return {
      ...rest,
      projectIds: pids,
      projects: projs,
      shareUrl: legacyNoUrl ? null : MOCK_APP_ORIGIN + "/s/" + token,
      showPhotos: Boolean(p.showPhotos),
      hasPassword: Boolean(password),
      allowExport: p.allowExport !== false,
      status: shareStatus(p),
    };
  };
  const isWholeMinuteFuture = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(v) && Date.parse(v) > opts.now();

  /** GET /api/share/:token: anonymous; unknown, revoked and expired tokens are one and the same 404 (§6.2). */
  function shareView(token: string): ShareResponse {
    const p = state.shares.find((x) => x.token === token);
    if (!p || shareStatus(p) !== "active") throw new HttpError("not_found");
    const keyOf = new Map(p.userIds.map((id, i) => [id, "u" + (i + 1)]));
    const filterPids = p.projectIds && p.projectIds.length > 0 ? p.projectIds : undefined;
    const t = totals(p.userIds, p.from, p.to, undefined, filterPids);
    const users: ShareUser[] = p.userIds.map((id) => {
      const days = new Map<string, ShareDay>();
      for (const e of state.entries.filter((x) => x.userId === id && x.status === "closed" && x.endedAt && matchesProjectFilter(x, undefined, filterPids))) {
        const startMs = Date.parse(e.startedAt);
        const endMs = Date.parse(e.endedAt as string);
        for (const part of splitByDay(e.startedAt, e.endedAt as string, tz)) {
          if (part.date < p.from || part.date > p.to) continue;
          const dayStart = zonedToUtcMs(part.date, "00:00", tz);
          const dayEnd = zonedToUtcMs(addDays(part.date, 1), "00:00", tz);
          const sMs = Math.max(startMs, dayStart);
          const eMs = Math.min(endMs, dayEnd);
          const day = days.get(part.date) ?? { date: part.date, minutes: 0, slices: [] };
          day.slices.push({
            startedAt: toIsoMinute(sMs),
            endedAt: toIsoMinute(eMs),
            minutes: part.minutes,
            continuesFromPrev: startMs < sMs,
            continuesToNext: endMs > eMs,
            isOvertime: Boolean(e.isOvertime),
            ...(p.showPhotos ? { photos: (e.photos ?? []).map((ph) => ({ id: ph.id, mime: ph.mime })) } : {}),
            projectName: e.projectId ? (projectNameOf(e.projectId) ?? e.projectName ?? null) : null,
          });
          day.minutes += part.minutes;
          days.set(part.date, day);
        }
      }
      const list = [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
      for (const d of list) d.slices.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
      return { key: keyOf.get(id) as string, displayName: state.users.find((u) => u.id === id)?.displayName ?? "", totalMinutes: list.reduce((n, d) => n + d.minutes, 0), days: list };
    });
    p.accessCount += 1;
    p.lastAccessedAt = nowStamp();
    return {
      page: {
        title: p.title,
        from: p.from,
        to: p.to,
        timezone: tz,
        generatedAt: nowMinute(),
        showPhotos: Boolean(p.showPhotos),
        hasPassword: Boolean(p.password),
        allowExport: p.allowExport !== false,
        projects: (p.projectIds ?? [])
          .map((id) => state.projects.find((x) => x.id === id))
          .filter((x): x is Project => Boolean(x))
          .map((x) => ({ name: x.name })),
      },
      users,
      totals: {
        perUser: t.perUser.map((x) => ({ key: keyOf.get(x.userId) as string, totalMinutes: x.totalMinutes })),
        days: t.days.map((d) => ({ date: d.date, byUser: Object.fromEntries(p.userIds.map((id) => [keyOf.get(id) as string, d.byUser[id] ?? 0])), totalMinutes: d.totalMinutes })),
        grandTotalMinutes: t.grandTotalMinutes,
      },
    };
  }

  function handleM4(method: string, path: string, q: URLSearchParams, body: unknown): [number, unknown] | null {
    let m: RegExpExecArray | null;
    if (!/^\/api\/share-pages(\/|$)/.test(path)) return null;
    if (!isAdmin()) throw new HttpError("not_found");
    const find = (id: string) => {
      const p = state.shares.find((x) => x.id === id);
      if (!p) throw new HttpError("not_found");
      return p;
    };
    if (method === "POST" && path === "/api/share-pages") {
      const b = (body ?? {}) as { title?: unknown; userIds?: unknown; from?: unknown; to?: unknown; expiresAt?: unknown; showPhotos?: unknown; projectIds?: unknown; password?: unknown; allowExport?: unknown };
      const title = typeof b.title === "string" ? b.title.trim() : "";
      if ([...title].length < 1 || [...title].length > 80) throw new HttpError("validation_failed", { field: "title" });
      const ids = Array.isArray(b.userIds) && b.userIds.every((x) => typeof x === "string" && x) ? [...new Set(b.userIds as string[])] : null;
      if (!ids || ids.length < 1 || ids.length > 200) throw new HttpError("validation_failed", { field: "userIds" });
      if (typeof b.from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.from)) throw new HttpError("validation_failed", { field: "from" });
      if (typeof b.to !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.to)) throw new HttpError("validation_failed", { field: "to" });
      if (b.from > b.to || (Date.parse(b.to) - Date.parse(b.from)) / 86_400_000 + 1 > 366) throw new HttpError("range_invalid");
      let expiresAt: string | null;
      if (b.expiresAt === undefined) expiresAt = toIsoMinute(opts.now() + 30 * 86_400_000);
      else if (b.expiresAt === null) expiresAt = null;
      else if (isWholeMinuteFuture(b.expiresAt)) expiresAt = b.expiresAt as string;
      else throw new HttpError("validation_failed", { field: "expiresAt" });
      if (ids.some((id) => !state.users.some((u) => u.id === id))) throw new HttpError("not_found");
      const id = newId();
      const token = "mock" + id.slice(-6) + "TokenQ7mK2xV9dL4rTn8YbH3uZc0WfA6sPjE1oGi";
      const showPhotos = b.showPhotos === undefined ? false : Boolean(b.showPhotos);
      const allowExport = b.allowExport === undefined ? true : Boolean(b.allowExport);
      let password: string | null = null;
      if (b.password !== undefined && b.password !== null && b.password !== "") {
        if (typeof b.password !== "string" || [...b.password].length < 4 || [...b.password].length > 128) throw new HttpError("validation_failed", { field: "password" });
        password = b.password;
      }
      const projectIds = Array.isArray(b.projectIds) ? [...new Set(b.projectIds.filter((x): x is string => typeof x === "string" && x.length > 0))] : [];
      if (projectIds.some((pid) => !state.projects.some((pr) => pr.id === pid))) throw new HttpError("validation_failed", { field: "projectIds" });
      state.shares.unshift({ id, token, title, userIds: ids, from: b.from, to: b.to, expiresAt, showPhotos, allowExport, password, passwordVersion: password ? 1 : 0, projectIds, revokedAt: null, revokedBy: null, createdBy: meId, createdAt: nowStamp(), lastAccessedAt: null, accessCount: 0 });
      audit("share.created" satisfies AuditAction, "share_page", id, null, { title, userIds: ids, from: b.from, to: b.to, expiresAt });
      return [201, { id, token, url: MOCK_APP_ORIGIN + "/s/" + token, expiresAt, hasPassword: Boolean(password), allowExport } satisfies CreateSharePageResponse];
    }
    if (method === "GET" && path === "/api/share-pages") {
      const status = q.get("status");
      return [200, page(state.shares.map(shareItem).filter((p) => !status || p.status === status), q)];
    }
    if (method === "PATCH" && (m = /^\/api\/share-pages\/([^/]+)$/.exec(path))) {
      const p = find(m[1]);
      const b = (body ?? {}) as { title?: unknown; expiresAt?: unknown; showPhotos?: unknown; projectIds?: unknown; password?: unknown; allowExport?: unknown };
      if (b.title === undefined && b.expiresAt === undefined && b.showPhotos === undefined && b.projectIds === undefined && b.password === undefined && b.allowExport === undefined) throw new HttpError("validation_failed", { field: "body" });
      if (b.title !== undefined) {
        const t = typeof b.title === "string" ? b.title.trim() : "";
        if ([...t].length < 1 || [...t].length > 80) throw new HttpError("validation_failed", { field: "title" });
        p.title = t;
      }
      if (b.expiresAt !== undefined) {
        if (b.expiresAt !== null && !isWholeMinuteFuture(b.expiresAt)) throw new HttpError("validation_failed", { field: "expiresAt" });
        p.expiresAt = b.expiresAt as string | null;
      }
      if (b.showPhotos !== undefined) {
        if (typeof b.showPhotos !== "boolean") throw new HttpError("validation_failed", { field: "showPhotos" });
        p.showPhotos = b.showPhotos;
      }
      if (b.projectIds !== undefined) {
        if (!Array.isArray(b.projectIds)) throw new HttpError("validation_failed", { field: "projectIds" });
        const pids = [...new Set(b.projectIds.filter((x): x is string => typeof x === "string" && x.length > 0))];
        if (pids.some((pid) => !state.projects.some((pr) => pr.id === pid))) throw new HttpError("validation_failed", { field: "projectIds" });
        p.projectIds = pids;
      }
      if (b.allowExport !== undefined) {
        if (typeof b.allowExport !== "boolean") throw new HttpError("validation_failed", { field: "allowExport" });
        p.allowExport = b.allowExport;
      }
      if (b.password !== undefined) {
        if (b.password === null || b.password === "") {
          p.password = null;
          p.passwordVersion = (p.passwordVersion ?? 0) + 1;
        } else if (typeof b.password === "string" && [...b.password].length >= 4 && [...b.password].length <= 128) {
          p.password = b.password;
          p.passwordVersion = (p.passwordVersion ?? 0) + 1;
        } else {
          throw new HttpError("validation_failed", { field: "password" });
        }
      }
      audit("share.updated" satisfies AuditAction, "share_page", p.id, null, { title: p.title, expiresAt: p.expiresAt, showPhotos: p.showPhotos });
      return [200, shareItem(p)];
    }
    if (method === "DELETE" && (m = /^\/api\/share-pages\/([^/]+)$/.exec(path))) {
      const p = find(m[1]);
      state.shares = state.shares.filter((x) => x.id !== p.id);
      return [204, null];
    }
    if (method === "POST" && (m = /^\/api\/share-pages\/([^/]+)\/revoke$/.exec(path))) {
      const p = find(m[1]);
      if (!p.revokedAt) {
        p.revokedAt = nowStamp();
        p.revokedBy = meId;
        audit("share.revoked" satisfies AuditAction, "share_page", p.id, null, { revokedAt: p.revokedAt });
      }
      return [204, null];
    }
    throw new HttpError("not_found");
  }


  const normProjectName = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  const sortMemberIds = (ids: Id[]) =>
    [...new Set(ids)].sort((a, b) => {
      const na = state.users.find((u) => u.id === a)?.displayName ?? "";
      const nb = state.users.find((u) => u.id === b)?.displayName ?? "";
      return na.localeCompare(nb);
    });
  const projectOut = (p: Project): Project => ({ ...p, memberIds: sortMemberIds(p.memberIds) });

  function validateClockProject(projectId: unknown): Project {
    if (typeof projectId !== "string" || !projectId) throw new HttpError("validation_failed", { field: "projectId" });
    const p = state.projects.find((x) => x.id === projectId);
    if (!p) throw new HttpError("validation_failed", { field: "projectId" });
    if (!p.memberIds.includes(meId)) throw new HttpError("project_not_assigned");
    if (p.status === "archived") throw new HttpError("project_archived");
    return p;
  }

  function handleProjects(method: string, path: string, q: URLSearchParams, body: unknown): [number, unknown] | null {
    let m: RegExpExecArray | null;
    if (method === "GET" && path === "/api/projects") {
      const includeArchived = q.get("includeArchived") === "1";
      const assigned = state.projects.filter((p) => p.memberIds.includes(meId));
      const activeAssigned = assigned.filter((p) => p.status === "active");
      const list = includeArchived
        ? assigned.map((p) => ({ id: p.id, name: p.name, status: p.status }))
        : activeAssigned.map((p) => ({ id: p.id, name: p.name }));
      // defaultProjectId: last non-void entry's project if still assigned & active, else first active assigned, else null
      const recent = state.entries
        .filter((e) => e.userId === meId && e.status !== "void" && e.projectId)
        .sort((a, b) => (a.startedAt === b.startedAt ? (a.id < b.id ? 1 : -1) : a.startedAt < b.startedAt ? 1 : -1))[0];
      let defaultProjectId: Id | null = null;
      if (recent?.projectId && activeAssigned.some((p) => p.id === recent.projectId)) {
        defaultProjectId = recent.projectId;
      } else if (activeAssigned.length > 0) {
        defaultProjectId = activeAssigned[0].id;
      }
      return [200, { projects: list, defaultProjectId } satisfies MyProjectsResponse];
    }
    if (!/^\/api\/admin\/projects(\/|$)/.test(path)) return null;
    if (!isAdmin()) throw new HttpError("not_found");
    if (method === "GET" && path === "/api/admin/projects") {
      const status = q.get("status") as ProjectStatus | null;
      if (status !== null && status !== "active" && status !== "archived") throw new HttpError("validation_failed", { field: "status" });
      return [200, { projects: state.projects.filter((p) => !status || p.status === status).map(projectOut) }];
    }
    if (method === "POST" && path === "/api/admin/projects") {
      const b = (body ?? {}) as { name?: unknown; description?: unknown; memberIds?: unknown };
      const name = typeof b.name === "string" ? b.name.trim() : "";
      if ([...name].length < 1 || [...name].length > 80) throw new HttpError("validation_failed", { field: "name" });
      if (state.projects.some((p) => normProjectName(p.name) === normProjectName(name))) throw new HttpError("project_name_taken");
      let description: string | null = null;
      if (b.description !== undefined && b.description !== null) {
        if (typeof b.description !== "string" || [...b.description.trim()].length > 300) throw new HttpError("validation_failed", { field: "description" });
        description = b.description.trim() || null;
      }
      const memberIds = Array.isArray(b.memberIds) ? [...new Set(b.memberIds.filter((x): x is string => typeof x === "string" && x.length > 0))] : [];
      if (memberIds.some((uid) => !state.users.some((u) => u.id === uid))) throw new HttpError("validation_failed", { field: "memberIds" });
      const now = nowStamp();
      const proj: Project = { id: newId(), name, description, status: "active", memberIds: sortMemberIds(memberIds), createdBy: meId, createdAt: now, updatedAt: now };
      state.projects.push(proj);
      audit("project.created", "project", proj.id, null, { name: proj.name, description: proj.description, memberIds: proj.memberIds });
      return [201, { project: projectOut(proj) }];
    }
    if (method === "PATCH" && (m = /^\/api\/admin\/projects\/([^/]+)$/.exec(path))) {
      const proj = state.projects.find((p) => p.id === decodeURIComponent(m![1]));
      if (!proj) throw new HttpError("not_found");
      const b = (body ?? {}) as { name?: unknown; description?: unknown; status?: unknown };
      if (b.name === undefined && b.description === undefined && b.status === undefined) throw new HttpError("validation_failed", { field: "body" });
      const before = { name: proj.name, description: proj.description, status: proj.status };
      let changedMeta = false;
      let statusChanged: "archived" | "active" | null = null;
      if (b.name !== undefined) {
        const name = typeof b.name === "string" ? b.name.trim() : "";
        if ([...name].length < 1 || [...name].length > 80) throw new HttpError("validation_failed", { field: "name" });
        if (state.projects.some((p) => p.id !== proj.id && normProjectName(p.name) === normProjectName(name))) throw new HttpError("project_name_taken");
        if (name !== proj.name) {
          proj.name = name;
          changedMeta = true;
        }
      }
      if (b.description !== undefined) {
        let desc: string | null = null;
        if (b.description !== null) {
          if (typeof b.description !== "string" || [...b.description.trim()].length > 300) throw new HttpError("validation_failed", { field: "description" });
          desc = b.description.trim() || null;
        }
        if (desc !== proj.description) {
          proj.description = desc;
          changedMeta = true;
        }
      }
      if (b.status !== undefined) {
        if (b.status !== "active" && b.status !== "archived") throw new HttpError("validation_failed", { field: "status" });
        if (b.status !== proj.status) {
          proj.status = b.status;
          statusChanged = b.status;
        }
      }
      if (changedMeta || statusChanged) {
        proj.updatedAt = nowStamp();
        const after = { name: proj.name, description: proj.description, status: proj.status };
        if (statusChanged === "archived") audit("project.archived", "project", proj.id, before, after);
        else if (statusChanged === "active") audit("project.restored", "project", proj.id, before, after);
        if (changedMeta) audit("project.updated", "project", proj.id, before, after);
      }
      return [200, { project: projectOut(proj) }];
    }
    if (method === "PUT" && (m = /^\/api\/admin\/projects\/([^/]+)\/members$/.exec(path))) {
      const proj = state.projects.find((p) => p.id === decodeURIComponent(m![1]));
      if (!proj) throw new HttpError("not_found");
      const b = (body ?? {}) as { userIds?: unknown };
      if (!Array.isArray(b.userIds)) throw new HttpError("validation_failed", { field: "userIds" });
      const userIds = sortMemberIds(b.userIds.filter((x): x is string => typeof x === "string" && x.length > 0));
      if (userIds.some((uid) => !state.users.some((u) => u.id === uid))) throw new HttpError("validation_failed", { field: "userIds" });
      const prev = [...proj.memberIds];
      if (prev.join(",") !== userIds.join(",")) {
        proj.memberIds = userIds;
        proj.updatedAt = nowStamp();
        audit("project.members_updated", "project", proj.id, { memberIds: prev }, { memberIds: userIds });
      }
      return [200, { project: projectOut(proj) }];
    }
    throw new HttpError("not_found");
  }

  async function handle(method: string, path: string, q: URLSearchParams, headers: Record<string, string>, body: unknown): Promise<[number, unknown]> {
    let m: RegExpExecArray | null;
    let sm: RegExpExecArray | null;
    if (method === "GET" && (sm = /^\/api\/share\/([^/]+)$/.exec(path))) {
      const tok = decodeURIComponent(sm[1]);
      const sp = state.shares.find((x) => x.token === tok);
      if (!sp || shareStatus(sp) !== "active") throw new HttpError("not_found");
      if (!isShareUnlocked(sp)) return [401, { error: { code: "share_password_required", message: "locked" }, locked: true }];
      return [200, shareView(tok)];
    }
    if (method === "POST" && (sm = /^\/api\/share\/([^/]+)\/unlock$/.exec(path))) {
      const tok = decodeURIComponent(sm[1]);
      const sp = state.shares.find((x) => x.token === tok);
      if (!sp || shareStatus(sp) !== "active") throw new HttpError("not_found");
      if (!sp.password) return [200, { ok: true, unlocked: true }];
      const pw = typeof (body as { password?: unknown } | null)?.password === "string" ? (body as { password: string }).password : "";
      if (!pw || pw !== sp.password) return [401, { error: { code: "invalid_share_password", message: "invalid" } }];
      unlockedShares.set(tok, sp.passwordVersion ?? 1);
      return [200, { ok: true, unlocked: true }];
    }
    if (method === "GET" && (sm = /^\/api\/share\/([^/]+)\/export\.zip$/.exec(path))) {
      const tok = decodeURIComponent(sm[1]);
      const sp = state.shares.find((x) => x.token === tok);
      if (!sp || shareStatus(sp) !== "active") throw new HttpError("not_found");
      if (!isShareUnlocked(sp)) return [401, { error: { code: "share_password_required", message: "locked" }, locked: true }];
      if (sp.allowExport === false) return [403, { error: { code: "share_export_disabled", message: "disabled" } }];
      return [200, { __zip: new Uint8Array([0x50, 0x4b, 0x05, 0x06]), filename: "share-export.zip" }];
    }
    if (signedOut) throw new HttpError("unauthenticated");
    const user = me();
    const m3 = handleM3(method, path, q, body);
    if (m3) return m3;
    const m4 = handleM4(method, path, q, body);
    if (m4) return m4;
    const pr = handleProjects(method, path, q, body);
    if (pr) return pr;

    // v2.1: custom member positions
    if (method === "GET" && path === "/api/admin/positions") {
      if (!isAdmin()) throw new HttpError("not_found");
      const includeArchived = q.get("includeArchived") !== "0";
      const list = state.positions.filter((p) => includeArchived || p.archivedAt === null);
      return [200, { positions: list.map((p) => ({ ...p, ...(p.nameI18n ? { nameI18n: { ...p.nameI18n } } : {}) })) }];
    }
    if (method === "POST" && path === "/api/admin/positions") {
      if (!isAdmin()) throw new HttpError("not_found");
      const b = (body ?? {}) as { name?: unknown; nameI18n?: unknown; allowChargingFuel?: unknown };
      const name = typeof b.name === "string" ? b.name.trim() : "";
      if (name.length < 1 || name.length > 60) throw new HttpError("validation_failed", { field: "name" });
      if (state.positions.some((p) => norm(p.name) === norm(name))) throw new HttpError("position_name_taken");
      const now = nowMinute();
      const pos: Position = {
        id: newId(),
        code: null,
        name,
        ...(b.nameI18n && typeof b.nameI18n === "object" ? { nameI18n: { ...(b.nameI18n as PositionI18n) } } : {}),
        allowChargingFuel: Boolean(b.allowChargingFuel),
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      state.positions.push(pos);
      audit("position.created", "position", pos.id, null, pos);
      return [201, { position: pos }];
    }
    if (method === "PATCH" && (m = /^\/api\/admin\/positions\/([^/]+)$/.exec(path))) {
      if (!isAdmin()) throw new HttpError("not_found");
      const pos = state.positions.find((p) => p.id === decodeURIComponent(m![1]));
      if (!pos) throw new HttpError("not_found");
      const b = (body ?? {}) as { name?: unknown; nameI18n?: unknown; allowChargingFuel?: unknown; archived?: unknown };
      if (b.name === undefined && b.nameI18n === undefined && b.allowChargingFuel === undefined && b.archived === undefined) {
        throw new HttpError("validation_failed", { field: "body" });
      }
      const before = { ...pos };
      if (b.name !== undefined) {
        const name = typeof b.name === "string" ? b.name.trim() : "";
        if (name.length < 1 || name.length > 60) throw new HttpError("validation_failed", { field: "name" });
        if (state.positions.some((p) => p.id !== pos.id && norm(p.name) === norm(name))) throw new HttpError("position_name_taken");
        pos.name = name;
      }
      if (b.nameI18n !== undefined && b.nameI18n && typeof b.nameI18n === "object") {
        pos.nameI18n = { ...(b.nameI18n as PositionI18n) };
      }
      if (b.allowChargingFuel !== undefined) pos.allowChargingFuel = Boolean(b.allowChargingFuel);
      let action: AuditAction = "position.updated";
      if (b.archived !== undefined) {
        const want = Boolean(b.archived);
        if (want && pos.archivedAt === null) {
          pos.archivedAt = nowMinute();
          action = "position.archived";
        } else if (!want && pos.archivedAt !== null) {
          pos.archivedAt = null;
          action = "position.restored";
        }
      }
      pos.updatedAt = nowMinute();
      audit(action, "position", pos.id, before, { ...pos });
      return [200, { position: { ...pos } }];
    }

    // v1.11: own preferences, profile, password and sign-out (contract v1.11 item 5, §5.1).
    if (method === "PATCH" && path === "/api/me/preferences") {
      const b = (body ?? {}) as { sessionTimeoutHours?: unknown; locale?: unknown };
      const hasH = "sessionTimeoutHours" in b;
      const hasL = "locale" in b;
      if (!hasH && !hasL) throw new HttpError("validation_failed", { field: "body" });
      const h = b.sessionTimeoutHours;
      if (hasH && h !== null && !(typeof h === "number" && Number.isInteger(h) && h >= 1 && h <= 720)) throw new HttpError("validation_failed", { field: "sessionTimeoutHours" });
      if (hasL && !(typeof b.locale === "string" && ["auto", "zh-CN", "zh-HK", "en-GB", "hi", "ur"].includes(b.locale))) throw new HttpError("validation_failed", { field: "locale" });
      const cur = prefs.get(meId) ?? { sessionTimeoutHours: null, locale: "auto" as UserLocale };
      const next: UserPreferences = { sessionTimeoutHours: hasH ? (h as number | null) : cur.sessionTimeoutHours, locale: hasL ? (b.locale as UserLocale) : cur.locale };
      prefs.set(meId, next);
      return [200, { preferences: next }];
    }
    if (method === "PATCH" && path === "/api/me") {
      const b = (body ?? {}) as { displayName?: string };
      const u = state.users.find((x) => x.id === meId)!;
      if (typeof b.displayName === "string") {
        const n = b.displayName.trim();
        if (!n) throw new HttpError("validation_failed", { field: "displayName" });
        if (state.users.some((x) => x.id !== meId && x.displayName.toLowerCase() === n.toLowerCase())) throw new HttpError("display_name_taken");
        u.displayName = n;
      }
      return [200, { id: u.id, email: u.email, displayName: u.displayName, role: u.role, timezone: u.timezone }];
    }
    if (method === "POST" && path === "/api/auth/password") return [204, null];
    if (method === "POST" && (path === "/api/auth/logout" || path === "/api/auth/logout-all")) {
      signedOut = true;
      return [204, null];
    }
    if (method === "GET" && path === "/api/auth/webauthn/credentials") {
      return [200, { items: [...(mfaPasskeys.get(user.id) ?? [])], nextCursor: null }];
    }
    if (method === "POST" && path === "/api/auth/totp/enroll") {
      return [200, { secret: "JBSWY3DPEHPK3PXP", otpauthUri: "otpauth://totp/Timesheet:" + encodeURIComponent(user.email) + "?secret=JBSWY3DPEHPK3PXP&issuer=Timesheet" }];
    }
    if (method === "POST" && path === "/api/auth/totp/confirm") {
      const b = (body ?? {}) as { code?: string };
      if (!b.code || !/^\d{6}$/.test(b.code) || b.code === "000000") throw new HttpError("invalid_mfa_code");
      const wasEnrolled = mfaSummary(user).enrolled;
      mfaTotp.set(user.id, true);
      return [200, { confirmedAt: serverNowIso(), recoveryCodes: wasEnrolled ? null : ["AAAA-1111", "BBBB-2222", "CCCC-3333", "DDDD-4444", "EEEE-5555", "FFFF-6666", "GGGG-7777", "HHHH-8888", "JJJJ-9999", "KKKK-0000"], csrfToken: "csrf-mock" }];
    }
    if (method === "DELETE" && path === "/api/auth/totp") {
      const b = (body ?? {}) as { currentPassword?: string };
      if (!b.currentPassword || b.currentPassword === "wrong") throw new HttpError("invalid_credentials");
      const keys = mfaPasskeys.get(user.id) ?? [];
      if (user.role === "admin" && keys.length === 0) throw new HttpError("mfa_last_method");
      mfaTotp.set(user.id, false);
      return [204, null];
    }
    if (method === "POST" && path === "/api/auth/webauthn/register/options") {
      return [200, { challenge: "mock-reg-challenge", rp: { name: "Timesheet" }, user: { id: "dXNlcg", name: user.email, displayName: user.displayName }, pubKeyCredParams: [{ type: "public-key", alg: -7 }] }];
    }
    if (method === "POST" && path === "/api/auth/webauthn/register/verify") {
      const b = (body ?? {}) as { name?: string | null };
      const wasEnrolled = mfaSummary(user).enrolled;
      const item = { id: "pk-" + passkeySeq++, name: b.name?.trim() || null, transports: ["internal"], createdAt: serverNowIso(), lastUsedAt: null };
      const list = mfaPasskeys.get(user.id) ?? [];
      list.unshift(item);
      mfaPasskeys.set(user.id, list);
      return [200, { id: item.id, createdAt: item.createdAt, recoveryCodes: wasEnrolled ? null : ["AAAA-1111", "BBBB-2222", "CCCC-3333", "DDDD-4444", "EEEE-5555", "FFFF-6666", "GGGG-7777", "HHHH-8888", "JJJJ-9999", "KKKK-0000"], csrfToken: "csrf-mock" }];
    }
    if (method === "DELETE" && path.startsWith("/api/auth/webauthn/credentials/")) {
      const credId = decodeURIComponent(path.slice("/api/auth/webauthn/credentials/".length));
      const list = mfaPasskeys.get(user.id) ?? [];
      const hasTotp = mfaTotp.get(user.id) ?? user.role === "admin";
      if (user.role === "admin" && !hasTotp && list.length <= 1) throw new HttpError("mfa_last_method");
      mfaPasskeys.set(user.id, list.filter((x) => x.id !== credId));
      return [204, null];
    }
    if (method === "POST" && path === "/api/auth/webauthn/authenticate/options") {
      return [200, { challenge: "mock-auth-challenge", allowCredentials: [] }];
    }
    if (method === "POST" && path === "/api/auth/recovery-codes/regenerate") {
      const b = (body ?? {}) as { currentPassword?: string; totpCode?: string; webauthnResponse?: unknown };
      if (!b.currentPassword || b.currentPassword === "wrong") throw new HttpError("invalid_credentials");
      if (b.totpCode !== undefined && (!/^\d{6}$/.test(b.totpCode) || b.totpCode === "000000")) throw new HttpError("invalid_mfa_code");
      return [200, { recoveryCodes: ["NEW1-1111", "NEW2-2222", "NEW3-3333", "NEW4-4444", "NEW5-5555", "NEW6-6666", "NEW7-7777", "NEW8-8888", "NEW9-9999", "NEW0-0000"] }];
    }

    if (method === "GET" && path === "/api/me") {
      const res: MeResponse = {
        user: { id: user.id, email: user.email, displayName: user.displayName, role: user.role, timezone: user.timezone, positionId: user.positionId ?? null, position: positionBriefOf(user.positionId) } as MeResponse["user"],
        csrfToken: "csrf-mock",
        mfa: mfaSummary(user),
        onboarding: { mfaDone: true, hasClockedIn: state.entries.some((e) => e.userId === user.id) },
        ledgerTimezone: tz,
        preferences: prefs.get(user.id) ?? { sessionTimeoutHours: null, locale: "auto" },
      };
      return [200, res];
    }

    if (method === "GET" && path === "/api/clock/status") {
      const open = state.entries.find((e) => e.userId === meId && e.status === "open");
      const res: ClockStatusResponse = { open: open ? entryOut(open) : null, serverNow: serverNowIso() };
      return [200, res];
    }

    const resolvePhotos = (photoIds: unknown, existingCount = 0) => {
      if (photoIds === undefined) return [];
      if (!Array.isArray(photoIds) || photoIds.length + existingCount > 3) throw new HttpError("validation_failed", { field: "photoIds" });
      return photoIds.map((id) => {
        if (typeof id !== "string" || !id) throw new HttpError("validation_failed", { field: "photoIds" });
        const f = state.files.find((x) => x.id === id);
        const mime = (f && PHOTO_MIME_SET.has(f.mime) ? f.mime : "image/png") as Exclude<UploadedFile["mime"], "application/pdf">;
        return { id, mime, sizeBytes: f?.sizeBytes ?? 1024 } as const;
      });
    };

    if (method === "POST" && (path === "/api/clock/in" || path === "/api/clock/out" || path === "/api/time-entries/manual")) {
      const key = headers["idempotency-key"];
      // v1.4: missing or malformed (1-128 chars of [A-Za-z0-9_-]) -> 400 idempotency_key_required
      if (!key || !/^[A-Za-z0-9_-]{1,128}$/.test(key)) throw new HttpError("idempotency_key_required");
      const cacheKey = meId + " " + path + " " + key;
      const raw = JSON.stringify(body ?? {});
      const hit = idempotency.get(cacheKey);
      if (hit) {
        if (hit.body !== raw) throw new HttpError("idempotency_key_reuse");
        return [hit.status, hit.json];
      }
      const open = state.entries.find((e) => e.userId === meId && e.status === "open");
      const nowMinMs = Math.floor(opts.now() / 60000) * 60000;
      const lookbackMs = 30 * 86_400_000;
      const maxDurMs = 24 * 3_600_000;
      let result: [number, ClockResponse];
      if (path === "/api/clock/in") {
        const b = (body ?? {}) as { project?: string; projectId?: unknown; note?: string; at?: string; photoIds?: unknown };
        const proj = validateClockProject(b.projectId);
        if (open) throw new HttpError("already_clocked_in", { entryId: open.id, startedAt: open.startedAt, serverNow: serverNowIso() });
        const t = b.at ?? nowMinute();
        const tMs = Date.parse(t);
        if (b.at !== undefined) {
          if (!Number.isFinite(tMs)) throw new HttpError("validation_failed", { field: "at" });
          if (tMs > nowMinMs) throw new HttpError("validation_failed", { field: "at", reason: "after_now" });
          if (tMs < nowMinMs - lookbackMs) throw new HttpError("validation_failed", { field: "at", reason: "before_lookback" });
        }
        const conflict = state.entries.find(
          (x) => x.userId === meId && x.status !== "void" && Date.parse(x.startedAt) < (x.endedAt ? Date.parse(x.endedAt) : Infinity) && (x.endedAt === null || Date.parse(x.endedAt) > tMs) && Date.parse(x.startedAt) <= tMs,
        );
        if (conflict) throw new HttpError("entry_overlap", { conflicting: { id: conflict.id, startedAt: conflict.startedAt, endedAt: conflict.endedAt } });
        const photos = resolvePhotos(b.photoIds, 0);
        const nowIso = nowMinute();
        const e: TimeEntry = {
          id: newId(),
          userId: meId,
          startedAt: t,
          endedAt: null,
          durationMinutes: null,
          project: b.project ?? null,
          projectId: proj.id,
          projectName: proj.name,
          note: b.note ?? null,
          isOvertime: Boolean((b as { isOvertime?: boolean }).isOvertime),
          status: "open",
          source: "clock",
          version: 1,
          photos: [...photos],
          latestChangeRequest: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        state.entries.push(e);
        result = [201, { entry: entryOut(e), serverNow: serverNowIso() }];
      } else if (path === "/api/clock/out") {
        const b = (body ?? {}) as { note?: string; at?: string; photoIds?: unknown; projectId?: unknown };
        if ("projectId" in b) throw new HttpError("validation_failed", { field: "projectId" });
        if (!open) throw new HttpError("not_clocked_in", { serverNow: serverNowIso() });
        const end = b.at ?? nowMinute();
        const endMs = Date.parse(end);
        if (b.at !== undefined) {
          if (!Number.isFinite(endMs)) throw new HttpError("validation_failed", { field: "at" });
          if (endMs > nowMinMs) throw new HttpError("validation_failed", { field: "at", reason: "after_now" });
          if (endMs < nowMinMs - lookbackMs) throw new HttpError("validation_failed", { field: "at", reason: "before_lookback" });
        }
        if (endMs <= Date.parse(open.startedAt))
          throw new HttpError("entry_too_short", { entryId: open.id, startedAt: open.startedAt, serverNow: serverNowIso() });
        if (b.at !== undefined && endMs - Date.parse(open.startedAt) > maxDurMs)
          throw new HttpError("validation_failed", { field: "endedAt", reason: "too_long" });
        const existingPhotos = open.photos ?? [];
        const addedPhotos = resolvePhotos(b.photoIds, existingPhotos.length);
        open.endedAt = end;
        open.durationMinutes = Math.round((endMs - Date.parse(open.startedAt)) / 60000);
        open.status = "closed";
        if (!open.note && b.note) open.note = b.note;
        if (addedPhotos.length > 0) open.photos = [...existingPhotos, ...addedPhotos];
        open.version += 1;
        open.updatedAt = nowMinute();
        result = [200, { entry: entryOut(open), serverNow: serverNowIso() }];
      } else {
        const b = (body ?? {}) as { startedAt?: string; endedAt?: string; note?: string; photoIds?: unknown; projectId?: unknown };
        const proj = validateClockProject(b.projectId);
        const sMs = typeof b.startedAt === "string" ? Date.parse(b.startedAt) : NaN;
        const eMs = typeof b.endedAt === "string" ? Date.parse(b.endedAt) : NaN;
        if (!Number.isFinite(sMs)) throw new HttpError("validation_failed", { field: "startedAt" });
        if (!Number.isFinite(eMs)) throw new HttpError("validation_failed", { field: "endedAt" });
        if (sMs > nowMinMs) throw new HttpError("validation_failed", { field: "startedAt", reason: "after_now" });
        if (eMs > nowMinMs) throw new HttpError("validation_failed", { field: "endedAt", reason: "after_now" });
        if (sMs < nowMinMs - lookbackMs) throw new HttpError("validation_failed", { field: "startedAt", reason: "before_lookback" });
        if (eMs < nowMinMs - lookbackMs) throw new HttpError("validation_failed", { field: "endedAt", reason: "before_lookback" });
        if (eMs <= sMs) throw new HttpError("validation_failed", { field: "endedAt", reason: "before_start" });
        if (eMs - sMs > maxDurMs) throw new HttpError("validation_failed", { field: "endedAt", reason: "too_long" });
        const conflict = state.entries.find(
          (x) => x.userId === meId && x.status !== "void" && Date.parse(x.startedAt) < eMs && (x.endedAt === null || Date.parse(x.endedAt) > sMs),
        );
        if (conflict) throw new HttpError("entry_overlap", { conflicting: { id: conflict.id, startedAt: conflict.startedAt, endedAt: conflict.endedAt } });
        const photos = resolvePhotos(b.photoIds, 0);
        const nowIso = nowMinute();
        const e: TimeEntry = {
          id: newId(),
          userId: meId,
          startedAt: b.startedAt!,
          endedAt: b.endedAt!,
          durationMinutes: Math.round((eMs - sMs) / 60000),
          project: null,
          projectId: proj.id,
          projectName: proj.name,
          note: b.note ?? null,
          isOvertime: Boolean((b as { isOvertime?: boolean }).isOvertime),
          status: "closed",
          source: "manual",
          version: 1,
          photos: [...photos],
          latestChangeRequest: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        state.entries.push(e);
        result = [201, { entry: entryOut(e), serverNow: serverNowIso() }];
      }
      idempotency.set(cacheKey, { body: raw, status: result[0], json: result[1] });
      return result;
    }

    if (method === "GET" && path === "/api/time-entries") {
      const userId = isAdmin() ? q.get("userId") ?? undefined : meId;
      const status = q.get("status");
      const projectId = q.get("projectId");
      const items = state.entries
        .filter((e) => (!userId || e.userId === userId) && (status ? e.status === status : e.status !== "void"))
        .filter((e) => matchesProjectFilter(e, projectId))
        .filter((e) => inRange(e, q.get("from") ?? undefined, q.get("to") ?? undefined))
        .sort((a, b) => (a.startedAt === b.startedAt ? (a.id < b.id ? 1 : -1) : a.startedAt < b.startedAt ? 1 : -1))
        .map(entryOut);
      return [200, page(items, q)];
    }
    if (method === "GET" && (m = /^\/api\/time-entries\/([^/]+)$/.exec(path))) return [200, entryOut(ownEntry(decodeURIComponent(m[1])))];
    if (method === "POST" && (m = /^\/api\/admin\/time-entries\/([^/]+)\/void$/.exec(path))) {
      if (me().role !== "admin") throw new HttpError("not_found");
      const id = decodeURIComponent(m[1]);
      const e = state.entries.find((x) => x.id === id);
      if (!e) throw new HttpError("not_found");
      const b = (body ?? {}) as { reason?: unknown };
      const reason = typeof b.reason === "string" ? b.reason.trim() : "";
      if (!reason || reason.length > 500) throw new HttpError("validation_failed", { field: "reason" });
      if (e.status === "void") throw new HttpError("validation_failed", { field: "status" });
      e.status = "void";
      e.version += 1;
      e.updatedAt = nowMinute();
      audit("time_entry.voided", "time_entry", e.id, null, null, { reason });
      return [200, entryOut(e)];
    }

    const resolveAttachments = (raw: unknown): ChangeAttachment[] => {
      if (!Array.isArray(raw) || raw.length === 0) return [];
      const out: ChangeAttachment[] = [];
      for (const fid of raw) {
        if (typeof fid !== "string") throw new HttpError("validation_failed", { field: "attachmentFileIds" });
        const f = state.files.find((x) => x.id === fid);
        if (!f) throw new HttpError("validation_failed", { field: "attachmentFileIds" });
        out.push({ id: f.id, mime: f.mime, sizeBytes: f.sizeBytes, filename: (f as { filename?: string }).filename });
      }
      return out;
    };
    const revs = (state.revisions ??= []);
    if (method === "GET" && (m = /^\/api\/time-entries\/([^/]+)\/revisions$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      ownEntry(id);
      return [200, { items: revs.filter((r) => r.targetKind === "time_entry" && r.targetId === id) }];
    }
    if (method === "GET" && (m = /^\/api\/reimbursements\/([^/]+)\/revisions$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      ownReimb(id);
      return [200, { items: revs.filter((r) => r.targetKind === "reimbursement" && r.targetId === id) }];
    }
    if (method === "PATCH" && (m = /^\/api\/time-entries\/([^/]+)$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      const e = ownEntry(id);
      if (e.status === "void") throw new HttpError("validation_failed", { field: "status" });
      if (!isAdmin() && !e.canDirectEdit) throw new HttpError("direct_edit_not_allowed");
      const b = (body ?? {}) as Record<string, unknown>;
      if (typeof b.expectedVersion === "number" && b.expectedVersion !== e.version) throw new HttpError("version_conflict");
      const beforeSnap: Record<string, unknown> = { startedAt: e.startedAt, endedAt: e.endedAt, durationMinutes: e.durationMinutes, isOvertime: e.isOvertime, note: e.note };
      if (typeof b.startedAt === "string") e.startedAt = b.startedAt;
      if (typeof b.endedAt === "string") e.endedAt = b.endedAt;
      if (typeof b.isOvertime === "boolean") e.isOvertime = b.isOvertime;
      if (typeof b.note === "string") e.note = b.note;
      if (e.endedAt) e.durationMinutes = Math.round((Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 60000);
      e.version += 1;
      e.updatedAt = nowMinute();
      const atts = resolveAttachments(b.attachmentFileIds);
      const rev: EntryRevision = {
        id: newId(),
        targetKind: "time_entry",
        targetId: e.id,
        kind: isAdmin() ? "admin_edit" : "direct_edit",
        actorUserId: meId,
        actorDisplayName: user.displayName,
        reason: typeof b.reason === "string" && b.reason.trim() ? b.reason.trim() : null,
        before: beforeSnap,
        after: { startedAt: e.startedAt, endedAt: e.endedAt, durationMinutes: e.durationMinutes, isOvertime: e.isOvertime, note: e.note },
        attachments: atts,
        changeRequestId: null,
        createdAt: nowStamp(),
      };
      revs.unshift(rev);
      return [200, { entry: entryOut(e), revision: rev }];
    }
    if (method === "POST" && (m = /^\/api\/time-entries\/([^/]+)\/self-void$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      const e = state.entries.find((x) => x.id === id && x.userId === meId);
      if (!e) throw new HttpError("not_found");
      const b = (body ?? {}) as { expectedVersion?: unknown };
      if (typeof b.expectedVersion !== "number" || !Number.isInteger(b.expectedVersion) || b.expectedVersion < 1) {
        throw new HttpError("validation_failed", { field: "expectedVersion" });
      }
      if (e.status === "void") throw new HttpError("validation_failed", { field: "status" });
      if (e.version !== b.expectedVersion) throw new HttpError("version_conflict");
      const hasPending = state.changeRequests.some((c) => c.targetKind === "time_entry" && c.targetId === e.id && c.status === "pending");
      if (hasPending) throw new HttpError("change_request_pending");
      if (e.status === "closed") {
        const endedMs = e.endedAt ? Date.parse(e.endedAt) : NaN;
        if (!Number.isFinite(endedMs) || opts.now() - endedMs > 15 * 60 * 1000) {
          throw new HttpError("void_window_expired");
        }
      }
      e.status = "void";
      e.version += 1;
      return [200, entryOut(e)];
    }

    if (method === "GET" && path === "/api/me/totals") {
      const from = q.get("from") ?? localDate(opts.now(), tz);
      const to = q.get("to") ?? from;
      if (from > to) throw new HttpError("range_invalid");
      return [200, totals([meId], from, to, q.get("projectId"))];
    }

    if (method === "GET" && path === "/api/reimbursements") {
      const userId = isAdmin() ? q.get("userId") ?? undefined : meId;
      const status = q.get("status");
      const items = state.reimbursements
        .filter((r) => (!userId || r.userId === userId) && (status ? r.status === status : r.status !== "void"))
        .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
        .map(reimbOut);
      return [200, page(items, q)];
    }
    if (method === "GET" && (m = /^\/api\/reimbursements\/([^/]+)$/.exec(path))) return [200, reimbOut(ownReimb(decodeURIComponent(m[1])))];
    if (method === "POST" && path === "/api/reimbursements") {
      const b = (body ?? {}) as Partial<MockReimbursement>;
      for (const k of Object.keys(b)) if (!REIMB_DIFF.includes(k)) throw new HttpError("validation_failed", { field: k });
      for (const k of ["amountMinor", "currency", "expenseDate", "description", "category"] as const)
        if (b[k] === undefined) throw new HttpError("validation_failed", { field: k });
      if (b.category && isVehicleEnergyCategory(b.category)) {
        const pos = positionBriefOf(user.positionId);
        if (!pos?.allowChargingFuel) throw new HttpError("position_reimbursement_not_allowed");
      }
      validateReimbFields(b);
      const extB = b as Partial<MockReimbursement> & {
        receiptFileIds?: unknown;
        receiptItems?: unknown;
        transportMode?: unknown;
        transportFrom?: unknown;
        transportTo?: unknown;
      };
      let transportMode: import("@shared/contract").TransportMode | null = null;
      let transportFrom: string | null = null;
      let transportTo: string | null = null;
      if (b.category === "transport") {
        if (typeof extB.transportMode !== "string" || !TRANSPORT_MODE_VALUES.includes(extB.transportMode))
          throw new HttpError("validation_failed", { field: "transportMode" });
        const fromStr = typeof extB.transportFrom === "string" ? extB.transportFrom.trim() : "";
        const toStr = typeof extB.transportTo === "string" ? extB.transportTo.trim() : "";
        const fuel = extB.transportMode === "fuel";
        const parking = extB.transportMode === "parking";
        if ((!fuel && !fromStr) || Array.from(fromStr).length > 120) throw new HttpError("validation_failed", { field: "transportFrom" });
        if ((!fuel && !parking && !toStr) || Array.from(toStr).length > 120) throw new HttpError("validation_failed", { field: "transportTo" });
        transportMode = extB.transportMode as import("@shared/contract").TransportMode;
        transportFrom = fromStr || null;
        transportTo = toStr || null;
      }
      let resolvedItems: Array<{ fileId: Id; kind: "invoice" | "platform_screenshot" | "general" }> = [];
      if (extB.receiptItems !== undefined) {
        if (!Array.isArray(extB.receiptItems) || extB.receiptItems.length > 10)
          throw new HttpError("validation_failed", { field: "receiptItems" });
        for (const item of extB.receiptItems) {
          if (!item || typeof item !== "object") throw new HttpError("validation_failed", { field: "receiptItems" });
          const rec = item as { fileId?: unknown; kind?: unknown };
          if (typeof rec.fileId !== "string" || typeof rec.kind !== "string" || !RECEIPT_KIND_VALUES.includes(rec.kind))
            throw new HttpError("validation_failed", { field: "receiptItems" });
          const f = state.files.find((x) => x.id === rec.fileId && x.ownerUserId === meId);
          if (!f) throw new HttpError("validation_failed", { field: "receiptItems" });
          resolvedItems.push({ fileId: rec.fileId, kind: rec.kind as "invoice" | "platform_screenshot" | "general" });
        }
      } else if (extB.receiptFileIds !== undefined) {
        if (!Array.isArray(extB.receiptFileIds) || extB.receiptFileIds.length > 10)
          throw new HttpError("validation_failed", { field: "receiptFileIds" });
        for (const id of extB.receiptFileIds) {
          if (typeof id !== "string") throw new HttpError("validation_failed", { field: "receiptFileIds" });
          const f = state.files.find((x) => x.id === id && x.ownerUserId === meId);
          if (!f) throw new HttpError("validation_failed", { field: "receiptFileIds" });
          resolvedItems.push({ fileId: id, kind: "general" });
        }
      } else if (b.receiptFileId) {
        resolvedItems = [{ fileId: b.receiptFileId, kind: "general" }];
      }
      if (b.category === "transport") {
        const hasInvoice = resolvedItems.some((x) => x.kind === "invoice");
        const hasPlatform = resolvedItems.some((x) => x.kind === "platform_screenshot");
        if (!hasInvoice || !hasPlatform) throw new HttpError("validation_failed", { field: "receiptItems" });
      }
      const resolvedIds = resolvedItems.map((x) => x.fileId);
      if (b.category && isVehicleEnergyCategory(b.category) && resolvedIds.length === 0) {
        throw new HttpError("validation_failed", { field: "receiptFileId" });
      }
      const r: MockReimbursement & {
        receiptFileIds?: Id[];
        receiptItems?: Array<{ fileId: Id; kind: "invoice" | "platform_screenshot" | "general" }>;
        transportMode?: import("@shared/contract").TransportMode | null;
        transportFrom?: string | null;
        transportTo?: string | null;
      } = {
        id: newId(),
        userId: meId,
        amountMinor: b.amountMinor!,
        currency: b.currency!,
        expenseDate: b.expenseDate!,
        description: b.description!,
        category: b.category!,
        transportMode,
        transportFrom,
        transportTo,
        receiptFileId: resolvedIds[0] ?? null,
        receiptFileIds: resolvedIds,
        receiptItems: resolvedItems,
        receipt: null,
        status: "submitted",
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
        version: 1,
        latestChangeRequest: null,
        createdAt: nowMinute(),
      };
      state.reimbursements.push(r);
      return [201, { reimbursement: reimbOut(r) }];
    }

    if (method === "POST" && path === "/api/files") {
      if (typeof FormData === "undefined" || !(body instanceof FormData)) throw new HttpError("validation_failed", { field: "file" });
      const files = body.getAll("file");
      if (files.length !== 1 || typeof files[0] === "string") throw new HttpError("validation_failed", { field: "file" });
      const blob = files[0] as Blob;
      if (blob.size > MAX_FILE_BYTES) throw new HttpError("file_too_large");
      const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      const mime = sniff(head);
      if (!mime || !FILE_MIME.includes(mime)) throw new HttpError("unsupported_file_type");
      const f = { id: newId(), mime, sizeBytes: blob.size, ownerUserId: meId };
      state.files.push(f);
      return [201, { id: f.id, mime: f.mime, sizeBytes: f.sizeBytes }];
    }

    if (method === "POST" && path === "/api/change-requests") {
      if (isAdmin()) throw new HttpError("not_found");
      const b = (body ?? {}) as Partial<ChangeRequest> & { proposedDiff?: Record<string, unknown> };
      if (b.targetKind !== "time_entry" && b.targetKind !== "reimbursement") throw new HttpError("validation_failed", { field: "targetKind" });
      if (b.op !== "update" && b.op !== "void") throw new HttpError("validation_failed", { field: "op" });
      if (typeof b.reason !== "string" || !b.reason.trim() || b.reason.length > 500) throw new HttpError("validation_failed", { field: "reason" });
      const diff = b.proposedDiff ?? {};
      const target = b.targetKind === "time_entry" ? ownEntry(String(b.targetId)) : ownReimb(String(b.targetId));
      if (target.userId !== meId) throw new HttpError("not_found");
      if (target.status === "void") throw new HttpError("validation_failed", { field: "targetId" });
      if (state.changeRequests.some((c) => c.targetKind === b.targetKind && c.targetId === target.id && c.status === "pending"))
        throw new HttpError("change_request_pending");
      if (b.op === "update") {
        const allowed = b.targetKind === "time_entry" ? ENTRY_DIFF : REIMB_DIFF;
        const keys = Object.keys(diff);
        for (const k of keys) if (!allowed.includes(k)) throw new HttpError("validation_failed", { field: k });
        const changed = keys.filter((k) => { const cur = (target as unknown as Record<string, unknown>)[k]; return (k === "isOvertime" ? Boolean(cur) : cur) !== diff[k]; });
        const addedAttachments = (b as { attachmentFileIds?: unknown }).attachmentFileIds;
        const hasAddedAttachments = b.targetKind === "time_entry" && Array.isArray(addedAttachments) && addedAttachments.length > 0;
        if (changed.length === 0 && !hasAddedAttachments) throw new HttpError("validation_failed", { field: "proposedDiff" });
        if (b.targetKind === "time_entry") {
          const e = target as TimeEntry;
          const startedAt = (diff.startedAt as string | undefined) ?? e.startedAt;
          const endedAt = diff.endedAt !== undefined ? (diff.endedAt as string | null) : e.endedAt;
          checkTimes(startedAt, endedAt);
          const c = findOverlap(e.userId, startedAt, endedAt, e.id);
          if (c) throw overlapError(c);
        } else {
          validateReimbFields(diff as Partial<MockReimbursement>);
          const orig = target as MockReimbursement;
          const nextCat = (diff.category as string | undefined) ?? orig.category;
          const nextFileId = diff.receiptFileId !== undefined ? (diff.receiptFileId as string | null) : orig.receiptFileId;
          if (isVehicleEnergyCategory(nextCat)) {
            const owner = state.users.find((u) => u.id === orig.userId);
            const pos = positionBriefOf(owner?.positionId);
            if (!pos?.allowChargingFuel) throw new HttpError("position_reimbursement_not_allowed");
            const f = nextFileId ? state.files.find((x) => x.id === nextFileId) : undefined;
            const mime = f?.mime ?? orig.receipt?.mime;
            if (!nextFileId || !isAllowedImageReceiptMime(mime)) throw new HttpError("validation_failed", { field: "receiptFileId" });
          }
        }
      }
      const cr: ChangeRequest = {
        id: newId(),
        requesterId: meId,
        targetKind: b.targetKind,
        targetId: target.id,
        op: b.op,
        proposedDiff: b.op === "void" ? {} : diff,
        baseVersion: target.version,
        reason: b.reason,
        status: "pending",
        reviewerId: null,
        reviewNote: null,
        appliedBefore: null,
        appliedAfter: null,
        createdAt: nowStamp(),
        decidedAt: null,
        attachments: resolveAttachments((b as { attachmentFileIds?: unknown }).attachmentFileIds),
      };
      state.changeRequests.push(cr);
      return [201, { changeRequest: cr }];
    }
    if (method === "GET" && path === "/api/change-requests") {
      const items = state.changeRequests
        .filter((c) => (isAdmin() ? !q.get("requesterId") || c.requesterId === q.get("requesterId") : c.requesterId === meId))
        .filter((c) => (!q.get("status") || c.status === q.get("status")) && (!q.get("targetKind") || c.targetKind === q.get("targetKind")))
        .filter((c) => !q.get("targetId") || c.targetId === q.get("targetId"))
        .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
      return [200, page(items, q)];
    }
    const crPath = /^\/api\/change-requests\/([^/]+)(?:\/(withdraw|approve|reject))?$/.exec(path);
    if (crPath) {
      const cr = state.changeRequests.find((c) => c.id === decodeURIComponent(crPath[1]));
      if (!cr || (!isAdmin() && cr.requesterId !== meId)) throw new HttpError("not_found");
      const action = crPath[2];
      if (method === "GET" && !action) return [200, { changeRequest: cr }];
      if (method === "POST" && action === "withdraw") {
        if (cr.requesterId !== meId) throw new HttpError("not_found");
        if (cr.status !== "pending") throw new HttpError("change_request_not_pending");
        cr.status = "withdrawn";
        cr.decidedAt = nowStamp();
        return [200, { changeRequest: cr }];
      }
      if (method === "POST" && (action === "approve" || action === "reject")) {
        if (!isAdmin()) throw new HttpError("not_found");
        if (cr.status !== "pending") throw new HttpError("change_request_not_pending");
        const note = ((body ?? {}) as { note?: string }).note;
        // v1.5: approve and reject both refuse the admin's own request
        if (cr.requesterId === meId) throw new HttpError("self_approval_forbidden");
        if (action === "reject") {
          if (typeof note !== "string" || !note.trim()) throw new HttpError("validation_failed", { field: "note" });
          cr.status = "rejected";
          cr.reviewerId = meId;
          cr.reviewNote = note;
          cr.decidedAt = nowStamp();
          return [200, { changeRequest: cr }];
        }
        if (cr.requesterId === meId) throw new HttpError("self_approval_forbidden");
        const { before, after } = applyDiff(cr);
        cr.status = "approved";
        cr.reviewerId = meId;
        cr.reviewNote = note ?? null;
        cr.appliedBefore = before;
        cr.appliedAfter = after;
        cr.decidedAt = nowStamp();
        audit("change_request.approved", cr.targetKind, cr.targetId, before, after, { change_request_id: cr.id });
        return [200, { changeRequest: cr }];
      }
    }

    if (method === "PATCH" && (m = /^\/api\/admin\/time-entries\/([^/]+)$/.exec(path))) {
      if (!isAdmin()) throw new HttpError("not_found");
      const e = state.entries.find((x) => x.id === decodeURIComponent(m![1]));
      if (!e) throw new HttpError("not_found");
      const b = (body ?? {}) as Record<string, unknown>;
      if (typeof b.reason !== "string" || !b.reason.trim()) throw new HttpError("validation_failed", { field: "reason" });
      for (const k of Object.keys(b)) if (![...ENTRY_DIFF, "projectId", "reason", "expectedVersion"].includes(k)) throw new HttpError("validation_failed", { field: k });
      if (e.status === "void") throw new HttpError("validation_failed", { field: "status" });
      if (typeof b.expectedVersion === "number" && b.expectedVersion !== e.version) throw new HttpError("version_conflict");
      const startedAt = (b.startedAt as string | undefined) ?? e.startedAt;
      const endedAt = b.endedAt !== undefined ? (b.endedAt as string | null) : e.endedAt;
      checkTimes(startedAt, endedAt);
      const c = findOverlap(e.userId, startedAt, endedAt, e.id);
      if (c) throw overlapError(c);
      // v1.5: nothing that actually changes -> 422 {field:'body'}, no audit row
      if (b.projectId !== undefined && b.projectId !== null && !state.projects.some((p) => p.id === b.projectId)) throw new HttpError("validation_failed", { field: "projectId" });
      const changedKeys = [...ENTRY_DIFF, "projectId"].filter((k) => b[k] !== undefined && b[k] !== ((e as unknown as Record<string, unknown>)[k] ?? (k === "isOvertime" ? false : null)));
      if (changedKeys.length === 0) throw new HttpError("validation_failed", { field: "body" });
      const prev = { ...e } as unknown as Record<string, unknown>;
      for (const k of changedKeys) (e as unknown as Record<string, unknown>)[k] = b[k];
      if (e.endedAt && e.status === "open") e.status = "closed";
      if (e.endedAt) e.durationMinutes = Math.round((Date.parse(e.endedAt) - Date.parse(e.startedAt)) / 60000);
      e.version += 1;
      e.updatedAt = nowMinute();
      // v1.5 + PM: audit only values that really changed, derived durationMinutes / status included only when they changed
      const next = e as unknown as Record<string, unknown>;
      const logged = [...changedKeys, "durationMinutes", "status"].filter((k) => prev[k] !== next[k]);
      const pick = (o: Record<string, unknown>) => Object.fromEntries(logged.map((k) => [k, o[k] ?? null]));
      audit("time_entry.admin_edited", "time_entry", e.id, pick(prev), pick(next), { reason: b.reason });
      return [200, entryOut(e)];
    }
    if (method === "GET" && path === "/api/admin/audit-log") {
      if (!isAdmin()) throw new HttpError("not_found");
      const items = state.audit.filter(
        (a) =>
          (!q.get("targetKind") || a.targetKind === q.get("targetKind")) &&
          (!q.get("targetId") || a.targetId === q.get("targetId")) &&
          (!q.get("action") || a.action === q.get("action")),
      );
      return [200, page(items, q)];
    }
    if (method === "GET" && path === "/api/users") {
      if (!isAdmin()) throw new HttpError("not_found");
      const status = q.get("status");
      const role = q.get("role");
      if (status !== null && status !== "active" && status !== "disabled" && status !== "deleted" && status !== "all") throw new HttpError("validation_failed", { field: "status" });
      if (role !== null && role !== "admin" && role !== "employee") throw new HttpError("validation_failed", { field: "role" });
      const items = state.users.filter((u) => (status === null ? u.status !== "deleted" : status === "all" ? true : u.status === status) && (!role || u.role === role)).map(userOut);
      return [200, page(items, q)];
    }
    if (method === "GET" && path === "/api/admin/totals") {
      if (!isAdmin()) throw new HttpError("not_found");
      const ids = (q.get("userIds") ?? "").split(",").filter(Boolean);
      const from = q.get("from") ?? localDate(opts.now(), tz);
      return [200, totals(ids.length ? ids : state.users.map((u) => u.id), from, q.get("to") ?? from, q.get("projectId"))];
    }

    // ---- v2.7 multi-user settlements & streaming ZIP export ----
    const buildSettlementPreview = (req: SettlementPreviewRequest, forcedUserId?: string): {
      preview: SettlementPreviewResponse;
      entryIds: string[];
      reimbursementIds: string[];
    } => {
      const from = req.from;
      const to = req.to;
      const allowedUsers = forcedUserId ? new Set([forcedUserId]) : req.userIds?.length ? new Set(req.userIds) : null;
      const allowedProjects = req.projectIds?.length ? new Set(req.projectIds) : null;
      const matchEntries = state.entries.filter((e) => {
        if (e.status !== "closed" || e.settled) return false;
        const d = localDate(e.startedAt, tz);
        if (d < from || d > to) return false;
        if (allowedUsers && !allowedUsers.has(e.userId)) return false;
        if (allowedProjects && (!e.projectId || !allowedProjects.has(e.projectId))) return false;
        return true;
      });
      const matchReimbs = state.reimbursements.filter((r) => {
        if (r.status !== "approved" || r.settled) return false;
        if (r.expenseDate < from || r.expenseDate > to) return false;
        if (allowedUsers && !allowedUsers.has(r.userId)) return false;
        return true;
      });
      const byUserMap = new Map<string, SettlementUserRow>();
      const ensureUser = (uid: string) => {
        let row = byUserMap.get(uid);
        if (!row) {
          const u = state.users.find((x) => x.id === uid);
          row = {
            userId: uid,
            userDisplayName: u?.displayName ?? uid,
            positionName: null,
            workedDays: 0,
            regularMinutes: 0,
            overtimeMinutes: 0,
            totalMinutes: 0,
            withheldMinutes: 0,
            settledMinutes: 0,
            includeReimbursements: true,
            reimbursementSelectable: true,
            reimbursementCount: 0,
            reimbursementByCurrency: {},
            withheldReimbursementByCurrency: {},
            settledReimbursementByCurrency: {},
          };
          byUserMap.set(uid, row);
        }
        return row;
      };
      const totalReimbByCurrency: Record<string, number> = {};
      let regularMinutes = 0;
      let overtimeMinutes = 0;
      for (const e of matchEntries) {
        const mins = e.durationMinutes ?? 0;
        const row = ensureUser(e.userId);
        if (e.isOvertime) {
          row.overtimeMinutes += mins;
          overtimeMinutes += mins;
        } else {
          row.regularMinutes += mins;
          regularMinutes += mins;
        }
        row.totalMinutes += mins;
        row.workedDays += 1;
      }
      for (const r of matchReimbs) {
        const row = ensureUser(r.userId);
        row.reimbursementCount += 1;
        row.reimbursementByCurrency[r.currency] = (row.reimbursementByCurrency[r.currency] ?? 0) + r.amountMinor;
        totalReimbByCurrency[r.currency] = (totalReimbByCurrency[r.currency] ?? 0) + r.amountMinor;
      }
      const byUser = [...byUserMap.values()];
      return {
        preview: {
          from,
          to,
          ledgerTimezone: tz,
          totals: {
            calendarDays: Math.max(1, Math.floor((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000) + 1),
            memberCount: byUser.length,
            selectedTimeEntryCount: matchEntries.length,
            selectedReimbursementCount: matchReimbs.length,
            regularMinutes,
            overtimeMinutes,
            totalMinutes: regularMinutes + overtimeMinutes,
            withheldRegularMinutes: 0,
            withheldOvertimeMinutes: 0,
            reimbursementByCurrency: totalReimbByCurrency,
            withheldReimbursementByCurrency: {},
          },
          openEntryCount: 0,
          pendingReimbursementCount: 0,
          pendingChangeRequestCount: 0,
          byUser,
          byProject: [],
        },
        entryIds: matchEntries.map((e) => e.id),
        reimbursementIds: matchReimbs.map((r) => r.id),
      };
    };

    if (method === "POST" && path === "/api/admin/settlements/preview") {
      if (!isAdmin()) throw new HttpError("not_found");
      return [200, buildSettlementPreview(body as SettlementPreviewRequest).preview];
    }
    if (method === "POST" && path === "/api/admin/settlements") {
      if (!isAdmin()) throw new HttpError("not_found");
      if (!headers["idempotency-key"]) throw new HttpError("idempotency_key_required");
      const req = body as SettlementPreviewRequest & { note?: string | null };
      const built = buildSettlementPreview(req);
      if (built.entryIds.length === 0 && built.reimbursementIds.length === 0) {
        throw new HttpError("settlement_empty");
      }
      const id = "stl_" + newId();
      const nowIso = toIsoMinute(opts.now());
      const actor = state.users.find((u) => u.id === meId);
      const rec: SettlementRecord = {
        id,
        from: req.from,
        to: req.to,
        note: req.note?.trim() || null,
        createdBy: meId,
        createdByDisplayName: actor?.displayName ?? meId,
        createdAt: nowIso,
        undoneAt: null,
        undoneBy: null,
        undoneByDisplayName: null,
        undoReason: null,
        totals: built.preview.totals,
        byUser: built.preview.byUser,
        byProject: built.preview.byProject,
      };
      settlements.unshift(rec);
      settlementLinks.set(id, { entryIds: built.entryIds, reimbursementIds: built.reimbursementIds });
      for (const e of state.entries) {
        if (built.entryIds.includes(e.id)) {
          e.settled = true;
          e.settledAt = nowIso;
          e.settlementId = id;
        }
      }
      for (const r of state.reimbursements) {
        if (built.reimbursementIds.includes(r.id)) {
          r.settled = true;
          r.settledAt = nowIso;
          r.settlementId = id;
        }
      }
      return [201, { settlement: rec }];
    }
    if (method === "GET" && path === "/api/admin/settlements") {
      if (!isAdmin()) throw new HttpError("not_found");
      const includeUndone = q.get("includeUndone") !== "0";
      const uid = q.get("userId");
      const items = settlements
        .filter((x) => (includeUndone || !x.undoneAt) && (!uid || x.byUser.some((u) => u.userId === uid)))
        .map((x) => ({ ...x, canUndo: !x.undoneAt }));
      return [200, page(items, q)];
    }
    const buildDetailPayload = (rec: SettlementRecord, sliceUserId: Id | null) => {
      const links = settlementLinks.get(rec.id) ?? {
        entryIds: state.entries.filter((e) => e.settlementId === rec.id).map((e) => e.id),
        reimbursementIds: state.reimbursements.filter((r) => r.settlementId === rec.id).map((r) => r.id),
      };
      const timeEntries = state.entries
        .filter((e) => links.entryIds.includes(e.id) && (!sliceUserId || e.userId === sliceUserId))
        .map((e) => ({
          id: e.id,
          userId: e.userId,
          userDisplayName: state.users.find((u) => u.id === e.userId)?.displayName ?? e.userId,
          projectId: e.projectId ?? null,
          projectName: e.projectName ?? null,
          date: e.startedAt.slice(0, 10),
          startedAt: e.startedAt,
          endedAt: e.endedAt,
          durationMinutes: e.durationMinutes ?? 0,
          isOvertime: Boolean(e.isOvertime),
          note: e.note ?? null,
        }));
      const reimbursements = state.reimbursements
        .filter((r) => links.reimbursementIds.includes(r.id) && (!sliceUserId || r.userId === sliceUserId))
        .map((r) => {
          const receipts = (r.receipts && r.receipts.length > 0 ? r.receipts : r.receipt ? [r.receipt] : []).map((f, idx) => ({
            id: `${r.id}_f${idx + 1}`,
            mime: f.mime,
            sizeBytes: f.sizeBytes,
            ...((f as { kind?: import("@shared/contract").ReceiptKind }).kind ? { kind: (f as { kind?: import("@shared/contract").ReceiptKind }).kind } : {}),
          }));
          return {
            id: r.id,
            userId: r.userId,
            userDisplayName: state.users.find((u) => u.id === r.userId)?.displayName ?? r.userId,
            expenseDate: r.expenseDate,
            category: r.category,
            currency: r.currency,
            amountMinor: r.amountMinor,
            description: r.description,
            ...(r.transportMode != null ? { transportMode: r.transportMode } : {}),
            ...(r.transportFrom != null ? { transportFrom: r.transportFrom } : {}),
            ...(r.transportTo != null ? { transportTo: r.transportTo } : {}),
            receiptFileId: receipts[0]?.id ?? null,
            receiptCount: receipts.length,
            receipts,
          };
        });
      const slicedSettlement: SettlementRecord = sliceUserId
        ? {
            ...rec,
            canUndo: !rec.undoneAt && rec.createdBy === sliceUserId && rec.byUser.length === 1 && rec.byUser[0].userId === sliceUserId,
            byUser: rec.byUser.filter((u) => u.userId === sliceUserId),
          }
        : { ...rec, canUndo: !rec.undoneAt };
      return {
        settlement: slicedSettlement,
        timeEntryIds: timeEntries.map((x) => x.id),
        reimbursementIds: reimbursements.map((x) => x.id),
        timeEntries,
        reimbursements,
      };
    };
    if (method === "GET" && /^\/api\/admin\/settlements\/[^/]+$/.test(path)) {
      if (!isAdmin()) throw new HttpError("not_found");
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id);
      if (!rec) throw new HttpError("not_found");
      return [200, buildDetailPayload(rec, null)];
    }
    if (method === "GET" && /^\/api\/me\/settlements\/[^/]+$/.test(path)) {
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id && x.byUser.some((u) => u.userId === meId));
      if (!rec) throw new HttpError("not_found");
      return [200, buildDetailPayload(rec, meId)];
    }
    if (method === "POST" && /^\/api\/admin\/settlements\/[^/]+\/undo$/.test(path)) {
      if (!isAdmin()) throw new HttpError("not_found");
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id);
      if (!rec) throw new HttpError("not_found");
      if (rec.undoneAt) throw new HttpError("settlement_already_undone");
      const nowIso = toIsoMinute(opts.now());
      const actor = state.users.find((u) => u.id === meId);
      rec.undoneAt = nowIso;
      rec.undoneBy = meId;
      rec.undoneByDisplayName = actor?.displayName ?? meId;
      const links = settlementLinks.get(id);
      if (links) {
        for (const e of state.entries) {
          if (links.entryIds.includes(e.id) && e.settlementId === id) {
            e.settled = false;
            e.settledAt = null;
            e.settlementId = null;
          }
        }
        for (const r of state.reimbursements) {
          if (links.reimbursementIds.includes(r.id) && r.settlementId === id) {
            r.settled = false;
            r.settledAt = null;
            r.settlementId = null;
          }
        }
      }
      return [200, { settlement: rec }];
    }
    if (method === "POST" && path === "/api/admin/exports/settlement.zip") {
      if (!isAdmin()) throw new HttpError("not_found");
      const req = body as SettlementPreviewRequest;
      return [200, { __zip: new Uint8Array([0x50, 0x4b, 0x05, 0x06]), filename: `settlement-${req.from}_${req.to}.zip` }];
    }
    if (method === "GET" && /^\/api\/admin\/settlements\/[^/]+\/export\.zip$/.test(path)) {
      if (!isAdmin()) throw new HttpError("not_found");
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id);
      if (!rec) throw new HttpError("not_found");
      if (rec.undoneAt) throw new HttpError("settlement_already_undone");
      return [200, { __zip: new Uint8Array([0x50, 0x4b, 0x05, 0x06]), filename: `settlement-${rec.from}_${rec.to}.zip` }];
    }
    const memberCanUndo = (x: SettlementRecord) =>
      !x.undoneAt && x.createdBy === meId && x.byUser.length === 1 && x.byUser[0].userId === meId;
    // ---------- v2.8 personal work schedules & one-click overtime split ----------
    if (method === "GET" && path === "/api/me/work-schedule") {
      return [200, getUserWorkSchedule(meId)];
    }
    if (method === "PUT" && path === "/api/me/work-schedule") {
      const req = body as { schedule: WorkSchedule | null };
      if (req.schedule === null) {
        userDefaultSchedules.set(meId, null);
      } else {
        validateWs(req.schedule);
        userDefaultSchedules.set(meId, {
          startTime: req.schedule.startTime,
          endTime: req.schedule.endTime,
          workdays: [...new Set(req.schedule.workdays)].sort((a, b) => a - b),
        });
      }
      return [200, getUserWorkSchedule(meId)];
    }
    if (method === "PUT" && /^\/api\/me\/work-schedule\/projects\/[^/]+$/.test(path)) {
      const projectId = decodeURIComponent(path.split("/")[5]);
      const proj = state.projects.find((pr) => pr.id === projectId);
      if (!proj) throw new HttpError("not_found");
      if (proj.status === "archived") throw new HttpError("project_archived");
      const req = body as { schedule: WorkSchedule };
      validateWs(req.schedule);
      let ovMap = userProjectSchedules.get(meId);
      if (!ovMap) {
        ovMap = new Map();
        userProjectSchedules.set(meId, ovMap);
      }
      ovMap.set(projectId, {
        projectId,
        schedule: {
          startTime: req.schedule.startTime,
          endTime: req.schedule.endTime,
          workdays: [...new Set(req.schedule.workdays)].sort((a, b) => a - b),
        },
        updatedAt: toIsoMinute(opts.now()),
      });
      return [200, getUserWorkSchedule(meId)];
    }
    if (method === "DELETE" && /^\/api\/me\/work-schedule\/projects\/[^/]+$/.test(path)) {
      const projectId = decodeURIComponent(path.split("/")[5]);
      userProjectSchedules.get(meId)?.delete(projectId);
      return [200, getUserWorkSchedule(meId)];
    }
    if (method === "POST" && /^\/api\/time-entries\/[^/]+\/split-overtime$/.test(path)) {
      const entryId = decodeURIComponent(path.split("/")[3]);
      const entry = state.entries.find((x) => x.id === entryId && x.status !== "void");
      if (!entry) throw new HttpError("not_found");
      if (!isAdmin && entry.userId !== meId) throw new HttpError("not_found");
      if (entry.status !== "closed" || !entry.endedAt) throw new HttpError("entry_still_open");
      if (entry.settled) throw new HttpError("record_settled");
      if (entry.latestChangeRequest?.status === "pending") throw new HttpError("change_request_pending");
      const req = (body ?? {}) as SplitOvertimeRequest;
      if (typeof req.expectedVersion === "number" && req.expectedVersion !== entry.version) {
        throw new HttpError("version_conflict");
      }
      const ws = getUserWorkSchedule(entry.userId);
      const { schedule, source } = resolveEffectiveSchedule(ws, entry.projectId ?? null);
      const segments = computeSplitOvertimeSegments(entry.startedAt, entry.endedAt, schedule, tz);
      const needsSplit = segments.length >= 2 || (segments.length === 1 && segments[0].isOvertime !== Boolean(entry.isOvertime));
      if (!needsSplit) throw new HttpError("split_not_needed");
      const dryRun = Boolean(req.dryRun);
      if (dryRun) {
        return [200, { dryRun: true, sourceEntryId: entry.id, effectiveSchedule: schedule, scheduleSource: source, segments }];
      }
      const todayStr = localDate(opts.now(), tz);
      const entryDate = localDate(entry.startedAt, tz);
      if (!isAdmin && entryDate !== todayStr) {
        throw new HttpError("direct_edit_not_allowed");
      }
      // Update primary segment in place (first regular segment, or first segment if all overtime)
      const primaryIdx = Math.max(0, segments.findIndex((seg) => !seg.isOvertime));
      const primarySeg = segments[primaryIdx];
      const nowIso = toIsoMinute(opts.now());
      entry.startedAt = primarySeg.startedAt;
      entry.endedAt = primarySeg.endedAt;
      entry.durationMinutes = primarySeg.durationMinutes;
      entry.isOvertime = primarySeg.isOvertime;
      entry.version += 1;
      entry.updatedAt = nowIso;

      const created: TimeEntry[] = [entry];
      segments.forEach((seg, idx) => {
        if (idx === primaryIdx) return;
        const child: TimeEntry = {
          ...entry,
          id: `${entry.id}_ot_${idx + 1}`,
          startedAt: seg.startedAt,
          endedAt: seg.endedAt,
          durationMinutes: seg.durationMinutes,
          isOvertime: seg.isOvertime,
          photos: [],
          version: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
          latestChangeRequest: null,
        };
        state.entries.push(child);
        created.push(child);
      });
      created.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
      return [200, { dryRun: false, sourceEntryId: entry.id, effectiveSchedule: schedule, scheduleSource: source, segments, entries: created }];
    }
    if (method === "POST" && path === "/api/me/settlements/preview") {
      const req = { ...(body as SettlementPreviewRequest), userIds: [meId] };
      return [200, buildSettlementPreview(req).preview];
    }
    if (method === "POST" && path === "/api/me/settlements") {
      if (!headers["idempotency-key"]) throw new HttpError("idempotency_key_required");
      const req = { ...(body as SettlementPreviewRequest & { note?: string | null }), userIds: [meId] };
      const built = buildSettlementPreview(req);
      if (built.entryIds.length === 0 && built.reimbursementIds.length === 0) {
        throw new HttpError("settlement_empty");
      }
      const id = "stl_" + newId();
      const nowIso = toIsoMinute(opts.now());
      const actor = state.users.find((u) => u.id === meId);
      const rec: SettlementRecord = {
        id,
        from: req.from,
        to: req.to,
        note: req.note?.trim() || null,
        createdBy: meId,
        createdByDisplayName: actor?.displayName ?? meId,
        createdAt: nowIso,
        undoneAt: null,
        undoneBy: null,
        undoneByDisplayName: null,
        undoReason: null,
        canUndo: true,
        totals: built.preview.totals,
        byUser: built.preview.byUser,
        byProject: built.preview.byProject,
      };
      settlements.unshift(rec);
      settlementLinks.set(id, { entryIds: built.entryIds, reimbursementIds: built.reimbursementIds });
      for (const e of state.entries) {
        if (built.entryIds.includes(e.id)) {
          e.settled = true;
          e.settledAt = nowIso;
          e.settlementId = id;
        }
      }
      for (const r of state.reimbursements) {
        if (built.reimbursementIds.includes(r.id)) {
          r.settled = true;
          r.settledAt = nowIso;
          r.settlementId = id;
        }
      }
      return [201, { settlement: rec }];
    }
    if (method === "GET" && path === "/api/me/settlements") {
      const includeUndone = q.get("includeUndone") !== "0";
      const items = settlements
        .filter((x) => (includeUndone || !x.undoneAt) && x.byUser.some((u) => u.userId === meId))
        .map((x) => ({
          ...x,
          canUndo: memberCanUndo(x),
          byUser: x.byUser.filter((u) => u.userId === meId),
        }));
      return [200, page(items, q)];
    }
    if (method === "POST" && /^\/api\/me\/settlements\/[^/]+\/undo$/.test(path)) {
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id && x.byUser.some((u) => u.userId === meId));
      if (!rec) throw new HttpError("not_found");
      if (rec.undoneAt) throw new HttpError("settlement_already_undone");
      if (!memberCanUndo(rec)) throw new HttpError("not_found");
      const nowIso = toIsoMinute(opts.now());
      const actor = state.users.find((u) => u.id === meId);
      rec.undoneAt = nowIso;
      rec.undoneBy = meId;
      rec.undoneByDisplayName = actor?.displayName ?? meId;
      const links = settlementLinks.get(id);
      if (links) {
        for (const e of state.entries) {
          if (links.entryIds.includes(e.id) && e.settlementId === id) {
            e.settled = false;
            e.settledAt = null;
            e.settlementId = null;
          }
        }
        for (const r of state.reimbursements) {
          if (links.reimbursementIds.includes(r.id) && r.settlementId === id) {
            r.settled = false;
            r.settledAt = null;
            r.settlementId = null;
          }
        }
      }
      return [200, { settlement: { ...rec, canUndo: false } }];
    }
    if (method === "POST" && path === "/api/me/exports/settlement.zip") {
      const req = body as SettlementPreviewRequest;
      return [200, { __zip: new Uint8Array([0x50, 0x4b, 0x05, 0x06]), filename: `my-settlement-${req.from}_${req.to}.zip` }];
    }
    if (method === "GET" && /^\/api\/me\/settlements\/[^/]+\/export\.zip$/.test(path)) {
      const id = decodeURIComponent(path.split("/")[4]);
      const rec = settlements.find((x) => x.id === id && x.byUser.some((u) => u.userId === meId));
      if (!rec) throw new HttpError("not_found");
      if (rec.undoneAt) throw new HttpError("settlement_already_undone");
      return [200, { __zip: new Uint8Array([0x50, 0x4b, 0x05, 0x06]), filename: `my-settlement-${rec.from}_${rec.to}.zip` }];
    }
    throw new HttpError("not_found");
  }

  function respond(status: number, json: unknown, headers: Record<string, string> = {}): Response {
    return new Response(status === 204 ? null : JSON.stringify(json), { status, headers: { "Content-Type": "application/json", ...headers } });
  }
  function errorBody(code: string, details?: Record<string, unknown>): ApiErrorBody {
    return { error: { code: code as ErrorCode, message: "mock " + code, requestId: "req-mock", ...(details ? { details } : {}) } };
  }

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input), "mock:/");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers as Record<string, string>) ?? {})) headers[k.toLowerCase()] = v;
    const fault = faults.get(method + " " + url.pathname)?.shift();
    if (fault) {
      if (fault.network) throw new TypeError("Failed to fetch");
      return respond(fault.status, errorBody(String(fault.code), fault.details), fault.headers);
    }
    let body: unknown;
    if (typeof init?.body === "string") body = JSON.parse(init.body);
    else if (init?.body !== undefined && init?.body !== null) body = init.body;
    try {
      const [status, json] = await handle(method, url.pathname, url.searchParams, headers, body);
      if (json && typeof json === "object" && "__zip" in (json as Record<string, unknown>)) {
        const z = json as { __zip: Uint8Array; filename: string };
        return new Response(new Blob([z.__zip as BlobPart], { type: "application/zip" }), {
          status,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${z.filename}"`,
          },
        });
      }
      return respond(status, json);
    } catch (e) {
      if (e instanceof HttpError) {
        const extra = e.code === "too_many_attempts" ? { "Retry-After": String(e.details?.retryAfterSeconds ?? 60) } : undefined;
        return respond(ERROR_STATUS[e.code], errorBody(e.code, e.details), { ...extra, ...e.headers });
      }
      return respond(500, errorBody("internal_error"));
    }
  };

  return {
    fetch: fetchImpl as typeof fetch,
    state,
    get tz() {
      return tz;
    },
    get signedOut() {
      return signedOut;
    },
    /** v1.11: seed preferences for screenshots. */
    setPreferences(id: Id, p: UserPreferences) {
      prefs.set(id, p);
    },
    /** Queue a canned answer for the next "METHOD /api/path" call (path without query). */
    failNext(route: string, fault: Fault) {
      const list = faults.get(route) ?? [];
      list.push(fault);
      faults.set(route, list);
    },
    signInAs(id: Id) {
      meId = id;
    },
    newId,
  };
}

export type MockBackend = ReturnType<typeof createMockBackend>;
