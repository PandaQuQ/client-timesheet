import { mount } from "signal-dom";
import { useMenuExit, useOverscrollBounce } from "../components/interactions";
import { createBrowserEnv } from "../auth/browser-env";
import { RedeemPage } from "../auth/RedeemPage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";

mount(() => RedeemPage({ env: createBrowserEnv() }), document.getElementById("root")!);

useMenuExit();
useOverscrollBounce();
