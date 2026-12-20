import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { documentTitleFor, pageTitleKind, PAGE_TITLE_PREFIXES, BRAND_TITLES, RESOLVED_LOCALES } from "./locale";

test("page titles: the page name follows the language and the product name stays MKPM 账本", () => {
  assert.equal(documentTitleFor("en-GB", "/login/"), "Sign in MKPM 账本");
  assert.equal(documentTitleFor("zh-CN", "/login"), "登录 MKPM 账本");
  assert.equal(documentTitleFor("zh-HK", "/login/index.html"), "登入 MKPM 账本");
  assert.equal(documentTitleFor("hi", "/login/"), "लॉग इन MKPM 账本");
  assert.equal(documentTitleFor("ur", "/login/"), "لاگ ان MKPM 账本");
  assert.equal(documentTitleFor("en-GB", "/register/"), "Set up your account MKPM 账本");
  assert.equal(documentTitleFor("en-GB", "/redeem/"), "Enter code MKPM 账本");
  assert.equal(documentTitleFor("en-GB", "/s/abc123"), "Share pages MKPM 账本");
  assert.equal(documentTitleFor("en-GB", "/"), "MKPM 账本");
  assert.equal(pageTitleKind("/records"), null);
});

test("page titles: every language has a page name, and no title uses the middle dot", () => {
  for (const [kind, byLocale] of Object.entries(PAGE_TITLE_PREFIXES)) {
    for (const locale of RESOLVED_LOCALES) {
      assert.ok(byLocale[locale], `${kind} ${locale}`);
      assert.ok(!byLocale[locale].includes("·"), `${kind} ${locale}`);
      assert.equal(BRAND_TITLES[locale], "MKPM 账本");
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
