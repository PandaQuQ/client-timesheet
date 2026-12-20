/**
 * v1.11 + v1.14 + v2.1 interface language (zh-CN, zh-HK, en-GB, hi, ur + RTL).
 * Language switching, direction, dictionary lookup and document title updates come from the
 * generic i18n module in signal-dom (createI18n). This file only adds the app's languages and copy.
 * Zero runtime @shared/contract dependency so /s/ stays lean.
 */
import { effect, signal, type ReadonlySignal } from "signal-dom";
import { createI18n } from "signal-dom/i18n";
// Type-only import: the /s/ share bundle must not pull runtime values from the contract module (client/build.test.ts).
import type { ContractLocale, UserLocale } from "@shared/contract";

/** v2.1: all 5 resolved UI locales including RTL Urdu (ur). */
export type ResolvedLocale = ContractLocale;

/** Same values as shared/contract.ts USER_LOCALES / CONTRACT_LOCALES (v2.1). */
export const USER_LOCALES: readonly UserLocale[] = ["auto", "zh-CN", "zh-HK", "en-GB", "hi", "ur"];
export const RESOLVED_LOCALES: readonly ResolvedLocale[] = ["zh-CN", "zh-HK", "en-GB", "hi", "ur"];
const DEFAULT_USER_LOCALE: UserLocale = "auto";
const FALLBACK_LOCALE: ResolvedLocale = "zh-CN";

/** Native names, always shown in the language's own script (never translated). */
export const LOCALE_NAMES: Record<UserLocale, string> = {
  auto: "自动",
  "zh-CN": "简体中文",
  "zh-HK": "繁體中文",
  "en-GB": "English",
  hi: "हिन्दी",
  ur: "اردو",
};

/** Localized label for the "auto" choice (GLOSSARY #49). */
export const AUTO_LABELS: Record<ResolvedLocale, string> = {
  "zh-CN": "自动",
  "zh-HK": "自動",
  "en-GB": "Automatic",
  hi: "अपने आप",
  ur: "خودکار",
};

/** Localized product title for document.title (GLOSSARY #1). */
export const BRAND_TITLES: Record<ResolvedLocale, string> = {
  "zh-CN": "MKPM 账本",
  "zh-HK": "MKPM 帳本",
  "en-GB": "MKPM Timesheet",
  hi: "MKPM कार्य समय बही",
  ur: "MKPM ٹائم شیٹ",
};

/**
 * Page name placed before the product name in document.title, in each language.
 * The wording matches the heading shown on that page. The separator is a space, never "·".
 */
export const PAGE_TITLE_PREFIXES: Record<"login" | "register" | "redeem" | "share", Record<ResolvedLocale, string>> = {
  login: { "zh-CN": "登录", "zh-HK": "登入", "en-GB": "Sign in", hi: "लॉग इन", ur: "لاگ ان" },
  register: { "zh-CN": "设置账号", "zh-HK": "設定帳戶", "en-GB": "Set up your account", hi: "अपना खाता सेट करें", ur: "اپنا اکاؤنٹ بنائیں" },
  redeem: { "zh-CN": "输入码", "zh-HK": "輸入碼", "en-GB": "Enter code", hi: "कोड दर्ज करें", ur: "کوڈ درج کریں" },
  share: { "zh-CN": "展示页", "zh-HK": "展示頁", "en-GB": "Share pages", hi: "साझा पृष्ठ", ur: "شیئر صفحات" },
};

/** Which page the current path belongs to, for the document title. Other paths use the product name alone. */
export function pageTitleKind(pathname: string): keyof typeof PAGE_TITLE_PREFIXES | null {
  const path = pathname.replace(/\/index\.html$/, "/").replace(/\/+$/, "") || "/";
  if (path === "/login") return "login";
  if (path === "/register") return "register";
  if (path === "/redeem") return "redeem";
  if (path === "/s" || path.startsWith("/s/")) return "share";
  return null;
}

/** Browser tab title: the page name followed by the product name in the same language. */
export function documentTitleFor(locale: ResolvedLocale, pathname: string): string {
  const kind = pageTitleKind(pathname);
  const brand = BRAND_TITLES[locale];
  return kind ? `${PAGE_TITLE_PREFIXES[kind][locale]} ${brand}` : brand;
}

/** Text direction for a resolved locale: RTL for Urdu (ur), LTR for all other locales. */
export function localeDir(locale: ResolvedLocale): "rtl" | "ltr" {
  return locale === "ur" ? "rtl" : "ltr";
}

export function localeChoiceLabel(choice: UserLocale, active: ResolvedLocale): string {
  return choice === "auto" ? AUTO_LABELS[active] : LOCALE_NAMES[choice];
}

/** lang attribute for an option, so Devanagari, Urdu, and traditional glyphs render correctly. */
export function optionLang(locale: UserLocale): string | undefined {
  return locale === "auto" ? undefined : locale;
}

export function isUserLocale(v: unknown): v is UserLocale {
  return typeof v === "string" && (USER_LOCALES as readonly string[]).includes(v);
}

/** Maps one browser language tag to a supported locale, or null when it matches none. */
export function mapLanguageTag(tag: string): ResolvedLocale | null {
  const t = tag.trim().toLowerCase();
  if (!t) return null;
  const parts = t.split("-");
  if (parts[0] === "zh") {
    if (parts.includes("hant") || parts.includes("hk") || parts.includes("mo") || parts.includes("tw")) return "zh-HK";
    return "zh-CN";
  }
  if (parts[0] === "en") return "en-GB";
  if (parts[0] === "hi") return "hi";
  if (parts[0] === "ur") return "ur";
  return null;
}

/** First supported language in the browser's preference list, else zh-CN. */
export function browserLocale(languages?: readonly string[]): ResolvedLocale {
  const list = languages ?? (typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]);
  for (const tag of list) {
    if (!tag) continue;
    const m = mapLanguageTag(tag);
    if (m) return m;
  }
  return FALLBACK_LOCALE;
}

export function resolveLocale(locale: UserLocale, languages?: readonly string[]): ResolvedLocale {
  if (locale === "auto") return browserLocale(languages);
  return (RESOLVED_LOCALES as readonly string[]).includes(locale) ? (locale as ResolvedLocale) : FALLBACK_LOCALE;
}

/** Signed-out choice lives in this browser only (wireframe 37d). */
export const LOCAL_LOCALE_KEY = "timesheet.locale";

export function readLocalLocale(): UserLocale {
  try {
    const v = window.localStorage.getItem(LOCAL_LOCALE_KEY);
    return isUserLocale(v) ? v : DEFAULT_USER_LOCALE;
  } catch {
    return DEFAULT_USER_LOCALE;
  }
}

export function writeLocalLocale(locale: UserLocale): void {
  try {
    if (locale === "auto") window.localStorage.removeItem(LOCAL_LOCALE_KEY);
    else window.localStorage.setItem(LOCAL_LOCALE_KEY, locale);
  } catch {
    // storage blocked: the choice still applies to this page
  }
}

// ---------- Reactive locale store, backed by signal-dom/i18n ----------

const i18n = createI18n<ResolvedLocale>({
  locales: RESOLVED_LOCALES,
  fallbackLocale: FALLBACK_LOCALE,
  // Copy is read through createLocaleProxy below; the module only needs the locale list here.
  messages: { "zh-CN": {}, "zh-HK": {}, "en-GB": {}, hi: {}, ur: {} },
  // Signed-out pages persist their choice through readLocalLocale/writeLocalLocale, as before.
  direction: localeDir,
  matchLanguage: mapLanguageTag,
  initialLocale: FALLBACK_LOCALE,
  followBrowserLanguage: false,
  title: ({ locale }) => documentTitleFor(locale, typeof location !== "undefined" ? location.pathname : "/"),
});

const localeListeners = new Set<() => void>();
effect(() => {
  i18n.locale();
  for (const cb of localeListeners) cb();
});

export function getActiveLocale(): ResolvedLocale {
  return i18n.locale.peek();
}

export function subscribeLocale(listener: () => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

export function applyDocumentLang(locale: ResolvedLocale): void {
  if (i18n.locale.peek() !== locale) i18n.setLocale(locale);
  else i18n.applyDocument();
  applyInstalledAppName(locale);
}

/** Manifest file for each language. The default /manifest.webmanifest is the zh-CN one. */
export const MANIFEST_PATHS: Record<ResolvedLocale, string> = {
  "zh-CN": "/manifest.webmanifest",
  "zh-HK": "/manifest.zh-HK.webmanifest",
  "en-GB": "/manifest.en-GB.webmanifest",
  hi: "/manifest.hi.webmanifest",
  ur: "/manifest.ur.webmanifest",
};

/** Points the manifest link and the iOS home screen title at the product name for this language. */
export function applyInstalledAppName(locale: ResolvedLocale): void {
  if (typeof document === "undefined") return;
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifest && manifest.getAttribute("href") !== MANIFEST_PATHS[locale]) {
    manifest.setAttribute("href", MANIFEST_PATHS[locale]);
  }
  const appleTitle = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');
  if (appleTitle) appleTitle.setAttribute("content", BRAND_TITLES[locale]);
}

export function setActiveLocale(locale: ResolvedLocale): void {
  applyDocumentLang(locale);
}

/** Reactive read of the active locale. Inside a signal-dom effect or getter, tracks language changes automatically. */
export function useLocale(): ResolvedLocale {
  return i18n.locale();
}

/**
 * Live proxy over a 5-language dictionary: reading any key returns the string for the currently active locale
 * and subscribes any active signal-dom computation/effect to locale changes.
 */
export function createLocaleProxy<T extends Record<string, unknown>>(byLocale: Record<ResolvedLocale, T>): T {
  return i18n.dictionary(byLocale);
}

/** Signed-out pages: the locally stored choice as a reactive signal, applied immediately to <html lang dir>. */
export function useLocalLocale(): [ReadonlySignal<UserLocale>, (l: UserLocale) => void] {
  const initial = readLocalLocale();
  applyDocumentLang(resolveLocale(initial));
  const locale = signal<UserLocale>(initial);
  effect(() => {
    applyDocumentLang(resolveLocale(locale()));
  });
  const choose = (l: UserLocale) => {
    writeLocalLocale(l);
    applyDocumentLang(resolveLocale(l));
    locale.set(l);
  };
  return [locale, choose];
}

/**
 * Back link target: the hash route the user came from before opening #/account (wireframe 37a 「返回」).
 * Falls back to #/ on a direct load.
 */
let lastNonAccountHash: string | null = null;
export function noteHash(hash: string, isAccount: boolean): void {
  if (!isAccount) lastNonAccountHash = hash && hash !== "#" ? hash : "#/";
}
export function accountBackHash(): string {
  return lastNonAccountHash ?? "#/";
}
