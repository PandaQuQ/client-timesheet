import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserEnv } from "../auth/browser-env";
import { LoginPage } from "../auth/LoginPage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LoginPage env={createBrowserEnv()} />
  </React.StrictMode>,
);
