/**
 * Browser side of WebAuthn: converts the server's JSON options (base64url strings) to what navigator.credentials
 * wants, and the resulting credential back to the standard JSON form. No third-party code.
 */

import type { WebauthnJson } from "@shared/contract";

export function b64uToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64u(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type Json = WebauthnJson;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Accepts the options bare or wrapped as {publicKey} / {options}. */
function unwrap(raw: unknown): Json {
  if (!isObj(raw)) throw new Error("webauthn: options are not an object");
  if (isObj(raw.publicKey)) return raw.publicKey;
  if (isObj(raw.options)) return raw.options;
  return raw;
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.filter(isObj).map((d) => ({ ...(d as unknown as PublicKeyCredentialDescriptor), id: b64uToBytes(String(d.id)) }));
}

export function parseCreationOptions(raw: unknown): PublicKeyCredentialCreationOptions {
  const o = unwrap(raw);
  const user = o.user;
  if (typeof o.challenge !== "string" || !isObj(user) || typeof user.id !== "string") {
    throw new Error("webauthn: creation options need challenge and user.id");
  }
  return {
    ...(o as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64uToBytes(o.challenge),
    user: { ...(user as unknown as PublicKeyCredentialUserEntity), id: b64uToBytes(user.id) },
    excludeCredentials: descriptors(o.excludeCredentials),
  };
}

export function parseRequestOptions(raw: unknown): PublicKeyCredentialRequestOptions {
  const o = unwrap(raw);
  if (typeof o.challenge !== "string") throw new Error("webauthn: request options need a challenge");
  return {
    ...(o as unknown as PublicKeyCredentialRequestOptions),
    challenge: b64uToBytes(o.challenge),
    allowCredentials: descriptors(o.allowCredentials),
  };
}

export function registrationToJSON(cred: PublicKeyCredential): Json {
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bytesToB64u(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: bytesToB64u(r.clientDataJSON),
      attestationObject: bytesToB64u(r.attestationObject),
      transports: typeof r.getTransports === "function" ? r.getTransports() : [],
    },
  };
}

export function assertionToJSON(cred: PublicKeyCredential): Json {
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bytesToB64u(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: bytesToB64u(r.clientDataJSON),
      authenticatorData: bytesToB64u(r.authenticatorData),
      signature: bytesToB64u(r.signature),
      userHandle: r.userHandle ? bytesToB64u(r.userHandle) : null,
    },
  };
}

/** What the pages need from the browser; tests pass a fake. */
export interface WebauthnClient {
  supported(): boolean;
  /** Resolves to the standard registration JSON, or rejects with PasskeyCancelled / the browser's error. */
  create(options: unknown): Promise<WebauthnJson>;
  get(options: unknown): Promise<WebauthnJson>;
}

/** The user dismissed the browser prompt, or it timed out. Not an error worth a red message. */
export class PasskeyCancelled extends Error {
  constructor() {
    super("passkey prompt dismissed");
    this.name = "PasskeyCancelled";
  }
}

function asCancel(err: unknown): never {
  if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")) throw new PasskeyCancelled();
  throw err;
}

export const browserWebauthn: WebauthnClient = {
  supported: () => typeof window !== "undefined" && "PublicKeyCredential" in window && !!navigator.credentials,
  async create(options) {
    const cred = await navigator.credentials.create({ publicKey: parseCreationOptions(options) }).catch(asCancel);
    if (!cred) throw new PasskeyCancelled();
    return registrationToJSON(cred as PublicKeyCredential);
  },
  async get(options) {
    const cred = await navigator.credentials.get({ publicKey: parseRequestOptions(options) }).catch(asCancel);
    if (!cred) throw new PasskeyCancelled();
    return assertionToJSON(cred as PublicKeyCredential);
  },
};
