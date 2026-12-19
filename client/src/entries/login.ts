import { mount } from "signal-dom";
import { createBrowserEnv } from "../auth/browser-env";
import { LoginPage } from "../auth/LoginPage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";

mount(() => LoginPage({ env: createBrowserEnv() }), document.getElementById("root")!);
