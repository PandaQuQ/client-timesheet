import test from "node:test";
import assert from "node:assert/strict";
import { h, signal } from "signal-dom";
import { cleanup, render } from "../test-dom";
import { useSlidingIndicator } from "./useSlidingIndicator";

test("useSlidingIndicator tracks the newly active tab after child .on class effects flush", async () => {
  try {
    const active = signal("totals");
    const box: { nav: HTMLElement | null } = { nav: null };

    function Tabs() {
      useSlidingIndicator(() => box.nav, () => active());
      return h(
        "nav",
        { ref: (el) => { box.nav = el as HTMLElement; }, class: "ptabs utabs" },
        ["totals", "panda", "jesse"].map((k) =>
          h("a", { href: "#" + k, class: () => (active() === k ? "on" : "") }, k),
        ),
        h("span", { class: "ind" }),
      );
    }

    render(() => Tabs());
    const nav = box.nav;
    assert.ok(nav);
    const links = [...nav.querySelectorAll("a")] as HTMLElement[];
    const offsets = [0, 80, 170];
    const widths = [60, 70, 65];
    links.forEach((a, i) => {
      Object.defineProperty(a, "offsetLeft", { value: offsets[i], configurable: true });
      Object.defineProperty(a, "offsetWidth", { value: widths[i], configurable: true });
    });

    await Promise.resolve();
    assert.equal(nav.style.getPropertyValue("--ix"), "0px");

    active.set("panda");
    await Promise.resolve();
    assert.equal(nav.style.getPropertyValue("--ix"), "80px");

    active.set("jesse");
    await Promise.resolve();
    assert.equal(nav.style.getPropertyValue("--ix"), "170px");

    active.set("totals");
    await Promise.resolve();
    assert.equal(nav.style.getPropertyValue("--ix"), "0px");
  } finally {
    cleanup();
  }
});
