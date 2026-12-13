import { createApiClient } from "./client";
import { createClockApi } from "./clock";
import { ServerClock } from "./server-clock";

/** Browser singletons. Tests build their own clients with injected fetch/navigate instead of importing this. */
export const serverClock = new ServerClock();

export const api = createApiClient({
  fetch: (input, init) => window.fetch(input, init),
  navigate: (url) => window.location.assign(url),
  currentLocation: () => ({ pathname: window.location.pathname, search: window.location.search }),
  onServerNow: (iso, receivedAt) => serverClock.observe(iso, receivedAt),
});

export const clockApi = createClockApi(api);

export { ApiError } from "./errors";
