import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserEnv } from "../auth/browser-env";
import { RegisterPage } from "../auth/RegisterPage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RegisterPage env={createBrowserEnv()} />
  </React.StrictMode>,
);
