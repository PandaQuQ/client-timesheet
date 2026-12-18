import React from "react";
import ReactDOM from "react-dom/client";
import { SharePage } from "../share/SharePage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";
import "../app.css";
import "../share/share.css";

// Anonymous, read-only. Must not import ../api, auth, session, CSRF or Turnstile code (checked by client/build.test.ts).
async function boot() {
  // Screenshot build only (VITE_TIMESHEET_MOCK=1): an in-browser mock backend answers /api/share. The default build
  // replaces the flag with undefined, so this branch and the mock chunk are dropped.
  if (import.meta.env.VITE_TIMESHEET_MOCK === "1") {
    const mock = await import("../mock/install");
    mock.installMockBackend();
  }
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <SharePage />
    </React.StrictMode>,
  );
}

void boot();
