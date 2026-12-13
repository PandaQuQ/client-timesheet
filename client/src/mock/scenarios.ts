/**
 * Seed data matching the wireframes (week 2026-12-07 to 12-13, London = UTC in December) and one scenario per screen.
 * Names and emails are placeholders («成员 A», «成员 B», example.test), never real people.
 */
import type { ChangeRequest, TimeEntry } from "@shared/contract";
import { createMockBackend, type MockBackend, type MockReimbursement, type MockState, type MockUser } from "./backend";

export const U_ADMIN = "01JUSERADMIN0000000000000A";
export const U_B = "01JUSEREMPLOYEE00000000000B";
export const U_C = "01JUSEREMPLOYEE00000000000C";

const users: MockUser[] = [
  { id: U_ADMIN, email: "admin.a@example.test", displayName: "成员 A", role: "admin", timezone: "Europe/London", status: "active" },
  { id: U_B, email: "member.b@example.test", displayName: "成员 B", role: "employee", timezone: "Europe/London", status: "active" },
  { id: U_C, email: "member.c@example.test", displayName: "成员 C", role: "employee", timezone: "Europe/London", status: "active" },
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
  };
}

export interface Scenario {
  meId: string;
  /** Server time when the page loads (UTC ISO). */
  serverAt: string;
  hash: string;
  state: MockState;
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
      return base;
  }
}

/** Mock backend for a scenario; the server clock starts at serverAt and runs from the given device clock. */
export function backendFor(sc: Scenario, deviceNow: () => number = () => Date.now()): MockBackend {
  const t0 = deviceNow();
  const start = Date.parse(sc.serverAt);
  return createMockBackend({ meId: sc.meId, now: () => start + (deviceNow() - t0), state: sc.state, ledgerTimezone: sc.ledgerTimezone });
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
