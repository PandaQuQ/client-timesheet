import { useSyncExternalStore } from "react";

/**
 * Pending change-request count for the 审批 nav badge. PM: the count is the length of the pending list
 * (GET /api/change-requests?status=pending), no separate endpoint. The review page reports it after every load and
 * decision; the shell loads it once for the other admin pages.
 */
let count: number | null = null;
const listeners = new Set<() => void>();

export const pendingCount = {
  set(n: number | null) {
    count = n;
    listeners.forEach((f) => f());
  },
  get: () => count,
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};

export function usePendingCount(): number | null {
  return useSyncExternalStore(pendingCount.subscribe, pendingCount.get, pendingCount.get);
}
