import { randomBytes } from "node:crypto";

/** Crockford base32 alphabet (no I, L, O, U). */
export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** n random Crockford characters from a CSPRNG (5 bits each; 256 is a multiple of 32, so no bias). */
export function randomCrockford(n: number): string {
  const bytes = randomBytes(n);
  let out = "";
  for (let i = 0; i < n; i++) out += CROCKFORD[bytes[i] & 31];
  return out;
}

/**
 * Input normalisation for one-time codes (contract section 2): ignore case, hyphens and whitespace,
 * map I/L to 1 and O to 0. Returns null when anything outside the alphabet remains or the length is wrong.
 */
export function normalizeCode(input: string, expectedLength: number): string | null {
  const s = input
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  if (s.length !== expectedLength) return null;
  for (const ch of s) if (!CROCKFORD.includes(ch)) return null;
  return s;
}

/** Display form: groups of `size` joined by "-". */
export function groupCode(code: string, size: number): string {
  const parts: string[] = [];
  for (let i = 0; i < code.length; i += size) parts.push(code.slice(i, i + size));
  return parts.join("-");
}
