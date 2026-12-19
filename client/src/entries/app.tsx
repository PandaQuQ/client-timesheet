import React from "react";
import ReactDOM from "react-dom/client";
import { api, serverClock } from "../api";
import { App, type AppDeps } from "../app/App";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";
import "../app.css";
import "../share/share.css";

const deps: AppDeps = {
  api,
  serverClock,
  hash: () => window.location.hash,
  onHashChange: (cb) => {
    window.addEventListener("hashchange", cb);
    return () => window.removeEventListener("hashchange", cb);
  },
  navigate: (hash) => {
    window.location.hash = hash;
  },
  assign: (url) => window.location.assign(url),
  copyText: (text) => navigator.clipboard.writeText(text),
  origin: window.location.origin,
};

/** Registers the minimal install-only service worker (never caches /api/*). Skipped in tests and where unsupported. */
function registerServiceWorker() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (import.meta.env.MODE === "test") return;
  const go = () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  if (document.readyState === "complete") go();
  else window.addEventListener("load", go, { once: true });
}

async function boot() {
  registerServiceWorker();
  // Screenshot build only (VITE_TIMESHEET_MOCK=1): an in-browser mock backend answers /api. The default build
  // replaces the flag with undefined, so this branch and the mock chunk are dropped (client/build.test.ts).
  if (import.meta.env.VITE_TIMESHEET_MOCK === "1") {
    const mock = await import("../mock/install");
    mock.installMockBackend();
  }
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App deps={deps} />
    </React.StrictMode>,
  );
}

void boot();
