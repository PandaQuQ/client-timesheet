import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import type { Db } from "../db";
import { all, get, run } from "../db";
import { ulid } from "../lib/ids";
import { MINUTE, isoSeconds } from "../lib/time";

/** Narrow seam over the WebAuthn library so the protocol code is swappable and testable. */
export interface WebAuthnAdapter {
  registrationOptions(input: {
    rpName: string;
    rpId: string;
    userId: string;
    userName: string;
    userDisplayName: string;
    exclude: { id: string; transports: string[] }[];
  }): Promise<{ options: unknown; challenge: string }>;
  verifyRegistration(input: { response: unknown; challenge: string; origin: string; rpId: string }): Promise<{
    credentialId: string;
    publicKey: Uint8Array;
    counter: number;
    transports: string[];
  } | null>;
  authenticationOptions(input: { rpId: string; allow: { id: string; transports: string[] }[] }): Promise<{ options: unknown; challenge: string }>;
  verifyAuthentication(input: {
    response: unknown;
    challenge: string;
    origin: string;
    rpId: string;
    credential: { id: string; publicKey: Uint8Array; counter: number; transports: string[] };
  }): Promise<{ newCounter: number } | null>;
}

const asTransports = (t: string[]) => t as NonNullable<WebAuthnCredential["transports"]>;

/** @simplewebauthn/server: userVerification required, attestation none, origin and rpId checked, sign count checked. */
export const simpleWebAuthn: WebAuthnAdapter = {
  async registrationOptions(i) {
    const options = await generateRegistrationOptions({
      rpName: i.rpName,
      rpID: i.rpId,
      userID: new TextEncoder().encode(i.userId),
      userName: i.userName,
      userDisplayName: i.userDisplayName,
      attestationType: "none",
      excludeCredentials: i.exclude.map((c) => ({ id: c.id, transports: asTransports(c.transports) })),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      timeout: 5 * 60_000,
    });
    return { options, challenge: options.challenge };
  },
  async verifyRegistration(i) {
    try {
      const r = await verifyRegistrationResponse({
        response: i.response as RegistrationResponseJSON,
        expectedChallenge: i.challenge,
        expectedOrigin: i.origin,
        expectedRPID: i.rpId,
        requireUserVerification: true,
      });
      if (!r.verified) return null;
      const c = r.registrationInfo.credential;
      return { credentialId: c.id, publicKey: c.publicKey, counter: c.counter, transports: c.transports ?? [] };
    } catch {
      return null;
    }
  },
  async authenticationOptions(i) {
    const options = await generateAuthenticationOptions({
      rpID: i.rpId,
      allowCredentials: i.allow.map((c) => ({ id: c.id, transports: asTransports(c.transports) })),
      userVerification: "required",
      timeout: 5 * 60_000,
    });
    return { options, challenge: options.challenge };
  },
  async verifyAuthentication(i) {
    try {
      const r = await verifyAuthenticationResponse({
        response: i.response as AuthenticationResponseJSON,
        expectedChallenge: i.challenge,
        expectedOrigin: i.origin,
        expectedRPID: i.rpId,
        credential: { id: i.credential.id, publicKey: new Uint8Array(i.credential.publicKey), counter: i.credential.counter, transports: asTransports(i.credential.transports) },
        requireUserVerification: true,
      });
      return r.verified ? { newCounter: r.authenticationInfo.newCounter } : null;
    } catch {
      return null;
    }
  },
};

// ---------- credential and challenge storage ----------

export interface CredentialRow {
  id: string;
  user_id: string;
  credential_id: Uint8Array;
  public_key: Uint8Array;
  sign_count: number;
  transports: string | null;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const transportsOf = (row: CredentialRow): string[] => (row.transports ? (JSON.parse(row.transports) as string[]) : []);

export function liveCredentials(db: Db, userId: string): CredentialRow[] {
  return all<CredentialRow>(db, "SELECT * FROM webauthn_credentials WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at DESC, id DESC", userId);
}

export function findLiveCredentialByRawId(db: Db, rawIdB64url: string): CredentialRow | undefined {
  if (typeof rawIdB64url !== "string" || rawIdB64url.length > 1400) return undefined;
  return get<CredentialRow>(db, "SELECT * FROM webauthn_credentials WHERE credential_id=? AND revoked_at IS NULL", Buffer.from(rawIdB64url, "base64url"));
}

export function insertCredential(
  db: Db,
  nowMs: number,
  userId: string,
  c: { credentialId: string; publicKey: Uint8Array; counter: number; transports: string[] },
  name: string | null,
): CredentialRow {
  const id = ulid(nowMs);
  run(
    db,
    "INSERT INTO webauthn_credentials(id, user_id, credential_id, public_key, sign_count, transports, name, created_at) VALUES (?,?,?,?,?,?,?,?)",
    id, userId, Buffer.from(c.credentialId, "base64url"), c.publicKey, c.counter, JSON.stringify(c.transports), name, isoSeconds(nowMs),
  );
  return get<CredentialRow>(db, "SELECT * FROM webauthn_credentials WHERE id=?", id)!;
}

export const CHALLENGE_TTL_MS = 5 * MINUTE;
export type ChallengePurpose = "webauthn_register" | "webauthn_auth";

/** Stores a fresh challenge; older unconsumed ones of the same purpose are consumed (only the latest counts). */
export function storeChallenge(db: Db, nowMs: number, userId: string, purpose: ChallengePurpose, challenge: string): void {
  run(db, "UPDATE auth_challenges SET consumed_at=? WHERE user_id=? AND purpose=? AND consumed_at IS NULL", isoSeconds(nowMs), userId, purpose);
  run(db, "INSERT INTO auth_challenges(id, user_id, purpose, challenge, expires_at) VALUES (?,?,?,?,?)", ulid(nowMs), userId, purpose, challenge, isoSeconds(nowMs + CHALLENGE_TTL_MS));
}

/** One-time: returns the live challenge and consumes it in the same call (also on a failed verification). */
export function takeChallenge(db: Db, nowMs: number, userId: string, purpose: ChallengePurpose): string | null {
  const row = get<{ id: string; challenge: string }>(
    db,
    "SELECT id, challenge FROM auth_challenges WHERE user_id=? AND purpose=? AND consumed_at IS NULL AND expires_at > ? ORDER BY expires_at DESC LIMIT 1",
    userId, purpose, isoSeconds(nowMs),
  );
  if (!row) return null;
  if (run(db, "UPDATE auth_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL", isoSeconds(nowMs), row.id) !== 1) return null;
  return row.challenge;
}
