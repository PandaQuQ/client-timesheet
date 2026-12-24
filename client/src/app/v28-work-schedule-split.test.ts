import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import { WORK_SCHEDULE_COPY_ALL } from "./workScheduleCopy";
import { computeSplitOvertimeSegments, resolveEffectiveSchedule, canOfferOvertimeSplit } from "./workSchedule";
import type { TimeEntry } from "@shared/contract";
import type { WorkSchedule } from "../api/timesheet";

afterEach(cleanup);

test("v2.8: all 5 locales have complete workScheduleCopy without middot, 确定, or dev jargon", () => {
  const locales = ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const;
  const baseKeys = Object.keys(WORK_SCHEDULE_COPY_ALL["zh-CN"]).sort();
  for (const loc of locales) {
    const dict = WORK_SCHEDULE_COPY_ALL[loc];
    assert.deepEqual(Object.keys(dict).sort(), baseKeys, `locale ${loc} key mismatch`);
    for (const [k, v] of Object.entries(dict)) {
      assert.ok(typeof v === "string" && v.trim().length > 0, `${loc}.${k} must be non-empty`);
      assert.ok(!v.includes("·"), `${loc}.${k} must not contain middot`);
      assert.ok(!v.includes("确定") && !v.includes("確定"), `${loc}.${k} must not use 确定`);
      assert.ok(!/requestId|Europe\/London|work_date|dryRun/i.test(v), `${loc}.${k} must not expose dev jargon`);
    }
  }
});

test("v2.8: computeSplitOvertimeSegments handles 3-way early+regular+late, overnight shift, non-workday, and within-shift", () => {
  const tz = "Europe/London";
  const dayShift: WorkSchedule = { startTime: "09:00", endTime: "18:00", workdays: [1, 2, 3, 4, 5] };

  const threeWay = computeSplitOvertimeSegments("2026-06-15T07:00:00Z", "2026-06-15T19:30:00Z", dayShift, tz);
  assert.equal(threeWay.length, 3);
  assert.deepEqual(
    threeWay.map((s) => [s.kind, s.isOvertime, s.durationMinutes]),
    [
      ["early_overtime", true, 60],
      ["regular", false, 540],
      ["late_overtime", true, 150],
    ],
  );

  const within = computeSplitOvertimeSegments("2026-06-15T08:00:00Z", "2026-06-15T16:00:00Z", dayShift, tz);
  assert.equal(within.length, 1);
  assert.equal(within[0].isOvertime, false);
  assert.equal(within[0].durationMinutes, 480);

  const nightShift: WorkSchedule = { startTime: "22:00", endTime: "06:00", workdays: [1, 2, 3, 4, 5] };
  const overnight = computeSplitOvertimeSegments("2026-06-15T21:00:00Z", "2026-06-16T07:00:00Z", nightShift, tz);
  assert.equal(overnight.length, 2);
  assert.deepEqual(
    overnight.map((s) => [s.kind, s.isOvertime, s.durationMinutes]),
    [
      ["regular", false, 480],
      ["late_overtime", true, 120],
    ],
  );

  const sunday = computeSplitOvertimeSegments("2026-06-14T09:00:00Z", "2026-06-14T13:00:00Z", dayShift, tz);
  assert.equal(sunday.length, 1);
  assert.equal(sunday[0].kind, "non_workday_overtime");
  assert.equal(sunday[0].isOvertime, true);
  assert.equal(sunday[0].durationMinutes, 240);
});

test("v2.8: resolveEffectiveSchedule priority is project_override > user_default > system_fallback", () => {
  const sys: WorkSchedule = { startTime: "09:00", endTime: "18:00", workdays: [1, 2, 3, 4, 5] };
  const userDef: WorkSchedule = { startTime: "08:30", endTime: "17:30", workdays: [1, 2, 3, 4, 5] };
  const projOv: WorkSchedule = { startTime: "10:00", endTime: "19:00", workdays: [1, 2, 3, 4, 5, 6] };

  const ws = {
    defaultSchedule: userDef,
    systemFallback: sys,
    projectOverrides: [{ projectId: "p1", schedule: projOv, updatedAt: "2026-06-15T00:00:00Z" }],
  };

  assert.equal(resolveEffectiveSchedule(ws, "p1").source, "project_override");
  assert.equal(resolveEffectiveSchedule(ws, "p1").schedule.startTime, "10:00");
  assert.equal(resolveEffectiveSchedule(ws, "p2").source, "user_default");
  assert.equal(resolveEffectiveSchedule(ws, "p2").schedule.startTime, "08:30");
  assert.equal(resolveEffectiveSchedule({ ...ws, defaultSchedule: null }, "p2").source, "system_fallback");
});

test("v2.8: AccountPage saves personal default shift, per-project custom override, and resets to default", async () => {
  const t = renderApp("02", { hash: "#/account" });

  const card = await waitFor(() => {
    const el = document.querySelector('[data-testid="work-schedule-card"]');
    if (!el || !el.querySelector('[data-testid="ws-default-start"]')) throw new Error("loading");
    return el;
  });

  const startInput = card.querySelector('[data-testid="ws-default-start"]') as HTMLInputElement;
  const endInput = card.querySelector('[data-testid="ws-default-end"]') as HTMLInputElement;
  assert.equal(startInput.getAttribute("dir"), "ltr");
  assert.equal(endInput.getAttribute("dir"), "ltr");

  fireEvent.input(startInput, { target: { value: "08:30" } });
  fireEvent.input(endInput, { target: { value: "17:30" } });
  fireEvent.click(card.querySelector('[data-testid="ws-default-save"]') as HTMLButtonElement);

  await waitFor(async () => {
    const r = await t.backend.fetch("/api/me/work-schedule");
    const j = (await r.json()) as { defaultSchedule: WorkSchedule | null };
    assert.equal(j.defaultSchedule?.startTime, "08:30");
    assert.equal(j.defaultSchedule?.endTime, "17:30");
  });

  const projRowBtn = card.querySelector(".ws-proj-row") as HTMLButtonElement;
  assert.ok(projRowBtn, "Assigned project row should render");
  fireEvent.click(projRowBtn);

  const pStart = await waitFor(() => {
    const el = card.querySelector('[data-testid="ws-proj-start"]') as HTMLInputElement | null;
    if (!el) throw new Error("editor closed");
    return el;
  });
  const pEnd = card.querySelector('[data-testid="ws-proj-end"]') as HTMLInputElement;
  fireEvent.input(pStart, { target: { value: "10:00" } });
  fireEvent.input(pEnd, { target: { value: "19:00" } });
  fireEvent.click(card.querySelector('[data-testid="ws-proj-save"]') as HTMLButtonElement);

  await waitFor(async () => {
    const r = await t.backend.fetch("/api/me/work-schedule");
    const j = (await r.json()) as { projectOverrides: { schedule: WorkSchedule }[] };
    assert.equal(j.projectOverrides.length, 1);
    assert.equal(j.projectOverrides[0].schedule.startTime, "10:00");
    assert.equal(j.projectOverrides[0].schedule.endTime, "19:00");
  });

  fireEvent.click(card.querySelector(".ws-proj-row") as HTMLButtonElement);
  const resetBtn = await waitFor(() => {
    const el = card.querySelector('[data-testid="ws-proj-reset"]') as HTMLButtonElement | null;
    if (!el) throw new Error("reset btn missing");
    return el;
  });
  fireEvent.click(resetBtn);

  await waitFor(async () => {
    const r = await t.backend.fetch("/api/me/work-schedule");
    const j = (await r.json()) as { projectOverrides: unknown[] };
    assert.equal(j.projectOverrides.length, 0);
  });
});

test("v2.8: ClockPage offers one-click overtime split for today's over-shift entry, previews dryRun, and executes split", async () => {
  const t = renderApp("02", {
    hash: "#/clock",
    setup: (backend) => {
      const me = backend.state.users.find((u) => u.role === "employee")!;
      const proj = backend.state.projects[0];

      backend.state.entries = [
        {
          id: "te_today_ot",
          userId: me.id,
          projectId: proj.id,
          projectName: proj.name,
          project: proj.name,
          startedAt: "2026-12-13T09:00:00Z",
          endedAt: "2026-12-13T20:30:00Z",
          durationMinutes: 690,
          status: "closed",
          source: "clock",
          isOvertime: false,
          note: "late finish",
          photos: [],
          version: 1,
          createdAt: "2026-12-13T09:00:00Z",
          updatedAt: "2026-12-13T20:30:00Z",
          latestChangeRequest: null,
          canDirectEdit: true,
          settled: false,
          settledAt: null,
          settlementId: null,
        },
      ];
    },
  });

  const putRes = await t.backend.fetch("/api/me/work-schedule", {
    method: "PUT",
    headers: { "content-type": "application/json", "x-csrf-token": "csrf-mock" },
    body: JSON.stringify({ schedule: { startTime: "09:00", endTime: "18:00", workdays: [1, 2, 3, 4, 5, 7] } }),
  });
  assert.equal(putRes.status, 200);

  const trigger = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-trigger"]') as HTMLButtonElement | null;
    if (!el) throw new Error("trigger not ready");
    return el;
  });
  fireEvent.click(trigger);

  const preview = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-preview"]');
    if (!el) throw new Error("preview not ready");
    return el;
  });
  assert.equal(preview.querySelectorAll(".ws-split-seg").length, 2);

  const confirmBtn = preview.querySelector('[data-testid="overtime-split-confirm"]') as HTMLButtonElement;
  assert.ok(confirmBtn, "Today entry should allow direct split execution");
  fireEvent.click(confirmBtn);

  await waitFor(() => {
    assert.equal(t.backend.state.entries.length, 2);
  });
  const totalMins = t.backend.state.entries.reduce((acc, e) => acc + (e.durationMinutes ?? 0), 0);
  assert.equal(totalMins, 690);
  assert.equal(t.backend.state.entries.filter((e) => e.isOvertime).length, 1);
});

test("v2.8: RecordDetail hides split when settled, and guides member to change request on past-day entry", async () => {
  const mkPast = (userId: string, projectId: string, projectName: string): TimeEntry => ({
    id: "te_past_member",
    userId,
    projectId,
    projectName,
    project: projectName,
    startedAt: "2026-04-10T08:00:00Z",
    endedAt: "2026-04-10T19:00:00Z",
    durationMinutes: 660,
    status: "closed",
    source: "clock",
    isOvertime: false,
    note: null,
    photos: [],
    version: 1,
    createdAt: "2026-04-10T08:00:00Z",
    updatedAt: "2026-04-10T19:00:00Z",
    latestChangeRequest: null,
    canDirectEdit: false,
    settled: false,
    settledAt: null,
    settlementId: null,
  });

  const sampleSettled: TimeEntry = {
    ...mkPast("u1", "p1", "P1"),
    id: "te_settled_entry",
    settled: true,
    settledAt: "2026-04-11T10:00:00Z",
    settlementId: "st_1",
  };
  assert.equal(canOfferOvertimeSplit(sampleSettled, null, "Europe/London"), false);

  renderApp("02", {
    hash: "#/records/te_settled_entry",
    setup: (backend) => {
      const me = backend.state.users.find((u) => u.role === "employee")!;
      const proj = backend.state.projects[0];
      backend.state.entries.push({
        ...mkPast(me.id, proj.id, proj.name),
        id: "te_settled_entry",
        settled: true,
        settledAt: "2026-04-11T10:00:00Z",
        settlementId: "st_1",
      });
    },
  });
  await waitFor(() => {
    assert.ok(document.querySelector("h1"));
  });
  assert.equal(document.querySelector('[data-testid="overtime-split-trigger"]'), null);
  cleanup();

  renderApp("02", {
    hash: "#/records/te_past_member",
    setup: (backend) => {
      const me = backend.state.users.find((u) => u.role === "employee")!;
      const proj = backend.state.projects[0];
      backend.state.entries.push(mkPast(me.id, proj.id, proj.name));
    },
  });
  const trigger = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-trigger"]') as HTMLButtonElement | null;
    if (!el) throw new Error("trigger not ready");
    return el;
  });
  fireEvent.click(trigger);

  await waitFor(() => {
    assert.ok(document.querySelector('[data-testid="overtime-split-preview"]'));
  });
  assert.equal(document.querySelector('[data-testid="overtime-split-confirm"]'), null);
  assert.ok(document.querySelector('[data-testid="overtime-split-request-change"]'));
});

test("v2.8.1: admin EditEntry (#/records/:id) shows one-click overtime split for own over-shift entry, previews dryRun, and splits", async () => {
  const t = renderApp("24a", {
    hash: "#/records/te_admin_own",
    setup: (backend) => {
      const admin = backend.state.users.find((u) => u.role === "admin")!;
      const proj = backend.state.projects[0];
      backend.state.entries.push({
        id: "te_admin_own",
        userId: admin.id,
        projectId: proj.id,
        projectName: proj.name,
        project: proj.name,
        startedAt: "2026-12-23T08:30:00Z",
        endedAt: "2026-12-23T21:30:00Z",
        durationMinutes: 780,
        status: "closed",
        source: "clock",
        isOvertime: false,
        note: "admin long shift",
        photos: [],
        version: 1,
        createdAt: "2026-12-23T08:30:00Z",
        updatedAt: "2026-12-23T21:30:00Z",
        latestChangeRequest: null,
        canDirectEdit: true,
        settled: false,
        settledAt: null,
        settlementId: null,
      });
    },
  });

  const trigger = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-trigger"]') as HTMLButtonElement | null;
    if (!el) throw new Error("admin EditEntry split trigger missing");
    return el;
  });
  fireEvent.click(trigger);

  const preview = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-preview"]');
    if (!el) throw new Error("preview missing");
    return el;
  });
  // 08:30-21:30 vs 09:00-18:00 -> 3 segments (early 30m, regular 540m, late 210m)
  assert.equal(preview.querySelectorAll(".ws-split-seg").length, 3);

  const beforeCount = t.backend.state.entries.length;
  fireEvent.click(preview.querySelector('[data-testid="overtime-split-confirm"]') as HTMLButtonElement);

  await waitFor(() => {
    assert.equal(t.backend.state.entries.length, beforeCount + 2);
    assert.equal(t.hash(), "#/records");
  });
});

test("v2.8.1: admin EditEntry (#/members/:userId/entries/:entryId) allows splitting member entry via backend schedule and hides when settled", async () => {
  let memberId = "";
  const t = renderApp("24a", {
    hash: "#/records",
    setup: (backend) => {
      const emp = backend.state.users.find((u) => u.role === "employee")!;
      memberId = emp.id;
      const proj = backend.state.projects[0];
      backend.state.entries.push(
        {
          id: "te_member_edit_ot",
          userId: emp.id,
          projectId: proj.id,
          projectName: proj.name,
          project: proj.name,
          startedAt: "2026-12-23T09:00:00Z",
          endedAt: "2026-12-23T20:00:00Z",
          durationMinutes: 660,
          status: "closed",
          source: "clock",
          isOvertime: false,
          note: null,
          photos: [],
          version: 1,
          createdAt: "2026-12-23T09:00:00Z",
          updatedAt: "2026-12-23T20:00:00Z",
          latestChangeRequest: null,
          canDirectEdit: false,
          settled: false,
          settledAt: null,
          settlementId: null,
        },
        {
          id: "te_member_edit_settled",
          userId: emp.id,
          projectId: proj.id,
          projectName: proj.name,
          project: proj.name,
          startedAt: "2026-12-22T09:00:00Z",
          endedAt: "2026-12-22T20:00:00Z",
          durationMinutes: 660,
          status: "closed",
          source: "clock",
          isOvertime: false,
          note: null,
          photos: [],
          version: 1,
          createdAt: "2026-12-22T09:00:00Z",
          updatedAt: "2026-12-22T20:00:00Z",
          latestChangeRequest: null,
          canDirectEdit: false,
          settled: true,
          settledAt: "2026-12-23T00:00:00Z",
          settlementId: "st_99",
        },
      );
    },
  });

  t.go(`#/members/${memberId}/entries/te_member_edit_ot`);
  const trigger = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-trigger"]') as HTMLButtonElement | null;
    if (!el) throw new Error("member EditEntry split trigger missing");
    return el;
  });
  fireEvent.click(trigger);

  const preview = await waitFor(() => {
    const el = document.querySelector('[data-testid="overtime-split-preview"]');
    if (!el) throw new Error("preview missing");
    return el;
  });
  assert.equal(preview.querySelectorAll(".ws-split-seg").length, 2);
  assert.ok(preview.querySelector('[data-testid="overtime-split-confirm"]'));

  t.go(`#/members/${memberId}/entries/te_member_edit_settled`);
  await waitFor(() => {
    assert.ok(document.querySelector("h1"));
    assert.equal(document.querySelector('[data-testid="overtime-split-trigger"]'), null);
  });
});
