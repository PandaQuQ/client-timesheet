import { useSyncExternalStore } from "react";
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

export const PWA_COPY = {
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
