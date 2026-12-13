import React from "react";
import ReactDOM from "react-dom/client";
import { PageShell } from "../components/PageShell";
import { Turnstile } from "../components/Turnstile";
import "../styles.css";

function Login() {
  const step = new URLSearchParams(window.location.search).get("step");
  const [, setToken] = React.useState<string | null>(null);
  return (
    <PageShell kicker="工时账本" title={step === "mfa" ? "二步验证" : step === "enroll" ? "绑定二步验证" : "登录"}>
      <p className="lede">占位页：界面按 UI 线框实现。</p>
      <Turnstile onToken={setToken} />
    </PageShell>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Login />
  </React.StrictMode>,
);
