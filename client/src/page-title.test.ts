import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { documentTitleFor, pageTitleKind, PAGE_TITLE_PREFIXES, BRAND_TITLES, RESOLVED_LOCALES } from "./locale";

test("page titles: the page name and the product name both follow the language", () => {
  assert.equal(documentTitleFor("en-GB", "/login/"), "Sign in MKPM Timesheet");
  assert.equal(documentTitleFor("zh-CN", "/login"), "登录 MKPM 账本");
  assert.equal(documentTitleFor("zh-HK", "/login/index.html"), "登入 MKPM 帳本");
  assert.equal(documentTitleFor("hi", "/login/"), "लॉग इन MKPM कार्य समय बही");
  assert.equal(documentTitleFor("ur", "/login/"), "لاگ ان MKPM ٹائم شیٹ");
  assert.equal(documentTitleFor("en-GB", "/register/"), "Set up your account MKPM Timesheet");
  assert.equal(documentTitleFor("en-GB", "/redeem/"), "Enter code MKPM Timesheet");
  assert.equal(documentTitleFor("en-GB", "/s/abc123"), "Share pages MKPM Timesheet");
  assert.equal(documentTitleFor("en-GB", "/"), "MKPM Timesheet");
  assert.equal(pageTitleKind("/records"), null);
});

test("page titles: every language has a page name, and no title uses the middle dot", () => {
  for (const [kind, byLocale] of Object.entries(PAGE_TITLE_PREFIXES)) {
    for (const locale of RESOLVED_LOCALES) {
      assert.ok(byLocale[locale], `${kind} ${locale}`);
      assert.ok(!byLocale[locale].includes("·"), `${kind} ${locale}`);
      assert.equal(BRAND_TITLES[locale], {
        "zh-CN": "MKPM 账本",
        "zh-HK": "MKPM 帳本",
        "en-GB": "MKPM Timesheet",
        hi: "MKPM कार्य समय बही",
        ur: "MKPM ٹائم شیٹ",
      }[locale]);
    }
  }
});

test("page titles: static HTML titles and the favicon use MKPM 账本", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  assert.match(read("client/login/index.html"), /<title>登录 MKPM 账本<\/title>/);
  assert.match(read("client/register/index.html"), /<title>设置账号 MKPM 账本<\/title>/);
  assert.match(read("client/redeem/index.html"), /<title>输入码 MKPM 账本<\/title>/);
  assert.match(read("client/s/index.html"), /<title>展示页 MKPM 账本<\/title>/);
  const favicon = read("client/public/favicon.svg");
  assert.match(favicon, /<title>MKPM 账本<\/title>/);
  assert.doesNotMatch(favicon, /UKSEV|timesheet/i);
});

test("installed app name: each language has a manifest with its own product name", async () => {
  const { MANIFEST_PATHS } = await import("./locale");
  const expected: Record<string, string> = {
    "zh-CN": "MKPM 账本",
    "zh-HK": "MKPM 帳本",
    "en-GB": "MKPM Timesheet",
    hi: "MKPM कार्य समय बही",
    ur: "MKPM ٹائم شیٹ",
  };
  for (const [locale, path] of Object.entries(MANIFEST_PATHS)) {
    const manifest = JSON.parse(readFileSync(new URL(`../../client/public${path}`, import.meta.url), "utf8"));
    assert.equal(manifest.name, expected[locale]);
    assert.equal(manifest.short_name, expected[locale]);
    assert.equal(manifest.lang, locale);
    assert.equal(manifest.start_url, "/");
  }
});
