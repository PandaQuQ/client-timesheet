import { useSyncExternalStore } from "react";
import type { ResolvedLocale } from "@shared/contract";
import { createLocaleProxy, useLocale } from "../locale";
import { Sheet } from "./ui";
import {
  bannerStage,
  closeGuide,
  declineNative,
  dismissBanner,
  entryStage,
  getPwaSnapshot,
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
  rowNote: "把工时账本添加到桌面，像应用一样从桌面图标打开。",
  rowNativeNote: "下载原生应用，或添加到桌面，像应用一样从桌面图标打开。",
  addToDesktop: "添加到桌面",
  running: "已作为桌面应用运行",
  guideTitle: "添加到主屏幕",
  guideLede: "在 Safari 里分两步，把工时账本放到主屏幕。",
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
  rowNote: "把工時帳本加至桌面，像應用一樣從桌面圖示打開。",
  rowNativeNote: "下載原生應用，或加至桌面，像應用一樣從桌面圖示打開。",
  addToDesktop: "加至桌面",
  running: "已作為桌面應用運行",
  guideTitle: "加至主畫面",
  guideLede: "在 Safari 內只需兩步，即可把工時帳本放到主畫面。",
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
  rowNote: "Add Timesheet to your home screen to open it like a native app.",
  rowNativeNote: "Download the native app or add Timesheet to your home screen.",
  addToDesktop: "Add to Home Screen",
  running: "Running as an installed app",
  guideTitle: "Add to Home Screen",
  guideLede: "Two steps in Safari to put Timesheet on your home screen.",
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
  rowNote: "कार्य समय बही को होम स्क्रीन पर जोड़ें और ऐप की तरह खोलें।",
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

export const PWA_COPY_BY_LOCALE: Record<ResolvedLocale, PwaCopy> = {
  "zh-CN": PWA_ZH_CN,
  "zh-HK": PWA_ZH_HK,
  "en-GB": PWA_EN_GB,
  hi: PWA_HI,
};

export const PWA_COPY: PwaCopy = createLocaleProxy(PWA_COPY_BY_LOCALE);

function usePwa(): PwaSnapshot {
  return useSyncExternalStore(subscribePwa, getPwaSnapshot, getPwaSnapshot);
}

function stageInput(s: PwaSnapshot) {
  return { platform: s.platform, standalone: s.standalone, appDownloadUrl: s.appDownloadUrl, nativeDeclined: s.nativeDeclined, installed: s.installed };
}

/** The UKSEV app mark (favicon artwork), inline so no extra request is needed. */
function PwaMark({ size }: { size: number }) {
  return (
    <svg className="pwa-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" fill="#0A0C0E" />
      <path d="M4.5 4.5H27.5V27.5H4.5Z" fill="none" stroke="#F4F4F2" strokeWidth="3" />
      <path d="M16 16V9.5M16 16H22" fill="none" stroke="#E8913C" strokeWidth="3" />
      <rect x="14.5" y="14.5" width="3" height="3" fill="#F4F4F2" />
    </svg>
  );
}

function NativeDownloadLink({ url, small }: { url: string; small?: boolean }) {
  return (
    <a className={small ? "btn sm" : "btn ghost sm"} href={url} rel="noopener">
      {PWA_COPY.download}
    </a>
  );
}

/** pwa-41a: dismissible install notice on the clock page. */
export function InstallBanner() {
  useLocale();
  const s = usePwa();
  const stage: InstallStage = bannerStage({ ...stageInput(s), dismissed: s.dismissed });
  if (stage === "hidden") return null;
  const native = stage === "native" && !!s.appDownloadUrl;
  return (
    <aside className="notice pwa-notice" role="region" aria-label={PWA_COPY.addToDesktop} data-stage={stage}>
      <PwaMark size={28} />
      <div className="pwa-notice-txt">
        <b>{native ? PWA_COPY.nativeTitle : PWA_COPY.bannerTitle}</b>
        <span>{native ? PWA_COPY.nativeBody : PWA_COPY.bannerBody}</span>
      </div>
      <div className="pwa-notice-act">
        {native ? (
          <>
            <NativeDownloadLink url={s.appDownloadUrl!} small />
            <button type="button" className="btn ghost sm" onClick={declineNative}>
              {PWA_COPY.skipNative}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn sm" onClick={() => void runWebInstall()}>
              {PWA_COPY.install}
            </button>
            <button type="button" className="btn ghost sm" onClick={dismissBanner}>
              {PWA_COPY.never}
            </button>
          </>
        )}
      </div>
    </aside>
  );
}

/** pwa-41c: permanent 桌面应用 row on the account page, under 登录状态超时. */
export function DesktopAppRow() {
  useLocale();
  const s = usePwa();
  const stage = entryStage(stageInput(s));
  const native = stage === "native" && !!s.appDownloadUrl;
  return (
    <div className="setrow pwa-row" data-stage={s.standalone ? "standalone" : stage}>
      <div className="txt">
        <h3>{PWA_COPY.rowTitle}</h3>
        {s.standalone ? (
          <p className="pwa-standalone">{PWA_COPY.running}</p>
        ) : (
          <p className="note">{native ? PWA_COPY.rowNativeNote : PWA_COPY.rowNote}</p>
        )}
      </div>
      {!s.standalone && stage !== "hidden" && (
        <div className="act pwa-row-act">
          {native ? (
            <>
              <NativeDownloadLink url={s.appDownloadUrl!} />
              <button type="button" className="btn ghost sm" onClick={declineNative}>
                {PWA_COPY.skipNative}
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost sm" onClick={() => void runWebInstall()}>
              {PWA_COPY.addToDesktop}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** pwa-41b: WebKit two-step guide (and the browser-menu explanation for engines without an install prompt). */
export function InstallGuide() {
  useLocale();
  const s = usePwa();
  if (!s.guide || s.standalone) return null;
  if (s.guide === "menu") {
    return (
      <Sheet label={PWA_COPY.menuTitle} onClose={closeGuide} dialogClassName="pwa-guide">
        <div className="sheet-title pwa-guide-head">
          <PwaMark size={36} />
          <h2>{PWA_COPY.menuTitle}</h2>
        </div>
        <p className="pwa-guide-lede">{PWA_COPY.menuBody}</p>
        <div className="actions end">
          <button type="button" className="btn" onClick={closeGuide}>
            {PWA_COPY.gotIt}
          </button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet label={PWA_COPY.guideTitle} onClose={closeGuide} dialogClassName="pwa-guide">
      <div className="sheet-title pwa-guide-head">
        <PwaMark size={36} />
        <h2>{PWA_COPY.guideTitle}</h2>
      </div>
      <p className="pwa-guide-lede">{PWA_COPY.guideLede}</p>
      <ol className="pwa-steps">
        <li>
          <span className="pwa-step-ico">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3.5v11" />
              <path d="M8.5 7L12 3.5 15.5 7" />
              <path d="M8 10H5.5v10.5h13V10H16" />
            </svg>
          </span>
          <span className="pwa-step-txt">
            <span className="pwa-step-n">{PWA_COPY.step1n}</span>
            {PWA_COPY.step1}
          </span>
        </li>
        <li>
          <span className="pwa-step-ico">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3.5" y="3.5" width="17" height="17" />
              <path d="M12 8v8M8 12h8" />
            </svg>
          </span>
          <span className="pwa-step-txt">
            <span className="pwa-step-n">{PWA_COPY.step2n}</span>
            {PWA_COPY.step2}
          </span>
        </li>
      </ol>
      <p className="pwa-mac">{PWA_COPY.mac}</p>
      <div className="actions end">
        <button type="button" className="btn" onClick={closeGuide}>
          {PWA_COPY.gotIt}
        </button>
      </div>
    </Sheet>
  );
}
