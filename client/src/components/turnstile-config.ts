import type { PublicConfig } from "@shared/contract";

export type SiteKeyState =
  | { kind: "loading" }
  | { kind: "ready"; siteKey: string }
  | { kind: "error"; reason: "config_unavailable" | "site_key_missing" };

/** Turns the getConfig() outcome into a widget state. Anything but a non-empty key is an explicit error. */
export async function resolveSiteKey(getConfig: () => Promise<PublicConfig>): Promise<SiteKeyState> {
  let cfg: PublicConfig;
  try {
    cfg = await getConfig();
  } catch (err) {
    const missing = err instanceof Error && /no turnstileSiteKey/.test(err.message);
    return { kind: "error", reason: missing ? "site_key_missing" : "config_unavailable" };
  }
  if (!cfg.turnstileSiteKey) return { kind: "error", reason: "site_key_missing" };
  return { kind: "ready", siteKey: cfg.turnstileSiteKey };
}
