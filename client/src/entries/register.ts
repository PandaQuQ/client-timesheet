import { mount } from "signal-dom";
import { createBrowserEnv } from "../auth/browser-env";
import { RegisterPage } from "../auth/RegisterPage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";

mount(() => RegisterPage({ env: createBrowserEnv() }), document.getElementById("root")!);
