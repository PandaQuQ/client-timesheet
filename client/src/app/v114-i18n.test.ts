import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, fireEvent, render, screen, waitFor, within } from "../test-dom";
import type { ResolvedLocale } from "@shared/contract";
import { renderApp } from "./test-support";
import { LOCAL_LOCALE_KEY, setActiveLocale } from "../locale";
import { APP_COPY_BY_LOCALE } from "./copy";
import { AUTH_COPY_BY_LOCALE } from "../auth/copy";
import { SHARE_COPY_BY_LOCALE } from "../share/copy";
import { ADMIN_COPY_BY_LOCALE } from "./admin/copy";
import { M3_COPY_BY_LOCALE } from "./admin/m3copy";
import { AUDIT_ACTION_LABELS_BY_LOCALE } from "./admin/auditActions";
import { HISTORY_RANGE_COPY_BY_LOCALE } from "./historyRange";
import { V111_COPY_BY_LOCALE } from "./AccountPage";
import { PWA_COPY_BY_LOCALE } from "./PwaInstallUi";
import { LoginPage } from "../auth/LoginPage";
import { makeEnv } from "../auth/test-support";
import { backendFor, M4_TOKEN, scenario } from "../mock/scenarios";
import { SharePage } from "../share/SharePage";

const LOCALES: ResolvedLocale[] = ["zh-CN", "zh-HK", "en-GB", "hi"];

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.location.hash = "";
  setActiveLocale("zh-CN");
});

function flatten(v: unknown, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) flatten(x, prefix ? prefix + "." + k : k, out);
  } else out[prefix] = v;
  return out;
}

const DICTS: Record<string, Record<ResolvedLocale, unknown>> = {
  APP_COPY: APP_COPY_BY_LOCALE,
  AUTH_COPY: AUTH_COPY_BY_LOCALE,
  SHARE_COPY: SHARE_COPY_BY_LOCALE,
  ADMIN_COPY: ADMIN_COPY_BY_LOCALE,
  M3_COPY: M3_COPY_BY_LOCALE,
  AUDIT_ACTIONS: AUDIT_ACTION_LABELS_BY_LOCALE,
  HISTORY_RANGE: HISTORY_RANGE_COPY_BY_LOCALE,
  ACCOUNT: V111_COPY_BY_LOCALE,
  PWA: PWA_COPY_BY_LOCALE,
};

test("v1.14 dictionaries: 100% key parity across zh-CN, zh-HK, en-GB, hi with no empty strings", () => {
  let total = 0;
  for (const [name, byLocale] of Object.entries(DICTS)) {
    const base = Object.keys(flatten(byLocale["zh-CN"])).sort();
    total += base.length;
    for (const l of LOCALES) {
      const flat = flatten(byLocale[l]);
      assert.deepEqual(Object.keys(flat).sort(), base, name + " keys for " + l);
      for (const [k, v] of Object.entries(flat)) {
        assert.equal(typeof v, "string", name + "." + k + " (" + l + ") is a string");
        assert.ok((v as string).trim().length > 0, name + "." + k + " (" + l + ") is not empty");
      }
    }
  }
  assert.ok(total > 500, "dictionaries cover the whole site, got " + total);
  assert.equal(Object.keys(AUDIT_ACTION_LABELS_BY_LOCALE["zh-CN"]).length, 59);
});

test("v1.14 dictionaries: no middle dot, no 确定, no 二步, and zh-HK never says 二步", () => {
  for (const [name, byLocale] of Object.entries(DICTS)) {
    for (const l of LOCALES) {
      for (const [k, v] of Object.entries(flatten(byLocale[l]))) {
        const s = String(v);
        assert.ok(!s.includes("·"), name + "." + k + " (" + l + ") has a middle dot");
        assert.ok(!s.includes("确定"), name + "." + k + " (" + l + ") has 确定");
        assert.ok(!s.includes("二步"), name + "." + k + " (" + l + ") has 二步");
      }
    }
  }
});

test("v1.14 dictionaries: zh-HK is Traditional, hi is Devanagari, en-GB is Latin", () => {
  const deva = /[\u0900-\u097F]/;
  const cjk = /[\u4e00-\u9fff]/;
  const hi = flatten(APP_COPY_BY_LOCALE.hi);
  assert.ok(Object.values(hi).filter((v) => deva.test(String(v))).length > Object.keys(hi).length * 0.8);
  // The product name "MKPM 账本" is the same in every language, so it is exempt from the Latin-only check.
  for (const v of Object.values(flatten(APP_COPY_BY_LOCALE["en-GB"]))) {
    const text = String(v).replaceAll("MKPM 账本", "");
    assert.ok(!cjk.test(text) && !deva.test(text), String(v));
  }
  assert.equal(APP_COPY_BY_LOCALE["zh-HK"].navRecords, "紀錄");
  assert.equal(APP_COPY_BY_LOCALE["en-GB"].clockIn, "Clock in");
  assert.equal(APP_COPY_BY_LOCALE.hi.clockIn, "शिफ़्ट शुरू करें");
});

const navLabels = () => [...document.querySelectorAll("header.top nav.nav a")].map((a) => a.textContent);
const brand = () => document.querySelector("header.top .brand")!.textContent;

async function chooseAccountLanguage(name: string) {
  fireEvent.click(screen.getByRole("radio", { name }));
  await waitFor(() => assert.equal(screen.getByRole("radio", { name }).getAttribute("aria-checked"), "true"));
}

test("v1.14 account: switching zh-CN -> en-GB -> zh-HK -> hi re-renders ClockPage and RecordsPage instantly without reload", async () => {
  const t = renderApp("v111-37a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  const steps: [string, ResolvedLocale][] = [
    ["English", "en-GB"],
    ["繁體中文", "zh-HK"],
    ["हिन्दी", "hi"],
  ];
  for (const [chip, l] of steps) {
    await chooseAccountLanguage(chip);
    const c = APP_COPY_BY_LOCALE[l];
    await screen.findByRole("heading", { name: V111_COPY_BY_LOCALE[l].title });
    assert.equal(document.documentElement.lang, l);
    assert.equal(document.title, c.brand);
    assert.equal(brand(), c.brand + c.brandSub);
    assert.deepEqual(navLabels(), [c.navToday, c.navRecords, c.navExpenses]);
    t.go("#/");
    await waitFor(() => assert.ok(screen.getAllByRole("button", { name: c.clockIn }).length > 0, l + " clock in"));
    assert.ok(screen.getByRole("heading", { name: c.navToday }));
    t.go("#/records");
    await screen.findByText(c.recordsLede);
    assert.deepEqual(navLabels(), [c.navToday, c.navRecords, c.navExpenses]);
    t.go("#/account");
    await screen.findByRole("heading", { name: V111_COPY_BY_LOCALE[l].title });
  }
});

test("v1.14 account (admin): switching language re-renders Projects and SharePages instantly", async () => {
  const t = renderApp("v110-34a", { hash: "#/account" });
  await screen.findByRole("heading", { name: "个人账号" });
  for (const [chip, l] of [
    ["English", "en-GB"],
    ["繁體中文", "zh-HK"],
    ["हिन्दी", "hi"],
  ] as [string, ResolvedLocale][]) {
    await chooseAccountLanguage(chip);
    t.go("#/projects");
    await screen.findByRole("heading", { level: 1, name: M3_COPY_BY_LOCALE[l].projectsTitle });
    assert.ok(screen.getByRole("button", { name: M3_COPY_BY_LOCALE[l].projectNew }));
    assert.deepEqual(navLabels(), [APP_COPY_BY_LOCALE[l].navClock, APP_COPY_BY_LOCALE[l].navMembers, APP_COPY_BY_LOCALE[l].navApprovals]);
    t.go("#/share-pages");
    await screen.findByRole("heading", { level: 1, name: SHARE_COPY_BY_LOCALE[l].listTitle === "Share pages" ? "Share pages" : SHARE_COPY_BY_LOCALE[l].listTitle });
    t.go("#/account");
    await screen.findByRole("heading", { name: V111_COPY_BY_LOCALE[l].title });
  }
});

async function pickSignedOut(optionIndex: number) {
  fireEvent.click(screen.getByRole("button", { name: /[:：]/ }));
  const items = within(screen.getByRole("menu")).getAllByRole("menuitemradio");
  fireEvent.click(items[optionIndex]);
}

test("v1.14 /login: the signed-out LanguageSwitcher switches visible copy in all 4 languages without reload", async () => {
  const t = makeEnv({});
  render(() => LoginPage({ env: t.env }));
  await screen.findByRole("heading", { name: "登录" });
  for (const [idx, l] of [
    [3, "en-GB"],
    [2, "zh-HK"],
    [4, "hi"],
    [1, "zh-CN"],
  ] as [number, ResolvedLocale][]) {
    await pickSignedOut(idx);
    const c = AUTH_COPY_BY_LOCALE[l];
    await screen.findByRole("heading", { name: c.loginTitle });
    assert.ok(screen.getByRole("button", { name: c.loginBtn }));
    assert.equal(document.querySelector("header.top .brand")!.textContent, c.brand + c.brandSub);
    assert.equal(document.documentElement.lang, l);
    assert.equal(window.localStorage.getItem(LOCAL_LOCALE_KEY), l);
  }
});

test("v1.14 /s/<token>: the public share LanguageSwitcher switches visible copy in all 4 languages without reload", async () => {
  const sc = scenario("m4-30a");
  const backend = backendFor(sc, () => Date.parse(sc.serverAt));
  render(() => SharePage({ pathname: "/s/" + M4_TOKEN, f: backend.fetch }));
  await screen.findByText("按伦敦时间");
  for (const [idx, l, tz, grand] of [
    [2, "zh-HK", "按倫敦時間", "全員總計"],
    [3, "en-GB", "London time", "Team total"],
    [4, "hi", "लंदन समय", "सभी का कुल"],
    [1, "zh-CN", "按伦敦时间", "全员总计"],
  ] as [number, ResolvedLocale, string, string][]) {
    await pickSignedOut(idx);
    await screen.findByText(tz);
    assert.ok(screen.getByText(grand), l + " grand total");
    assert.equal(document.querySelector("header.top .brand")!.textContent, SHARE_COPY_BY_LOCALE[l].brand);
    assert.equal(document.querySelector(".ptabs a")!.textContent, SHARE_COPY_BY_LOCALE[l].totalsTab);
    assert.equal(document.documentElement.lang, l);
  }
});
