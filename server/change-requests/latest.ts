import type { LatestChangeRequest } from "../../shared/contract";
import { all, type Db } from "../db";

export type TargetKind = "time_entry" | "reimbursement";

/**
 * latestChangeRequest (contract v1.1/v1.2) for many targets in one query: newest by created_at, then id; any
 * status; updatedAt = decided_at, or created_at while pending.
 */
export function latestChangeRequests(db: Db, kind: TargetKind, ids: readonly string[]): Map<string, LatestChangeRequest> {
  const out = new Map<string, LatestChangeRequest>();
  if (ids.length === 0) return out;
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const rows = all<{ id: string; target_id: string; status: LatestChangeRequest["status"]; created_at: string; decided_at: string | null }>(
      db,
      "SELECT id, target_id, status, created_at, decided_at FROM change_requests WHERE target_kind = ? AND target_id IN (" +
        chunk.map(() => "?").join(",") +
        ") ORDER BY created_at DESC, id DESC",
      kind,
      ...chunk,
    );
    for (const r of rows) {
      if (!out.has(r.target_id)) out.set(r.target_id, { id: r.id, status: r.status, updatedAt: r.decided_at ?? r.created_at });
    }
  }
  return out;
}
