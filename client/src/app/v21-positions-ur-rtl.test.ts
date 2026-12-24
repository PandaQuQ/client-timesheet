/**
 * v2.1 tests: custom positions CRUD & assignment, EV charging & fuel reimbursement
 * permission + mandatory image-only receipt validation, and full Urdu (ur) RTL switching.
 */
import "../test-dom";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import { U_C, backendFor, scenario } from "../mock/scenarios";
import {
  applyDocumentLang,
  browserLocale,
  localeDir,
  LOCAL_LOCALE_KEY,
  mapLanguageTag,
  RESOLVED_LOCALES,
  setActiveLocale,
  USER_LOCALES,
} from "../locale";
import { fmtMinutes } from "./time";
import {
  availableReimbursementCategories,
  BUILT_IN_POSITIONS,
  isAllowedImageReceiptMime,
  isVehicleEnergyCategory,
  positionLabel,
  userAllowsChargingFuel,
  type SessionUserWithPosition,
} from "./positions";
import { pageErrorText } from "./errors";
import { ApiError } from "../api/errors";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  setActiveLocale("zh-CN");
});

async function apiJson(b: { fetch: typeof fetch }, method: string, path: string, body?: unknown) {
  const res = await b.fetch(path, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

test("v2.1 locale: ur is supported, resolves to RTL, and formats Urdu duration units", () => {
  assert.ok(USER_LOCALES.includes("ur"));
  assert.ok(RESOLVED_LOCALES.includes("ur"));
  assert.equal(mapLanguageTag("ur"), "ur");
  assert.equal(mapLanguageTag("ur-PK"), "ur");
  assert.equal(mapLanguageTag("ur-IN"), "ur");
  assert.equal(browserLocale(["ur-PK"]), "ur");
  assert.equal(localeDir("ur"), "rtl");
  assert.equal(localeDir("zh-CN"), "ltr");
  assert.equal(localeDir("en-GB"), "ltr");

  applyDocumentLang("ur");
  assert.equal(document.documentElement.lang, "ur");
  assert.equal(document.documentElement.dir, "rtl");

  applyDocumentLang("en-GB");
  assert.equal(document.documentElement.lang, "en-GB");
  assert.equal(document.documentElement.dir, "ltr");

  setActiveLocale("ur");
  assert.equal(fmtMinutes(150, "ur"), "2 گھنٹے 30 منٹ");
  assert.equal(fmtMinutes(60, "ur"), "1 گھنٹے");
  assert.equal(fmtMinutes(25, "ur"), "25 منٹ");
  assert.equal(fmtMinutes(0, "ur"), "0 گھنٹے");
});

test("v2.1 position helpers: 5-language fallback and charging/fuel gating", () => {
  const driver = BUILT_IN_POSITIONS.find((p) => p.id === "pos_driver_safety")!;
  const engineer = BUILT_IN_POSITIONS.find((p) => p.id === "pos_test_engineer")!;

  assert.equal(positionLabel(driver, "zh-CN"), "司机 / 安全员");
  assert.equal(positionLabel(driver, "en-GB"), "Driver / Safety Operator");
  assert.equal(positionLabel(driver, "ur"), "ڈرائیور / سیفٹی آپریٹر");
  assert.equal(positionLabel({ name: "Custom Role", nameI18n: { "en-GB": "Custom Role EN" } }, "ur"), "Custom Role");

  assert.equal(isVehicleEnergyCategory("charging"), true);
  assert.equal(isVehicleEnergyCategory("fuel"), true);
  assert.equal(isVehicleEnergyCategory("transport"), false);

  assert.equal(isAllowedImageReceiptMime("image/jpeg"), true);
  assert.equal(isAllowedImageReceiptMime("image/png"), true);
  assert.equal(isAllowedImageReceiptMime("image/webp"), true);
  assert.equal(isAllowedImageReceiptMime("application/pdf"), false);
  assert.equal(isAllowedImageReceiptMime(null), false);

  const driverUser = { position: driver } as SessionUserWithPosition;
  const engUser = { position: engineer } as SessionUserWithPosition;
  const noPosUser = { position: null } as SessionUserWithPosition;

  assert.equal(userAllowsChargingFuel(driverUser), true);
  assert.equal(userAllowsChargingFuel(engUser), false);
  assert.equal(userAllowsChargingFuel(noPosUser), false);

  const driverCats = availableReimbursementCategories(true);
  assert.ok(driverCats.includes("charging"));
  assert.ok(driverCats.includes("fuel"));

  const engCats = availableReimbursementCategories(false);
  assert.ok(!engCats.includes("charging"));
  assert.ok(!engCats.includes("fuel"));

  // Editing an existing charging item still keeps charging visible even if position changed
  const editedCats = availableReimbursementCategories(false, "charging");
  assert.ok(editedCats.includes("charging"));
  assert.ok(!editedCats.includes("fuel"));
});

test("v2.1 error mapping: 403 position_reimbursement_not_allowed & 422 receiptFileId", () => {
  setActiveLocale("zh-CN");
  const err403 = new ApiError("position_reimbursement_not_allowed", 403, "raw server msg", "req-123");
  const msg403Zh = pageErrorText(err403) ?? "";
  assert.ok(msg403Zh.includes("充电") && msg403Zh.includes("加油"));
  assert.ok(!msg403Zh.includes("raw server msg"));
  assert.ok(!msg403Zh.includes("req-123"));

  setActiveLocale("ur");
  const msg403Ur = pageErrorText(err403) ?? "";
  assert.ok(msg403Ur.includes("چارجنگ") || msg403Ur.includes("ایندھن"));

  setActiveLocale("en-GB");
  const err422 = new ApiError("validation_failed", 422, "raw receipt err", "req-456", { field: "receiptFileId" });
  const msg422En = pageErrorText(err422) ?? "";
  assert.ok(msg422En.includes("image or PDF receipt"));
  assert.ok(!msg422En.includes("req-456"));
});

test("v2.1 mock backend: positions CRUD, archive/restore, assignment, and charging/fuel enforcement", async () => {
  const sc = scenario("v21-positions");
  const b = backendFor(sc);

  // List 3 built-in positions
  const listRes = await apiJson(b, "GET", "/api/admin/positions");
  assert.equal(listRes.status, 200);
  const { positions: items } = listRes.body as { positions: { id: string; allowChargingFuel: boolean }[] };
  assert.equal(items.length, 3);
  assert.equal(items.find((p) => p.id === "pos_driver_safety")?.allowChargingFuel, true);

  // Create custom position
  const created = await apiJson(b, "POST", "/api/admin/positions", {
    name: "车队调度",
    nameI18n: { "en-GB": "Fleet Dispatcher", ur: "فلیٹ ڈسپیچر" },
    allowChargingFuel: true,
  });
  assert.equal(created.status, 201);
  const posId = (created.body as { position: { id: string } }).position.id;

  // Archive custom position -> assigning archived position fails with 409 position_archived
  const archived = await apiJson(b, "PATCH", `/api/admin/positions/${posId}`, { archived: true });
  assert.equal(archived.status, 200);
  const assignArchived = await apiJson(b, "PATCH", `/api/users/${U_C}`, { positionId: posId });
  assert.equal(assignArchived.status, 409);

  // Restore -> assignment succeeds
  const restored = await apiJson(b, "PATCH", `/api/admin/positions/${posId}`, { archived: false });
  assert.equal(restored.status, 200);
  const assignOk = await apiJson(b, "PATCH", `/api/users/${U_C}`, { positionId: posId });
  assert.equal(assignOk.status, 200);

  // Charging/fuel enforcement for U_ADMIN (Test Engineer -> allowChargingFuel: false)
  const denied = await apiJson(b, "POST", "/api/reimbursements", {
    amountMinor: 1500,
    currency: "GBP",
    expenseDate: "2026-12-12",
    description: "EV charge",
    category: "charging",
    receiptFileId: "01JFILE00000000000000000F2",
  });
  assert.equal(denied.status, 403);
  assert.equal((denied.body as { error: { code: string } }).error.code, "position_reimbursement_not_allowed");

  // Switch to U_B (Safety Driver -> allowChargingFuel: true)
  const empSc = scenario("15a");
  const empB = backendFor(empSc);

  // Missing receipt -> 422 receiptFileId
  const noReceipt = await apiJson(empB, "POST", "/api/reimbursements", {
    amountMinor: 2500,
    currency: "GBP",
    expenseDate: "2026-12-12",
    description: "Fast charge",
    category: "charging",
  });
  assert.equal(noReceipt.status, 422);
  assert.equal((noReceipt.body as { error: { details?: { field?: string } } }).error.details?.field, "receiptFileId");

  // v2.5: PDF receipt is accepted on charging/fuel
  const pdfReceipt = await apiJson(empB, "POST", "/api/reimbursements", {
    amountMinor: 2500,
    currency: "GBP",
    expenseDate: "2026-12-12",
    description: "Fast charge",
    category: "charging",
    receiptFileId: "01JFILE00000000000000000F1", // PDF
  });
  assert.equal(pdfReceipt.status, 201);

  // JPEG receipt -> 201 Created
  const imgReceipt = await apiJson(empB, "POST", "/api/reimbursements", {
    amountMinor: 2500,
    currency: "GBP",
    expenseDate: "2026-12-12",
    description: "Fast charge",
    category: "charging",
    receiptFileId: "01JFILE00000000000000000F2", // JPEG
  });
  assert.equal(imgReceipt.status, 201);
});

test("v2.1 UI: #/positions lists built-in positions and creates a custom position", async () => {
  renderApp("v21-positions");
  await screen.findByText("司机 / 安全员");
  assert.ok(screen.getByText("测试工程师"));
  assert.ok(screen.getByText("前方应用工程师"));

  fireEvent.click(screen.getByRole("button", { name: "新建职位" }));
  const nameInput = await screen.findByLabelText("默认职位名称");
  fireEvent.input(nameInput, { target: { value: "车队主管" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /允许充电/ }));
  fireEvent.click(screen.getByRole("button", { name: "保存职位" }));

  await screen.findByText("车队主管");
});

test("v2.1 UI: reimbursement form gates charging/fuel and enforces mandatory photo receipt", async () => {
  // U_B is Safety Driver (allowChargingFuel: true)
  renderApp("15a");
  await screen.findByRole("heading", { name: "提交报销" });

  // Select EV Charging
  const catSelect = document.querySelector("select") as HTMLSelectElement;
  assert.ok([...catSelect.options].some((o) => o.value === "charging"));
  assert.ok([...catSelect.options].some((o) => o.value === "fuel"));
  fireEvent.change(catSelect, { target: { value: "charging" } });

  // Inline required photo notice appears and submit is disabled
  await screen.findByText(/充电和加油报销必须上传至少 1 份图片或 PDF 凭证/);
  const submitBtn = screen.getByRole("button", { name: "提交报销" }) as HTMLButtonElement;
  assert.equal(submitBtn.disabled, true);

  // File input restricts to the 8 supported image types (no PDF, no SVG)
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  assert.equal(
    fileInput.accept,
    "image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/gif,image/bmp,.heic,.heif,.avif,application/pdf,.pdf",
  );
});

test("v2.1 UI: Urdu locale renders RTL document direction and Urdu copy", async () => {
  window.localStorage.setItem(LOCAL_LOCALE_KEY, "ur");
  renderApp("v21-positions");
  await screen.findByText("司机 / 安全员");
  setActiveLocale("ur");
  await waitFor(() => {
    assert.equal(document.documentElement.lang, "ur");
    assert.equal(document.documentElement.dir, "rtl");
  });
  await screen.findByText("ڈرائیور / سیفٹی آپریٹر");
  assert.ok(screen.getByText("ٹیسٹ انجینئر"));
});

test("v2.1 UI: employee record detail (#/records/:id) is a form page with no bottom nav; records list keeps it", async () => {
  renderApp("13a");
  await waitFor(() => {
    assert.equal(document.body.classList.contains("form-page"), true);
    assert.equal(document.body.classList.contains("has-nav"), false);
  });
  cleanup();
  renderApp("12a");
  await waitFor(() => assert.equal(document.body.classList.contains("has-nav"), true));
  assert.equal(document.body.classList.contains("form-page"), false);
  cleanup();
  renderApp("10a");
  await waitFor(() => assert.equal(document.body.classList.contains("has-nav"), true));
  assert.equal(document.body.classList.contains("form-page"), false);
});

test("v2.1 CSS: /s/ share durations do not wrap between a number and its unit", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../share/share.css", import.meta.url), "utf8");
  const blocks = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /white-space:\s*nowrap/.test(m[2]));
  const covered = (sel: string) => blocks.some((m) => m[1].split(",").some((x) => x.trim() === sel));
  for (const sel of [".dayrow .dt", ".dayrow .uc", ".hours"]) assert.ok(covered(sel), sel + " should be nowrap");
});
