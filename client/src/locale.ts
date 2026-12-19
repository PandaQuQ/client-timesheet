/**
 * v1.11 interface language (contract v1.11 item 4, wireframes docs/wireframes/v111 37a / 37d).
 * v1.11 stores and shows the choice; the four-language UI itself comes later, so choosing a language only
 * saves it (server for signed-in users, this browser for signed-out pages) and sets the document lang.
 */
import { useCallback, useEffect, useState } from "react";
// Type-only import: the /s/ share bundle must not pull runtime values from the contract module (client/build.test.ts).
import type { ResolvedLocale, UserLocale } from "@shared/contract";

/** Same values as shared/contract.ts USER_LOCALES / DEFAULT_USER_LOCALE / FALLBACK_LOCALE (v1.11). */
export const USER_LOCALES: readonly UserLocale[] = ["auto", "zh-CN", "zh-HK", "en-GB", "hi"];
const DEFAULT_USER_LOCALE: UserLocale = "auto";
const FALLBACK_LOCALE: ResolvedLocale = "zh-CN";

/** Native names, always shown in the language's own script (never translated). */
export const LOCALE_NAMES: Record<UserLocale, string> = {
  auto: "自动",
  "zh-CN": "简体中文",
  "zh-HK": "繁體中文",
  "en-GB": "English",
  hi: "हिन्दी",
};

/** lang attribute for an option, so Devanagari and traditional glyphs render correctly. */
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
  return locale === "auto" ? browserLocale(languages) : locale;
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

export function applyDocumentLang(locale: ResolvedLocale): void {
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

/** Signed-out pages: the locally stored choice, applied to <html lang>. */
export function useLocalLocale(): [UserLocale, (l: UserLocale) => void] {
  const [locale, setLocale] = useState<UserLocale>(() => readLocalLocale());
  useEffect(() => {
    applyDocumentLang(resolveLocale(locale));
  }, [locale]);
  const choose = useCallback((l: UserLocale) => {
    writeLocalLocale(l);
    setLocale(l);
  }, []);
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
