import { validationFailed } from "./errors";

/**
 * Minimal strict schema validation (contract 5.7): whitelisted fields only, unknown fields rejected,
 * every failure is 422 validation_failed with details.field.
 */
export type FieldSpec =
  | { type: "string"; min?: number; max?: number; optional?: boolean; nullable?: boolean; trim?: boolean }
  | { type: "int"; min: number; max: number; optional?: boolean; nullable?: boolean }
  | { type: "enum"; values: readonly string[]; optional?: boolean }
  | { type: "json"; optional?: boolean };

export type Schema = Record<string, FieldSpec>;

/** Length in Unicode code points, not UTF-16 units. */
export const charLength = (s: string) => [...s].length;

export function parseObject<T>(input: unknown, schema: Schema): T {
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) throw validationFailed("body");
  const src = input as Record<string, unknown>;
  for (const key of Object.keys(src)) if (!(key in schema)) throw validationFailed(key);
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(schema)) {
    let v = src[key];
    if (v === undefined) {
      if (spec.optional) continue;
      throw validationFailed(key);
    }
    switch (spec.type) {
      case "string": {
        if (v === null && spec.nullable) break;
        if (typeof v !== "string") throw validationFailed(key);
        if (spec.trim) v = (v as string).trim();
        const len = charLength(v as string);
        if ((spec.min !== undefined && len < spec.min) || (spec.max !== undefined && len > spec.max)) throw validationFailed(key);
        break;
      }
      case "int":
        if (v === null && spec.nullable) break;
        if (typeof v !== "number" || !Number.isInteger(v) || v < spec.min || v > spec.max) throw validationFailed(key);
        break;
      case "enum":
        if (typeof v !== "string" || !spec.values.includes(v)) throw validationFailed(key);
        break;
      case "json":
        break;
    }
    out[key] = v;
  }
  return out as T;
}

/** Query strings: every value must be a single string; same whitelist rule. */
export function parseQuery(query: Record<string, unknown>, allowed: readonly string[]): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(query)) {
    if (!allowed.includes(k) || typeof v !== "string") throw validationFailed(k);
    out[k] = v;
  }
  return out;
}

export function isValidTimezone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const EMAIL_RE = /^[^\s@"'<>()\[\],;:\\]+@[^\s@"'<>()\[\],;:\\]+\.[^\s@"'<>()\[\],;:\\]+$/;

/** Trimmed and lowercased; null when it does not look like an address. */
export function normalizeEmail(email: string): string | null {
  const e = email.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}
