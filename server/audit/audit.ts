import type { Db } from "../db";
import { run } from "../db";
import { ulid } from "../lib/ids";
import { isoSeconds } from "../lib/time";

export type ActorKind = "user" | "cli" | "system" | "anonymous";

export interface AuditEvent {
  action: string;
  actorKind: ActorKind;
  actorUserId?: string | null;
  targetKind?: string | null;
  targetId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  meta?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** Keys that may never be written to the audit log (contract 1.10), whatever the caller passes. */
const FORBIDDEN = /password|passwd|token|secret|^code$|plaintext|recovery_?codes?$/i;

function scrub(obj: Record<string, unknown> | null | undefined): string | null {
  if (!obj) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (!FORBIDDEN.test(k)) clean[k] = v;
  return JSON.stringify(clean);
}

/** Append-only audit writer (contract 1.10). Call it inside the same transaction as the change it records. */
export function writeAudit(db: Db, nowMs: number, e: AuditEvent): void {
  run(
    db,
    "INSERT INTO audit_log(id, at, actor_user_id, actor_kind, action, target_kind, target_id, before, after, meta, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    ulid(nowMs),
    isoSeconds(nowMs),
    e.actorUserId ?? null,
    e.actorKind,
    e.action,
    e.targetKind ?? null,
    e.targetId ?? null,
    scrub(e.before),
    scrub(e.after),
    scrub(e.meta),
    e.ip ?? null,
    e.userAgent ? e.userAgent.slice(0, 512) : null,
  );
}
