import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { createApp } from "../app";
import { runCli } from "../cli";
import { openDb } from "../db";
import { createServices } from "../services";
import { makeFixtureDir, testConfig, TEST_ORIGIN } from "../test-support";

export interface HttpResponse<T = any> {
  status: number;
  body: T;
  rawText: string;
  headers: Headers;
  setCookies: string[];
}

export interface ConformanceTarget {
  baseUrl: string;
  origin: string;
  /** Invoke the server CLI `bootstrap-admin --email <e>` and return the one-time signup code. */
  bootstrapAdmin(email: string): string;
  /** Invoke the server CLI `reset-mfa --email <e>`. */
  resetMfa(email: string): void;
  close(): Promise<void>;
}

/**
 * Start a black-box HTTP target.
 *
 * - Default: spins up Node v1.x on an ephemeral loopback port backed by a real
 *   temporary SQLite database file and temporary FILES_DIR.
 * - External: when `CONFORMANCE_BASE_URL` is set (for Rust v2.0 Phase 3), runs
 *   the exact same HTTP conformance suite against that server.
 */
export async function openConformanceTarget(): Promise<ConformanceTarget> {
  const external = process.env.CONFORMANCE_BASE_URL?.trim();
  if (external) {
    const origin = process.env.CONFORMANCE_ORIGIN?.trim() || TEST_ORIGIN;
    const cliBin = process.env.CONFORMANCE_CLI_BIN?.trim();
    return {
      baseUrl: external.replace(/\/$/, ""),
      origin,
      bootstrapAdmin(email: string): string {
        if (process.env.CONFORMANCE_ADMIN_CODE) return process.env.CONFORMANCE_ADMIN_CODE.trim();
        if (!cliBin) throw new Error("Set CONFORMANCE_CLI_BIN or CONFORMANCE_ADMIN_CODE for external target");
        const out = execFileSync(cliBin, ["bootstrap-admin", "--email", email], { encoding: "utf8" });
        return extractCodeFromCli(out);
      },
      resetMfa(email: string): void {
        if (!cliBin) throw new Error("Set CONFORMANCE_CLI_BIN for external target reset-mfa");
        execFileSync(cliBin, ["reset-mfa", "--email", email], { encoding: "utf8" });
      },
      async close() {},
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-conformance-"));
  const dbPath = path.join(tmpDir, "timesheet.db");
  const filesDir = path.join(tmpDir, "files");
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  const staticDir = makeFixtureDir();
  const db = openDb(dbPath);
  const services = createServices(
    testConfig({
      databasePath: dbPath,
      filesDir,
    }),
    {
      db,
      turnstile: async () => true,
      log: () => {},
    },
  );

  const server = createApp({ staticDir, services }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    origin: TEST_ORIGIN,
    bootstrapAdmin(email: string): string {
      const r = runCli(db, ["bootstrap-admin", "--email", email]);
      if (!r.ok) throw new Error(`bootstrap-admin failed: ${r.err}`);
      return extractCodeFromCli(r.out);
    },
    resetMfa(email: string): void {
      const r = runCli(db, ["reset-mfa", "--email", email]);
      if (!r.ok) throw new Error(`reset-mfa failed: ${r.err}`);
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(staticDir, { recursive: true, force: true });
    },
  };
}

function extractCodeFromCli(out: string): string {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const codeLine = lines[1];
  if (!codeLine) throw new Error(`Could not parse registration code from CLI output: ${out}`);
  return codeLine;
}

/** Pure black-box HTTP client (cookie jar + CSRF token + Origin). */
export class HttpAgent {
  cookie: string | null = null;
  lastSetCookie: string | null = null;
  csrf: string | null = null;

  constructor(private readonly target: ConformanceTarget) {}

  async request<T = any>(
    method: string,
    urlPath: string,
    body?: unknown,
    opts: {
      origin?: string | null;
      csrf?: string | null;
      contentType?: string | null;
      headers?: Record<string, string>;
    } = {},
  ): Promise<HttpResponse<T>> {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (this.cookie) headers.Cookie = this.cookie;

    const isMutation = method !== "GET" && method !== "HEAD";
    if (isMutation) {
      const origin = opts.origin === undefined ? this.target.origin : opts.origin;
      if (origin !== null) headers.Origin = origin;
      const csrf = opts.csrf === undefined ? this.csrf : opts.csrf;
      if (csrf !== null) headers["X-CSRF-Token"] = csrf;
    }

    let payload: BodyInit | undefined;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      const ct = opts.contentType === undefined ? "application/json" : opts.contentType;
      if (ct !== null) headers["Content-Type"] = ct;
      payload = typeof body === "string" ? body : JSON.stringify(body);
    }

    const res = await fetch(this.target.baseUrl + urlPath, {
      method,
      headers,
      body: payload,
      redirect: "manual",
    });

    const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(";")[0] ?? "";
      if (pair.startsWith("sid=") || pair.startsWith("__Host-sid=")) {
        this.lastSetCookie = sc;
        this.cookie = pair.endsWith("=") ? null : pair;
      }
    }

    const rawText = await res.text();
    let parsed: any = rawText;
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json") && rawText.length > 0) {
      parsed = JSON.parse(rawText);
    }
    if (parsed && typeof parsed === "object" && typeof parsed.csrfToken === "string") {
      this.csrf = parsed.csrfToken;
    }

    return {
      status: res.status,
      body: parsed as T,
      rawText,
      headers: res.headers,
      setCookies,
    };
  }

  get<T = any>(p: string, opts?: Parameters<HttpAgent["request"]>[3]) {
    return this.request<T>("GET", p, undefined, opts);
  }
  post<T = any>(p: string, body?: unknown, opts?: Parameters<HttpAgent["request"]>[3]) {
    return this.request<T>("POST", p, body, opts);
  }
  patch<T = any>(p: string, body?: unknown, opts?: Parameters<HttpAgent["request"]>[3]) {
    return this.request<T>("PATCH", p, body, opts);
  }
  put<T = any>(p: string, body?: unknown, opts?: Parameters<HttpAgent["request"]>[3]) {
    return this.request<T>("PUT", p, body, opts);
  }
  delete<T = any>(p: string, body?: unknown, opts?: Parameters<HttpAgent["request"]>[3]) {
    return this.request<T>("DELETE", p, body, opts);
  }

  /** Upload a binary file via multipart/form-data to POST /api/files. */
  async uploadFile(filename: string, mime: string, bytes: Uint8Array, idempotencyKey?: string): Promise<HttpResponse> {
    const fd = new FormData();
    fd.append("file", new Blob([Uint8Array.from(bytes)], { type: mime }), filename);
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    return this.request("POST", "/api/files", fd, { headers });
  }
}

/** Pure RFC 6238 HMAC-SHA1 6-digit TOTP generator from a Base32 secret. */
export function totpFromBase32(base32Secret: string, nowMs: number = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const keyBytes: number[] = [];
  for (const ch of cleaned) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      keyBytes.push((value >> bits) & 0xff);
    }
  }
  const counter = Math.floor(nowMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", Buffer.from(keyBytes)).update(counterBuf).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    (((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, "0");
}

/** Normalize volatile fields (ULIDs, ISO timestamps, requestIds) for cross-runtime diffing. */
export function normalizeVolatile(value: unknown): unknown {
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)) return "<ISO_TIME>";
    if (/^[0-9A-HJKMNP-TV-Z]{26}$/.test(value)) return "<ULID>";
    return value;
  }
  if (Array.isArray(value)) return value.map(normalizeVolatile);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "requestId" || k === "csrfToken") out[k] = `<${k.toUpperCase()}>`;
      else out[k] = normalizeVolatile(v);
    }
    return out;
  }
  return value;
}

/** Minimal valid PNG signature + IHDR bytes for upload conformance checks. */
export const SAMPLE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde,
]);
