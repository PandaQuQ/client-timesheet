import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, screen } from "../test-dom";
import { setActiveLocale } from "../locale";
import { GUIDE_COPY } from "./guideCopy";
import { renderApp } from "./test-support";

afterEach(() => {
  setActiveLocale("zh-CN");
  cleanup();
});

test("member sees only member guide entry in account and only member guide on #/guide", async () => {
  renderApp("14a", { hash: "#/account" });
  const entryLink = await screen.findByRole("link", { name: /使用指南/ });
  assert.equal(entryLink.getAttribute("href"), "#/guide");
  assert.equal(screen.queryByText(/管理员指南/), null);

  cleanup();
  renderApp("14a", { hash: "#/guide" });
  await screen.findByRole("heading", { name: "成员使用指南" });
  assert.equal(screen.queryByText("管理员操作指南"), null);
  assert.equal(screen.queryByText(/邀请码/), null);
  const details = document.querySelectorAll("details.guide-acc");
  assert.equal(details.length, 5);
  assert.equal((details[0] as HTMLDetailsElement).open, true);
  assert.equal((details[1] as HTMLDetailsElement).open, false);
});

test("admin sees only admin guide entry in settings/account and only admin guide on #/guide", async () => {
  renderApp("25a", { hash: "#/settings" });
  const entryLink = await screen.findByRole("link", { name: /管理员指南/ });
  assert.equal(entryLink.getAttribute("href"), "#/guide");
  assert.equal(screen.queryByText("使用指南"), null);

  cleanup();
  renderApp("25a", { hash: "#/guide" });
  await screen.findByRole("heading", { name: "管理员操作指南" });
  assert.equal(screen.queryByText("成员使用指南"), null);
  const details = document.querySelectorAll("details.guide-acc");
  assert.equal(details.length, 5);
  assert.equal((details[0] as HTMLDetailsElement).open, true);
});

test("all 5 locales (incl. ur RTL) provide complete non-empty member and admin guides", async () => {
  for (const loc of ["zh-CN", "zh-HK", "en-GB", "hi", "ur"] as const) {
    const pack = GUIDE_COPY[loc];
    for (const role of ["member", "admin"] as const) {
      const g = pack[role];
      assert.ok(g.entryTitle.trim().length > 0);
      assert.ok(g.pageTitle.trim().length > 0);
      assert.ok(g.intro.trim().length > 0);
      assert.equal(g.sections.length, 5);
      for (const s of g.sections) {
        assert.ok(s.title.trim().length > 0);
        assert.ok(s.steps.length >= 1);
      }
    }
  }
  renderApp("14a", { hash: "#/guide" });
  await screen.findByRole("heading", { name: "成员使用指南" });
  setActiveLocale("ur");
  await screen.findByRole("heading", { name: GUIDE_COPY.ur.member.pageTitle });
  assert.equal(document.documentElement.getAttribute("dir"), "rtl");
});
