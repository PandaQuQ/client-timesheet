import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { entry, U_ADMIN, U_B } from "../mock/scenarios";
import { renderApp } from "./test-support";

afterEach(cleanup);

async function holdFor(el: Element, ms: number) {
  fireEvent.pointerDown(el, { button: 0, pointerId: 1 });
  await new Promise((r) => setTimeout(r, ms));
  fireEvent.pointerUp(el, { button: 0, pointerId: 1 });
}

test("admin EditEntry deletes member entry via HoldButton and returns to member list", async () => {
  const TARGET = "01JENTRYDEL000000000000001";
  const t = renderApp("25a", {
    hash: "#/members/" + U_B + "/entries/" + TARGET,
    setup: (b) => {
      b.state.entries.push(entry(TARGET, U_B, "2026-12-10T09:00:00Z", "2026-12-10T12:00:00Z"));
    },
  });
  await screen.findByText("删除这条工时记录");
  const holdBtn = screen.getByRole("button", { name: "长按删除记录" });
  await holdFor(holdBtn, 1300);

  await waitFor(() => {
    const e = t.backend.state.entries.find((x) => x.id === TARGET);
    assert.equal(e?.status, "void");
  });
  await waitFor(() => assert.equal(t.hash(), "#/members/" + U_B));
});

test("admin RecordDetailPage deletes own entry via HoldButton and returns to #/records", async () => {
  const OWN = "01JENTRYDEL000000000000002";
  const t = renderApp("25a", {
    hash: "#/records/" + OWN,
    setup: (b) => {
      b.state.entries.push(entry(OWN, U_ADMIN, "2026-12-09T09:00:00Z", "2026-12-09T11:30:00Z"));
    },
  });
  await screen.findByText("删除这条工时记录");
  const holdBtn = screen.getByRole("button", { name: "长按删除记录" });
  await holdFor(holdBtn, 1300);

  await waitFor(() => {
    const e = t.backend.state.entries.find((x) => x.id === OWN);
    assert.equal(e?.status, "void");
  });
  await waitFor(() => assert.equal(t.hash(), "#/records"));
});

test("archived project entry hides HoldButton delete danger zone (read-only protection)", async () => {
  const ARCH_PROJ = "01JPROJARCH000000000000001";
  const ARCH_ENTRY = "01JENTRYARCH00000000000001";
  renderApp("25a", {
    hash: "#/members/" + U_B + "/entries/" + ARCH_ENTRY,
    setup: (b) => {
      b.state.projects.push({
        id: ARCH_PROJ,
        name: "已归档项目",
        description: null,
        status: "archived",
        memberIds: [U_B],
        createdBy: U_ADMIN,
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      });
      b.state.entries.push({
        ...entry(ARCH_ENTRY, U_B, "2026-12-08T09:00:00Z", "2026-12-08T11:00:00Z"),
        projectId: ARCH_PROJ,
        project: "已归档项目",
      });
    },
  });
  await screen.findByRole("heading", { name: "改工时" });
  assert.equal(screen.queryByRole("button", { name: "长按删除记录" }), null);
});
