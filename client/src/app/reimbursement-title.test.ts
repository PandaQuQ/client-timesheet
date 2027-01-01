import "../test-dom";
import { APP_COPY } from "./copy";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import { U_B } from "../mock/scenarios";
import type { ReimbursementV210 } from "./reimbursementV210";
import { setActiveLocale } from "../locale";

afterEach(() => {
  cleanup();
  setActiveLocale("zh-CN");
});

const ID = "01JFUELEMPLOYEE00000000001";

function claim(overrides: Partial<ReimbursementV210> = {}): ReimbursementV210 {
  return {
    id: ID,
    userId: U_B,
    amountMinor: 4250,
    currency: "GBP",
    expenseDate: "2026-12-11",
    description: "现场测试",
    category: "transport",
    transportMode: "fuel",
    transportFrom: null,
    transportTo: null,
    receiptFileId: null,
    receipt: null,
    receipts: [],
    status: "submitted",
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    version: 1,
    latestChangeRequest: null,
    createdAt: "2026-12-11T10:00:00Z",
    ...overrides,
  };
}

for (const [locale, reason] of [
  ["zh-CN", "伦敦尤斯顿 NCP 停车场拜访客户停车费用"],
  ["en-GB", "Parking at London Euston NCP car park during a client visit"],
] as const) {
  test("reimbursement detail: reason and amount are separate title elements in " + locale, async () => {
    const row = claim({
      description: reason,
      category: "transport",
      transportMode: "parking",
      transportFrom: "NCP Euston",
      transportTo: null,
      amountMinor: 1250,
    });
    renderApp("16a", {
      hash: "#/reimbursements/" + ID,
      setup: (b) => {
        b.state.reimbursements.unshift(row);
        b.setPreferences(U_B, { sessionTimeoutHours: null, locale });
      },
    });
    const heading = await screen.findByRole("heading", { level: 1 });
    await waitFor(() => {
      if (locale === "en-GB") assert.equal(document.documentElement.lang, "en-GB");
      assert.ok(document.querySelector('[data-trip-row="1"]'));
    });
    const children = Array.from(heading.children);
    assert.equal(children.length, 2);
    assert.equal(heading.childNodes.length, 2);
    assert.equal(children[0].className, "reimb-detail-reason");
    assert.equal(children[0].textContent, reason);
    assert.ok(children[1].classList.contains("reimb-detail-amount"));
    assert.equal(children[1].textContent, "£12.50");
    assert.equal(children[1].getAttribute("dir"), "ltr");
    assert.equal(heading.textContent, reason + "£12.50");
    if (locale === "zh-CN") {
      const parts = children[0].innerHTML.split("<wbr>");
      assert.ok(parts.some((part) => part.includes("停车场")));
      assert.ok(parts.some((part) => part.includes("尤斯顿")));
      assert.ok(parts.some((part) => part.endsWith("费用")));
    } else {
      assert.equal(children[0].childElementCount, 0);
    }
    for (const separator of ["，", ", ", "، "]) {
      assert.equal(heading.textContent?.includes(reason + separator), false);
    }

    const style = document.createElement("style");
    style.textContent = readFileSync(new URL("../app.css", import.meta.url), "utf8");
    document.head.appendChild(style);
    try {
      assert.equal(getComputedStyle(children[0]).display, "block");
      assert.equal(getComputedStyle(children[1]).display, "block");
      assert.equal(getComputedStyle(children[0]).wordBreak, "keep-all");
      assert.equal(getComputedStyle(children[0]).overflowWrap, "anywhere");
    } finally {
      style.remove();
    }
  });
}

for (const [locale, action] of [
  ["zh-CN", "申请修改"],
  ["zh-HK", "申請修改"],
  ["en-GB", "Request change"],
  ["hi", "बदलाव का अनुरोध"],
  ["ur", "تبدیلی کی درخواست"],
] as const) {
  test("reimbursement correction sheet: eyebrow, clamped title and amount are separate in " + locale, async () => {
    const reason = locale === "en-GB"
      ? "Parking at London Euston NCP car park during a client visit, including the return journey and another parking session"
      : "伦敦尤斯顿 NCP 停车场拜访客户停车费用以及伦敦希思罗机场到市区的往返出租车费用";
    const row = claim({
      description: reason,
      category: "transport",
      transportMode: "parking",
      transportFrom: "NCP Euston",
      transportTo: null,
      amountMinor: 1250,
    });
    renderApp("16a", {
      hash: "#/reimbursements/" + ID,
      setup: (b) => {
        b.state.reimbursements.unshift(row);
        b.setPreferences(U_B, { sessionTimeoutHours: null, locale });
      },
    });
    const button = await screen.findByRole("button", { name: action });
    const detailHeading = document.querySelector("main h1.reimb-detail-title");
    assert.ok(detailHeading);
    assert.equal(detailHeading.querySelector(".reimb-detail-reason")?.textContent, reason);
    assert.equal(document.querySelector(".reimb-change-reason-clamp"), null);
    assert.equal(document.querySelector(".reimb-change-eyebrow"), null);

    fireEvent.click(button);
    const heading = await waitFor(() => {
      const el = document.querySelector(".sheet-head h2.reimb-detail-title");
      assert.ok(el);
      return el;
    });
    const eyebrow = document.querySelector(".sheet-head .reimb-change-eyebrow");
    assert.ok(eyebrow);
    assert.equal(eyebrow.textContent, APP_COPY.requestChange);
    assert.equal(eyebrow.textContent, action);
    assert.equal(eyebrow.nextElementSibling, heading);
    assert.equal(heading.contains(eyebrow), false);

    const children = Array.from(heading.children);
    assert.equal(children.length, 2);
    assert.equal(Array.from(heading.childNodes).filter((node) => node.nodeType !== Node.COMMENT_NODE).length, 2);
    assert.equal(children[0].className, "reimb-detail-reason reimb-change-reason-clamp");
    assert.equal(children[0].textContent, reason);
    assert.ok(children[1].classList.contains("reimb-detail-amount"));
    assert.equal(children[1].classList.contains("reimb-change-reason-clamp"), false);
    assert.equal(children[1].textContent, "£12.50");
    assert.equal(children[1].getAttribute("dir"), "ltr");
    assert.equal(heading.textContent, reason + "£12.50");
    assert.equal(document.querySelectorAll(".reimb-change-reason-clamp").length, 1);
    assert.ok(Array.from(document.querySelectorAll("textarea")).some((el) => el.value === reason));

    if (locale === "zh-CN") {
      const parts = children[0].innerHTML.split("<wbr>");
      assert.ok(parts.some((part) => part.includes("停车场")));
    } else if (locale === "en-GB") {
      assert.equal(children[0].childElementCount, 0);
    }

    const style = document.createElement("style");
    style.textContent = readFileSync(new URL("../app.css", import.meta.url), "utf8");
    document.head.appendChild(style);
    try {
      const clamped = getComputedStyle(children[0]);
      assert.equal(clamped.display, "-webkit-box");
      assert.equal(clamped.getPropertyValue("-webkit-line-clamp").trim(), "2");
      assert.equal(clamped.overflow, "hidden");
      assert.equal(clamped.wordBreak, "keep-all");
      assert.equal(clamped.overflowWrap, "anywhere");
      assert.equal(getComputedStyle(eyebrow).display, "block");
      const eyebrowRule = Array.from(style.sheet?.cssRules ?? []).find(
        (rule): rule is CSSStyleRule => "selectorText" in rule && (rule as CSSStyleRule).selectorText === ".reimb-change-eyebrow",
      );
      assert.equal(eyebrowRule?.style.color, "var(--muted)");
      assert.equal(getComputedStyle(children[1]).display, "block");

      const detailReason = detailHeading.querySelector(".reimb-detail-reason");
      assert.ok(detailReason);
      assert.equal(detailReason.className, "reimb-detail-reason");
      assert.equal(getComputedStyle(detailReason).display, "block");
      assert.ok(["", "none"].includes(getComputedStyle(detailReason).getPropertyValue("-webkit-line-clamp").trim()));
    } finally {
      style.remove();
    }
  });
}
