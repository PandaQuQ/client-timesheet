import { signal } from "signal-dom";

/**
 * Pending change-request count for the 审批 nav badge. PM: the count is the length of the pending list
 * (GET /api/change-requests?status=pending), no separate endpoint.
 */
const countSig = signal<number | null>(null);
const listeners = new Set<() => void>();

export const pendingCount = {
  set(n: number | null) {
    countSig.set(n);
    listeners.forEach((f) => f());
  },
  get: () => countSig.peek(),
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};

export function usePendingCount(): number | null {
  return countSig();
}
