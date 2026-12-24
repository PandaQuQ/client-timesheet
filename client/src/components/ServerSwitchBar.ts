import { h } from "signal-dom";
import { createLocaleProxy, type ResolvedLocale } from "../locale";

export interface MobileShellBridge {
  getServerOrigin: () => string;
  openServerSetup: () => void;
}

declare global {
  interface Window {
    TimesheetShell?: {
      getServerOrigin?: () => string;
      openServerSetup?: () => void;
    };
  }
}

const SHELL_SETUP_URL_KEY = "timesheet_shell_setup_url";

export const SHELL_COPY = createLocaleProxy<
  Record<
    | "title"
    | "label"
    | "subtitle"
    | "connect"
    | "checking"
    | "invalidFormat"
    | "unreachable"
    | "switchServer",
    string
  >
>({
  "zh-CN": {
    title: "连接服务器",
    label: "服务器地址",
    subtitle: "输入服务器域名或网址",
    connect: "连接",
    checking: "正在验证连接…",
    invalidFormat: "请输入有效的服务器地址",
    unreachable: "无法连接到服务器，请检查地址或网络",
    switchServer: "切换服务器",
  },
  "zh-HK": {
    title: "連接伺服器",
    label: "伺服器地址",
    subtitle: "輸入伺服器域名或網址",
    connect: "連接",
    checking: "正在驗證連接…",
    invalidFormat: "請輸入有效的伺服器地址",
    unreachable: "無法連接到伺服器，請檢查地址或網絡",
    switchServer: "切換伺服器",
  },
  "en-GB": {
    title: "Connect to server",
    label: "Server address",
    subtitle: "Enter your server domain or URL",
    connect: "Connect",
    checking: "Checking connection…",
    invalidFormat: "Enter a valid server address",
    unreachable: "Unable to reach server. Check the address or network.",
    switchServer: "Switch server",
  },
  hi: {
    title: "सर्वर से कनेक्ट करें",
    label: "सर्वर पता",
    subtitle: "सर्वर डोमेन या URL दर्ज करें",
    connect: "कनेक्ट करें",
    checking: "कनेक्शन जांचा जा रहा है…",
    invalidFormat: "कृपया मान्य सर्वर पता दर्ज करें",
    unreachable: "सर्वर से कनेक्ट नहीं हो सका। पता या नेटवर्क जांचें।",
    switchServer: "सर्वर बदलें",
  },
  ur: {
    title: "سرور سے منسلک ہوں",
    label: "سرور کا پتہ",
    subtitle: "سرور کا ڈومین یا URL درج کریں",
    connect: "منسلک ہوں",
    checking: "کنکشن چیک کیا جا رہا ہے…",
    invalidFormat: "براہ کرم درست سرور پتہ درج کریں",
    unreachable: "سرور تک رسائی ممکن نہیں۔ پتہ یا نیٹ ورک چیک کریں۔",
    switchServer: "سرور تبدیل کریں",
  },
} satisfies Record<ResolvedLocale, Record<string, string>>);

/**
 * Normalize and validate a user-entered server domain or URL.
 * - Trims whitespace
 * - Prepends the HTTPS scheme when no scheme is provided
 * - Rejects non-https schemes, credentials, empty/invalid hosts, or whitespace inside
 * - Strips trailing slash and returns the canonical HTTPS origin
 */
export function normalizeServerOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)
    ? trimmed
    : "https:" + "//" + trimmed;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname;
  if (!host || !host.includes(".") || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return null;
  }
  return parsed.origin.replace(/\/+$/, "");
}

function readShellSetupUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("shell_setup_url");
    if (fromQuery && fromQuery.startsWith("file://")) {
      window.sessionStorage.setItem(SHELL_SETUP_URL_KEY, fromQuery);
      return fromQuery;
    }
    const stored = window.sessionStorage.getItem(SHELL_SETUP_URL_KEY);
    if (stored && stored.startsWith("file://")) return stored;
  } catch {
    // ignore storage failures in restricted contexts
  }
  return null;
}

/**
 * Detect whether the app is running inside a native/mobile shell that supports
 * switching the configured server origin. Returns null in normal Web/PWA browsers.
 */
export function getMobileShell(): MobileShellBridge | null {
  if (typeof window === "undefined") return null;
  const native = window.TimesheetShell;
  if (native && typeof native.openServerSetup === "function") {
    return {
      getServerOrigin: () => {
        try {
          return (native.getServerOrigin?.() || window.location.origin).replace(/\/+$/, "");
        } catch {
          return window.location.origin;
        }
      },
      openServerSetup: () => native.openServerSetup!(),
    };
  }
  const setupUrl = readShellSetupUrl();
  if (setupUrl) {
    return {
      getServerOrigin: () => window.location.origin,
      openServerSetup: () => {
        const sep = setupUrl.includes("?") ? "&" : "?";
        window.location.assign(
          `${setupUrl}${sep}switch=1&current=${encodeURIComponent(window.location.origin)}`,
        );
      },
    };
  }
  return null;
}

/**
 * Mobile-shell-only "Switch server" footer row (hidden in normal Web/PWA).
 * Shows the current server origin (LTR monospace secondary text) + outlined "Switch server" button.
 */
export function ServerSwitchBar({ variant }: { variant: "login" | "settings" }) {
  const shell = getMobileShell();
  if (!shell) return null;

  const origin = shell.getServerOrigin();
  const row = h(
    "div",
    { class: variant === "login" ? "shell-switch login-foot" : "setrow shell-switch" },
    h(
      "div",
      { class: "txt" },
      variant === "settings" ? h("h3", () => SHELL_COPY.label) : null,
      h("p", { class: "shell-origin", dir: "ltr" }, origin),
    ),
    h(
      "div",
      { class: "act" },
      h(
        "button",
        {
          type: "button",
          class: "btn ghost sm",
          onClick: () => shell.openServerSetup(),
        },
        () => SHELL_COPY.switchServer,
      ),
    ),
  );

  if (variant === "settings") {
    return h(
      "section",
      { class: "card", "aria-labelledby": "acct-server" },
      h("h2", { id: "acct-server" }, () => SHELL_COPY.label),
      row,
    );
  }
  return row;
}
