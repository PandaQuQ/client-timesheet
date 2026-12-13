import "../test-dom";
import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, render, screen, waitFor, act } from "@testing-library/react";
import { Turnstile, TURNSTILE_UNAVAILABLE_TEXT } from "./Turnstile";

afterEach(() => {
  cleanup();
  mock.restoreAll();
  delete (window as { turnstile?: unknown }).turnstile;
  document.head.innerHTML = "";
});

test("the unavailable copy is exactly the UI-approved sentence", () => {
  assert.equal(TURNSTILE_UNAVAILABLE_TEXT, "人机验证暂时不可用，请稍后刷新再试。");
});

test("config request fails: quiet grey box with the exact copy, token null, not an alert, no toast", async () => {
  const tokens: (string | null)[] = [];
  render(<Turnstile onToken={(t) => tokens.push(t)} loadConfig={() => Promise.reject(new Error("down"))} />);
  const text = await screen.findByText("人机验证暂时不可用，请稍后刷新再试。");
  const box = text.parentElement!;
  assert.equal(box.className, "ts-slot");
  assert.equal(box.getAttribute("role"), "status");
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.equal(document.querySelector(".toast, .notice, .bad, .err"), null);
  assert.deepEqual(tokens, [null]);
});

test("config without a site key shows the same box", async () => {
  render(<Turnstile onToken={() => {}} loadConfig={async () => ({ turnstileSiteKey: "", appName: "x" })} />);
  await screen.findByText("人机验证暂时不可用，请稍后刷新再试。");
});

test("script cannot load: same box, token null", async () => {
  const tokens: (string | null)[] = [];
  render(<Turnstile onToken={(t) => tokens.push(t)} loadConfig={async () => ({ turnstileSiteKey: "k", appName: "x" })} />);
  await waitFor(() => assert.ok(document.head.querySelector("script")));
  const script = document.head.querySelector("script")!;
  await act(async () => {
    (script as unknown as { onerror(): void }).onerror();
  });
  await screen.findByText("人机验证暂时不可用，请稍后刷新再试。");
  assert.deepEqual(tokens, [null]);
});

test("ready: renders the widget, forwards tokens, and resetSignal asks Turnstile for a new one", async () => {
  const calls: string[] = [];
  const api = {
    render: (_el: HTMLElement, o: Record<string, unknown>) => {
      calls.push("render:" + String(o.sitekey));
      (o.callback as (t: string) => void)("tok-a");
      return "w1";
    },
    remove: (id: string) => calls.push("remove:" + id),
    reset: (id: string) => calls.push("reset:" + id),
  };
  (window as { turnstile?: unknown }).turnstile = api;
  const tokens: (string | null)[] = [];
  const view = render(<Turnstile onToken={(t) => tokens.push(t)} resetSignal={0} loadConfig={async () => ({ turnstileSiteKey: "site-key", appName: "x" })} />);
  await waitFor(() => assert.ok(document.head.querySelector("script")));
  await act(async () => {
    (document.head.querySelector("script") as unknown as { onload(): void }).onload();
  });
  await waitFor(() => assert.deepEqual(calls, ["render:site-key"]));
  assert.deepEqual(tokens, ["tok-a"]);
  assert.equal(screen.queryByText("人机验证暂时不可用，请稍后刷新再试。"), null);
  view.rerender(<Turnstile onToken={() => {}} resetSignal={1} loadConfig={async () => ({ turnstileSiteKey: "site-key", appName: "x" })} />);
  await waitFor(() => assert.deepEqual(calls, ["render:site-key", "reset:w1"]));
});
