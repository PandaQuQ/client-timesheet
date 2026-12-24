import "../test-dom";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, screen, waitFor } from "../test-dom";
import { renderApp } from "./test-support";
import {
  bannerStage,
  detectPlatform,
  entryStage,
  PWA_DISMISS_KEY,
  resetPwaForTests,
  setAppDownloadUrl,
  setHarmonyDownloadUrl,
  setUbuntuDownloadUrl,
  PWA_CONFIG,
} from "./pwaInstall";

const UA = {
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  ubuntuTouch: "Mozilla/5.0 (Linux; Ubuntu 16.04 like Android 9) AppleWebKit/537.36 Chrome/87.0.4280.144 Mobile Safari/537.36",
  ubuntuDesktop: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  harmonyOld: "Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.5735.196 HuaweiBrowser/14.0.5.302 Mobile Safari/537.36",
  harmony: "Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile HuaweiBrowser/5.0",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  winEdge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
};

function setUA(ua: string, touch = 0) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
  Object.defineProperty(window.navigator, "maxTouchPoints", { value: touch, configurable: true });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetPwaForTests();
  setUA(UA.winEdge);
});

const banner = () => document.querySelector("aside.pwa-notice") as HTMLElement | null;
const row = () => document.querySelector(".pwa-row") as HTMLElement | null;
const guide = () => screen.queryByRole("dialog", { name: "添加到主屏幕" });

async function clockReady() {
  await waitFor(() => assert.ok(document.querySelector("main.shell h1")));
}

function fireInstallPrompt() {
  let prompted = 0;
  const ev = new Event("beforeinstallprompt", { cancelable: true }) as Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
  ev.prompt = async () => {
    prompted++;
  };
  ev.userChoice = Promise.resolve({ outcome: "accepted" });
  act(() => {
    window.dispatchEvent(ev);
  });
  return { ev, prompted: () => prompted };
}

test("platform detection follows the wireframe rules", () => {
  assert.equal(detectPlatform({ userAgent: UA.android }), "android");
  assert.equal(detectPlatform({ userAgent: UA.harmony }), "harmony-next");
  assert.equal(detectPlatform({ userAgent: UA.harmonyOld }), "harmony");
  assert.equal(detectPlatform({ userAgent: UA.ubuntuTouch }), "ubuntu-touch");
  assert.equal(detectPlatform({ userAgent: UA.ubuntuDesktop }), "other");
  assert.equal(detectPlatform({ userAgent: UA.iphone }), "ios");
  assert.equal(detectPlatform({ userAgent: UA.macSafari, maxTouchPoints: 5 }), "ios");
  assert.equal(detectPlatform({ userAgent: UA.macSafari, maxTouchPoints: 0 }), "mac-safari");
  assert.equal(detectPlatform({ userAgent: UA.macChrome }), "other");
  assert.equal(detectPlatform({ userAgent: UA.winEdge }), "other");
});

test("state machine: standalone and installed hide everything; dismissal only hides the banner", () => {
  const base = { platform: "android" as const, standalone: false, appDownloadUrl: null, nativeDeclined: false, installed: false };
  assert.equal(bannerStage({ ...base, dismissed: false }), "web");
  assert.equal(bannerStage({ ...base, dismissed: true }), "hidden");
  assert.equal(entryStage(base), "web");
  assert.equal(bannerStage({ ...base, standalone: true, dismissed: false }), "hidden");
  assert.equal(entryStage({ ...base, standalone: true }), "hidden");
  assert.equal(entryStage({ ...base, installed: true }), "hidden");
});

test("state machine: Android / HarmonyOS native offer only with appDownloadUrl, decline falls back to Web", () => {
  for (const platform of ["android", "harmony"] as const) {
    const base = { platform, standalone: false, nativeDeclined: false, installed: false, dismissed: false };
    assert.equal(bannerStage({ ...base, appDownloadUrl: null }), "web");
    assert.equal(bannerStage({ ...base, appDownloadUrl: "" }), "web");
    assert.equal(bannerStage({ ...base, appDownloadUrl: "/download/app.apk" }), "native");
    assert.equal(bannerStage({ ...base, appDownloadUrl: "/download/app.apk", nativeDeclined: true }), "web");
  }
  for (const platform of ["ios", "mac-safari", "other"] as const) {
    assert.equal(entryStage({ platform, standalone: false, appDownloadUrl: "/download/app.apk", nativeDeclined: false, installed: false }), "web");
  }
});

test("state machine: HarmonyOS NEXT offers only harmonyDownloadUrl and never the APK", () => {
  const base = { platform: "harmony-next" as const, standalone: false, nativeDeclined: false, installed: false, dismissed: false };
  assert.equal(bannerStage({ ...base, appDownloadUrl: "/download/app.apk", harmonyDownloadUrl: null }), "web");
  assert.equal(bannerStage({ ...base, appDownloadUrl: "/download/app.apk", harmonyDownloadUrl: "" }), "web");
  assert.equal(bannerStage({ ...base, appDownloadUrl: null, harmonyDownloadUrl: "/download/app.hap" }), "native");
  assert.equal(bannerStage({ ...base, appDownloadUrl: null, harmonyDownloadUrl: "/download/app.hap", nativeDeclined: true }), "web");
  for (const platform of ["android", "harmony"] as const) {
    assert.equal(entryStage({ platform, standalone: false, appDownloadUrl: null, harmonyDownloadUrl: "/download/app.hap", nativeDeclined: false, installed: false }), "web");
  }
});

test("clock page shows the dismissible banner; 不再提示 hides it and persists in localStorage", async () => {
  resetPwaForTests();
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  assert.ok(screen.getByText("添加到桌面，像应用一样打开"));
  fireEvent.click(screen.getByRole("button", { name: "不再提示" }));
  await waitFor(() => assert.equal(banner(), null));
  assert.equal(window.localStorage.getItem(PWA_DISMISS_KEY), "1");
  cleanup();
  renderApp("10a");
  await clockReady();
  assert.equal(banner(), null);
  // the permanent account entry is still there
});

test("standalone mode hides the banner and the account row shows 已作为桌面应用运行", async () => {
  resetPwaForTests({ standalone: true });
  const t = renderApp("10a");
  await clockReady();
  assert.equal(banner(), null);
  t.go("#/account");
  await waitFor(() => assert.ok(row()));
  assert.match(row()!.textContent ?? "", /已作为桌面应用运行/);
  assert.equal(screen.queryByRole("button", { name: "添加到桌面" }), null);
});

test("Chromium: 安装应用 calls the saved beforeinstallprompt prompt()", async () => {
  resetPwaForTests();
  setUA(UA.winEdge);
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  const p = fireInstallPrompt();
  assert.equal(p.ev.defaultPrevented, true);
  fireEvent.click(screen.getByRole("button", { name: "安装应用" }));
  await waitFor(() => assert.equal(p.prompted(), 1));
  assert.equal(guide(), null);
});

test("Chromium without a prompt event opens the browser-menu explanation", async () => {
  resetPwaForTests();
  setUA(UA.macChrome);
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  fireEvent.click(screen.getByRole("button", { name: "安装应用" }));
  await waitFor(() => assert.ok(screen.getByRole("dialog", { name: "添加到桌面" })));
  fireEvent.click(screen.getByRole("button", { name: "知道了" }));
  await waitFor(() => assert.equal(screen.queryByRole("dialog", { name: "添加到桌面" }), null));
});

for (const [name, ua, touch] of [["iOS", UA.iphone, 5], ["macOS Safari", UA.macSafari, 0]] as const) {
  test(name + ": 安装应用 opens the two-step guide sheet", async () => {
    resetPwaForTests();
    setUA(ua, touch);
    renderApp("10a");
    await clockReady();
    await waitFor(() => assert.ok(banner()));
    fireEvent.click(screen.getByRole("button", { name: "安装应用" }));
    await waitFor(() => assert.ok(guide()));
    const d = guide()!;
    assert.match(d.textContent ?? "", /第 1 步/);
    assert.match(d.textContent ?? "", /点底部「分享」按钮/);
    assert.match(d.textContent ?? "", /第 2 步/);
    assert.match(d.textContent ?? "", /选择「添加到主屏幕」/);
    assert.match(d.textContent ?? "", /macOS Safari：菜单栏点「文件」→「添加到程序坞」/);
    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    await waitFor(() => assert.equal(guide(), null));
  });
}

test("account page has the permanent 桌面应用 row; iOS opens the guide from 添加到桌面", async () => {
  resetPwaForTests();
  setUA(UA.iphone, 5);
  window.localStorage.setItem(PWA_DISMISS_KEY, "1");
  renderApp("v111-37a");
  await waitFor(() => assert.ok(row()));
  assert.ok(screen.getByText("桌面应用"));
  const prefs = document.querySelector('[aria-labelledby="acct-prefs"]')!;
  assert.ok(prefs.contains(row()));
  fireEvent.click(screen.getByRole("button", { name: "添加到桌面" }));
  await waitFor(() => assert.ok(guide()));
});

for (const [name, ua] of [["Android", UA.android], ["HarmonyOS 4", UA.harmonyOld]] as const) {
  test(name + ": v2.0 appDownloadUrl offers the native download first, 暂不安装 falls back to Web install", async () => {
    resetPwaForTests();
    setUA(ua);
    setAppDownloadUrl("/download/uksev.apk");
    renderApp("10a");
    await clockReady();
    await waitFor(() => assert.ok(banner()));
    assert.equal(banner()!.getAttribute("data-stage"), "native");
    const link = screen.getByRole("link", { name: "下载应用" }) as HTMLAnchorElement;
    assert.equal(link.getAttribute("href"), "/download/uksev.apk");
    assert.equal(screen.queryByRole("button", { name: "安装应用" }), null);
    fireEvent.click(screen.getByRole("button", { name: "暂不安装" }));
    await waitFor(() => assert.equal(banner()!.getAttribute("data-stage"), "web"));
    assert.ok(screen.getByRole("button", { name: "安装应用" }));
    assert.ok(screen.getByRole("button", { name: "不再提示" }));
  });

  test(name + ": v1.x with no appDownloadUrl goes straight to the Web install banner", async () => {
    resetPwaForTests();
    setUA(ua);
    renderApp("10a");
    await clockReady();
    await waitFor(() => assert.ok(banner()));
    assert.equal(banner()!.getAttribute("data-stage"), "web");
    assert.equal(screen.queryByRole("link", { name: "下载应用" }), null);
  });
}

test("HarmonyOS NEXT: HAP link comes from harmonyDownloadUrl, and an APK-only config falls back to the Web install banner", async () => {
  resetPwaForTests();
  setUA(UA.harmony);
  setAppDownloadUrl("/download/uksev.apk");
  setHarmonyDownloadUrl("/download/uksev.hap");
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  assert.equal(banner()!.getAttribute("data-stage"), "native");
  const link = screen.getByRole("link", { name: "下载应用" }) as HTMLAnchorElement;
  assert.equal(link.getAttribute("href"), "/download/uksev.hap");
  cleanup();

  resetPwaForTests();
  setUA(UA.harmony);
  setAppDownloadUrl("/download/uksev.apk");
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  assert.equal(banner()!.getAttribute("data-stage"), "web");
  assert.equal(screen.queryByRole("link", { name: "下载应用" }), null);
  assert.equal(document.querySelector('a[href="/download/uksev.apk"]'), null);
});

test("state machine: Ubuntu Touch offers only ubuntuDownloadUrl and never the APK or HAP", () => {
  const base = { platform: "ubuntu-touch" as const, standalone: false, nativeDeclined: false, installed: false, dismissed: false };
  assert.equal(bannerStage({ ...base, appDownloadUrl: "/download/app.apk", harmonyDownloadUrl: "/download/app.hap", ubuntuDownloadUrl: null }), "web");
  assert.equal(bannerStage({ ...base, appDownloadUrl: null, ubuntuDownloadUrl: "/download/app.click" }), "native");
  assert.equal(bannerStage({ ...base, appDownloadUrl: null, ubuntuDownloadUrl: "/download/app.click", nativeDeclined: true }), "web");
});

test("Ubuntu Touch: download link comes from ubuntuDownloadUrl, and an APK-only config falls back to the Web install banner", async () => {
  resetPwaForTests();
  setUA(UA.ubuntuTouch);
  setAppDownloadUrl("/download/uksev.apk");
  setUbuntuDownloadUrl("/download/uksev.click");
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  assert.equal(banner()!.getAttribute("data-stage"), "native");
  const link = screen.getByRole("link", { name: "下载应用" }) as HTMLAnchorElement;
  assert.equal(link.getAttribute("href"), "/download/uksev.click");
  cleanup();

  resetPwaForTests();
  setUA(UA.ubuntuTouch);
  setAppDownloadUrl("/download/uksev.apk");
  setHarmonyDownloadUrl("/download/uksev.hap");
  renderApp("10a");
  await clockReady();
  await waitFor(() => assert.ok(banner()));
  assert.equal(banner()!.getAttribute("data-stage"), "web");
  assert.equal(screen.queryByRole("link", { name: "下载应用" }), null);
});

test("manifest, icons and the service worker ship; the worker never caches and never touches /api responses", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const pub = path.join(root, "public");
  const manifest = JSON.parse(fs.readFileSync(path.join(pub, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.background_color, "#0A0C0E");
  assert.equal(manifest.theme_color, "#0A0C0E");
  assert.deepEqual(
    manifest.icons.map((i: { src: string; sizes: string; purpose: string }) => [i.src, i.sizes, i.purpose]),
    [["/icon-192.png", "192x192", "any"], ["/icon-512.png", "512x512", "any"], ["/icon-512-maskable.png", "512x512", "maskable"]],
  );
  for (const f of ["icon-192.png", "icon-512.png", "icon-512-maskable.png", "apple-touch-icon-180.png"]) assert.ok(fs.existsSync(path.join(pub, f)), f);
  assert.match(fs.readFileSync(path.join(pub, "favicon.svg"), "utf8"), /#E8913C/);
  const sw = fs.readFileSync(path.join(pub, "sw.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(sw, /caches\.(open|match)|cache\.(put|add)/);
  assert.doesNotMatch(sw, /respondWith/);
  for (const html of ["index.html", "login/index.html", "register/index.html", "redeem/index.html", "s/index.html"]) {
    const h = fs.readFileSync(path.join(root, html), "utf8");
    assert.match(h, /rel="manifest" href="\/manifest.webmanifest"/, html);
    assert.match(h, /apple-touch-icon/, html);
    assert.match(h, /viewport-fit=cover/, html);
    assert.match(h, /name="theme-color" content="#F4F4F2"/, html);
    assert.match(h, /name="theme-color" content="#0A0C0E"/, html);
  }
});

test("App wires valid HTTPS appDownloadUrl from GET /api/config into setAppDownloadUrl() and rejects invalid/null", async () => {
  const { parseAppDownloadUrl } = await import("../api/config");
  const { PWA_CONFIG } = await import("./pwaInstall");
  assert.equal(parseAppDownloadUrl("https://downloads.example.com/app.apk"), "https://downloads.example.com/app.apk");
  assert.equal(parseAppDownloadUrl("http://insecure.example.com/app.apk"), null);
  assert.equal(parseAppDownloadUrl("javascript:alert(1)"), null);
  assert.equal(parseAppDownloadUrl(null), null);
  assert.equal(parseAppDownloadUrl(""), null);

  setAppDownloadUrl(null);
  renderApp("10a", {
    setup: (b) => {
      const origFetch = b.fetch;
      b.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/api/config")) {
          return new Response(JSON.stringify({ appName: "工时账本", turnstileSiteKey: "", appDownloadUrl: "https://downloads.example.com/ledger.apk" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return origFetch(input, init);
      };
    },
  });
  await screen.findByRole("button", { name: "上班打卡" });
  await waitFor(() => assert.equal(PWA_CONFIG.appDownloadUrl, "https://downloads.example.com/ledger.apk"));
  setAppDownloadUrl(null);
});

test("App wires valid HTTPS ubuntuDownloadUrl from GET /api/config and rejects non-HTTPS values", async () => {
  const load = async (ubuntuDownloadUrl: unknown) => {
    resetPwaForTests();
    renderApp("10a", {
      setup: (b) => {
        const origFetch = b.fetch;
        b.fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.endsWith("/api/config")) {
            return new Response(JSON.stringify({ appName: "工时账本", turnstileSiteKey: "", ubuntuDownloadUrl }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return origFetch(input, init);
        };
      },
    });
    await screen.findByRole("button", { name: "上班打卡" });
  };
  await load("https://downloads.example.com/uksev.click");
  await waitFor(() => assert.equal(PWA_CONFIG.ubuntuDownloadUrl, "https://downloads.example.com/uksev.click"));
  cleanup();
  await load("javascript:alert(1)");
  await waitFor(() => assert.ok(document.querySelector("main.shell h1")));
  assert.equal(PWA_CONFIG.ubuntuDownloadUrl, null);
});

test("App wires valid HTTPS harmonyDownloadUrl from GET /api/config and rejects non-HTTPS values", async () => {
  const load = async (harmonyDownloadUrl: unknown) => {
    resetPwaForTests();
    renderApp("10a", {
      setup: (b) => {
        const origFetch = b.fetch;
        b.fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.endsWith("/api/config")) {
            return new Response(JSON.stringify({ appName: "工时账本", turnstileSiteKey: "", appDownloadUrl: null, harmonyDownloadUrl }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return origFetch(input, init);
        };
      },
    });
    await screen.findByRole("button", { name: "上班打卡" });
  };
  await load("https://downloads.example.com/entry-default-signed.hap");
  await waitFor(() => assert.equal(PWA_CONFIG.harmonyDownloadUrl, "https://downloads.example.com/entry-default-signed.hap"));
  cleanup();
  await load("http://insecure.example.com/entry-default-signed.hap");
  await waitFor(() => assert.ok(document.querySelector("main.shell h1")));
  assert.equal(PWA_CONFIG.harmonyDownloadUrl, null);
});

test("settings DesktopAppRow offers Download app and Add to home screen directly without Not now", async () => {
  resetPwaForTests();
  setUA(UA.android);
  setAppDownloadUrl("/download/uksev.apk");
  renderApp("10a", { hash: "#/account" });
  await screen.findByText("桌面应用");
  const row = document.querySelector(".pwa-row") as HTMLElement;
  assert.ok(row);
  const link = row.querySelector('a[href="/download/uksev.apk"]');
  assert.ok(link);
  assert.equal(link.textContent, "下载应用");
  const buttons = [...row.querySelectorAll("button")].map((b) => b.textContent);
  assert.deepEqual(buttons, ["添加到桌面"]);
  assert.equal(row.textContent?.includes("暂不安装"), false);
});
