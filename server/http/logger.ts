/**
 * Log redaction (contract section 8 #15): cookies, tokens, codes, passwords and share tokens in paths never
 * reach the log. There is no per-request access log; only server errors are logged, through here.
 */
const SECRET_KEY = /pass(word)?|token|secret|cookie|authorization|csrf|code|otp|recovery|credential|signature|attestation|response/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[…]";
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
    return out;
  }
  return value;
}

/** Path without query string and with any share token masked. */
export function redactPath(url: string): string {
  const p = url.split("?")[0];
  return p.replace(/^\/(api\/share|s)\/[^/]+/, "/$1/[redacted]");
}

export type LogFn = (line: string) => void;

export function logServerError(log: LogFn, requestId: string, method: string, url: string, err: unknown): void {
  const e = err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : { value: String(err) };
  log(JSON.stringify({ level: "error", requestId, method, path: redactPath(url), error: redact(e) }));
}
