import type { ClockInRequest, ClockOutRequest, ClockResponse, ClockStatusResponse } from "@shared/contract";
import type { ApiClient } from "./client";
import { IdempotencyKeys, isDefiniteOutcome } from "./idempotency";

/** Clock endpoints with Idempotency-Key handling (contract 5.3). Business 409s are not cached by the server. */
export function createClockApi(api: ApiClient, keys: IdempotencyKeys = new IdempotencyKeys()) {
  async function run(endpoint: "in" | "out", body: ClockInRequest | ClockOutRequest): Promise<ClockResponse> {
    const path = "/api/clock/" + endpoint;
    const key = keys.acquire(path, body);
    try {
      const res = await api.post<ClockResponse>(path, body, { headers: { "Idempotency-Key": key } });
      keys.release(path);
      return res;
    } catch (err) {
      if (isDefiniteOutcome(err)) keys.release(path);
      throw err;
    }
  }
  return {
    status: () => api.get<ClockStatusResponse>("/api/clock/status"),
    clockIn: (body: ClockInRequest = {}) => run("in", body),
    clockOut: (body: ClockOutRequest = {}) => run("out", body),
  };
}
