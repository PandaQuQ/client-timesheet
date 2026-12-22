/**
 * Side-effect module for page tests: installs a jsdom window as globals. Import it FIRST in a test file.
 * Timers stay Node's, so node:test mock timers work.
 */
import { JSDOM } from "jsdom";
import { mount, type Child } from "signal-dom";
import { fireEvent, getQueriesForElement, prettyDOM, waitFor, within } from "@testing-library/dom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const w = dom.window as unknown as Record<string, unknown>;

const g = globalThis as unknown as Record<string, unknown>;
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "HTMLFormElement",
  "HTMLSelectElement",
  "HTMLAnchorElement",
  "HTMLTextAreaElement",
  "SVGElement",
  "Element",
  "Node",
  "DocumentFragment",
  "Text",
  "Comment",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "InputEvent",
  "FocusEvent",
  "CustomEvent",
  "MutationObserver",
  "DOMException",
  "getComputedStyle",
  "sessionStorage",
  "localStorage",
  "requestAnimationFrame",
  "cancelAnimationFrame",
]) {
  Object.defineProperty(g, key, { value: key === "window" ? dom.window : w[key], configurable: true, writable: true });
}
Object.defineProperty(dom.window, "setInterval", { value: globalThis.setInterval, configurable: true });
Object.defineProperty(dom.window, "clearInterval", { value: globalThis.clearInterval, configurable: true });
Object.defineProperty(dom.window, "setTimeout", { value: globalThis.setTimeout, configurable: true });
Object.defineProperty(dom.window, "clearTimeout", { value: globalThis.clearTimeout, configurable: true });

Object.defineProperty(dom.window.navigator, "language", { value: "zh-CN", configurable: true });
Object.defineProperty(dom.window.navigator, "languages", { value: ["zh-CN"], configurable: true });

export const jsdom = dom;

export const screen = {
  ...getQueriesForElement(dom.window.document.body),
  debug(element: Element = dom.window.document.body, maxLength?: number) {
    console.log(prettyDOM(element, maxLength));
  },
};

const mounted: Array<{ dispose: () => void; container: HTMLElement }> = [];

export function render(view: () => Child) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const dispose = mount(view, container);
  const entry = { dispose, container };
  mounted.push(entry);
  return {
    container,
    unmount() {
      dispose();
      container.remove();
      const idx = mounted.indexOf(entry);
      if (idx >= 0) mounted.splice(idx, 1);
    },
    ...getQueriesForElement(container),
  };
}

export function cleanup() {
  while (mounted.length > 0) {
    const m = mounted.pop()!;
    m.dispose();
    m.container.remove();
  }
  document.body.innerHTML = "";
  window.sessionStorage.clear();
}

export function act<T>(fn: () => T): T {
  return fn();
}

export { fireEvent, waitFor, within };
