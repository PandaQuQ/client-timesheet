import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, waitFor } from "../test-dom";
import type { ChangeRequest, Project, ShareResponse, TimeEntry } from "@shared/contract";
import { createApiClient } from "../api/client";
import { ServerClock } from "../api/server-clock";
import { setActiveLocale, type ResolvedLocale } from "../locale";
import { createMockBackend, type MockUser } from "../mock/backend";
import { SharePage } from "../share/SharePage";
import { SHARE_COPY } from "../share/copy";
import { App, type AppDeps } from "./App";
import { APP_COPY } from "./copy";

afterEach(() => {
  setActiveLocale("zh-CN");
  cleanup();
});

const NOW = Date.parse("2026-12-20T12:00:00Z");
const ADMIN: MockUser = { id: "u-admin", email: "admin@example.test", displayName: "管理员", role: "admin", timezone: "Europe/London", status: "active" };
const AMY: MockUser = { id: "u-amy", email: "amy@example.test", displayName: "成员 A", role: "employee", timezone: "Europe/London", status: "active" };
const P_ALPHA = "01JPROJALPHA00000000000001";

function makeProjects(): Project[] {
  return [
    {
      id: P_ALPHA,
      name: "伦敦一期",
      description: "伦敦一期现场",
      status: "active",
      memberIds: [ADMIN.id, AMY.id],
      createdBy: ADMIN.id,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
  ];
}

function makeEntry(overrides: Partial<TimeEntry> & { id: string; startedAt: string }): TimeEntry {
  return {
    userId: AMY.id,
    endedAt: "2026-12-20T11:00:00Z",
    durationMinutes: 120,
    project: null,
    projectId: P_ALPHA,
    projectName: "伦敦一期",
    note: null,
    isOvertime: false,
    status: "closed",
    source: "clock",
    version: 1,
    photos: [],
    latestChangeRequest: null,
    createdAt: overrides.startedAt,
    updatedAt: overrides.startedAt,
    ...overrides,
  };
}

function mountApp(opts: { user: MockUser; hash: string; entries?: TimeEntry[]; changeRequests?: ChangeRequest[] }) {
  const now = () => NOW;
  const backend = createMockBackend({
    now,
    meId: opts.user.id,
    state: {
      users: [ADMIN, AMY],
      projects: makeProjects(),
      entries: opts.entries ?? [],
      changeRequests: opts.changeRequests ?? [],
      reimbursements: [],
      files: [],
      audit: [],
      codes: [],
      positions: [],
    },
  });
  const serverClock = new ServerClock();
  const listeners = new Set<() => void>();
  let hash = opts.hash;
  const api = createApiClient({
    fetch: backend.fetch,
    navigate: () => {},
    currentLocation: () => ({ pathname: "/", search: "" }),
    now,
    onServerNow: (iso, at) => serverClock.observe(iso, at),
  });
  const deps: AppDeps = {
    api,
    serverClock,
    now,
    hash: () => hash,
    onHashChange: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    navigate: (h: string) => {
      hash = h;
      for (const cb of listeners) cb();
    },
  };
  const view = render(() => App({ deps }));
  return { backend, view };
}

test("v2.3: clock-in defaults to regular, toggles to overtime, and shows overtime tag only on overtime shift", async () => {
  const { backend, view } = mountApp({ user: AMY, hash: "#/" });
  await waitFor(() => assert.ok(view.container.querySelector(".worktype-row .seg")));

  const buttons = view.container.querySelectorAll<HTMLButtonElement>(".worktype-row .seg button");
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0]!.getAttribute("aria-checked"), "true");
  assert.equal(buttons[1]!.getAttribute("aria-checked"), "false");

  fireEvent.click(buttons[1]!);
  assert.equal(buttons[1]!.getAttribute("aria-checked"), "true");

  const punchBtn = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(APP_COPY.clockIn))!;
  fireEvent.click(punchBtn);

  await waitFor(() => {
    const otTag = view.container.querySelector(".clock-top-tags .tag.warn");
    assert.ok(otTag, "active overtime shift should show .tag.warn");
    assert.equal(otTag.textContent, "加班");
  });

  const open = backend.state.entries.find((e) => e.status === "open");
  assert.equal(open?.isOvertime, true);
});

test("v2.3: manual entry defaults to regular and persists isOvertime when toggled", async () => {
  const { backend, view } = mountApp({ user: AMY, hash: "#/" });
  await waitFor(() => assert.ok(view.container.querySelector(".worktype-row")));

  const manualBtn = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(APP_COPY.manualEntryBtn),
  );
  assert.ok(manualBtn);
  fireEvent.click(manualBtn);

  await waitFor(() => assert.ok(document.querySelector("[role=dialog] [role=radiogroup]")));
  const segBtns = document.querySelectorAll<HTMLButtonElement>("[role=dialog] [role=radiogroup] button");
  assert.equal(segBtns[0]!.getAttribute("aria-checked"), "true");
  fireEvent.click(segBtns[1]!);
  assert.equal(segBtns[1]!.getAttribute("aria-checked"), "true");

  const submitBtn = document.querySelector<HTMLButtonElement>("[role=dialog] .actions button.btn:not(.ghost)")!;
  fireEvent.click(submitBtn);

  await waitFor(() => {
    assert.equal(backend.state.entries.length, 1);
    assert.equal(backend.state.entries[0]!.isOvertime, true);
  });
});

test("v2.3: RecordsPage & MemberHours show .tag.warn only for overtime entries", async () => {
  const eReg = makeEntry({ id: "e-reg", startedAt: "2026-12-19T09:00:00Z", endedAt: "2026-12-19T11:00:00Z", isOvertime: false });
  const eOt = makeEntry({ id: "e-ot", startedAt: "2026-12-20T09:00:00Z", endedAt: "2026-12-20T11:00:00Z", isOvertime: true });

  const emp = mountApp({ user: AMY, hash: "#/records", entries: [eReg, eOt] });
  await waitFor(() => assert.ok(emp.view.container.querySelector('[data-entry="e-ot"]')));

  const otRow = emp.view.container.querySelector('[data-entry="e-ot"]')!;
  const regRow = emp.view.container.querySelector('[data-entry="e-reg"]')!;
  assert.equal(otRow.querySelector(".tag-row .tag.warn")?.textContent, "加班");
  assert.equal(regRow.querySelector(".tag.warn"), null);
  cleanup();

  const adm = mountApp({ user: ADMIN, hash: `#/members/${AMY.id}`, entries: [eReg, eOt] });
  await waitFor(() => assert.equal(adm.view.container.querySelectorAll(".list li").length, 2));
  const warnTags = adm.view.container.querySelectorAll(".list .tag-row .tag.warn");
  assert.equal(warnTags.length, 1);
  assert.equal(warnTags[0]!.textContent, "加班");
});

test("v2.3: employee change request toggles isOvertime and ReviewPage displays diff row only when changed", async () => {
  const eReg = makeEntry({ id: "e-reg", startedAt: "2026-12-19T09:00:00Z", endedAt: "2026-12-19T11:00:00Z", isOvertime: false });

  const emp = mountApp({ user: AMY, hash: "#/records/e-reg", entries: [eReg] });
  await waitFor(() => assert.ok([...emp.view.container.querySelectorAll("button")].some((b) => b.textContent?.includes(APP_COPY.requestChange))));

  const reqBtn = [...emp.view.container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(APP_COPY.requestChange),
  );
  assert.ok(reqBtn);
  fireEvent.click(reqBtn);

  await waitFor(() => assert.ok(document.querySelector("[role=dialog] [role=radiogroup]")));
  const segBtns = document.querySelectorAll<HTMLButtonElement>("[role=dialog] [role=radiogroup] button");
  assert.equal(segBtns[0]!.getAttribute("aria-checked"), "true");
  fireEvent.click(segBtns[1]!);

  const reason = document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea")!;
  fireEvent.input(reason, { target: { value: "周末临时加班" } });
  const submit = document.querySelector<HTMLButtonElement>("[role=dialog] .actions button.btn:not(.ghost)")!;
  fireEvent.click(submit);

  await waitFor(() => assert.equal(emp.backend.state.changeRequests.length, 1));
  const cr = emp.backend.state.changeRequests[0]!;
  assert.deepEqual(cr.proposedDiff, { isOvertime: true });

  cleanup();
  const adm = mountApp({ user: ADMIN, hash: "#/review", entries: [eReg], changeRequests: [cr] });
  await waitFor(() => assert.ok(adm.view.container.querySelector(".diffs")));
  const diffText = adm.view.container.querySelector(".diffs")!.textContent ?? "";
  assert.match(diffText, /工时类型/);
  assert.match(diffText, /正常/);
  assert.match(diffText, /加班/);
});

test("v2.3: Admin EditEntry prefills isOvertime, patches it, and formats audit log entry", async () => {
  const eReg = makeEntry({ id: "e-reg", startedAt: "2026-12-19T09:00:00Z", endedAt: "2026-12-19T11:00:00Z", isOvertime: false });
  const { backend, view } = mountApp({ user: ADMIN, hash: "#/members/u-amy/entries/e-reg", entries: [eReg] });
  await waitFor(() => assert.ok(view.container.querySelector("textarea")));

  const segBtns = view.container.querySelectorAll<HTMLButtonElement>("main .seg button");
  assert.equal(segBtns[0]!.getAttribute("aria-checked"), "true");
  fireEvent.click(segBtns[1]!);

  const reason = view.container.querySelector<HTMLTextAreaElement>("textarea")!;
  fireEvent.input(reason, { target: { value: "补标加班" } });
  const form = view.container.querySelector<HTMLFormElement>("form")!;
  fireEvent.submit(form);

  await waitFor(() => {
    assert.equal(backend.state.entries[0]!.isOvertime, true);
    const auditText = view.container.textContent ?? "";
    assert.match(auditText, /工时类型/);
    assert.match(auditText, /加班/);
  });
});

test("v2.3: SharePage renders .tag.warn only on overtime slices", async () => {
  const payload: ShareResponse = {
    page: {
      title: "十二月工时",
      from: "2026-12-19",
      to: "2026-12-20",
      timezone: "Europe/London",
      generatedAt: "2026-12-20T12:00:00Z",
      showPhotos: false,
      projects: [],
    },
    totals: {
      grandTotalMinutes: 240,
      perUser: [{ key: "u1", totalMinutes: 240 }],
      days: [
        { date: "2026-12-19", totalMinutes: 120, byUser: { u1: 120 } },
        { date: "2026-12-20", totalMinutes: 120, byUser: { u1: 120 } },
      ],
    },
    users: [
      {
        key: "u1",
        displayName: "成员 A",
        totalMinutes: 240,
        days: [
          {
            date: "2026-12-19",
            minutes: 120,
            slices: [
              { startedAt: "2026-12-19T09:00:00Z", endedAt: "2026-12-19T11:00:00Z", minutes: 120, continuesFromPrev: false, continuesToNext: false, isOvertime: false },
            ],
          },
          {
            date: "2026-12-20",
            minutes: 120,
            slices: [
              { startedAt: "2026-12-20T09:00:00Z", endedAt: "2026-12-20T11:00:00Z", minutes: 120, continuesFromPrev: false, continuesToNext: false, isOvertime: true },
            ],
          },
        ],
      },
    ],
  };

  const f = async () =>
    new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  const view = render(() => SharePage({ pathname: "/s/tok-ot", f: f as typeof fetch }));

  await waitFor(() => assert.ok(view.container.querySelector("nav.utabs a, nav.utabs button")));
  const userTab = [...view.container.querySelectorAll<HTMLButtonElement>("nav.utabs a, nav.utabs button")].find((b) => b.textContent?.includes("成员 A"));
  assert.ok(userTab);
  fireEvent.click(userTab);
  await waitFor(() => assert.ok(view.container.querySelector(".tag.warn.cont")));
  const tags = view.container.querySelectorAll(".tag.warn.cont");
  assert.equal(tags.length, 1);
  assert.equal(tags[0]!.textContent, "加班");
});

test("v2.3: 5-locale overtime copy matches UI specification", () => {
  const expected: Record<ResolvedLocale, { field: string; reg: string; ot: string; tag: string }> = {
    "zh-CN": { field: "工时类型", reg: "正常", ot: "加班", tag: "加班" },
    "zh-HK": { field: "工時類型", reg: "正常", ot: "加班", tag: "加班" },
    "en-GB": { field: "Work type", reg: "Regular", ot: "Overtime", tag: "Overtime" },
    hi: { field: "कार्य प्रकार", reg: "सामान्य", ot: "ओवरटाइम", tag: "ओवरटाइम" },
    ur: { field: "کام کی قسم", reg: "معمول", ot: "اوور ٹائم", tag: "اوور ٹائم" },
  };
  for (const [loc, exp] of Object.entries(expected) as [ResolvedLocale, { field: string; reg: string; ot: string; tag: string }][]) {
    setActiveLocale(loc);
    assert.equal(APP_COPY.workType, exp.field);
    assert.equal(APP_COPY.workTypeRegular, exp.reg);
    assert.equal(APP_COPY.workTypeOvertime, exp.ot);
    assert.equal(APP_COPY.overtimeTag, exp.tag);
    assert.equal(SHARE_COPY.overtimeTag, exp.tag);
  }
});
