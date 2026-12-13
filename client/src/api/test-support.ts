import { createApiClient, type ApiClient } from "./client";

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
  credentials: string | undefined;
}

export type Reply = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | Error;

export function jsonReply(status: number, json: unknown): Reply {
  return { status, json };
}

export function errorReply(status: number, code: string, details?: Record<string, unknown>): Reply {
  return { status, json: { error: { code, message: "msg " + code, requestId: "req-1", ...(details ? { details } : {}) } } };
}

/** Mocked fetch that answers from a queue and records every call. */
export function setup(replies: Reply[], location = { pathname: "/", search: "" }) {
  const calls: Call[] = [];
  const navigations: string[] = [];
  const serverNows: { iso: string; at: number }[] = [];
  const queue = [...replies];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string>) },
      body: typeof init?.body === "string" ? init.body : undefined,
      credentials: init?.credentials,
    });
    const next = queue.shift();
    if (!next) throw new Error("unexpected fetch: no reply queued for " + String(input));
    if (next instanceof Error) throw next;
    const status = next.status ?? 200;
    if (status === 204) return new Response(null, { status });
    const text = next.text ?? (next.json === undefined ? "" : JSON.stringify(next.json));
    return new Response(text, { status, headers: { "Content-Type": "application/json", ...next.headers } });
  }) as typeof fetch;
  const api: ApiClient = createApiClient({
    fetch: mockFetch,
    navigate: (u) => navigations.push(u),
    currentLocation: () => location,
    now: () => 1_000,
    onServerNow: (iso, at) => serverNows.push({ iso, at }),
  });
  return { api, calls, navigations, serverNows, remaining: () => queue.length };
}
