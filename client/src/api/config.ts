import type { PublicConfig } from "@shared/contract";

/** Minimal reader used by the config cache; satisfied by the api client's get(). */
export type ConfigReader = { get<T>(path: string): Promise<T> };

/**
 * Public runtime config, GET /api/config -> {turnstileSiteKey, appName} (contract 5.1).
 * Fetched at most once per page load and shared by every caller. A failed request or a response without a
 * usable site key rejects (never resolves to an empty key, so nothing can quietly skip Turnstile), and a
 * failure is not cached, so a later call can try again.
 */
export function createConfigLoader(reader: ConfigReader) {
  let cached: Promise<PublicConfig> | undefined;
  return function getConfig(): Promise<PublicConfig> {
    if (!cached) {
      cached = reader
        .get<unknown>("/api/config")
        .then((raw) => {
          const c = raw as Partial<PublicConfig> | null;
          if (!c || typeof c.turnstileSiteKey !== "string" || c.turnstileSiteKey.trim() === "") {
            throw new Error("GET /api/config returned no turnstileSiteKey");
          }
          return { turnstileSiteKey: c.turnstileSiteKey, appName: typeof c.appName === "string" ? c.appName : "" };
        })
        .catch((err: unknown) => {
          cached = undefined;
          throw err;
        });
    }
    return cached;
  };
}
