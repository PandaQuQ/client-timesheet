import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor, within } from "../test-dom";
import type { Project, ShareResponse, TimeEntry } from "@shared/contract";
import { createApiClient } from "../api/client";
import { ServerClock } from "../api/server-clock";
import { createMockBackend, type MockUser } from "../mock/backend";
import { SharePage } from "../share/SharePage";
import { App, type AppDeps } from "./App";

afterEach(cleanup);

const NOW = Date.parse("2026-12-17T10:00:00Z");
const ADMIN: MockUser = { id: "u-admin", email: "admin@example.test", displayName: "管理员", role: "admin", timezone: "Europe/London", status: "active" };
const AMY: MockUser = { id: "u-amy", email: "amy@example.test", displayName: "成员 A", role: "employee", timezone: "Europe/London", status: "active" };

const P_ALPHA = "01JPROJALPHA00000000000001";
const P_BETA = "01JPROJBETA000000000000002";
const P_ARCH = "01JPROJARCH000000000000003";

function makeEntry(overrides: Partial<TimeEntry> & { id: string; startedAt: string }): TimeEntry {
  return {
    userId: AMY.id,
    endedAt: "2026-12-17T11:00:00Z",
    durationMinutes: 60,
    project: null,
    projectId: null,
    projectName: null,
    note: null,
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

function makeProjects(): Project[] {
  return [
    {
      id: P_ALPHA,
      name: "伦敦 A303 站点巡检",
      description: "A303 沿线站点巡检与设备记录",
      status: "active",
      memberIds: [ADMIN.id, AMY.id],
      createdBy: ADMIN.id,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
    {
      id: P_BETA,
      name: "伯明翰变电站维护",
      description: "变电站例行维护与接地测试",
      status: "active",
      memberIds: [ADMIN.id, AMY.id],
      createdBy: ADMIN.id,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    },
    {
      id: P_ARCH,
      name: "利兹仓库搬迁",
      description: "历史工时保留，不能再用于打卡",
      status: "archived",
      memberIds: [AMY.id],
      createdBy: ADMIN.id,
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-15T00:00:00Z",
    },
  ];
}

function mountWith(opts: { fetch: typeof fetch; now?: () => number; hash?: string }) {
  const now = opts.now ?? (() => NOW);
  const serverClock = new ServerClock();
  const listeners = new Set<() => void>();
  let hash = opts.hash ?? "#/";
  const api = createApiClient({
    fetch: opts.fetch,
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
      return () => void listeners.delete(cb);
    },
    navigate: (h) => {
      hash = h;
      listeners.forEach((f) => f());
    },
    assign: () => {},
    copyText: async () => {},
    origin: "https://timesheet.example.test",
  };
  render(() => App({ deps }));
}

test("v1.13 clock: auto-selects defaultProjectId, switches project via sheet, sends projectId on clockIn, omits projectId on clockOut", async () => {
  const prevEntry: TimeEntry = makeEntry({
    id: "e-prev",
    startedAt: "2026-12-16T09:00:00Z",
    endedAt: "2026-12-16T17:00:00Z",
    durationMinutes: 480,
    projectId: P_BETA,
    projectName: "伯明翰变电站维护",
  });
  const backend = createMockBackend({
    meId: AMY.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [prevEntry], projects: makeProjects() },
  });
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const spyFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body });
    return backend.fetch(input, init);
  };

  mountWith({ fetch: spyFetch });

  // Default project is Beta (from last non-void entry)
  await screen.findByLabelText("当前项目");
  assert.equal(screen.queryByText("已自动选中上次使用的项目"), null);
  assert.equal(screen.getByLabelText("当前项目").textContent?.includes("伯明翰变电站维护"), true);

  // Switch project to Alpha via single-layer Sheet
  fireEvent.click(screen.getByRole("button", { name: "切换项目" }));
  const dlg = await screen.findByRole("dialog", { name: "切换项目" });
  fireEvent.click(within(dlg).getByRole("radio", { name: "伦敦 A303 站点巡检" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog") === null, true));
  assert.equal(screen.getByLabelText("当前项目").textContent?.includes("伦敦 A303 站点巡检"), true);

  // Clock in -> sends projectId: P_ALPHA
  fireEvent.click(screen.getByRole("button", { name: "上班打卡" }));
  await screen.findByRole("button", { name: "下班打卡" });
  const clockInCall = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/clock/in"));
  assert.equal((clockInCall?.body as { projectId?: string } | undefined)?.projectId, P_ALPHA);
  // While open, switch button is hidden and project is locked
  assert.equal(screen.queryByRole("button", { name: "切换项目" }) === null, true);

  // Clock out -> omits projectId and preserves original project
  const nowOut = NOW + 2 * 60_000;
  const clockOutBackend = createMockBackend({
    meId: AMY.id,
    now: () => nowOut,
    state: {
      users: [ADMIN, AMY],
      entries: [
        makeEntry({
          id: "e-open",
          startedAt: "2026-12-17T10:00:00Z",
          endedAt: null,
          durationMinutes: null,
          status: "open",
          projectId: P_ALPHA,
          projectName: "伦敦 A303 站点巡检",
        }),
      ],
      projects: makeProjects(),
    },
  });
  const outCalls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  cleanup();
  const outSpy: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    outCalls.push({ url, method, body });
    return clockOutBackend.fetch(input, init);
  };
  mountWith({ fetch: outSpy, now: () => nowOut });
  await screen.findByRole("button", { name: "下班打卡" });
  fireEvent.click(screen.getByRole("button", { name: "下班打卡" }));
  await screen.findByRole("button", { name: "再打一段" });
  const outCall = outCalls.find((c) => c.method === "POST" && c.url.endsWith("/api/clock/out"));
  assert.equal(outCall !== undefined, true);
  assert.equal("projectId" in (outCall?.body ?? {}), false);
  assert.equal(clockOutBackend.state.entries[0].projectId, P_ALPHA);
});

test("v1.13 clock: zero assigned projects shows calm notice and disables clock-in and manual entry buttons", async () => {
  const backend = createMockBackend({
    meId: AMY.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [], projects: [] },
  });
  mountWith({ fetch: backend.fetch });
  await screen.findByText("暂无已分配项目，请联系管理员指派。");
  assert.equal((screen.getByRole("button", { name: "上班打卡" }) as HTMLButtonElement).disabled, true);
  assert.equal((screen.getByRole("button", { name: "补记一段工时" }) as HTMLButtonElement).disabled, true);
  assert.equal((screen.getByRole("button", { name: "自选时间" }) as HTMLButtonElement).disabled, true);
});

test("v1.13 clock: single assigned project hides switch button and manual entry sends projectId", async () => {
  const single = [makeProjects()[0]];
  const backend = createMockBackend({
    meId: AMY.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [], projects: single },
  });
  mountWith({ fetch: backend.fetch });
  await screen.findByText("伦敦 A303 站点巡检");
  assert.equal(screen.queryByRole("button", { name: "切换项目" }) === null, true);

  fireEvent.click(screen.getByRole("button", { name: "补记一段工时" }));
  const dlg = await screen.findByRole("dialog", { name: "补记工时" });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存记录" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog") === null, true));
  assert.equal(backend.state.entries.length, 1);
  assert.equal(backend.state.entries[0].projectId, P_ALPHA);
});

test("v1.13 records: project filter chips filter entries & totals (specific project and projectId=none)", async () => {
  const entries: TimeEntry[] = [
    makeEntry({
      id: "e-a",
      startedAt: "2026-12-17T09:00:00Z",
      endedAt: "2026-12-17T11:00:00Z",
      durationMinutes: 120,
      projectId: P_ALPHA,
      projectName: "伦敦 A303 站点巡检",
    }),
    makeEntry({
      id: "e-none",
      startedAt: "2026-12-16T09:00:00Z",
      endedAt: "2026-12-16T10:00:00Z",
      durationMinutes: 60,
      projectId: null,
      projectName: null,
    }),
  ];
  const backend = createMockBackend({
    meId: AMY.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries, projects: makeProjects() },
  });
  mountWith({ fetch: backend.fetch, hash: "#/records" });

  await screen.findByText("共 3 时");
  assert.equal(document.querySelectorAll("li[data-entry]").length, 2);
  assert.equal(screen.getAllByText("无项目记录").length >= 2, true);

  const group = screen.getByRole("group", { name: "项目" });
  fireEvent.click(within(group).getByRole("button", { name: "伦敦 A303 站点巡检" }));
  await screen.findByText("共 2 时");
  assert.equal(document.querySelectorAll("li[data-entry]").length, 1);

  fireEvent.click(within(group).getByRole("button", { name: "无项目记录" }));
  await screen.findByText("共 1 时");
  assert.equal(document.querySelectorAll("li[data-entry]").length, 1);
});

test("v1.13 admin projects: create, duplicate name 409, assign members, archive and restore", async () => {
  const backend = createMockBackend({
    meId: ADMIN.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [], projects: makeProjects() },
  });
  mountWith({ fetch: backend.fetch, hash: "#/projects" });

  await screen.findByRole("heading", { name: "项目管理" });
  await screen.findByText("伦敦 A303 站点巡检");

  // Create duplicate name -> inline 409 error
  fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
  const dlg = await screen.findByRole("dialog", { name: "新建项目" });
  fireEvent.change(within(dlg).getByLabelText("项目名称"), { target: { value: "伦敦 A303 站点巡检" } });
  fireEvent.click(within(dlg).getByRole("button", { name: "保存项目" }));
  await within(dlg).findByText("已有同名项目，请换一个名称。");

  // Create valid project and assign Amy
  fireEvent.change(within(dlg).getByLabelText("项目名称"), { target: { value: "曼彻斯特机房改造" } });
  fireEvent.change(within(dlg).getByLabelText("项目说明（可选）"), { target: { value: "机房布线" } });
  fireEvent.click(await within(dlg).findByRole("checkbox", { name: /成员 A/ }));
  fireEvent.click(within(dlg).getByRole("button", { name: "保存项目" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog") === null, true));
  await screen.findByText("曼彻斯特机房改造");

  // Archive it, then switch to 已归档 and restore
  const row = screen.getByText("曼彻斯特机房改造").closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: "归档" }));
  await screen.findByText("已归档项目，历史工时仍保留。");

  fireEvent.click(screen.getByRole("button", { name: "已归档" }));
  await screen.findByText("曼彻斯特机房改造");
  const archRow = screen.getByText("曼彻斯特机房改造").closest("li")!;
  fireEvent.click(within(archRow).getByRole("button", { name: "恢复" }));
  await screen.findByText("已恢复项目。");
});

test("v1.13 admin EditEntry: can change and clear projectId on an entry", async () => {
  const e1: TimeEntry = makeEntry({
    id: "e-edit",
    startedAt: "2026-12-16T09:00:00Z",
    endedAt: "2026-12-16T17:00:00Z",
    durationMinutes: 480,
    projectId: P_ALPHA,
    projectName: "伦敦 A303 站点巡检",
  });
  const backend = createMockBackend({
    meId: ADMIN.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [e1], projects: makeProjects() },
  });
  mountWith({ fetch: backend.fetch, hash: "#/members/" + AMY.id + "/entries/e-edit" });

  const sel = (await screen.findByLabelText("项目")) as HTMLSelectElement;
  assert.equal(sel.value, P_ALPHA);
  fireEvent.change(sel, { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("修改说明（必填）"), { target: { value: "清除历史项目" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByText("已保存。");
  assert.equal(backend.state.entries[0].projectId, null);
});

test("v1.13 share pages: admin sets projectIds filter and public /s/ renders project names with ZERO project IDs", async () => {
  const eAlpha: TimeEntry = makeEntry({
    id: "e-s1",
    startedAt: "2026-12-16T09:00:00Z",
    endedAt: "2026-12-16T17:00:00Z",
    durationMinutes: 480,
    projectId: P_ALPHA,
    projectName: "伦敦 A303 站点巡检",
  });
  const backend = createMockBackend({
    meId: ADMIN.id,
    now: () => NOW,
    state: { users: [ADMIN, AMY], entries: [eAlpha], projects: makeProjects() },
  });
  mountWith({ fetch: backend.fetch, hash: "#/share-pages" });

  await screen.findByRole("heading", { name: "展示页" });
  fireEvent.click(screen.getByRole("button", { name: "新建展示页" }));
  const dlg = await screen.findByRole("dialog", { name: "新建展示页" });
  fireEvent.change(within(dlg).getByLabelText("标题"), { target: { value: "12 月巡检工时" } });
  fireEvent.click(await within(dlg).findByRole("checkbox", { name: /成员 A/ }));
  fireEvent.change(within(dlg).getByLabelText("从"), { target: { value: "2026-12-16" } });
  fireEvent.change(within(dlg).getByLabelText("到"), { target: { value: "2026-12-16" } });
  const projGroup = within(dlg).getByRole("group", { name: "按项目筛选（可选）" });
  fireEvent.click(within(projGroup).getByRole("button", { name: "伦敦 A303 站点巡检" }));
  fireEvent.click(within(dlg).getByRole("button", { name: "生成链接" }));
  await screen.findByText("链接已生成");
  assert.deepEqual(backend.state.shares[0].projectIds, [P_ALPHA]);

  // Render public /s/<token> and verify project names shown + ZERO project IDs in DOM
  const token = backend.state.shares[0].token;
  cleanup();
  const res = await backend.fetch("/api/share/" + token);
  const json = (await res.json()) as ShareResponse;
  assert.deepEqual(json.page.projects, [{ name: "伦敦 A303 站点巡检" }]);
  assert.equal(JSON.stringify(json).includes(P_ALPHA), false);

  render(() => SharePage({ pathname: "/s/" + token, f: backend.fetch }));
  await screen.findByRole("heading", { name: "12 月巡检工时" });
  assert.equal(screen.getAllByText("伦敦 A303 站点巡检").length >= 2, true);
  assert.equal(document.body.innerHTML.includes(P_ALPHA), false);
  assert.equal(document.body.innerHTML.includes(P_BETA), false);
});
