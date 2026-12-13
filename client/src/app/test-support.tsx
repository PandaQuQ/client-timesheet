import { act, render } from "@testing-library/react";
import { createApiClient } from "../api/client";
import { ServerClock } from "../api/server-clock";
import type { MockBackend } from "../mock/backend";
import { backendFor, scenario } from "../mock/scenarios";
import { App, type AppDeps } from "./App";

export interface RenderOptions {
  /** Device clock minus server clock, in ms (a phone whose clock is wrong). */
  deviceSkewMs?: number;
  hash?: string;
  setup?(backend: MockBackend): void;
  /** Make copying reject, to test the copy-failure line. */
  copyFails?: boolean;
}

/** Renders the whole app over the typed mock backend for a screen scenario (client/src/mock/scenarios.ts). */
export function renderApp(id: string, opts: RenderOptions = {}) {
  const sc = scenario(id);
  const device = { ms: Date.parse(sc.serverAt) + (opts.deviceSkewMs ?? 0) };
  const backend = backendFor(sc, () => device.ms);
  opts.setup?.(backend);
  const serverClock = new ServerClock();
  const navigations: string[] = [];
  const copied: string[] = [];
  const listeners = new Set<() => void>();
  let hash = opts.hash ?? sc.hash;
  const api = createApiClient({
    fetch: backend.fetch,
    navigate: (u) => navigations.push(u),
    currentLocation: () => ({ pathname: "/", search: "" }),
    now: () => device.ms,
    onServerNow: (iso, at) => serverClock.observe(iso, at),
  });
  const deps: AppDeps = {
    api,
    serverClock,
    now: () => device.ms,
    hash: () => hash,
    onHashChange: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    navigate: (h) => {
      hash = h;
      listeners.forEach((f) => f());
    },
    assign: (u) => navigations.push(u),
    copyText: async (t) => {
      if (opts.copyFails) throw new Error("denied");
      copied.push(t);
    },
    origin: "https://timesheet.example.test",
  };
  render(<App deps={deps} />);
  return {
    backend,
    device,
    navigations,
    copied,
    serverClock,
    go: (h: string) => act(() => deps.navigate(h)),
    hash: () => hash,
  };
}
