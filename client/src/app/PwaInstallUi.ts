import { h, onCleanup, signal, type ReadonlySignal } from "signal-dom";

import { createLocaleProxy, useLocale, type ResolvedLocale } from "../locale";
import { Sheet } from "./ui";
import {
  bannerStage,
  closeGuide,
  declineNative,
  dismissBanner,
  entryStage,
  getPwaSnapshot,
  nativeDownloadUrl,
  runWebInstall,
  subscribePwa,
  type InstallStage,
  type PwaSnapshot,
} from "./pwaInstall";

const PWA_ZH_CN = {
  bannerTitle: "添加到桌面，像应用一样打开",
  bannerBody: "从桌面图标直接进入打卡页，独立窗口显示。",
  install: "安装应用",
  never: "不再提示",
  nativeTitle: "下载应用，像应用一样打开",
  nativeBody: "安装原生应用，或选择暂不安装后添加到桌面。",
  download: "下载应用",
  skipNative: "暂不安装",
  rowTitle: "桌面应用",
  rowNote: "把 MKPM 账本添加到桌面，像应用一样从桌面图标打开。",
  rowNativeNote: "下载原生应用，或添加到桌面，像应用一样从桌面图标打开。",
  addToDesktop: "添加到桌面",
  running: "已作为桌面应用运行",
  guideTitle: "添加到主屏幕",
  guideLede: "在 Safari 里分两步，把 MKPM 账本放到主屏幕。",
  step1n: "第 1 步",
  step1: "点底部「分享」按钮",
  step2n: "第 2 步",
  step2: "选择「添加到主屏幕」",
  mac: "macOS Safari：菜单栏点「文件」→「添加到程序坞」",
  gotIt: "知道了",
  menuTitle: "添加到桌面",
  menuBody: "打开浏览器菜单，选择「安装应用」或「添加到主屏幕」。",
} as const;

export type PwaCopy = { [K in keyof typeof PWA_ZH_CN]: string };

const PWA_ZH_HK: PwaCopy = {
  bannerTitle: "加至主畫面，像應用一樣打開",
  bannerBody: "從桌面圖示直接進入打卡頁，獨立視窗顯示。",
  install: "安裝應用",
  never: "不再提示",
  nativeTitle: "下載應用，像應用一樣打開",
  nativeBody: "安裝原生應用，或選擇暫不安裝後加至主畫面。",
  download: "下載應用",
  skipNative: "暫不安裝",
  rowTitle: "桌面應用",
  rowNote: "把 MKPM 帳本加至桌面，像應用一樣從桌面圖示打開。",
  rowNativeNote: "下載原生應用，或加至桌面，像應用一樣從桌面圖示打開。",
  addToDesktop: "加至桌面",
  running: "已作為桌面應用運行",
  guideTitle: "加至主畫面",
  guideLede: "在 Safari 內只需兩步，即可把 MKPM 帳本放到主畫面。",
  step1n: "第 1 步",
  step1: "點選底部「分享」按鈕",
  step2n: "第 2 步",
  step2: "選擇「加入主畫面」",
  mac: "macOS Safari：選單列點「檔案」→「加至 Dock」",
  gotIt: "知道了",
  menuTitle: "加至桌面",
  menuBody: "打開瀏覽器選單，選擇「安裝應用」或「加入主畫面」。",
};

const PWA_EN_GB: PwaCopy = {
  bannerTitle: "Add to Home Screen for quick access",
  bannerBody: "Launch straight into the clock screen in a standalone window.",
  install: "Install app",
  never: "Dismiss",
  nativeTitle: "Download the native app",
  nativeBody: "Install the native app, or skip to add the web app to your home screen.",
  download: "Download app",
  skipNative: "Not now",
  rowTitle: "App installation",
  rowNote: "Add MKPM Timesheet to your home screen to open it like a native app.",
  rowNativeNote: "Download the native app or add MKPM Timesheet to your home screen.",
  addToDesktop: "Add to Home Screen",
  running: "Running as an installed app",
  guideTitle: "Add to Home Screen",
  guideLede: "Two steps in Safari to put MKPM Timesheet on your home screen.",
  step1n: "Step 1",
  step1: "Tap the Share button at the bottom",
  step2n: "Step 2",
  step2: "Choose Add to Home Screen",
  mac: "macOS Safari: File → Add to Dock",
  gotIt: "Got it",
  menuTitle: "Add to Home Screen",
  menuBody: "Open your browser menu and choose Install app or Add to Home Screen.",
};

const PWA_HI: PwaCopy = {
  bannerTitle: "होम स्क्रीन पर जोड़ें, ऐप की तरह खोलें",
  bannerBody: "होम स्क्रीन आइकन से सीधे हाज़िरी पृष्ठ खोलें।",
  install: "ऐप इंस्टॉल करें",
  never: "फिर न दिखाएँ",
  nativeTitle: "ऐप डाउनलोड करें",
  nativeBody: "मूल ऐप इंस्टॉल करें या होम स्क्रीन पर वेब ऐप जोड़ें।",
  download: "ऐप डाउनलोड करें",
  skipNative: "अभी नहीं",
  rowTitle: "डेस्कटॉप ऐप",
  rowNote: "MKPM कार्य समय बही को होम स्क्रीन पर जोड़ें और ऐप की तरह खोलें।",
  rowNativeNote: "मूल ऐप डाउनलोड करें या होम स्क्रीन पर जोड़ें।",
  addToDesktop: "होम स्क्रीन पर जोड़ें",
  running: "इंस्टॉल ऐप के रूप में चल रहा है",
  guideTitle: "होम स्क्रीन पर जोड़ें",
  guideLede: "Safari में दो आसान चरणों से होम स्क्रीन पर जोड़ें।",
  step1n: "चरण 1",
  step1: "नीचे दिए Share बटन पर टैप करें",
  step2n: "चरण 2",
  step2: "Add to Home Screen चुनें",
  mac: "macOS Safari: File → Add to Dock",
  gotIt: "समझ गया",
  menuTitle: "होम स्क्रीन पर जोड़ें",
  menuBody: "ब्राउज़र मेनू खोलें और Install app या Add to Home Screen चुनें।",
};

const PWA_UR: PwaCopy = {
  bannerTitle: "فوری رسائی کے لیے ہوم اسکرین پر شامل کریں",
  bannerBody: "براہِ راست حاضری کے صفحے پر کھلنے والی آزاد ایپ کے طور پر چلائیں۔",
  install: "ایپ انسٹال کریں",
  never: "بعد میں",
  nativeTitle: "موبائل ایپ ڈاؤن لوڈ کریں",
  nativeBody: "موبائل ایپ انسٹال کریں یا ویب ایپ کو ہوم اسکرین پر شامل کریں۔",
  download: "ایپ ڈاؤن لوڈ کریں",
  skipNative: "ابھی نہیں",
  rowTitle: "ایپ انسٹالیشن",
  rowNote: "MKPM ٹائم شیٹ کو ہوم اسکرین پر شامل کریں اور ایپ کی طرح کھولیں۔",
  rowNativeNote: "موبائل ایپ ڈاؤن لوڈ کریں یا ہوم اسکرین پر شامل کریں۔",
  addToDesktop: "ہوم اسکرین پر شامل کریں",
  running: "انسٹال شدہ ایپ کے طور پر جاری ہے",
  guideTitle: "ہوم اسکرین پر شامل کریں",
  guideLede: "Safari میں دو آسان مراحل سے MKPM ٹائم شیٹ کو ہوم اسکرین پر شامل کریں۔",
  step1n: "مرحلہ 1",
  step1: "نیچے شیئر بٹن پر ٹیپ کریں",
  step2n: "مرحلہ 2",
  step2: "Add to Home Screen منتخب کریں",
  mac: "macOS Safari: File ← Add to Dock",
  gotIt: "سمجھ گیا",
  menuTitle: "ہوم اسکرین پر شامل کریں",
  menuBody: "براؤزر مینو کھولیں اور Install app یا Add to Home Screen منتخب کریں۔",
};

export const PWA_COPY_BY_LOCALE: Record<ResolvedLocale, PwaCopy> = {
  "zh-CN": PWA_ZH_CN,
  "zh-HK": PWA_ZH_HK,
  "en-GB": PWA_EN_GB,
  hi: PWA_HI,
  ur: PWA_UR,
};

export const PWA_COPY: PwaCopy = createLocaleProxy(PWA_COPY_BY_LOCALE);

function usePwa(): ReadonlySignal<PwaSnapshot> {
  const snap = signal<PwaSnapshot>(getPwaSnapshot());
  const unsub = subscribePwa(() => snap.set(getPwaSnapshot()));
  onCleanup(unsub);
  return snap;
}

function stageInput(s: PwaSnapshot) {
  return {
    platform: s.platform,
    standalone: s.standalone,
    appDownloadUrl: s.appDownloadUrl,
    harmonyDownloadUrl: s.harmonyDownloadUrl,
    ubuntuDownloadUrl: s.ubuntuDownloadUrl,
    nativeDeclined: s.nativeDeclined,
    installed: s.installed,
  };
}

function PwaMark({ size }: { size: number }) {
  return h(
    "svg",
    { class: "pwa-mark", width: size, height: size, viewBox: "0 0 32 32", "aria-hidden": "true" },
    h("rect", { width: "32", height: "32", fill: "#0A0C0E" }),
    h("path", { d: "M4.5 4.5H27.5V27.5H4.5Z", fill: "none", stroke: "#F4F4F2", "stroke-width": "3" }),
    h("path", { d: "M16 16V9.5M16 16H22", fill: "none", stroke: "#E8913C", "stroke-width": "3" }),
    h("rect", { x: "14.5", y: "14.5", width: "3", height: "3", fill: "#F4F4F2" }),
  );
}

function NativeDownloadLink({ url, small }: { url: string; small?: boolean }) {
  return h("a", { class: small ? "btn sm" : "btn ghost sm", href: url, rel: "noopener" }, () => PWA_COPY.download);
}

/** pwa-41a: dismissible install notice on the clock page. */
export function InstallBanner() {
  const pwa = usePwa();
  return () => {
    useLocale();
    const s = pwa();
    const stage: InstallStage = bannerStage({ ...stageInput(s), dismissed: s.dismissed });
    if (stage === "hidden") return null;
    const downloadUrl = nativeDownloadUrl(s);
    const native = stage === "native" && !!downloadUrl;
    return h(
      "aside",
      { class: "notice pwa-notice", role: "region", "aria-label": PWA_COPY.addToDesktop, "data-stage": stage },
      PwaMark({ size: 28 }),
      h(
        "div",
        { class: "pwa-notice-txt" },
        h("b", native ? PWA_COPY.nativeTitle : PWA_COPY.bannerTitle),
        h("span", native ? PWA_COPY.nativeBody : PWA_COPY.bannerBody),
      ),
      h(
        "div",
        { class: "pwa-notice-act" },
        native
          ? [
              NativeDownloadLink({ url: downloadUrl!, small: true }),
              h("button", { type: "button", class: "btn ghost sm", onClick: declineNative }, PWA_COPY.skipNative),
            ]
          : [
              h("button", { type: "button", class: "btn sm", onClick: () => void runWebInstall() }, PWA_COPY.install),
              h("button", { type: "button", class: "btn ghost sm", onClick: dismissBanner }, PWA_COPY.never),
            ],
      ),
    );
  };
}

/** pwa-41c: permanent 桌面应用 row on the account page, under 登录状态超时. */
export function DesktopAppRow() {
  const pwa = usePwa();
  return () => {
    useLocale();
    const s = pwa();
    const stage = entryStage(stageInput(s));
    const downloadUrl = nativeDownloadUrl(s);
    const native = stage === "native" && !!downloadUrl;
    return h(
      "div",
      { class: "setrow pwa-row", "data-stage": s.standalone ? "standalone" : stage },
      h(
        "div",
        { class: "txt" },
        h("h3", PWA_COPY.rowTitle),
        s.standalone
          ? h("p", { class: "pwa-standalone" }, PWA_COPY.running)
          : h("p", { class: "note" }, native ? PWA_COPY.rowNativeNote : PWA_COPY.rowNote),
      ),
      !s.standalone && stage !== "hidden"
        ? h(
            "div",
            { class: "act pwa-row-act" },
            native
              ? [
                  NativeDownloadLink({ url: downloadUrl! }),
                  h("button", { type: "button", class: "btn ghost sm", onClick: () => void runWebInstall() }, PWA_COPY.addToDesktop),
                ]
              : h("button", { type: "button", class: "btn ghost sm", onClick: () => void runWebInstall() }, PWA_COPY.addToDesktop),
          )
        : null,
    );
  };
}

/** pwa-41b: WebKit two-step guide (and the browser-menu explanation for engines without an install prompt). */
export function InstallGuide() {
  const pwa = usePwa();
  return () => {
    useLocale();
    const s = pwa();
    if (!s.guide || s.standalone) return null;
    if (s.guide === "menu") {
      return Sheet({
        label: () => PWA_COPY.menuTitle,
        onClose: closeGuide,
        dialogClassName: "pwa-guide",
        children: [
          h("div", { class: "sheet-title pwa-guide-head" }, PwaMark({ size: 36 }), h("h2", PWA_COPY.menuTitle)),
          h("p", { class: "pwa-guide-lede" }, PWA_COPY.menuBody),
          h("div", { class: "actions end" }, h("button", { type: "button", class: "btn", onClick: closeGuide }, PWA_COPY.gotIt)),
        ],
      });
    }
    return Sheet({
      label: () => PWA_COPY.guideTitle,
      onClose: closeGuide,
      dialogClassName: "pwa-guide",
      children: [
        h("div", { class: "sheet-title pwa-guide-head" }, PwaMark({ size: 36 }), h("h2", PWA_COPY.guideTitle)),
        h("p", { class: "pwa-guide-lede" }, PWA_COPY.guideLede),
        h(
          "ol",
          { class: "pwa-steps" },
          h(
            "li",
            h(
              "span",
              { class: "pwa-step-ico" },
              h(
                "svg",
                { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
                h("path", { d: "M12 3.5v11" }),
                h("path", { d: "M8.5 7L12 3.5 15.5 7" }),
                h("path", { d: "M8 10H5.5v10.5h13V10H16" }),
              ),
            ),
            h("span", { class: "pwa-step-txt" }, h("span", { class: "pwa-step-n" }, PWA_COPY.step1n), PWA_COPY.step1),
          ),
          h(
            "li",
            h(
              "span",
              { class: "pwa-step-ico" },
              h(
                "svg",
                { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
                h("rect", { x: "3.5", y: "3.5", width: "17", height: "17" }),
                h("path", { d: "M12 8v8M8 12h8" }),
              ),
            ),
            h("span", { class: "pwa-step-txt" }, h("span", { class: "pwa-step-n" }, PWA_COPY.step2n), PWA_COPY.step2),
          ),
        ),
        h("p", { class: "pwa-mac" }, PWA_COPY.mac),
        h("div", { class: "actions end" }, h("button", { type: "button", class: "btn", onClick: closeGuide }, PWA_COPY.gotIt)),
      ],
    });
  };
}
