import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ERROR_CODES,
  ERROR_STATUS,
  FILE_MAX_BYTES,
  type ImageMime,
  type UploadedFileMime,
  type AuditRow,
  type ChangeRequest,
  AUDIT_ACTIONS,
  DEFAULT_PAY_CURRENCY,
  PAY_RATE_REQUEST_STATUSES,
  PAY_TYPES,
  PROBE_SERVICE_ID,
  isProbeResponse,
  type ProbeResponse,
  type SettlementSummaryTotals,
  CHANGE_ATTACHMENT_MAX_FILES,
  REIMBURSEMENT_MAX_RECEIPTS,
  SETTLEMENT_MAX_RANGE_DAYS,
  SETTLEMENT_NOTE_MAX,
  type SettlementPreviewRequest,
  type SettlementPreviewResponse,
  type SettlementRecord,
  type SettlementDetailResponse,
  type SettlementExportRequest,
  type ConfirmSettlementRequest,
  type UndoSettlementRequest,
  SYSTEM_DEFAULT_WORK_SCHEDULE,
  type WorkSchedule,
  type WorkScheduleResponse,
  type UpdateWorkScheduleRequest,
  type UpdateProjectWorkScheduleRequest,
  type SplitOvertimeRequest,
  type SplitOvertimeResponse,
  type ChangeAttachment,
  type EntryRevision,
  type PatchTimeEntryRequest,
  type TimeEntry,
  type Reimbursement,
  type ReimbursementCategory,
  type ReimbursementReceipt,
  type ReceiptMeta,
  type TimeValidationReason,
  type ErrorDetailsMap,
  type ChangeRequestResponse,
  type CreateReimbursementRequest,
  type ReimbursementDiff,
  type TimeEntryRange,
  type RegistrationCodeItem,
  type SessionUser,
  type SharePageItem,
  type TotpConfirmResponse,
  type UserTotals,
  type WebauthnRegisterVerifyResponse,
} from "./contract";

const here = path.dirname(fileURLToPath(import.meta.url));
const doc = fs.readFileSync(path.resolve(here, "../docs/contract.md"), "utf8");
const source = fs.readFileSync(path.resolve(here, "contract.ts"), "utf8");

test("every error code in shared/contract.ts is documented in docs/contract.md", () => {
  for (const code of ERROR_CODES) assert.ok(doc.includes(code), code + " missing from docs/contract.md");
});

test("every 'STATUS code' pair written in docs/contract.md is known and its status is listed", () => {
  const seen = new Map<string, Set<number>>();
  for (const m of doc.matchAll(/\b([45]\d\d)\s+`?([a-z]+(?:_[a-z]+)+)`?/g)) {
    const [, status, code] = m;
    if (!seen.has(code)) seen.set(code, new Set());
    seen.get(code)!.add(Number(status));
  }
  assert.ok(seen.size > 15);
  for (const [code, statuses] of seen) {
    assert.ok(code in ERROR_STATUS, "docs/contract.md mentions " + code + " but shared/contract.ts does not know it");
    assert.ok(statuses.has(ERROR_STATUS[code as keyof typeof ERROR_STATUS]), code + " status mismatch: doc " + [...statuses]);
  }
});

test("the codes the frontend branches on exist with the documented status", () => {
  assert.equal(ERROR_STATUS.unauthenticated, 401);
  assert.equal(ERROR_STATUS.mfa_required, 403);
  assert.equal(ERROR_STATUS.csrf_invalid, 403);
  assert.equal(ERROR_STATUS.entry_too_short, 409);
  assert.equal(ERROR_STATUS.mfa_last_method, 409);
  assert.equal(ERROR_STATUS.validation_failed, 422);
  assert.equal(ERROR_STATUS.email_taken, 409);
  assert.equal(ERROR_STATUS.invalid_code, 400);
});

test("shared/contract.ts names the same contract version as the document and has no ASSUMED shapes", () => {
  const docVersion = /^# .*?（(v\d+\.\d+)/.exec(doc)?.[1];
  assert.ok(docVersion, "version in the docs/contract.md title");
  assert.ok(source.slice(0, 400).includes("contract " + docVersion), "contract.ts header should say " + docVersion);
  assert.doesNotMatch(source, /ASSUMED/);
});

/** Keys written in the document as `{a, b, c}` right after the given label. */
function documentedKeys(label: string): string[] {
  const i = doc.indexOf(label);
  assert.ok(i >= 0, "label not found in docs/contract.md: " + label);
  const m = /\{([^}]*)\}/.exec(doc.slice(i + label.length));
  assert.ok(m, "no {…} key list after " + label);
  return m[1].split(",").map((k) => k.trim().replace(/:.*$/, "")).filter(Boolean).sort();
}

// These fixtures are typed against shared/contract.ts: a missing or extra key fails typecheck, and the key lists
// are then compared with the lists documented in docs/contract.md.
const registrationCode: RegistrationCodeItem = {
  id: "c", kind: "signup", status: "active", targetUserId: null, presetRole: null, presetDisplayName: null, note: null,
  expiresAt: "2026-12-16T00:00:00Z", createdBy: null, createdAt: "2026-12-13T00:00:00Z", usedAt: null, usedBy: null, revokedAt: null, revokedBy: null,
};
const sharePage: SharePageItem = {
  id: "s", title: "t", status: "active", userIds: [], from: "2026-12-01", to: "2026-12-31", expiresAt: null, revokedAt: null,
  revokedBy: null, createdBy: "u", createdAt: "2026-12-13T00:00:00Z", lastAccessedAt: null, accessCount: 0,
};
const changeRequest: ChangeRequest = {
  id: "r", requesterId: "u", targetKind: "time_entry", targetId: "e", op: "void", proposedDiff: {}, baseVersion: 1, reason: "x",
  status: "pending", reviewerId: null, reviewNote: null, appliedBefore: null, appliedAfter: null, createdAt: "2026-12-13T00:00:00Z", decidedAt: null,
};
const auditRow: AuditRow = {
  id: "a", at: "2026-12-13T00:00:00Z", actorUserId: null, actorKind: "cli", action: "regcode.created", targetKind: null, targetId: null,
  before: null, after: null, meta: null, ip: null, userAgent: null,
};
const user: SessionUser = { id: "u", email: "e@example.test", displayName: "A", role: "employee", timezone: "Europe/London" };
const totals: UserTotals = { perUser: [], days: [], grandTotalMinutes: 0 };
const totp: TotpConfirmResponse = { confirmedAt: "2026-12-13T00:00:00Z", recoveryCodes: null, csrfToken: "t" };
const passkey: WebauthnRegisterVerifyResponse = { id: "k", createdAt: "2026-12-13T00:00:00Z", recoveryCodes: ["a"], csrfToken: "t" };
const reimbursementLatest: Pick<Reimbursement, "latestChangeRequest"> = { latestChangeRequest: null };

const keys = (o: object) => Object.keys(o).sort();

test("v1.2 JSON shapes in shared/contract.ts have exactly the keys documented in docs/contract.md", () => {
  assert.deepEqual(keys(registrationCode), documentedKeys("registrationCode JSON（列表项）："));
  assert.deepEqual(keys(sharePage), documentedKeys("sharePage JSON（列表项）："));
  assert.deepEqual(keys(changeRequest), documentedKeys("changeRequest JSON："));
  assert.deepEqual(keys(auditRow), documentedKeys("auditRow JSON："));
  assert.deepEqual(keys(user), ["displayName", "email", "id", "role", "timezone"]);
  // v1.3: both responses always carry csrfToken; the v1.2 key lists above predate it.
  const v13Csrf = /v1\.3[^\n]*成功响应\*\*总是\*\*带 `csrfToken`/.test(doc) ? ["csrfToken"] : [];
  assert.deepEqual(v13Csrf, ["csrfToken"], "v1.3 csrfToken rule for totp/confirm and webauthn/register/verify");
  assert.deepEqual(keys(totp), [...documentedKeys("`POST /api/auth/totp/confirm` 成功返回 "), ...v13Csrf].sort());
  assert.deepEqual(keys(passkey), [...documentedKeys("`POST /api/auth/webauthn/register/verify` 成功返回 "), ...v13Csrf].sort());
  assert.deepEqual(keys(totals), ["days", "grandTotalMinutes", "perUser"]);
  assert.deepEqual(Object.keys(reimbursementLatest), ["latestChangeRequest"]);
});

test("v1.2 text the types rely on is present in docs/contract.md", () => {
  assert.match(doc, /reimbursement 增加 `latestChangeRequest/);
  assert.match(doc, /拒绝常见弱密码表和与 email 相同；`422 weak_password`/);
  assert.equal(ERROR_STATUS.weak_password, 422);
  assert.match(doc, /\{perUser:\[\{userId, totalMinutes\}\], days:\[\{date, byUser:\{\[userId\]: minutes\}, totalMinutes\}\], grandTotalMinutes\}/);
});

test("v1.4: reimbursement status includes void, conflicting endedAt may be null, and the file error codes keep their status", () => {
  const voided: Reimbursement["status"] = "void";
  assert.equal(voided, "void");
  assert.match(doc, /CHECK IN \('submitted','approved','rejected','void'\)/);
  const openConflict: TimeEntryRange = { id: "e", startedAt: "2026-12-13T09:00:00Z", endedAt: null };
  assert.equal(openConflict.endedAt, null);
  assert.ok(doc.includes("冲突记录是 open 时，`details.conflicting.endedAt` 为 `null`"));
  assert.equal(ERROR_STATUS.file_too_large, 413);
  assert.equal(ERROR_STATUS.unsupported_file_type, 415);
  assert.equal(ERROR_STATUS.idempotency_key_required, 400);
});

const reimbursement: Reimbursement = {
  id: "r", userId: "u", amountMinor: 100, currency: "GBP", expenseDate: "2026-12-13", description: "d", receiptFileId: "f",
  category: "transport", receipt: { mime: "application/pdf", sizeBytes: 1258291 }, status: "submitted", decidedBy: null, decidedAt: null,
  decisionNote: null, version: 1, latestChangeRequest: null, createdAt: "2026-12-13T09:00:00Z",
};

test("v1.5: reimbursement category and receipt, time-check reason, and the {changeRequest} wrapper match docs/contract.md", () => {
  assert.deepEqual(
    keys(reimbursement),
    [...documentedKeys("reimbursement JSON："), "latestChangeRequest", "category", "receipt"].sort(),
  );
  const categories: ReimbursementCategory[] = ["transport", "meals", "lodging", "supplies", "other"];
  assert.equal(categories.length, 5);
  assert.match(doc, /CHECK IN \('transport','meals','lodging','supplies','other'\)/);
  const receipt: ReceiptMeta = { mime: "image/png", sizeBytes: 240 * 1024 };
  assert.deepEqual(keys(receipt), ["mime", "sizeBytes"]);
  const none: Reimbursement["receipt"] = null;
  assert.equal(none, null);
  assert.match(doc, /receipt: \{mime, sizeBytes\} \| null/);
  const create: CreateReimbursementRequest = {
    amountMinor: 100, currency: "GBP", expenseDate: "2026-12-13", description: "d", category: "other",
  };
  assert.equal(create.category, "other");
  const diff: ReimbursementDiff = { category: "meals" };
  assert.equal(diff.category, "meals");
  assert.match(doc, /proposedDiff` 白名单增加 `category`/);
  const reasons: TimeValidationReason[] = ["before_start", "after_now"];
  const failed: ErrorDetailsMap["validation_failed"] = { field: "endedAt", reason: reasons[0] };
  assert.equal(failed.reason, "before_start");
  assert.match(doc, /details\.reason: 'before_start' \| 'after_now'/);
  const wrapped: ChangeRequestResponse = { changeRequest };
  assert.deepEqual(keys(wrapped), ["changeRequest"]);
  assert.match(doc, /所有返回单个修改申请的成功响应都包装为 `\{changeRequest\}`/);
});

test("v2.4: media upload limit (50 MiB) and expanded image MIME types match docs/contract.md", () => {
  assert.equal(FILE_MAX_BYTES, 50 * 1024 * 1024);
  const imageMimes: ImageMime[] = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
    "image/gif",
    "image/bmp",
  ];
  const allMimes: UploadedFileMime[] = [...imageMimes, "application/pdf"];
  assert.equal(allMimes.length, 9);
  for (const mime of allMimes) assert.ok(doc.includes(mime), mime + " missing from docs/contract.md");
  assert.match(doc, /50 MiB（52,428,800 字节/);
});

test("v2.5: multi-receipt reimbursements (max 10), all-category PDF, and time-entry delete semantics match docs/contract.md", () => {
  assert.equal(REIMBURSEMENT_MAX_RECEIPTS, 10);
  const receipts: ReimbursementReceipt[] = [
    { id: "f1", mime: "application/pdf", sizeBytes: 1024 },
    { id: "f2", mime: "image/heic", sizeBytes: 2048 },
  ];
  const multiReimb: Reimbursement = {
    ...reimbursement,
    category: "charging",
    receiptFileId: receipts[0].id,
    receipt: { mime: receipts[0].mime, sizeBytes: receipts[0].sizeBytes },
    receipts,
  };
  assert.equal(multiReimb.receipts?.length, 2);
  assert.equal(multiReimb.receiptFileId, "f1");
  const createMulti: CreateReimbursementRequest = {
    amountMinor: 500,
    currency: "GBP",
    expenseDate: "2026-12-24",
    description: "EV charging invoice",
    category: "charging",
    receiptFileIds: ["f1", "f2"],
  };
  assert.equal(createMulti.receiptFileIds?.length, 2);
  const diffMulti: ReimbursementDiff = { receiptFileIds: ["f1"] };
  assert.deepEqual(diffMulti.receiptFileIds, ["f1"]);
  assert.match(doc, /## v2\.5 增补/);
  assert.ok(doc.includes("REIMBURSEMENT_MAX_RECEIPTS"));
  assert.ok(doc.includes("receiptFileIds"));
  assert.ok(doc.includes("1024"));
});

test("v2.6: same-day direct edit, revision history, and modification attachments", () => {
  assert.equal(ERROR_STATUS.direct_edit_not_allowed, 409);
  assert.equal(CHANGE_ATTACHMENT_MAX_FILES, 10);
  assert.ok(AUDIT_ACTIONS.includes("time_entry.self_edited"));

  const att: ChangeAttachment = { id: "f1", mime: "application/pdf", sizeBytes: 1024, filename: "proof.pdf" };
  const patch: PatchTimeEntryRequest = {
    startedAt: "2026-12-24T09:00:00Z",
    endedAt: "2026-12-24T12:00:00Z",
    photoFileIds: ["p1"],
    attachmentFileIds: [att.id],
  };
  const rev: EntryRevision = {
    id: "rev1",
    targetKind: "time_entry",
    targetId: "e1",
    kind: "direct_edit",
    actorUserId: "u1",
    actorDisplayName: "Alice",
    reason: null,
    before: { endedAt: "2026-12-24T11:30:00Z" },
    after: { endedAt: "2026-12-24T12:00:00Z" },
    attachments: [att],
    changeRequestId: null,
    createdAt: "2026-12-24T13:00:00Z",
  };
  const canEdit: Pick<TimeEntry, "canDirectEdit"> = { canDirectEdit: true };
  assert.equal(patch.attachmentFileIds?.length, 1);
  assert.equal(rev.attachments[0].mime, "application/pdf");
  assert.equal(canEdit.canDirectEdit, true);
  assert.match(doc, /PATCH \/api\/time-entries\/:id/);
  assert.match(doc, /GET \/api\/time-entries\/:id\/revisions/);
  assert.match(doc, /time_entry\.self_edited/);
});

test("v2.7 contract: settlement error codes, audit actions, constants, and typed shapes", () => {
  assert.equal(ERROR_STATUS.record_settled, 409);
  assert.equal(ERROR_STATUS.settlement_empty, 409);
  assert.equal(ERROR_STATUS.settlement_already_undone, 409);
  assert.ok(AUDIT_ACTIONS.includes("settlement.confirmed"));
  assert.ok(AUDIT_ACTIONS.includes("settlement.undone"));
  assert.equal(SETTLEMENT_MAX_RANGE_DAYS, 366);
  assert.equal(SETTLEMENT_NOTE_MAX, 500);

  const previewReq: SettlementPreviewRequest = {
    from: "2026-12-01",
    to: "2026-12-24",
    userIds: ["u_1"],
    projectIds: ["p_1"],
    includeUnassignedProject: false,
    choices: [{ userId: "u_1", projects: [{ projectId: "p_1", includeRegular: true, includeOvertime: false }], includeReimbursements: true }],
  };
  const confirmReq: ConfirmSettlementRequest = { ...previewReq, note: "Dec batch" };
  const undoReq: UndoSettlementRequest = { reason: "recheck hours" };
  const exportReq: SettlementExportRequest = { ...previewReq, locale: "zh-CN" };
  const previewRes: SettlementPreviewResponse = {
    from: "2026-12-01",
    to: "2026-12-24",
    ledgerTimezone: "Europe/London",
    totals: {
      calendarDays: 24,
      memberCount: 1,
      selectedTimeEntryCount: 2,
      selectedReimbursementCount: 1,
      regularMinutes: 480,
      overtimeMinutes: 60,
      totalMinutes: 540,
      withheldRegularMinutes: 0,
      withheldOvertimeMinutes: 0,
      reimbursementByCurrency: { GBP: 1250 },
      withheldReimbursementByCurrency: {},
    },
    openEntryCount: 0,
    pendingReimbursementCount: 0,
    pendingChangeRequestCount: 0,
    byUser: [],
    byProject: [],
  };
  const record: SettlementRecord = {
    id: "st_1",
    from: "2026-12-01",
    to: "2026-12-24",
    note: "Dec batch",
    createdBy: "u_admin",
    createdByDisplayName: "Admin",
    createdAt: "2026-12-24T14:50Z",
    undoneAt: null,
    undoneBy: null,
    undoneByDisplayName: null,
    undoReason: null,
    totals: previewRes.totals,
    byUser: [],
    byProject: [],
  };
  const detail: SettlementDetailResponse = { settlement: record, timeEntryIds: ["te_1"], reimbursementIds: ["rb_1"] };
  assert.equal(confirmReq.note, "Dec batch");
  assert.equal(undoReq.reason, "recheck hours");
  assert.equal(exportReq.locale, "zh-CN");
  assert.equal(detail.settlement.id, "st_1");
});

test("v2.7.1 contract: member self-service settlement routes, undo boundary, and canUndo", () => {
  const md = fs.readFileSync(new URL("../docs/contract.md", import.meta.url), "utf8");
  const ts = fs.readFileSync(new URL("./contract.ts", import.meta.url), "utf8");
  for (const needle of [
    "## v2.7.1",
    "POST /api/me/settlements/preview",
    "POST /api/me/settlements",
    "GET /api/me/settlements/:id",
    "POST /api/me/settlements/:id/undo",
    "403 forbidden",
    "canUndo",
  ]) {
    assert.ok(md.includes(needle), `docs/contract.md missing v2.7.1 spec: ${needle}`);
  }
  assert.ok(ts.includes("canUndo?: boolean;"), "shared/contract.ts missing SettlementRecord.canUndo");
});

test('v2.7.2 contract: SettlementDetailResponse supports optional inline timeEntries and reimbursements with receipts', () => {
  const detail: import('./contract.js').SettlementDetailResponse = {
    settlement: {
      id: 'stl_01',
      from: '2026-12-01',
      to: '2026-12-24',
      note: null,
      createdBy: 'usr_01',
      createdByDisplayName: 'Panda',
      createdAt: '2026-12-24T18:00:00Z',
      undoneAt: null,
      undoneBy: null,
      undoneByDisplayName: null,
      undoReason: null,
      canUndo: true,
      totals: {
        calendarDays: 24,
        memberCount: 1,
        selectedTimeEntryCount: 1,
        selectedReimbursementCount: 1,
        regularMinutes: 480,
        overtimeMinutes: 60,
        totalMinutes: 540,
        withheldRegularMinutes: 0,
        withheldOvertimeMinutes: 0,
        reimbursementByCurrency: { GBP: 3680 },
        withheldReimbursementByCurrency: {},
      },
      byUser: [],
      byProject: [],
    },
    timeEntryIds: ['te_01'],
    reimbursementIds: ['rb_01'],
    timeEntries: [
      {
        id: 'te_01',
        userId: 'usr_01',
        userDisplayName: 'Panda',
        projectId: 'prj_01',
        projectName: 'HCT',
        date: '2026-12-20',
        startedAt: '2026-12-20T09:00:00Z',
        endedAt: '2026-12-20T18:00:00Z',
        durationMinutes: 540,
        isOvertime: false,
        note: null,
      },
    ],
    reimbursements: [
      {
        id: 'rb_01',
        userId: 'usr_01',
        userDisplayName: 'Panda',
        expenseDate: '2026-12-20',
        category: 'transport',
        currency: 'GBP',
        amountMinor: 3680,
        description: 'Taxi',
        receiptFileId: 'fil_01',
        receiptCount: 2,
        receipts: [
          { id: 'fil_01', mime: 'application/pdf', sizeBytes: 12345 },
          { id: 'fil_02', mime: 'application/pdf', sizeBytes: 23456 },
        ],
      },
    ],
  };
  assert.equal(detail.timeEntries?.length, 1);
  assert.equal(detail.reimbursements?.[0]?.receipts.length, 2);
});

test("v2.8 contract: personal work schedules and one-click overtime split error codes, audit actions, and shapes", () => {
  assert.equal(ERROR_STATUS.entry_still_open, 409);
  assert.equal(ERROR_STATUS.split_not_needed, 409);
  assert.equal(ERROR_STATUS.record_settled, 409);
  assert.equal(ERROR_STATUS.direct_edit_not_allowed, 409);
  assert.equal(ERROR_STATUS.project_not_assigned, 403);
  assert.ok(AUDIT_ACTIONS.includes("work_schedule.updated"));
  assert.ok(AUDIT_ACTIONS.includes("time_entry.overtime_split"));
  assert.equal(AUDIT_ACTIONS.length, 69);
  assert.deepEqual(SYSTEM_DEFAULT_WORK_SCHEDULE, {
    startTime: "09:00",
    endTime: "18:00",
    workdays: [1, 2, 3, 4, 5],
  });

  const custom: WorkSchedule = { startTime: "22:00", endTime: "06:00", workdays: [1, 2, 3, 4, 5] };
  const updateDefault: UpdateWorkScheduleRequest = { schedule: custom };
  const updateProj: UpdateProjectWorkScheduleRequest = { schedule: custom };
  const resp: WorkScheduleResponse = {
    defaultSchedule: custom,
    systemFallback: { ...SYSTEM_DEFAULT_WORK_SCHEDULE, workdays: [...SYSTEM_DEFAULT_WORK_SCHEDULE.workdays] },
    projectOverrides: [
      { projectId: "01JPROJ0000000000000000001", schedule: custom, updatedAt: "2026-12-24T18:00:00Z" },
    ],
  };
  const splitReq: SplitOvertimeRequest = { dryRun: true, expectedVersion: 1 };
  const splitResp: SplitOvertimeResponse = {
    dryRun: true,
    sourceEntryId: "01JENTRY000000000000000001",
    effectiveSchedule: { startTime: "09:00", endTime: "18:00", workdays: [1, 2, 3, 4, 5] },
    scheduleSource: "project_override",
    segments: [
      { startedAt: "2026-12-24T09:00:00Z", endedAt: "2026-12-24T18:00:00Z", durationMinutes: 540, isOvertime: false, kind: "regular" },
      { startedAt: "2026-12-24T18:00:00Z", endedAt: "2026-12-24T20:30:00Z", durationMinutes: 150, isOvertime: true, kind: "late_overtime" },
    ],
  };
  assert.equal(updateDefault.schedule?.startTime, "22:00");
  assert.equal(updateProj.schedule.endTime, "06:00");
  assert.equal(resp.projectOverrides.length, 1);
  assert.equal(splitReq.dryRun, true);
  assert.equal(splitResp.segments.reduce((s, x) => s + x.durationMinutes, 0), 690);
});

test("v2.8.2 contract: pay-rate constants, error codes, audit actions, and settlement amount fields", () => {
  assert.deepEqual(PAY_TYPES, ["daily", "hourly"]);
  assert.deepEqual(PAY_RATE_REQUEST_STATUSES, ["pending", "approved", "rejected"]);
  assert.equal(DEFAULT_PAY_CURRENCY, "GBP");
  assert.equal(ERROR_STATUS.pay_rate_request_pending, 409);
  assert.equal(ERROR_STATUS.pay_rate_request_already_decided, 409);
  assert.equal(AUDIT_ACTIONS.length, 69);
  for (const act of [
    "pay_rate.updated",
    "pay_rate.requested",
    "pay_rate.approved",
    "pay_rate.rejected",
  ] as const) {
    assert.ok(AUDIT_ACTIONS.includes(act), `missing audit action ${act}`);
  }
  const totals: SettlementSummaryTotals = {
    calendarDays: 12,
    memberCount: 1,
    selectedTimeEntryCount: 15,
    selectedReimbursementCount: 2,
    regularMinutes: 3870,
    overtimeMinutes: 595,
    totalMinutes: 4465,
    withheldRegularMinutes: 0,
    withheldOvertimeMinutes: 0,
    reimbursementByCurrency: { GBP: 3187 },
    withheldReimbursementByCurrency: {},
    regularPayByCurrency: { GBP: 129000 },
    overtimePayByCurrency: { GBP: 29750 },
    pendingReimbursementByCurrency: { GBP: 3143 },
    totalPayableByCurrency: { GBP: 161937 },
    hasMissingRate: false,
  };
  assert.equal(totals.totalPayableByCurrency?.GBP, 161937);
  assert.equal(totals.pendingReimbursementByCurrency?.GBP, 3143);
});

test("GET /api/probe contract: PROBE_SERVICE_ID and isProbeResponse guard", () => {
  assert.equal(PROBE_SERVICE_ID, "client-timesheet");
  const valid: ProbeResponse = {
    service: "client-timesheet",
    ok: true,
    version: "2.8.2",
    apiVersion: "2.8.2",
  };
  assert.equal(isProbeResponse(valid), true);
  assert.equal(isProbeResponse({ service: "other", ok: true, version: "1.0.0", apiVersion: "1.0.0" }), false);
  assert.equal(isProbeResponse({ service: "client-timesheet", ok: false, version: "2.8.2", apiVersion: "2.8.2" }), false);
  assert.equal(isProbeResponse({ service: "client-timesheet", ok: true, version: "", apiVersion: "2.8.2" }), false);
  assert.equal(isProbeResponse(null), false);
});
