import React from "react";
import ReactDOM from "react-dom/client";
import type { MeResponse } from "@shared/contract";
import { api, ApiError } from "../api";
import { PageShell } from "../components/PageShell";
import "../styles.css";

type State = { kind: "loading" } | { kind: "ready"; name: string } | { kind: "unavailable" };

function App() {
  const [state, setState] = React.useState<State>({ kind: "loading" });
  React.useEffect(() => {
    api
      .get<MeResponse>("/api/me")
      .then((me) => setState({ kind: "ready", name: me.user.displayName }))
      .catch((e: unknown) => {
        // unauthenticated / mfa_required are already redirecting; anything else means the backend is not there yet.
        if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
        setState({ kind: "unavailable" });
      });
  }, []);
  return (
    <PageShell kicker="工时账本" title="工时账本">
      {state.kind === "ready" && <p className="lede">你好，{state.name}。</p>}
      {state.kind === "loading" && <p className="lede">加载中…</p>}
      {state.kind === "unavailable" && <p className="notice">后端接口还没接入（占位页）。</p>}
    </PageShell>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
