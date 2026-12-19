import type { PublicConfig } from "@shared/contract";

/** Minimal reader used by the config cache; satisfied by the api client's get(). */
export type ConfigReader = { get<T>(path: string): Promise<T> };

/** Validates an optional HTTPS native app download URL (no credentials, no whitespace/control chars). */
export function parseAppDownloadUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Public runtime config, GET /api/config -> {turnstileSiteKey, appName, appDownloadUrl?} (contract 5.1).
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
          const out: PublicConfig = {
            turnstileSiteKey: c.turnstileSiteKey,
            appName: typeof c.appName === "string" ? c.appName : "",
          };
          if ("appDownloadUrl" in c) {
            out.appDownloadUrl = parseAppDownloadUrl(c.appDownloadUrl);
          }
          return out;
        })
        .catch((err: unknown) => {
          cached = undefined;
          throw err;
        });
    }
    return cached;
  };
}

/** Reads optional appDownloadUrl from GET /api/config without failing app startup when absent or offline. */
export async function fetchAppDownloadUrl(reader: ConfigReader): Promise<string | null> {
  try {
    const raw = (await reader.get<unknown>("/api/config")) as Partial<PublicConfig> | null;
    return parseAppDownloadUrl(raw?.appDownloadUrl);
  } catch {
    return null;
  }
}

/**
 * O(1) guard for link targets that come from the server (share page links): only absolute http(s) URLs without
 * credentials, or same-origin paths starting with a single "/". Anything else (javascript:, vbscript:, data:,
 * blob:, protocol-relative "//host") returns null so the caller can drop the link.
 */
export function safeLinkHref(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || /[\s\\]/.test(s) || /[\u0000-\u001f\u007f]/.test(s)) return null;
  if (s.startsWith("/")) return s.startsWith("//") ? null : s;
  try {
    const u = new URL(s);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
    return s;
  } catch {
    return null;
  }
}
