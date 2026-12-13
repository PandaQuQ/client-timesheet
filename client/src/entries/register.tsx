import React from "react";
import ReactDOM from "react-dom/client";
import { PageShell } from "../components/PageShell";
import { Turnstile } from "../components/Turnstile";
import "../styles.css";

function Register() {
  const [, setToken] = React.useState<string | null>(null);
  return (
    <PageShell kicker="工时账本" title="注册">
      <p className="lede">占位页：输入注册码、设置账号和密码。</p>
      <Turnstile onToken={setToken} />
    </PageShell>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Register />
  </React.StrictMode>,
);
