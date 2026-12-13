import { ApiError } from "./errors";

/**
 * Idempotency-Key bookkeeping for clock in/out (contract 5.3). One pending key per endpoint:
 * - a retry of the same request (same endpoint and body) reuses the key;
 * - a changed body gets a new key (the server answers 422 idempotency_key_reuse otherwise);
 * - the key is released once the outcome is definite (2xx, or any 4xx business/validation answer).
 * It is kept after network failures and 5xx, which is exactly when the user retries the same action.
 * In memory only: a page reload starts a new action.
 */
export class IdempotencyKeys {
  private pending = new Map<string, { fingerprint: string; key: string }>();

  constructor(private readonly generate: () => string = () => crypto.randomUUID()) {}

  acquire(endpoint: string, body: unknown): string {
    const fingerprint = JSON.stringify(body ?? {});
    const existing = this.pending.get(endpoint);
    if (existing && existing.fingerprint === fingerprint) return existing.key;
    const key = this.generate();
    this.pending.set(endpoint, { fingerprint, key });
    return key;
  }

  release(endpoint: string): void {
    this.pending.delete(endpoint);
  }
}

/** False for network failures and 5xx, where the request may or may not have been processed. */
export function isDefiniteOutcome(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.code !== "network_error" && err.status < 500;
}
