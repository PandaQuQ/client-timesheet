import test from "node:test";
import assert from "node:assert/strict";
import { h, signal } from "signal-dom";
import { cleanup, render } from "../test-dom";
import { useSlidingIndicator } from "./useSlidingIndicator";

test("useSlidingIndicator tracks the newly active tab after child .on class effects flush", async () => {
  try {
    const active = signal("totals");
    let navEl: HTMLElement | null = null;

    function Tabs() {
      useSlidingIndicator(() => navEl, () => active());
      return h(
        "nav",
        { ref: (el) => { navEl = el as HTMLElement; }, class: "ptabs utabs" },
        ["totals", "panda", "jesse"].map((k) =>
          h("a", { href: "#" + k, class: () => (active() === k ? "on" : "") }, k),
        ),
        h("span", { class: "ind" }),
      );
    }

    render(() => Tabs());
    assert.ok(navEl);
    const links = [...navEl!.querySelectorAll("a")] as HTMLElement[];
    const offsets = [0, 80, 170];
    const widths = [60, 70, 65];
    links.forEach((a, i) => {
      Object.defineProperty(a, "offsetLeft", { value: offsets[i], configurable: true });
      Object.defineProperty(a, "offsetWidth", { value: widths[i], configurable: true });
    });

    await Promise.resolve();
    assert.equal(navEl!.style.getPropertyValue("--ix"), "0px");

    active.set("panda");
    await Promise.resolve();
    assert.equal(navEl!.style.getPropertyValue("--ix"), "80px");

    active.set("jesse");
    await Promise.resolve();
    assert.equal(navEl!.style.getPropertyValue("--ix"), "170px");

    active.set("totals");
    await Promise.resolve();
    assert.equal(navEl!.style.getPropertyValue("--ix"), "0px");
  } finally {
    cleanup();
  }
});
