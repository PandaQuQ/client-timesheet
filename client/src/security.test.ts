import "./test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { h } from "signal-dom";
import { cleanup, screen, waitFor } from "./test-dom";
import { parseAppDownloadUrl, safeLinkHref } from "./api/config";
import { PWA_CONFIG, resetPwaForTests, setAppDownloadUrl } from "./app/pwaInstall";
import { renderApp } from "./app/test-support";

afterEach(cleanup);

const XSS = '<img src=x onerror=alert(1)>';
const XSS2 = '"><svg onload=alert(2)>';

function assertNoInjectedNodes(where: string) {
  assert.equal(document.querySelectorAll("img[onerror], svg[onload], script").length, 0, where + ": injected element");
  assert.ok(!document.body.innerHTML.includes("<img src=\"x\""), where + ": payload parsed as HTML");
}

test("security: XSS payloads in displayName, project name and note render as literal text", async () => {
  const t = renderApp("10b", {
    setup: (b) => {
      for (const u of b.state.users) u.displayName = XSS;
      for (const p of b.state.projects ?? []) p.name = XSS2 + p.id.slice(-2);
      for (const e of b.state.entries) {
        e.note = XSS;
        if (e.projectName) e.projectName = XSS2;
      }
    },
  });
  await screen.findByRole("button", { name: "下班打卡" });
  await waitFor(() => assert.ok(document.body.textContent!.includes(XSS), "displayName shown as text"));
  assertNoInjectedNodes("clock");
  t.go("#/records");
  await waitFor(() => assert.ok(document.body.textContent!.includes(XSS), "note shown as text on records"));
  assertNoInjectedNodes("records");
});

test("security: appDownloadUrl accepts only https (or same-origin paths) and rejects javascript:/http:/data:", () => {
  for (const bad of [
    "javascript:alert(1)",
    " javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "http://downloads.example.test/app.apk",
    "data:text/html,<script>alert(1)<\/script>",
    "vbscript:msgbox(1)",
    "//evil.example.test/app.apk",
    "https://user:pw@downloads.example.test/app.apk",
  ]) {
    assert.equal(parseAppDownloadUrl(bad), null, "parse " + JSON.stringify(bad));
    resetPwaForTests();
    setAppDownloadUrl(bad);
    assert.equal(PWA_CONFIG.appDownloadUrl, null, "set " + JSON.stringify(bad));
  }
  resetPwaForTests();
  setAppDownloadUrl("https://downloads.example.test/app.apk");
  assert.equal(PWA_CONFIG.appDownloadUrl, "https://downloads.example.test/app.apk");
  setAppDownloadUrl("/download/uksev.apk");
  assert.equal(PWA_CONFIG.appDownloadUrl, "/download/uksev.apk");
  setAppDownloadUrl(null);
});

test("security: share link href guard drops script URLs and keeps http(s) and same-origin paths", () => {
  assert.equal(safeLinkHref("https://log.example.test/s/abc"), "https://log.example.test/s/abc");
  assert.equal(safeLinkHref("/s/abc"), "/s/abc");
  for (const bad of ["javascript:alert(1)", "\njavascript:alert(1)", "data:text/html,x", "vbscript:x", "//evil.test/s", null, 42]) {
    assert.equal(safeLinkHref(bad), null, String(bad));
  }
});

test("security: signal-dom renders hostile strings as text and never as markup", () => {
  const el = h("div", null, XSS, h("span", { title: XSS }, XSS2));
  document.body.appendChild(el as Node);
  assert.equal((el as HTMLElement).querySelectorAll("img, svg").length, 0);
  assert.equal((el as HTMLElement).textContent, XSS + XSS2);
  assert.equal((el as HTMLElement).querySelector("span")!.getAttribute("title"), XSS);
});
