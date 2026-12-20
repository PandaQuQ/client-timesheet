import { randomBytes } from "node:crypto";
import path from "node:path";
import { TrustedProxies } from "./lib/trusted-proxies";

export interface Argon2Params {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

/** Contract section 3: argon2id m=64 MiB, t=3, p=1. */
export const DEFAULT_ARGON2: Argon2Params = { memoryCost: 65536, timeCost: 3, parallelism: 1 };

export interface AppConfig {
  production: boolean;
  appName: string;
  /** Exact Origin every write must carry (contract section 3 CSRF). */
  appOrigin: string;
  csrfHmacKey: Buffer;
  /** 32-byte AES-256-GCM key for TOTP secrets. */
  totpEncKey: Buffer;
  turnstileSiteKey: string;
  /** Optional HTTPS URL for v2.0 native mobile app download; invalid/non-HTTPS values resolve to null. */
  appDownloadUrl: string | null;
  /** Hostname of appOrigin (no port); Turnstile siteverify hostname must equal it. */
  appHost: string;
  /** Server only. Never logged, never returned. null = Turnstile always fails (fail closed). */
  turnstileSecret: string | null;
  webauthnRpId: string;
  webauthnOrigin: string;
  databasePath: string;
  /** Receipt files (contract 1.6, v1.4): outside the web root; default "files" next to the database. */
  filesDir: string;
  /** TCP peers allowed to set CF-Connecting-IP (the tunnel): exact IPs or CIDR ranges, parsed once. */
  trustedProxies: TrustedProxies;
  argon2: Argon2Params;
}

export class ConfigError extends Error {}

/** TRUSTED_PROXIES: comma-separated exact IPs or CIDR ranges; default 127.0.0.1,::1. Invalid entries stop startup. */
function parseTrustedProxies(raw: string | undefined): TrustedProxies {
  const entries = (raw ?? "127.0.0.1,::1")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    return TrustedProxies.parse(entries);
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }
}

function parseKey32(name: string, raw: string): Buffer {
  const v = raw.trim();
  const buf = /^[0-9a-fA-F]{64}$/.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  if (buf.length !== 32) throw new ConfigError(name + " must be 32 bytes, as 64 hex characters or base64");
  return buf;
}

/**
 * Reads configuration from the environment (contract section 8 #16). In production every secret is required
 * and APP_ORIGIN / WEBAUTHN_ORIGIN must be https, otherwise startup fails. Outside production missing keys
 * get ephemeral random values (with a warning) so `npm run dev` works without a .env file.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, warn: (msg: string) => void = console.warn): AppConfig {
  const production = env.NODE_ENV === "production";
  const need = (name: string, devDefault: () => string): string => {
    const v = env[name];
    if (v && v.trim()) return v.trim();
    if (production) throw new ConfigError(name + " is required in production");
    warn(name + " is not set; using a development default");
    return devDefault();
  };
  const appOrigin = need("APP_ORIGIN", () => "http://localhost:5173").replace(/\/+$/, "");
  const webauthnOrigin = (env.WEBAUTHN_ORIGIN?.trim() || appOrigin).replace(/\/+$/, "");
  const webauthnRpId = env.WEBAUTHN_RP_ID?.trim() || new URL(webauthnOrigin).hostname;
  if (production) {
    for (const [name, origin] of [["APP_ORIGIN", appOrigin], ["WEBAUTHN_ORIGIN", webauthnOrigin]] as const) {
      if (!origin.startsWith("https://")) throw new ConfigError(name + " must be https in production");
    }
    if (!env.WEBAUTHN_RP_ID?.trim()) throw new ConfigError("WEBAUTHN_RP_ID is required in production");
    if (!env.TURNSTILE_SECRET?.trim()) throw new ConfigError("TURNSTILE_SECRET is required in production");
    if (!env.TURNSTILE_SITE_KEY?.trim()) throw new ConfigError("TURNSTILE_SITE_KEY is required in production");
  }
  const csrf = need("CSRF_HMAC_KEY", () => randomBytes(32).toString("hex"));
  if (Buffer.byteLength(csrf) < 32) throw new ConfigError("CSRF_HMAC_KEY must be at least 32 bytes");
  const databasePath = env.DATABASE_PATH?.trim() || "data/timesheet.db";
  return {
    production,
    appName: env.APP_NAME?.trim() || "MKPM 账本",
    appOrigin,
    appHost: new URL(appOrigin).hostname.toLowerCase(),
    csrfHmacKey: Buffer.from(csrf),
    totpEncKey: parseKey32("TOTP_ENC_KEY", need("TOTP_ENC_KEY", () => randomBytes(32).toString("hex"))),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() ?? "",
    appDownloadUrl: parseAppDownloadUrl(env.APP_DOWNLOAD_URL),
    turnstileSecret: env.TURNSTILE_SECRET?.trim() || null,
    webauthnRpId,
    webauthnOrigin,
    databasePath,
    filesDir: env.FILES_DIR?.trim() || path.join(path.dirname(databasePath), "files"),
    trustedProxies: parseTrustedProxies(env.TRUSTED_PROXIES),
    argon2: DEFAULT_ARGON2,
  };
}

/** Allow only clean https:// URLs (no userinfo, whitespace, or control chars); anything else becomes null. */
export function parseAppDownloadUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}
