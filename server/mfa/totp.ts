import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { safeEqual } from "../lib/crypto";

/** RFC 6238: SHA-1, 6 digits, 30 s step, ±1 step tolerance; 160-bit secret (contract 3.1). */
export const STEP_SECONDS = 30;
const DIGITS = 6;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function generateSecret(): Buffer {
  return randomBytes(20);
}

export function stepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

export function totpCode(secret: Uint8Array, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Returns the matched step, or null. Steps at or below lastUsedStep are refused, so a code can be used
 * only once (anti-replay via user_totp.last_used_step).
 */
export function verifyTotp(secret: Uint8Array, code: string, nowMs: number, lastUsedStep: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const cur = stepAt(nowMs);
  for (const step of [cur - 1, cur, cur + 1]) {
    if (step <= lastUsedStep) continue;
    if (safeEqual(totpCode(secret, step), code)) return step;
  }
  return null;
}

export function otpauthUri(issuer: string, account: string, secretB32: string): string {
  const label = encodeURIComponent(issuer) + ":" + encodeURIComponent(account);
  return "otpauth://totp/" + label + "?secret=" + secretB32 + "&issuer=" + encodeURIComponent(issuer) + "&algorithm=SHA1&digits=6&period=30";
}

/** AES-256-GCM with the user id as associated data; stored as base64(iv | tag | ciphertext). */
export function encryptSecret(key: Uint8Array, userId: string, secret: Uint8Array): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(userId));
  const ct = Buffer.concat([c.update(secret), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decryptSecret(key: Uint8Array, userId: string, stored: string): Buffer {
  const raw = Buffer.from(stored, "base64");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(userId));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}
