import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserEnv } from "../auth/browser-env";
import { RedeemPage } from "../auth/RedeemPage";
import "../styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RedeemPage env={createBrowserEnv()} />
  </React.StrictMode>,
);
