import { effect, h } from "signal-dom";
import { createAuthApi } from "../api/auth";
import { setup, type Reply } from "../api/test-support";
import type { TurnstileProps } from "../components/Turnstile";
import type { AuthEnv } from "./env";
import type { WebauthnClient } from "./webauthn";

/** Fake Turnstile: solves itself on mount and again after every resetSignal bump, with tokens tok-1, tok-2, ... */
export function FakeTurnstile({ onToken, resetSignal = 0 }: TurnstileProps) {
  let n = 0;
  const getReset = typeof resetSignal === "function" ? resetSignal : () => resetSignal;
  effect(() => {
    void getReset();
    n += 1;
    onToken("tok-" + n);
  });
  return h("div", { "data-testid": "turnstile", class: "ts-host" });
}

export function fakeWebauthn(over: Partial<WebauthnClient> = {}): WebauthnClient & { created: unknown[]; asserted: unknown[] } {
  const created: unknown[] = [];
  const asserted: unknown[] = [];
  return {
    supported: () => true,
    create: async (o) => {
      created.push(o);
      return { id: "cred-1", type: "public-key", response: { attestationObject: "att" } };
    },
    get: async (o) => {
      asserted.push(o);
      return { id: "cred-1", type: "public-key", response: { signature: "sig" } };
    },
    ...over,
    created,
    asserted,
  };
}

export interface TestEnvOptions {
  replies?: Reply[];
  location?: { pathname: string; search?: string; hash?: string };
  webauthn?: WebauthnClient;
  Turnstile?: AuthEnv["Turnstile"];
  nowRef?: { ms: number };
  /**
   * A reload on /login?step=mfa|enroll first calls GET /api/auth/session (PENDING-v1.3). By default a matching
   * session reply is queued ahead of `replies`; pass a Reply to override it or false to queue nothing.
   */
  session?: Reply | false;
}

/** An AuthEnv over the real auth api and api client, with a queue of canned HTTP replies and recorded navigation. */
export function makeEnv(opts: TestEnvOptions = {}) {
  const step = new URLSearchParams(opts.location?.search ?? "").get("step");
  const sessionReply: Reply[] =
    step && opts.session !== false
      ? [opts.session ?? ok({ state: step === "enroll" ? "enroll_required" : "mfa_pending", methods: ["webauthn", "totp", "recovery"], csrfToken: "csrf-s" })]
      : [];
  const net = setup([...sessionReply, ...(opts.replies ?? [])], { pathname: opts.location?.pathname ?? "/", search: opts.location?.search ?? "" });
  const store = new Map<string, string>();
  const navigations: string[] = [];
  const replaced: string[] = [];
  const copied: string[] = [];
  const downloads: { name: string; text: string }[] = [];
  const clockRef = opts.nowRef ?? { ms: Date.UTC(2026, 11, 13, 9, 12, 30) };
  const webauthn = opts.webauthn ?? fakeWebauthn();
  const env: AuthEnv = {
    auth: createAuthApi(net.api),
    Turnstile: opts.Turnstile ?? FakeTurnstile,
    webauthn,
    location: { pathname: opts.location?.pathname ?? "/", search: opts.location?.search ?? "", hash: opts.location?.hash ?? "" },
    navigate: (u) => navigations.push(u),
    replaceUrl: (u) => replaced.push(u),
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    now: () => clockRef.ms,
    serverNow: () => clockRef.ms,
    timezone: () => "Europe/London",
    clockIn: async () => {
      const r = await net.api.post("/api/clock/in", {}, { headers: { "Idempotency-Key": "k-1" } });
      return r;
    },
    copyText: async (t) => void copied.push(t),
    downloadText: (name, text) => void downloads.push({ name, text }),
  };
  return { env, net, store, navigations, replaced, copied, downloads, clockRef, webauthn };
}

export const ok = (json: unknown, status = 200): Reply => ({ status, json });
