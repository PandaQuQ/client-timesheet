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
    | "test"
    | "testing"
    | "connect"
    | "checking"
    | "invalidFormat"
    | "verifiedServer"
    | "notTimesheetServer"
    | "unreachable"
    | "switchServer",
    string
  >
>({
  "zh-CN": {
    title: "连接服务器",
    label: "服务器地址",
    subtitle: "输入服务器域名或 IP:端口",
    test: "检测",
    testing: "检测中…",
    connect: "连接",
    checking: "正在验证连接…",
    invalidFormat: "请输入有效的服务器地址",
    verifiedServer: "已确认工时账本服务器 · v{version}",
    notTimesheetServer: "该地址可访问，但不是工时账本服务器",
    unreachable: "无法连接到该地址，请检查域名、IP 或网络",
    switchServer: "切换服务器",
  },
  "zh-HK": {
    title: "連接伺服器",
    label: "伺服器地址",
    subtitle: "輸入伺服器域名或 IP:連接埠",
    test: "檢測",
    testing: "檢測中…",
    connect: "連接",
    checking: "正在驗證連接…",
    invalidFormat: "請輸入有效的伺服器地址",
    verifiedServer: "已確認工時賬本伺服器 · v{version}",
    notTimesheetServer: "該地址可存取，但不是工時賬本伺服器",
    unreachable: "無法連接到該地址，請檢查域名、IP 或網絡",
    switchServer: "切換伺服器",
  },
  "en-GB": {
    title: "Connect to server",
    label: "Server address",
    subtitle: "Enter server domain or IP:port",
    test: "Test",
    testing: "Testing…",
    connect: "Connect",
    checking: "Checking connection…",
    invalidFormat: "Enter a valid server address",
    verifiedServer: "Verified timesheet server · v{version}",
    notTimesheetServer: "Reachable, but not a timesheet server",
    unreachable: "Cannot reach address. Check domain, IP, or network.",
    switchServer: "Switch server",
  },
  hi: {
    title: "सर्वर से कनेक्ट करें",
    label: "सर्वर पता",
    subtitle: "सर्वर डोमेन या IP:पोर्ट दर्ज करें",
    test: "जाँचें",
    testing: "जाँच हो रही है…",
    connect: "कनेक्ट करें",
    checking: "कनेक्शन जांचा जा रहा है…",
    invalidFormat: "कृपया मान्य सर्वर पता दर्ज करें",
    verifiedServer: "सत्यापित टाइमशीट सर्वर · v{version}",
    notTimesheetServer: "पता उपलब्ध है, पर यह टाइमशीट सर्वर नहीं है",
    unreachable: "इस पते से कनेक्ट नहीं हो सका। डोमेन, IP या नेटवर्क जांचें।",
    switchServer: "सर्वर बदलें",
  },
  ur: {
    title: "سرور سے منسلک ہوں",
    label: "سرور کا پتہ",
    subtitle: "سرور کا ڈومین یا IP:پورٹ درج کریں",
    test: "جانچیں",
    testing: "جانچ جاری ہے…",
    connect: "منسلک ہوں",
    checking: "کنکشن چیک کیا جا رہا ہے…",
    invalidFormat: "براہ کرم درست سرور پتہ درج کریں",
    verifiedServer: "تصدیق شدہ ٹائم شیٹ سرور · v{version}",
    notTimesheetServer: "پتہ قابلِ رسائی ہے، مگر یہ ٹائم شیٹ سرور نہیں",
    unreachable: "اس پتے سے کنکشن نہیں ہو سکا۔ ڈومین، IP یا نیٹ ورک چیک کریں۔",
    switchServer: "سرور تبدیل کریں",
  },
} satisfies Record<ResolvedLocale, Record<string, string>>);

function isBareIpv4OrLocalhost(input: string): boolean {
  const hostPart = input.split("/")[0].split(":")[0].toLowerCase();
  if (hostPart === "localhost") return true;
  const m = hostPart.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return [1, 2, 3, 4].every((i) => Number(m[i]) <= 255);
}

/**
 * Normalize and validate a user-entered server domain or IP[:port].
 * - Trims whitespace
 * - Preserves explicit HTTP/HTTPS scheme
 * - Defaults bare IPv4 / localhost to HTTP and bare domain to HTTPS
 * - Rejects other schemes, credentials, empty/invalid hosts, or whitespace inside
 * - Strips trailing slash and returns the canonical origin
 */
export function normalizeServerOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const defaultScheme = isBareIpv4OrLocalhost(trimmed) ? "http:" + "//" : "https:" + "//";
  const withScheme = hasScheme ? trimmed : defaultScheme + trimmed;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname;
  const isLocal = host === "localhost";
  const isValidDomainOrIp = isLocal || (host.includes(".") && !host.startsWith(".") && !host.endsWith(".") && !host.includes(".."));
  if (!host || !isValidDomainOrIp) return null;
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
