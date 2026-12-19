/**
 * Seed data matching the wireframes (week 2026-12-07 to 12-13, London = UTC in December) and one scenario per screen.
 * Names and emails are placeholders («成员 A», «成员 B», example.test), never real people.
 */
import type { ChangeRequest, TimeEntry } from "@shared/contract";
import { createMockBackend, type MockBackend, type Fault, type MockCode, type MockShare, type MockReimbursement, type MockState, type MockUser } from "./backend";

export const U_ADMIN = "01JUSERADMIN0000000000000A";
export const U_B = "01JUSEREMPLOYEE00000000000B";
export const U_C = "01JUSEREMPLOYEE00000000000C";

const users: MockUser[] = [
  { id: U_ADMIN, email: "admin.a@example.test", displayName: "成员 A", role: "admin", timezone: "Europe/London", status: "active", positionId: "pos_test_engineer" },
  { id: U_B, email: "member.b@example.test", displayName: "成员 B", role: "employee", timezone: "Europe/London", status: "active", positionId: "pos_driver_safety" },
  { id: U_C, email: "member.c@example.test", displayName: "成员 C", role: "employee", timezone: "Europe/London", status: "active", positionId: "pos_field_app_engineer" },
];

export function entry(id: string, userId: string, startedAt: string, endedAt: string | null, version = 1): TimeEntry {
  return {
    id,
    userId,
    startedAt,
    endedAt,
    durationMinutes: endedAt ? Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60000) : null,
    project: null,
    note: null,
    status: endedAt ? "closed" : "open",
    source: "clock",
    version,
    latestChangeRequest: null,
    createdAt: startedAt,
    updatedAt: endedAt ?? startedAt,
  };
}

function cr(over: Partial<ChangeRequest> & Pick<ChangeRequest, "id" | "targetId" | "proposedDiff" | "reason" | "status" | "createdAt">): ChangeRequest {
  return {
    requesterId: U_B,
    targetKind: "time_entry",
    op: "update",
    baseVersion: 1,
    reviewerId: null,
    reviewNote: null,
    appliedBefore: null,
    appliedAfter: null,
    decidedAt: null,
    ...over,
  };
}

function reimb(
  id: string,
  amountMinor: number,
  expenseDate: string,
  description: string,
  status: MockReimbursement["status"],
  createdAt: string,
  receipt: string | null = null,
  category: MockReimbursement["category"] = "other",
  meta: MockReimbursement["receipt"] = null,
): MockReimbursement {
  return {
    id,
    userId: U_B,
    amountMinor,
    currency: "GBP",
    expenseDate,
    description,
    receiptFileId: receipt,
    category,
    receipt: receipt ? (meta ?? { mime: "image/jpeg", sizeBytes: 348160 }) : null,
    status,
    decidedBy: status === "submitted" ? null : U_ADMIN,
    decidedAt: status === "submitted" ? null : createdAt,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt,
  };
}

export const E = { mon: "01JENTRY000000000000001207", tue: "01JENTRY000000000000001208", wed: "01JENTRY000000000000001209", thu: "01JENTRY000000000000001210", fri: "01JENTRY000000000000001211", extra: "01JENTRY00000000000000121X", today: "01JENTRY000000000000001213" };
export const R = { tube: "01JREIMB0000000000000000R1", dinner: "01JREIMB0000000000000000R2", taxi: "01JREIMB0000000000000000R3", print: "01JREIMB0000000000000000R4", voided: "01JREIMB0000000000000000R5" };
export const CR = { mon: "01JCR00000000000000000C207", tue: "01JCR00000000000000000C208", wed: "01JCR00000000000000000C209", thu: "01JCR00000000000000000C210", dinner: "01JCR00000000000000000CR02" };

/** Employee B's week as drawn in 12a / 16b. */
export function baseState(): MockState {
  return {
    users: users.map((u) => ({ ...u })),
    entries: [
      entry(E.mon, U_B, "2026-12-07T09:00:00Z", "2026-12-07T17:00:00Z"),
      entry(E.tue, U_B, "2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z", 2),
      entry(E.wed, U_B, "2026-12-09T18:00:00Z", "2026-12-10T02:00:00Z"),
      entry(E.fri, U_B, "2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z"),
    ],
    changeRequests: [
      cr({ id: CR.mon, targetId: E.mon, proposedDiff: { startedAt: "2026-12-07T08:30:00Z" }, reason: "那天早到了半小时。", status: "rejected", reviewerId: U_ADMIN, reviewNote: "现场签到表上是 09:00。", createdAt: "2026-12-08T10:12:00Z", decidedAt: "2026-12-08T15:40:00Z" }),
      cr({ id: CR.tue, targetId: E.tue, proposedDiff: { startedAt: "2026-12-08T09:00:00Z" }, reason: "打卡晚了半小时。", status: "approved", reviewerId: U_ADMIN, createdAt: "2026-12-08T18:00:00Z", decidedAt: "2026-12-09T09:00:00Z", appliedBefore: { startedAt: "2026-12-08T09:30:00Z" }, appliedAfter: { startedAt: "2026-12-08T09:00:00Z" } }),
      cr({ id: CR.wed, targetId: E.wed, proposedDiff: { endedAt: "2026-12-10T02:30:00Z" }, reason: "下班时忘了打卡，02:30 才走。", status: "pending", createdAt: "2026-12-12T18:20:00Z" }),
      cr({ id: CR.dinner, targetKind: "reimbursement", targetId: R.dinner, proposedDiff: { amountMinor: 1620 }, reason: "漏算了一杯饮料。", status: "pending", createdAt: "2026-12-12T18:20:00Z" }),
    ],
    reimbursements: [
      reimb(R.tube, 840, "2026-12-11", "去现场的地铁票", "submitted", "2026-12-11T19:00:00Z", "01JFILE00000000000000000F1", "transport", { mime: "application/pdf", sizeBytes: 1258291 }),
      reimb(R.dinner, 1420, "2026-12-09", "加班晚餐", "approved", "2026-12-10T08:00:00Z", "01JFILE00000000000000000F2", "meals", { mime: "image/jpeg", sizeBytes: 204800 }),
      reimb(R.taxi, 2200, "2026-12-08", "打车回家", "approved", "2026-12-09T08:00:00Z", null, "transport"),
      reimb(R.print, 650, "2026-12-05", "打印材料", "rejected", "2026-12-06T08:00:00Z", null, "supplies"),
      reimb(R.voided, 990, "2026-12-04", "重复提交", "void", "2026-12-05T08:00:00Z"),
    ],
    files: [
      { id: "01JFILE00000000000000000F1", mime: "application/pdf", sizeBytes: 1258291, ownerUserId: U_B },
      { id: "01JFILE00000000000000000F2", mime: "image/jpeg", sizeBytes: 204800, ownerUserId: U_B },
    ],
    audit: [],
    codes: [],
    shares: [],
  };
}

export interface Scenario {
  meId: string;
  /** Server time when the page loads (UTC ISO). */
  serverAt: string;
  hash: string;
  state: MockState;
  /** Faults queued on the backend before the page loads ("METHOD /path", fault): error screens in the screenshot build. */
  faults?: [string, Fault][];
  /** Ledger timezone the mock server starts with (default Europe/London). */
  ledgerTimezone?: string;
}

const at = (hhmmss: string) => "2026-12-13T" + hhmmss + "Z";

/** One scenario per screen ID (UI list, 2026-12-13). Unknown ids fall back to 10a. */
export function scenario(id: string): Scenario {
  const s = baseState();
  const base = { meId: U_B, serverAt: at("09:12:30"), hash: "#/", state: s };
  switch (id) {
    case "10b":
      s.entries.push(entry(E.today, U_B, at("09:02:00"), null));
      return { ...base, serverAt: at("12:22:10") };
    case "10c":
      s.entries.push(entry(E.today, U_B, at("09:02:00"), at("17:05:00"), 2));
      return { ...base, serverAt: at("17:05:20") };
    case "10d":
      s.entries.push(entry(E.today, U_B, at("09:03:00"), null));
      return { ...base, serverAt: at("09:03:20") };
    case "10e":
      for (const e of s.entries) e.userId = U_ADMIN;
      s.changeRequests = [];
      return { ...base, meId: U_ADMIN };
    case "12a":
      return { ...base, hash: "#/records" };
    case "13a":
      return { ...base, hash: "#/records/" + E.fri };
    case "13b":
      return { ...base, hash: "#/records/" + E.wed };
    case "13c":
      return { ...base, hash: "#/records/" + E.mon };
    case "13d":
      return { ...base, hash: "#/records/" + E.fri };
    case "13e":
      s.entries.push(entry(E.extra, U_B, "2026-12-11T17:15:00Z", "2026-12-11T18:00:00Z"));
      return { ...base, hash: "#/records/" + E.fri };
    case "13e-open":
      s.entries.push(entry(E.today, U_B, at("09:00:00"), null));
      s.entries.push(entry(E.extra, U_B, at("07:00:00"), at("08:30:00")));
      return { ...base, serverAt: at("10:00:00"), hash: "#/records/" + E.extra };
    case "13f":
      s.entries.push(entry(E.thu, U_B, "2026-12-10T09:00:00Z", "2026-12-10T17:00:00Z"));
      s.changeRequests.push(cr({ id: CR.thu, targetId: E.thu, proposedDiff: { endedAt: "2026-12-10T17:30:00Z" }, reason: "多待了半小时。", status: "withdrawn", createdAt: "2026-12-12T18:00:00Z", decidedAt: "2026-12-12T18:40:00Z" }));
      return { ...base, hash: "#/records/" + E.thu };
    case "15a":
      return { ...base, hash: "#/reimbursements/new" };
    case "16b":
      return { ...base, hash: "#/reimbursements" };
    case "17a":
      return { ...base, hash: "#/reimbursements/" + R.dinner };
    case "17a-rejected": {
      const c = s.changeRequests.find((x) => x.id === CR.dinner)!;
      Object.assign(c, { status: "rejected", reviewerId: U_ADMIN, reviewNote: "饮料不在报销范围内。", decidedAt: "2026-12-12T20:05:00Z" });
      return { ...base, hash: "#/reimbursements/" + R.dinner };
    }
    case "23a":
    case "23b":
    case "23c":
    case "23d":
    case "23d-open":
    case "24a":
    case "25a":
    case "25b":
    case "25a-void":
      return adminScenario(id, s, base);
    default:
      if (id.startsWith("m3-")) return m3Scenario(id, s, base);
      if (id.startsWith("m4-")) return m4Scenario(id, s, base);
      if (id.startsWith("v110-")) return v110Scenario(id, s, base);
      if (id.startsWith("v111-")) return { ...base, meId: U_B, serverAt: "2026-12-13T09:12:00Z", hash: id === "v111-37d" ? "#/" : "#/account" };
      if (id === "v21-positions") return { ...base, meId: U_ADMIN, hash: "#/positions" };
      if (id === "v21-members") return { ...base, meId: U_ADMIN, hash: "#/members" };
      return base;
  }
}

/** Mock backend for a scenario; the server clock starts at serverAt and runs from the given device clock. */
export function backendFor(sc: Scenario, deviceNow: () => number = () => Date.now()): MockBackend {
  const t0 = deviceNow();
  const start = Date.parse(sc.serverAt);
  const backend = createMockBackend({ meId: sc.meId, now: () => start + (deviceNow() - t0), state: sc.state, ledgerTimezone: sc.ledgerTimezone });
  for (const [route, fault] of sc.faults ?? []) backend.failNext(route, fault);
  return backend;
}

export const A = {
  cThu: "01JENTRYC00000000000001210",
  cReimb: "01JREIMBC000000000000000C1",
  aFri: "01JENTRYA00000000000001205",
  bEarly: "01JENTRYB0000000000000EARL",
  bOpen: "01JENTRYB0000000000000OPEN",
  crCThu: "01JCRC000000000000000C1210",
  crCReimb: "01JCRC0000000000000000CR01",
  crAFri: "01JCRA000000000000000A1205",
};

/**
 * Admin screens (PR B): 成员 A reviews. Queue as drawn in 23a: B's 12-09 shift, C's 12-10 shift, C's 12-11
 * reimbursement and an old request of A's own (made before A became admin), which A cannot decide.
 */
function adminScenario(id: string, s: MockState, base: Scenario): Scenario {
  s.changeRequests = s.changeRequests.filter((c) => c.id === CR.wed || c.status !== "pending");
  s.entries.push(entry(A.cThu, U_C, "2026-12-10T09:30:00Z", "2026-12-10T14:30:00Z"));
  s.entries.push(entry(A.aFri, U_ADMIN, "2026-12-05T09:00:00Z", "2026-12-05T17:00:00Z"));
  s.reimbursements.push({ ...reimb(A.cReimb, 840, "2026-12-11", "回程车票", "submitted", "2026-12-11T20:00:00Z"), userId: U_C });
  s.changeRequests.push(
    cr({ id: A.crCThu, requesterId: U_C, targetId: A.cThu, proposedDiff: { startedAt: "2026-12-10T09:00:00Z" }, reason: "早到了半小时。", status: "pending", createdAt: "2026-12-12T09:10:00Z" }),
    cr({ id: A.crCReimb, requesterId: U_C, targetKind: "reimbursement", targetId: A.cReimb, proposedDiff: { amountMinor: 1240 }, reason: "漏了回程车票。", status: "pending", createdAt: "2026-12-12T09:30:00Z" }),
    cr({ id: A.crAFri, requesterId: U_ADMIN, targetId: A.aFri, proposedDiff: { endedAt: "2026-12-05T17:30:00Z" }, reason: "会后留了一会儿。", status: "pending", createdAt: "2026-12-04T20:15:00Z" }),
  );
  s.audit.push(
    { id: "01JAUDIT000000000000000003", at: "2026-12-12T16:20:00Z", actorUserId: U_ADMIN, actorKind: "user", action: "time_entry.admin_edited", targetKind: "time_entry", targetId: E.fri, before: { endedAt: null, status: "open", durationMinutes: null }, after: { endedAt: "2026-12-11T17:00:00Z", status: "closed", durationMinutes: 510 }, meta: { reason: "忘了打下班卡，补上。" }, ip: null, userAgent: null },
    { id: "01JAUDIT000000000000000002", at: "2026-12-12T14:05:00Z", actorUserId: U_ADMIN, actorKind: "user", action: "time_entry.admin_edited", targetKind: "time_entry", targetId: E.fri, before: { startedAt: "2026-12-11T08:30:00Z", endedAt: "2026-12-11T17:00:00Z" }, after: { startedAt: "2026-12-11T09:00:00Z", endedAt: "2026-12-11T17:00:00Z" }, meta: { reason: "按现场签到表更正。" }, ip: null, userAgent: null },
    { id: "01JAUDIT000000000000000001", at: "2026-12-11T17:02:00Z", actorUserId: U_B, actorKind: "user", action: "time_entry.clock_out", targetKind: "time_entry", targetId: E.fri, before: null, after: { startedAt: "2026-12-11T08:30:00Z", endedAt: "2026-12-11T17:00:00Z" }, meta: null, ip: null, userAgent: null },
  );
  const admin = { ...base, meId: U_ADMIN, hash: "#/review" };
  switch (id) {
    case "23c":
      s.entries.find((e) => e.id === E.wed)!.version = 2;
      return admin;
    case "23d":
      s.entries.push(entry(A.bEarly, U_B, "2026-12-10T02:00:00Z", "2026-12-10T02:45:00Z"));
      return admin;
    case "23d-open":
      s.entries.push(entry(A.bOpen, U_B, "2026-12-10T02:10:00Z", null));
      return admin;
    case "24a":
      return { ...admin, hash: "#/members/" + U_B };
    case "25a":
      return { ...admin, hash: "#/members/" + U_B + "/entries/" + E.fri };
    case "25b":
      s.entries.push(entry(E.extra, U_B, "2026-12-11T17:15:00Z", "2026-12-11T18:00:00Z"));
      return { ...admin, hash: "#/members/" + U_B + "/entries/" + E.fri };
    case "25a-void":
      s.entries.find((e) => e.id === E.fri)!.status = "void";
      return { ...admin, hash: "#/members/" + U_B + "/entries/" + E.fri };
    default:
      return admin;
  }
}

export const U_D = "01JUSERADMIN0000000000000D";
export const U_E = "01JUSEREMPLOYEE00000000000E";
export const M3E = { eOpen: "01JENTRYE0000000000000OPEN", eThu: "01JENTRYE00000000000001210", eWed: "01JENTRYE00000000000001209" };

/**
 * M3 screens (wireframes docs/wireframes/m3): 成员 A (admin, you), B and C (employees), D (admin, second step not set up
 * yet), E (disabled, with a running clock-in). Interaction states (dialogs, errors) are reached by clicking.
 */
function m3Scenario(id: string, s: MockState, base: Scenario): Scenario {
  const created = { [U_ADMIN]: "2026-11-01T09:00:00Z", [U_B]: "2026-11-08T09:00:00Z", [U_C]: "2026-11-20T09:00:00Z" } as Record<string, string>;
  for (const u of s.users) {
    u.createdAt = created[u.id];
    if (u.id === U_B) u.mfaEnrolled = true;
  }
  s.users.push(
    { id: U_D, email: "member.d@example.test", displayName: "成员 D", role: "admin", timezone: "Europe/London", status: "active", mfaEnrolled: false, createdAt: "2026-12-10T09:00:00Z" },
    { id: U_E, email: "member.e@example.test", displayName: "成员 E", role: "employee", timezone: "Europe/London", status: "disabled", mfaEnrolled: false, createdAt: "2026-11-12T09:00:00Z" },
  );
  s.entries.push(
    entry(M3E.eOpen, U_E, "2026-12-11T09:00:00Z", null),
    entry(M3E.eThu, U_E, "2026-12-10T09:00:00Z", "2026-12-10T17:00:00Z"),
    entry(M3E.eWed, U_E, "2026-12-09T09:00:00Z", "2026-12-09T17:00:00Z"),
  );
  const code = (over: Partial<MockCode> & Pick<MockCode, "id" | "code" | "kind" | "expiresAt">): MockCode => ({
    status: "active", targetUserId: null, presetRole: "employee", presetDisplayName: null, note: null, createdBy: U_ADMIN, createdAt: "2026-12-12T11:40:00Z",
    usedAt: null, usedBy: null, revokedAt: null, revokedBy: null, ...over,
  });
  s.codes.push(
    code({ id: "01JCODE000000000000000000F", code: "K7PM-3XQD-W9RT", kind: "signup", presetDisplayName: "成员 F", expiresAt: "2026-12-16T11:40:00Z" }),
    code({ id: "01JCODE000000000000000000G", code: "M2KD-7QWE-PL4X", kind: "signup", presetRole: "admin", presetDisplayName: "成员 G", expiresAt: "2026-12-15T09:00:00Z" }),
    code({ id: "01JCODE000000000000000000B", code: "B8NV-2RTY-QW1Z", kind: "signup", presetDisplayName: "成员 B", expiresAt: "2026-11-11T09:00:00Z", usedAt: "2026-11-08T09:00:00Z", usedBy: U_B }),
    code({ id: "01JCODE000000000000000000H", code: "H5TR-9KLM-ZX2C", kind: "signup", presetDisplayName: "成员 H", expiresAt: "2026-12-01T09:00:00Z" }),
    code({ id: "01JCODE000000000000000000J", code: "J3WE-4RTY-UI8O", kind: "signup", presetDisplayName: "成员 J", expiresAt: "2026-12-20T09:00:00Z", revokedAt: "2026-12-12T10:00:00Z", revokedBy: U_ADMIN }),
    code({ id: "01JCODE0000000000000000RB", code: "R4HN-8VKC-2MXP", kind: "password_reset", presetRole: null, targetUserId: U_B, expiresAt: "2026-12-14T16:40:00Z" }),
    code({ id: "01JCODE0000000000000000RC", code: "C9LK-1MNB-VC7X", kind: "password_reset", presetRole: null, targetUserId: U_C, expiresAt: "2026-12-10T09:00:00Z", usedAt: "2026-12-09T12:00:00Z", usedBy: U_C }),
    code({ id: "01JCODE0000000000000000RE", code: "E6PO-3IUY-TR5E", kind: "password_reset", presetRole: null, targetUserId: U_E, expiresAt: "2026-12-12T09:00:00Z", revokedAt: "2026-12-11T09:00:00Z", revokedBy: U_ADMIN }),
  );
  const admin = { ...base, meId: U_ADMIN, serverAt: "2026-12-14T00:20:00Z" };
  const manage = (u: string) => "#/members/" + u + "/manage";
  switch (id) {
    case "m3-20d":
    case "m3-20d-name-taken":
    case "m3-20e-disable":
    case "m3-20e-signout":
    case "m3-20e-mfa-reset":
    case "m3-20e-role-promote":
    case "m3-20c-reset-new":
    case "m3-20c-reset-shown":
      if (id === "m3-20e-disable") s.entries.push(entry("01JENTRYB0000000000000OPEN", U_B, "2026-12-13T23:50:00Z", null));
      return { ...admin, hash: manage(U_B) };
    case "m3-20d-self":
    case "m3-20e-disable-self":
      return { ...admin, hash: manage(U_ADMIN) };
    case "m3-20d-last-admin":
      s.users = s.users.filter((u) => u.id !== U_D);
      return { ...admin, hash: manage(U_ADMIN) };
    case "m3-20b-last-admin-409":
      // the page still counts D as an active admin; meanwhile D was demoted elsewhere, so the server refuses
      return { ...admin, hash: manage(U_ADMIN), faults: [["PATCH /api/users/" + U_ADMIN, { status: 409, code: "last_admin" }]] };
    case "m3-20d-disabled":
      return { ...admin, hash: manage(U_E) };
    case "m3-22a":
      // 成员 G's code was used a moment ago in another tab: 撤销 answers 409 code_not_active
      return { ...admin, hash: "#/codes?kind=signup", faults: [["POST /api/registration-codes/01JCODE000000000000000000G/revoke", { status: 409, code: "code_not_active" }]] };
    case "m3-22b":
      return { ...admin, hash: "#/codes?kind=password_reset" };
    case "m3-24b":
      return { ...admin, serverAt: at("12:00:00"), hash: "#/members/" + U_E };
    case "m3-29d":
      return { ...admin, hash: "#/settings", faults: [["PATCH /api/admin/settings", { status: 422, code: "validation_failed", details: { field: "ledgerTimezone" } }]] };
    case "m3-29a":
    case "m3-29b":
    case "m3-29c":
    case "m3-29e":
    case "m3-29f":
    case "m3-29g":
      return { ...admin, hash: "#/settings" };
    default:
      return { ...admin, hash: "#/members" };
  }
}

/** The share link token used by the M4 screenshots (the wireframes' example link). */
export const M4_TOKEN = "Q7mK2xV9dL4rTn8YbH3uZc0WfA6sPjE1oGiXeNtRyUk";

/**
 * M4 screens (wireframes docs/wireframes/m4): the anonymous share page at /s/<token> (m4-30a ... m4-33b, the screenshot
 * script opens /s/<token>?mock=<id>) and the admin share-page management (m4-20a, m4-26a ... m4-28b; dialogs are reached by
 * clicking). Members B, C and D are on the page; E is disabled.
 */
function m4Scenario(id: string, s: MockState, base: Scenario): Scenario {
  m3Scenario("m3-24a", s, base);
  s.codes = [];
  s.audit = [];
  s.changeRequests = [];
  s.reimbursements = [];
  const e = (n: string, u: string, a: string, b: string) => entry("01JM4ENTRY" + n.padStart(16, "0"), u, "2026-12-" + a + "Z", "2026-12-" + b + "Z");
  s.entries = [
    e("1", U_B, "07T09:00:00", "07T17:00:00"), e("2", U_B, "08T09:00:00", "08T17:30:00"), e("3", U_B, "09T09:00:00", "09T13:00:00"), e("4", U_B, "09T14:00:00", "09T18:00:00"),
    e("5", U_B, "10T09:00:00", "10T17:00:00"), e("6", U_B, "11T09:00:00", "11T17:00:00"), e("7", U_B, "11T22:00:00", "12T02:00:00"),
    e("8", U_C, "07T09:00:00", "07T17:00:00"), e("9", U_C, "08T09:00:00", "08T15:00:00"), e("10", U_C, "10T09:30:00", "10T13:30:00"), e("11", U_C, "11T09:00:00", "11T12:30:00"),
    e("12", U_D, "09T09:00:00", "09T17:00:00"), e("13", U_D, "10T09:00:00", "10T17:00:00"),
  ];
  const page = (over: Partial<MockShare> & Pick<MockShare, "id" | "title" | "userIds" | "from" | "to" | "expiresAt">): MockShare => ({
    token: "tok" + over.id, revokedAt: null, revokedBy: null, createdBy: U_ADMIN, createdAt: "2026-12-06T11:40:00Z", lastAccessedAt: null, accessCount: 0, ...over,
  });
  s.shares = [
    page({ id: "01JM4SHARE0000000000000001", token: M4_TOKEN, title: "12 月第 2 周工时", userIds: [U_B, U_C, U_D], from: "2026-12-07", to: "2026-12-13", expiresAt: "2027-01-12T11:40:00Z", accessCount: 7, lastAccessedAt: "2026-12-13T09:12:00Z" }),
    page({ id: "01JM4SHARE0000000000000002", title: "11 月工时", userIds: [U_B, U_C], from: "2026-11-01", to: "2026-11-30", expiresAt: null, accessCount: 3, lastAccessedAt: "2026-12-02T16:20:00Z" }),
    page({ id: "01JM4SHARE0000000000000003", title: "10 月工时", userIds: [U_B, U_C, U_D], from: "2026-10-01", to: "2026-10-31", expiresAt: "2026-11-30T11:40:00Z" }),
    page({ id: "01JM4SHARE0000000000000004", title: "9 月试用期工时", userIds: [U_B, U_C], from: "2026-09-01", to: "2026-09-30", expiresAt: "2026-12-30T11:40:00Z", revokedAt: "2026-10-05T14:08:00Z", revokedBy: U_ADMIN, accessCount: 2, lastAccessedAt: "2026-10-04T10:15:00Z" }),
  ];
  const sc: Scenario = { ...base, meId: U_ADMIN, serverAt: "2026-12-13T11:00:30Z", hash: "" };
  switch (id) {
    case "m4-30b": {
      const names = ["F", "G", "H", "J", "K"];
      const ids: string[] = [U_B, U_C, U_D];
      names.forEach((n, i) => {
        const uid = "01JUSEREMPLOYEEM4" + n.padStart(8, "0");
        ids.push(uid);
        s.users.push({ id: uid, email: "member." + n.toLowerCase() + "@example.test", displayName: "成员 " + n, role: "employee", timezone: "Europe/London", status: "active", mfaEnrolled: false, createdAt: "2026-11-20T09:00:00Z" });
        for (const d of ["07", "08", "09", "10", "11"]) if ((Number(d) + i) % 4 !== 0) s.entries.push(e(n + d, uid, d + "T09:00:00", d + "T17:30:00"));
      });
      s.shares[0].userIds = ids;
      return { ...sc, hash: "" };
    }
    case "m4-31a":
      return { ...sc, hash: "#u1" };
    case "m4-32a":
      s.entries = [];
      return sc;
    case "m4-32b":
      s.entries = s.entries.filter((x) => x.userId !== U_D);
      return { ...sc, hash: "#u3", serverAt: "2026-12-13T11:00:30Z" };
    case "m4-33a":
      s.shares = [];
      return sc;
    case "m4-33b":
      return { ...sc, faults: [["GET /api/share/" + M4_TOKEN, { status: 429, code: "too_many_attempts", details: { retryAfterSeconds: 600 } }]] };
    case "m4-26b":
      s.shares = [];
      return { ...sc, hash: "#/share-pages" };
    case "m4-20a":
      return { ...sc, hash: "#/members" };
    default:
      if (id.startsWith("m4-2")) return { ...sc, hash: "#/share-pages" };
      return sc;
  }
}

export const V110_ADMIN_REIMB = "01JV110ADMINREIMB000000001";
export const V110_ADMIN_ENTRY = "01JV110ADMINENTRY000000001";
export const V110_OPEN_ENTRY = "01JV110OPENENTRY0000000001";
export const V110_CLOSED_ENTRY = "01JV110CLOSEDENTRY00000001";

/**
 * v1.10 screens (wireframes docs/wireframes/v110): admin personal 记录 / 报销 entry (34a-34c)
 * and self-void of open or within-15-min closed punches (35a-35c, 36a-36c).
 */
function v110Scenario(id: string, s: MockState, base: Scenario): Scenario {
  s.codes = [];
  s.audit = [];
  s.changeRequests = [];
  s.shares = [];
  const adminWeek: TimeEntry[] = [
    entry(V110_ADMIN_ENTRY, U_ADMIN, "2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z"),
    entry("01JV110ADMINENTRY000000002", U_ADMIN, "2026-12-10T09:00:00Z", "2026-12-10T11:00:00Z"),
    entry("01JV110ADMINENTRY000000003", U_ADMIN, "2026-12-09T09:00:00Z", "2026-12-09T15:00:00Z"),
    entry("01JV110ADMINENTRY000000004", U_ADMIN, "2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z"),
    entry("01JV110ADMINENTRY000000005", U_ADMIN, "2026-12-07T09:00:00Z", "2026-12-07T17:00:00Z"),
  ];
  const empWeek: TimeEntry[] = [
    entry("01JV110EMPENTRY00000000001", U_B, "2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z"),
    entry("01JV110EMPENTRY00000000002", U_B, "2026-12-10T09:00:00Z", "2026-12-10T11:00:00Z"),
    entry("01JV110EMPENTRY00000000003", U_B, "2026-12-09T09:00:00Z", "2026-12-09T15:00:00Z"),
    entry("01JV110EMPENTRY00000000004", U_B, "2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z"),
    entry("01JV110EMPENTRY00000000005", U_B, "2026-12-07T09:00:00Z", "2026-12-07T17:00:00Z"),
  ];
  const otherToday = entry("01JV110OTHERENTRY000000001", U_C, "2026-12-13T08:00:00Z", "2026-12-13T10:00:00Z");
  const adminReimb: MockReimbursement = {
    id: V110_ADMIN_REIMB,
    userId: U_ADMIN,
    amountMinor: 840,
    currency: "GBP",
    expenseDate: "2026-12-11",
    description: "去现场的地铁票",
    category: "transport",
    receiptFileId: "01JV110FILE000000000000001",
    receipt: { mime: "image/jpeg", sizeBytes: 204800 },
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-11T18:00:00Z",
  };
  const empReimb: MockReimbursement = {
    id: "01JV110EMPREIMB00000000001",
    userId: U_B,
    amountMinor: 1500,
    currency: "GBP",
    expenseDate: "2026-12-11",
    description: "员工的午餐",
    category: "meals",
    receiptFileId: null,
    receipt: null,
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-11T13:00:00Z",
  };
  s.entries = [...adminWeek, ...empWeek, otherToday];
  s.reimbursements = [adminReimb, empReimb];

  switch (id) {
    case "v110-34a":
      return { ...base, meId: U_ADMIN, serverAt: "2026-12-13T09:12:00Z", hash: "#/" };
    case "v110-34b":
      return { ...base, meId: U_ADMIN, serverAt: "2026-12-13T09:12:00Z", hash: "#/records" };
    case "v110-34c":
      return { ...base, meId: U_ADMIN, serverAt: "2026-12-13T09:12:00Z", hash: "#/reimbursements/" + V110_ADMIN_REIMB };
    case "v110-35a":
    case "v110-35b":
    case "v110-35c":
      s.entries.push(entry(V110_OPEN_ENTRY, U_B, "2026-12-13T09:00:00Z", null));
      return { ...base, meId: U_B, serverAt: "2026-12-13T12:20:00Z", hash: "#/" };
    case "v110-36a-shanghai":
      s.entries.push(entry(V110_CLOSED_ENTRY, U_B, "2026-12-13T09:00:00Z", "2026-12-13T17:00:00Z"));
      return { ...base, meId: U_B, ledgerTimezone: "Asia/Shanghai", serverAt: "2026-12-13T17:05:00Z", hash: "#/records/" + V110_CLOSED_ENTRY };
    case "v110-36a":
    case "v110-36b":
      s.entries.push(entry(V110_CLOSED_ENTRY, U_B, "2026-12-13T09:00:00Z", "2026-12-13T17:00:00Z"));
      return { ...base, meId: U_B, serverAt: "2026-12-13T17:05:00Z", hash: "#/records/" + V110_CLOSED_ENTRY };
    case "v110-36c":
      s.entries.push(entry(V110_CLOSED_ENTRY, U_B, "2026-12-13T09:00:00Z", "2026-12-13T17:00:00Z"));
      return {
        ...base,
        meId: U_B,
        serverAt: "2026-12-13T17:05:00Z",
        hash: "#/records/" + V110_CLOSED_ENTRY,
        faults: [["POST /api/time-entries/" + V110_CLOSED_ENTRY + "/self-void", { status: 409, code: "void_window_expired" }]],
      };
    default:
      return { ...base, meId: U_ADMIN, serverAt: "2026-12-13T09:12:00Z", hash: "#/" };
  }
}
