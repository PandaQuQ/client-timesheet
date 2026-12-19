import { parseAppDownloadUrl } from "../api/config";
/**
 * PWA install prompt: platform detection, the optional v2.0 native-app download hook and the small shared store
 * behind the ClockPage banner (pwa-41a), the WebKit guide sheet (pwa-41b) and the AccountPage row (pwa-41c).
 *
 * Platform tiers (docs/wireframes/pwa/README.md):
 * - iOS / iPadOS and macOS Safari (WebKit): the two-step guide sheet.
 * - Chromium (Chrome / Edge, desktop and Android): the saved beforeinstallprompt event, shown with prompt().
 * - Android / HarmonyOS 4 and earlier with a native package address (v2.0): offer the APK download
 *   (appDownloadUrl) first; declining it falls back to the Web install flow above.
 * - HarmonyOS NEXT (OpenHarmony / ArkWeb): offer only the HAP download (harmonyDownloadUrl).
 *   With no HAP address it goes straight to the Web install flow and never offers the APK.
 * - Ubuntu Touch (Ubuntu Phone): offer only the .click download (ubuntuDownloadUrl).
 *   With no .click address it goes straight to the Web install flow and never offers the APK or HAP.
 * - With no address go straight to the Web install flow.
 */

export type PwaPlatform = "ios" | "mac-safari" | "android" | "harmony" | "harmony-next" | "ubuntu-touch" | "other";

/** What the install UI offers right now. */
export type InstallStage = "hidden" | "native" | "web";

/** Which guide sheet is open, if any. */
export type GuideKind = null | "webkit" | "menu";

export interface NavigatorLike {
  userAgent: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

export const PWA_DISMISS_KEY = "uksev.pwa.installDismissed";

/**
 * v2.0 hook: download address of the native Android APK / HarmonyOS package. null in v1.x, which means
 * Android and HarmonyOS go straight to the Web "添加到桌面" flow. Set it (or call setAppDownloadUrl) once
 * the v2.0 release publishes the package.
 */
export const PWA_CONFIG: { appDownloadUrl: string | null; harmonyDownloadUrl: string | null; ubuntuDownloadUrl: string | null } = {
  appDownloadUrl: null,
  harmonyDownloadUrl: null,
  ubuntuDownloadUrl: null,
};

export function detectPlatform(nav: NavigatorLike): PwaPlatform {
  const ua = nav.userAgent || "";
  // HarmonyOS NEXT browsers identify as OpenHarmony and/or ArkWeb; they cannot install an APK.
  if (/OpenHarmony|ArkWeb/i.test(ua)) return "harmony-next";
  // HarmonyOS 4 and earlier run Android apps, and their user agents also carry "Android".
  if (/HarmonyOS/i.test(ua)) return "harmony";
  // Ubuntu Touch user agents look like "Linux; Ubuntu 16.04 like Android 9 ... Mobile", so check before Android.
  if (/Ubuntu/i.test(ua) && /Mobile|Tablet/.test(ua)) return "ubuntu-touch";
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  // iPadOS desktop-mode Safari reports itself as a Mac, but a Mac has no touch points.
  if (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return "ios";
  if (/Android/.test(ua)) return "android";
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua)) return "mac-safari";
  return "other";
}

export function isWebKitGuidePlatform(p: PwaPlatform): boolean {
  return p === "ios" || p === "mac-safari";
}

export function isStandalone(win: { matchMedia?(q: string): { matches: boolean }; navigator: NavigatorLike }): boolean {
  try {
    if (win.matchMedia && (win.matchMedia("(display-mode: standalone)").matches || win.matchMedia("(display-mode: fullscreen)").matches || win.matchMedia("(display-mode: minimal-ui)").matches)) return true;
  } catch {
    // matchMedia missing or throwing: fall through to the iOS flag
  }
  return win.navigator.standalone === true;
}

export interface StageInput {
  platform: PwaPlatform;
  standalone: boolean;
  /** APK address for Android and HarmonyOS 4 and earlier; empty or null means v1.x. */
  appDownloadUrl: string | null | undefined;
  /** HAP address for HarmonyOS NEXT; empty, null or missing means the Web install flow. */
  harmonyDownloadUrl?: string | null;
  /** .click address for Ubuntu Touch; empty, null or missing means the Web install flow. */
  ubuntuDownloadUrl?: string | null;
  /** The user pressed 暂不安装 on the native offer (this page session). */
  nativeDeclined: boolean;
  /** The app was installed from this page (appinstalled). */
  installed: boolean;
}

/** The native package address offered on this platform, or null when there is none to offer. */
export function nativeDownloadUrl(
  s: Pick<StageInput, "platform" | "appDownloadUrl" | "harmonyDownloadUrl" | "ubuntuDownloadUrl">,
): string | null {
  if (s.platform === "harmony-next") return s.harmonyDownloadUrl || null;
  if (s.platform === "ubuntu-touch") return s.ubuntuDownloadUrl || null;
  if (s.platform === "android" || s.platform === "harmony") return s.appDownloadUrl || null;
  return null;
}

/** Stage of the permanent AccountPage entry. */
export function entryStage(s: StageInput): InstallStage {
  if (s.standalone || s.installed) return "hidden";
  const native = !!nativeDownloadUrl(s) && !s.nativeDeclined;
  return native ? "native" : "web";
}

/** Stage of the dismissible ClockPage banner: as the entry, minus a banner the user closed with 不再提示. */
export function bannerStage(s: StageInput & { dismissed: boolean }): InstallStage {
  if (s.dismissed) return "hidden";
  return entryStage(s);
}

export function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(PWA_DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    window.localStorage.setItem(PWA_DISMISS_KEY, "1");
  } catch {
    // storage blocked: the banner still hides for this page session
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice?: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export interface PwaSnapshot {
  platform: PwaPlatform;
  standalone: boolean;
  dismissed: boolean;
  nativeDeclined: boolean;
  installed: boolean;
  canPrompt: boolean;
  guide: GuideKind;
  appDownloadUrl: string | null;
  harmonyDownloadUrl: string | null;
  ubuntuDownloadUrl: string | null;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let listening = false;
const listeners = new Set<() => void>();

let state = {
  dismissed: false,
  nativeDeclined: false,
  installed: false,
  guide: null as GuideKind,
  standaloneOverride: null as boolean | null,
};

let snapshot: PwaSnapshot | null = null;

function computeSnapshot(): PwaSnapshot {
  const hasWindow = typeof window !== "undefined" && typeof navigator !== "undefined";
  return {
    platform: hasWindow ? detectPlatform(navigator as NavigatorLike) : "other",
    standalone: state.standaloneOverride ?? (hasWindow ? isStandalone(window as never) : false),
    dismissed: state.dismissed,
    nativeDeclined: state.nativeDeclined,
    installed: state.installed,
    canPrompt: deferredPrompt !== null,
    guide: state.guide,
    appDownloadUrl: PWA_CONFIG.appDownloadUrl,
    harmonyDownloadUrl: PWA_CONFIG.harmonyDownloadUrl,
    ubuntuDownloadUrl: PWA_CONFIG.ubuntuDownloadUrl,
  };
}

function emit(): void {
  snapshot = computeSnapshot();
  listeners.forEach((l) => l());
}

export function getPwaSnapshot(): PwaSnapshot {
  if (!snapshot) snapshot = computeSnapshot();
  return snapshot;
}

export function subscribePwa(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** Starts listening for the Chromium install events and standalone changes. Safe to call more than once. */
export function initPwa(): void {
  if (listening || typeof window === "undefined") return;
  listening = true;
  state.dismissed = readDismissed();
  window.addEventListener("beforeinstallprompt", (e) => {
    // Keep the browser's own mini-infobar away; the app shows its own banner instead.
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    state.installed = true;
    state.guide = null;
    emit();
  });
  try {
    const mq = window.matchMedia?.("(display-mode: standalone)");
    mq?.addEventListener?.("change", () => emit());
  } catch {
    // no matchMedia
  }
  emit();
}

export function dismissBanner(): void {
  state.dismissed = true;
  writeDismissed();
  emit();
}

export function declineNative(): void {
  state.nativeDeclined = true;
  emit();
}

export function openGuide(kind: Exclude<GuideKind, null>): void {
  state.guide = kind;
  emit();
}

export function closeGuide(): void {
  state.guide = null;
  emit();
}

/** v2.0: point Android / HarmonyOS at the native package. Empty string or null returns to the v1.x Web flow. */
export function setAppDownloadUrl(url: string | null): void {
  PWA_CONFIG.appDownloadUrl = safeDownloadTarget(url);
  emit();
}

/** Point HarmonyOS NEXT at the signed HAP. Empty string or null returns to the Web flow. */
export function setHarmonyDownloadUrl(url: string | null): void {
  PWA_CONFIG.harmonyDownloadUrl = safeDownloadTarget(url);
  emit();
}

/** Point Ubuntu Touch at the .click package. Empty string or null returns to the Web flow. */
export function setUbuntuDownloadUrl(url: string | null): void {
  PWA_CONFIG.ubuntuDownloadUrl = safeDownloadTarget(url);
  emit();
}

export type WebInstallResult = "prompted" | "guide" | "menu";

/**
 * Runs the Web install flow for a click on 安装应用 / 添加到桌面.
 * WebKit guide platforms open the two-step sheet; Chromium with a saved prompt shows it; anything else
 * (no prompt event and not WebKit) opens the browser-menu explanation.
 */
export async function runWebInstall(): Promise<WebInstallResult> {
  const platform = detectPlatform(navigator as NavigatorLike);
  if (isWebKitGuidePlatform(platform)) {
    openGuide("webkit");
    return "guide";
  }
  const ev = deferredPrompt;
  if (ev) {
    deferredPrompt = null;
    emit();
    try {
      await ev.prompt();
      const choice = ev.userChoice ? await ev.userChoice : undefined;
      if (choice?.outcome === "accepted") {
        state.installed = true;
        emit();
      }
    } catch {
      // the browser refused to show the prompt: nothing else to do
    }
    return "prompted";
  }
  openGuide("menu");
  return "menu";
}

/** Test helper: resets module state between unit tests. */
export function resetPwaForTests(opts: { standalone?: boolean | null } = {}): void {
  deferredPrompt = null;
  state = { dismissed: false, nativeDeclined: false, installed: false, guide: null, standaloneOverride: opts.standalone ?? null };
  PWA_CONFIG.appDownloadUrl = null;
  PWA_CONFIG.harmonyDownloadUrl = null;
  PWA_CONFIG.ubuntuDownloadUrl = null;
  snapshot = null;
}

/** Defence in depth: https URLs only (as GET /api/config), plus same-origin "/..." paths; anything else becomes null. */
function safeDownloadTarget(url: string | null): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  const https = parseAppDownloadUrl(url);
  if (https) return https;
  const t = url.trim();
  if (t.startsWith("/") && !t.startsWith("//") && !/[\s\\]/.test(t) && !/[\u0000-\u001f\u007f]/.test(t)) return t;
  return null;
}
