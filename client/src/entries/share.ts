import { mount } from "signal-dom";
import { useMenuExit, useOverscrollBounce } from "../components/interactions";
import { useSkeletonHandoff, useGlideMarkers } from "../components/interactions";
import { SharePage } from "../share/SharePage";
import "@fontsource-variable/syne";
import "@fontsource-variable/sora";
import "../styles.css";
import "../app.css";
import "../share/share.css";

// Anonymous, read-only. Must not import ../api, auth, session, CSRF or Turnstile code (checked by client/build.test.ts).
async function boot() {
  if (import.meta.env.VITE_TIMESHEET_MOCK === "1") {
    const mock = await import("../mock/install");
    mock.installMockBackend();
  }
  mount(() => SharePage(), document.getElementById("root")!);
}

void boot();

useGlideMarkers();
useSkeletonHandoff();

useMenuExit();
useOverscrollBounce();
