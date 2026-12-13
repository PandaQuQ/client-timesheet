import React from "react";
import ReactDOM from "react-dom/client";
import { PageShell } from "../components/PageShell";
import { Turnstile } from "../components/Turnstile";
import "../styles.css";

function Redeem() {
  const [, setToken] = React.useState<string | null>(null);
  return (
    <PageShell kicker="工时账本" title="兑换码">
      <p className="lede">占位页：注册码和密码重置码都在这里兑换。</p>
      <Turnstile onToken={setToken} />
    </PageShell>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Redeem />
  </React.StrictMode>,
);
