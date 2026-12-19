import type { ClockInRequest, ClockOutRequest, ClockResponse, ClockStatusResponse, ManualTimeEntryRequest } from "@shared/contract";
import type { ApiClient } from "./client";
import { IdempotencyKeys, isDefiniteOutcome } from "./idempotency";

/** Clock and manual entry endpoints with Idempotency-Key handling (contract 5.3 + v1.12). Business 409s are not cached by the server. */
export function createClockApi(api: ApiClient, keys: IdempotencyKeys = new IdempotencyKeys()) {
  async function run(path: string, body: ClockInRequest | ClockOutRequest | ManualTimeEntryRequest): Promise<ClockResponse> {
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
    clockIn: (body: ClockInRequest = {}) => run("/api/clock/in", body),
    clockOut: (body: ClockOutRequest = {}) => run("/api/clock/out", body),
    manualEntry: (body: ManualTimeEntryRequest) => run("/api/time-entries/manual", body),
  };
}
