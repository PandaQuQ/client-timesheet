import test from "node:test";
import assert from "node:assert/strict";
import { cleanup, render } from "../test-dom";
import { setActiveLocale } from "../locale";
import {
  SHELL_COPY,
  ServerSwitchBar,
  getMobileShell,
  normalizeServerOrigin,
} from "./ServerSwitchBar";

test("normalizeServerOrigin normalizes valid domains and rejects invalid inputs", () => {
  assert.equal(normalizeServerOrigin("timesheet.example.com"), "https://timesheet.example.com");
  assert.equal(normalizeServerOrigin("  timesheet.example.com/  "), "https://timesheet.example.com");
  assert.equal(normalizeServerOrigin("https://timesheet.example.com:8443/login"), "https://timesheet.example.com:8443");
  assert.equal(normalizeServerOrigin("https://TIMESHEET.Example.COM///"), "https://timesheet.example.com");

  assert.equal(normalizeServerOrigin(""), null);
  assert.equal(normalizeServerOrigin("   "), null);
  assert.equal(normalizeServerOrigin("http://timesheet.example.com"), null);
  assert.equal(normalizeServerOrigin("javascript:alert(1)"), null);
  assert.equal(normalizeServerOrigin("localhost"), null);
  assert.equal(normalizeServerOrigin("user:pass@timesheet.example.com"), null);
  assert.equal(normalizeServerOrigin("bad host.example.com"), null);
});

test("ServerSwitchBar is hidden in normal Web/PWA and works inside mobile shell", () => {
  try {
    assert.equal(getMobileShell(), null);
    let view = render(() => ServerSwitchBar({ variant: "login" }));
    assert.equal(view.container.textContent, "");
    cleanup();

    let opened = 0;
    window.TimesheetShell = {
      getServerOrigin: () => "https://timesheet.example.com/",
      openServerSetup: () => {
        opened += 1;
      },
    };
    setActiveLocale("zh-CN");
    view = render(() => ServerSwitchBar({ variant: "login" }));
    const originEl = view.container.querySelector(".shell-origin");
    assert.ok(originEl);
    assert.equal(originEl.getAttribute("dir"), "ltr");
    assert.equal(originEl.textContent, "https://timesheet.example.com");

    const btn = view.container.querySelector("button");
    assert.ok(btn);
    assert.equal(btn.textContent, "切换服务器");
    btn.click();
    assert.equal(opened, 1);

    setActiveLocale("en-GB");
    assert.equal(SHELL_COPY.switchServer, "Switch server");
    setActiveLocale("zh-HK");
    assert.equal(SHELL_COPY.switchServer, "切換伺服器");
    setActiveLocale("hi");
    assert.equal(SHELL_COPY.switchServer, "सर्वर बदलें");
    setActiveLocale("ur");
    assert.equal(SHELL_COPY.switchServer, "سرور تبدیل کریں");
  } finally {
    delete window.TimesheetShell;
    cleanup();
  }
});
