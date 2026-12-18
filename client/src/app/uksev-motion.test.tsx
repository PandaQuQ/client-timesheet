import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Chips } from "./admin/m3ui";
import { Loading, Notice, Sheet } from "./ui";

afterEach(() => {
  cleanup();
  document.body.className = "";
});

test("Sheet drag handle snaps back when dragged <= 96px and dismisses when dragged > 96px", () => {
  let closed = 0;
  render(
    <Sheet label="测试弹层" onClose={() => { closed += 1; }}>
      <h2>标题</h2>
    </Sheet>,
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

test("Chips renders underline .utabs with sliding .ind indicator and updates CSS vars on switch", () => {
  function Demo() {
    const [val, setVal] = useState<"all" | "active">("all");
    return (
      <Chips<"all" | "active">
        label="状态筛选"
        value={val}
        onChange={setVal}
        options={[
          ["all", "全部"],
          ["active", "有效"],
        ] as const}
      />
    );
  }
  const { container } = render(<Demo />);
  const group = container.querySelector<HTMLElement>(".utabs");
  assert.ok(group);
  assert.ok(group.querySelector(".ind"));
  assert.notEqual(group.style.getPropertyValue("--ix"), "");
  assert.notEqual(group.style.getPropertyValue("--is"), "");

  fireEvent.click(screen.getByRole("button", { name: "有效" }));
  assert.equal(screen.getByRole("button", { name: "有效" }).getAttribute("aria-pressed"), "true");
  assert.ok(screen.getByRole("button", { name: "有效" }).classList.contains("on"));
});

test("Loading delays skeleton blocks for fast loads and renders quiet static blocks with delayMs=0", () => {
  const { container: delayed } = render(<Loading variant="clock" delayMs={500} />);
  assert.equal(delayed.querySelector("[aria-busy='true']") !== null, true);
  assert.equal(delayed.querySelector(".sk-hero"), null);

  cleanup();
  const { container: immediate } = render(<Loading variant="clock" delayMs={0} />);
  assert.ok(immediate.querySelector(".sk-hero"));
  assert.ok(immediate.querySelector(".sk-week"));
  assert.ok(immediate.querySelector(".sr-only"));
});

test("Notice renders inside .notice-curtain with correct ARIA role", () => {
  const { container } = render(
    <>
      <Notice tone="info">
        <b>提示</b>
      </Notice>
      <Notice tone="bad">
        <b>错误</b>
      </Notice>
    </>,
  );
  assert.equal(container.querySelectorAll(".notice-curtain").length, 2);
  assert.ok(screen.getByRole("status"));
  assert.ok(screen.getByRole("alert"));
});
