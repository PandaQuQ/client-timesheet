/**
 * Side-effect module for page tests: installs a jsdom window as globals. Import it FIRST in a test file, before
 * @testing-library/react (which needs a document at import time). Timers stay Node's, so node:test mock timers work.
 */
import { JSDOM } from "jsdom";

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
  "Element",
  "Node",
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
]) {
  Object.defineProperty(g, key, { value: key === "window" ? dom.window : w[key], configurable: true, writable: true });
}
g.IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(dom.window, "setInterval", { value: globalThis.setInterval, configurable: true });
Object.defineProperty(dom.window, "clearInterval", { value: globalThis.clearInterval, configurable: true });

Object.defineProperty(dom.window.navigator, "language", { value: "zh-CN", configurable: true });
Object.defineProperty(dom.window.navigator, "languages", { value: ["zh-CN"], configurable: true });

export const jsdom = dom;
