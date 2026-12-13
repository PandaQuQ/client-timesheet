import type { Request, Response } from "express";
import { canonicalJson } from "../lib/canonical-json";
import { sha256Hex } from "../lib/crypto";
import { DAY, isoSeconds } from "../lib/time";
import { get, run, tx } from "../db";
import type { Services } from "../services";
import { ApiError } from "./errors";

/** Idempotency-Key handling for clock in/out (contract 5.3, v1.4 D6). */
export const IDEMPOTENCY_TTL_MS = DAY;
const KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** The request's key; missing or malformed -> 400 idempotency_key_required. */
export function idempotencyKey(req: Request): string {
  const v = req.headers["idempotency-key"];
  if (typeof v !== "string" || !KEY_RE.test(v)) throw new ApiError("idempotency_key_required");
  return v;
}

export interface Outcome {
  status: number;
  body: unknown;
}

/**
 * Runs fn once per (user, endpoint, key) within 24 hours. Same key and same canonical body -> the first 2xx
 * response again, with Idempotent-Replay: true; same key, different body -> 422 idempotency_key_reuse. Errors
 * (including business-state 409s) are not cached. The lookup, fn and the insert share one transaction.
 */
export function idempotent(s: Services, req: Request, res: Response, userId: string, endpoint: string, fn: () => Outcome): void {
  const key = idempotencyKey(req);
  const hash = sha256Hex(canonicalJson(req.body ?? {}));
  const out = tx(s.db, () => {
    const now = s.now();
    run(s.db, "DELETE FROM idempotency_keys WHERE created_at < ?", isoSeconds(now - IDEMPOTENCY_TTL_MS));
    const prior = get<{ request_hash: string; status_code: number; response_json: string }>(
      s.db,
      "SELECT request_hash, status_code, response_json FROM idempotency_keys WHERE user_id = ? AND endpoint = ? AND key = ?",
      userId,
      endpoint,
      key,
    );
    if (prior) {
      if (prior.request_hash !== hash) throw new ApiError("idempotency_key_reuse");
      return { replay: true, status: prior.status_code, body: JSON.parse(prior.response_json) as unknown };
    }
    const result = fn();
    if (result.status >= 200 && result.status < 300) {
      run(
        s.db,
        "INSERT INTO idempotency_keys(user_id, endpoint, key, request_hash, status_code, response_json, created_at) VALUES (?,?,?,?,?,?,?)",
        userId,
        endpoint,
        key,
        hash,
        result.status,
        JSON.stringify(result.body),
        isoSeconds(now),
      );
    }
    return { replay: false, ...result };
  });
  if (out.replay) res.set("Idempotent-Replay", "true");
  res.status(out.status).json(out.body);
}
