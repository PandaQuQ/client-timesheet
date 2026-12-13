import React from "react";
import ReactDOM from "react-dom/client";
import { PageShell } from "../components/PageShell";
import "../styles.css";

// Anonymous, read-only. Must not import ../api, auth, session, CSRF or Turnstile code (checked by client/build.test.ts).
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <PageShell title="工时展示">
      <p className="lede">占位页：每位成员一个标签页，加一个总计页。</p>
    </PageShell>
  </React.StrictMode>,
);
