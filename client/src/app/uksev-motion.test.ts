import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { For, h, signal } from "signal-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "../test-dom";
import { Chips } from "./admin/m3ui";
import { Loading, Notice, Sheet } from "./ui";

afterEach(() => {
  cleanup();
  document.body.className = "";
});

test("Sheet drag handle snaps back when dragged <= 96px and dismisses when dragged > 96px", () => {
  let closed = 0;
  render(() =>
    Sheet({
      label: "测试弹层",
      onClose: () => { closed += 1; },
      children: h("h2", null, "标题"),
    }),
  );
  assert.ok(document.body.classList.contains("sheet-open"));
  const grab = screen.getByTestId("sheet-grab");
  const dlg = screen.getByRole("dialog");

  // Drag 40px -> snap back, not closed
  fireEvent.pointerDown(grab, { clientY: 100, pointerId: 1 });
  fireEvent.pointerMove(grab, { clientY: 140, pointerId: 1 });
  assert.equal(dlg.style.transform, "translateY(40px)");
  fireEvent.pointerUp(grab, { clientY: 140, pointerId: 1 });
  assert.equal(closed, 0);
  assert.equal(dlg.style.transform, "");

  // Drag 120px (> 96px) -> dismiss
  fireEvent.pointerDown(grab, { clientY: 100, pointerId: 2 });
  fireEvent.pointerMove(grab, { clientY: 220, pointerId: 2 });
  assert.equal(dlg.style.transform, "translateY(120px)");
  fireEvent.pointerUp(grab, { clientY: 220, pointerId: 2 });
  assert.equal(closed, 1);
});

test("Chips renders underline .utabs with sliding .ind indicator and updates CSS vars on switch", async () => {
  function Demo() {
    const val = signal<"all" | "active">("all");
    return Chips<"all" | "active">({
      label: "状态筛选",
      value: val,
      onChange: (v) => val.set(v),
      options: [
        ["all", "全部"],
        ["active", "有效"],
      ] as const,
    });
  }
  const { container } = render(() => Demo());
  const group = container.querySelector<HTMLElement>(".utabs");
  assert.ok(group);
  assert.ok(group.querySelector(".ind"));
  await Promise.resolve();
  assert.notEqual(group.style.getPropertyValue("--ix"), "");
  assert.notEqual(group.style.getPropertyValue("--is"), "");

  fireEvent.click(screen.getByRole("button", { name: "有效" }));
  assert.equal(screen.getByRole("button", { name: "有效" }).getAttribute("aria-pressed"), "true");
  assert.ok(screen.getByRole("button", { name: "有效" }).classList.contains("on"));
});

test("Loading delays skeleton blocks for fast loads and renders quiet static blocks with delayMs=0", () => {
  const { container: delayed } = render(() => Loading({ variant: "clock", delayMs: 500 }));
  assert.equal(delayed.querySelector("[aria-busy='true']") !== null, true);
  assert.equal(delayed.querySelector(".sk-hero"), null);

  cleanup();
  const { container: immediate } = render(() => Loading({ variant: "clock", delayMs: 0 }));
  assert.ok(immediate.querySelector(".sk-hero"));
  assert.ok(immediate.querySelector(".sk-week"));
  assert.ok(immediate.querySelector(".sr-only"));
});

test("Notice renders inside .notice-curtain with correct ARIA role", () => {
  const { container } = render(() => [
    Notice({ tone: "info", children: h("b", null, "提示") }),
    Notice({ tone: "bad", children: h("b", null, "错误") }),
  ]);
  assert.equal(container.querySelectorAll(".notice-curtain").length, 2);
  assert.ok(screen.getByRole("status"));
  assert.ok(screen.getByRole("alert"));
});

// ---------- UKSEV mechanical editorial motion upgrade ----------
const stylesCss = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const appCss = readFileSync(new URL("../app.css", import.meta.url), "utf8");

function stubMotionMedia(reduced: boolean) {
  const original = window.matchMedia;
  (window as unknown as { matchMedia: unknown }).matchMedia = (q: string) => ({
    matches: q.includes("prefers-reduced-motion") ? reduced : false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
  return () => {
    (window as unknown as { matchMedia: unknown }).matchMedia = original;
    document.querySelectorAll(".sheet-ghost").forEach((g) => g.remove());
  };
}

test("motion: curve tokens --ease-snap, --ease-mech and --ease-exit are defined with the approved curves", () => {
  assert.match(stylesCss, /--ease-snap:\s*cubic-bezier\(0\.16,\s*1,\s*0\.3,\s*1\)/);
  assert.match(stylesCss, /--ease-mech:\s*cubic-bezier\(0\.2,\s*0\.9,\s*0\.3,\s*1\.08\)/);
  assert.match(stylesCss, /--ease-exit:\s*cubic-bezier\(0\.55,\s*0,\s*1,\s*0\.45\)/);
});

test("motion: page switch, staggered entrance and sliding tab indicator use the snap curve and the spec timings", () => {
  assert.match(appCss, /uksev-route-in 240ms var\(--ease-snap\)/);
  assert.match(appCss, /uksev-rise 220ms var\(--ease-snap\)/);
  assert.match(appCss, /\.list > li:nth-child\(n \+ 8\) \{ animation-delay: 196ms; \}/);
  assert.match(appCss, /\.utabs > \.ind \{ transition: transform 220ms var\(--ease-snap\); \}/);
  assert.match(appCss, /grid-template-rows 240ms var\(--ease-snap\)/);
});

test("motion: Sheet plays its exit on a non-interactive ghost after the parent unmounts it, then the ghost is removed", async () => {
  const restore = stubMotionMedia(false);
  try {
    const view = render(() =>
      Sheet({
        label: "测试弹层",
        onClose: () => {},
        children: h("h2", null, "标题"),
      }),
    );
    await waitFor(() => assert.ok(document.querySelector(".layer.open")));
    view.unmount();
    assert.equal(screen.queryByRole("dialog"), null);
    const ghost = document.querySelector<HTMLElement>(".sheet-ghost");
    assert.ok(ghost, "exit ghost is mounted");
    assert.ok(ghost.classList.contains("closing"));
    assert.equal(ghost.getAttribute("aria-hidden"), "true");
    assert.equal(ghost.querySelector("[role=dialog]"), null);
    await waitFor(() => assert.equal(document.querySelector(".sheet-ghost"), null), { timeout: 1000 });
  } finally {
    restore();
  }
});

test("motion: reduced motion skips the Sheet exit ghost", async () => {
  const restore = stubMotionMedia(true);
  try {
    const view = render(() =>
      Sheet({
        label: "测试弹层",
        onClose: () => {},
        children: h("h2", null, "标题"),
      }),
    );
    await waitFor(() => assert.ok(document.querySelector(".layer.open")));
    view.unmount();
    assert.equal(document.querySelector(".sheet-ghost"), null);
  } finally {
    restore();
  }
});

test("motion: sheet enter/exit timings differ for the mobile drawer and the desktop dialog", () => {
  assert.match(appCss, /transition: transform 300ms var\(--ease-snap\);/);
  assert.match(appCss, /\.layer\.closing \.dialog \{ opacity: 1; transform: translateY\(100%\); transition: transform 200ms var\(--ease-exit\); \}/);
  assert.match(appCss, /transform 240ms var\(--ease-snap\)/);
  assert.match(appCss, /\.layer\.closing \.scrim \{ opacity: 0; transition: opacity 160ms var\(--ease-exit\); \}/);
});

test("motion: a field turning aria-invalid gets the mechanical shake class", async () => {
  const { useGlobalMotion } = await import("./motion");
  function Host() {
    useGlobalMotion();
    const bad = signal(false);
    return h(
      "div",
      { class: () => (bad() ? "fld err" : "fld") },
      h("input", { "aria-label": "结束日期", "aria-invalid": () => (bad() ? "true" : undefined) }),
      h("button", { type: "button", onClick: () => bad.set(true) }, "查询"),
    );
  }
  const { container } = render(() => Host());
  const fld = container.querySelector(".fld")!;
  assert.ok(!fld.classList.contains("is-shake"));
  fireEvent.click(screen.getByRole("button", { name: "查询" }));
  await waitFor(() => assert.ok(container.querySelector(".fld")!.classList.contains("is-shake")));
  assert.match(appCss, /@keyframes uksev-shake \{\s*0%, 100% \{ transform: translateX\(0\); \}\s*25% \{ transform: translateX\(-6px\); \}\s*50% \{ transform: translateX\(5px\); \}\s*75% \{ transform: translateX\(-3px\); \}/);
});

test("motion: a row inserted into a list already on screen flashes the amber highlight, initial rows do not", async () => {
  const { useGlobalMotion } = await import("./motion");
  function Host() {
    useGlobalMotion();
    const rows = signal(["a"]);
    return [
      h(
        "ul",
        { class: "list" },
        For({
          each: rows,
          key: (r) => r,
          children: (rSig) => h("li", null, rSig()),
        }),
      ),
      h("button", { type: "button", onClick: () => rows.set(["b", ...rows()]) }, "添加"),
    ];
  }
  const { container } = render(() => Host());
  assert.equal(container.querySelectorAll("li.is-new").length, 0);
  fireEvent.click(screen.getByRole("button", { name: "添加" }));
  await waitFor(() => assert.equal(container.querySelector("li.is-new")?.textContent, "b"));
  assert.match(appCss, /uksev-new-row 600ms var\(--ease-snap\)/);
});

test("motion: clock hero exposes sweep, ripple and stamp hooks with the spec timings", () => {
  const clock = readFileSync(new URL("./ClockPage.ts", import.meta.url), "utf8");
  assert.match(clock, /class:\s*"punch-sweep"/);
  assert.match(clock, /\(\) => heroEl, punchKey, "is-punch"/);
  assert.match(clock, /\(\) => stampEl, punchKey, "is-stamp"/);
  assert.match(clock, /clock-stamp/);
  assert.match(appCss, /\.clock-hero\.is-punch \.punch-sweep \{ animation: uksev-sweep 420ms/);
  assert.match(appCss, /\.clock-hero\.is-punch \{ animation: uksev-hero-settle 260ms var\(--ease-snap\)/);
  assert.match(appCss, /uksev-ripple 2\.2s/);
  assert.match(appCss, /\.clock-stamp\.is-stamp \{ animation: uksev-stamp 200ms var\(--ease-mech\)/);
  assert.match(appCss, /\.clock-actions \.btn:active \{ transform: scale\(0\.975\); transition-duration: 90ms;/);
  assert.match(appCss, /transform 180ms var\(--ease-mech\);/);
});

test("motion: prefers-reduced-motion removes displacement, ripple and sweep and collapses durations", () => {
  const blocks = appCss.split("@media (prefers-reduced-motion: reduce)");
  assert.ok(blocks.length >= 3);
  const upgrade = blocks[blocks.length - 2] + blocks[blocks.length - 1];
  assert.match(upgrade, /animation-duration: 0\.01ms !important/);
  assert.match(upgrade, /transition-duration: 0\.01ms !important/);
  assert.match(upgrade, /animation: none !important/);
  assert.match(upgrade, /\.punch-sweep, \.live i::after, \.list > li\.is-new::before \{ display: none !important; \}/);
});
