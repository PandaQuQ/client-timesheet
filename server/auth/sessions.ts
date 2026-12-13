import type { Db } from "../db";
import { all, get, run } from "../db";
import { randomToken, sha256Hex } from "../lib/crypto";
import { DAY, HOUR, MINUTE, isoSeconds, type Now } from "../lib/time";
import type { Role, SessionState } from "../../shared/contract";

/** Contract section 3: admin 12 h idle / 7 d absolute; employee 7 d / 30 d; mfa_pending / enroll_required 10 min. */
export const LIFETIMES: Record<Role, { idleMs: number; absoluteMs: number }> = {
  admin: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY },
  employee: { idleMs: 7 * DAY, absoluteMs: 30 * DAY },
};
export const PARTIAL_SESSION_MS = 10 * MINUTE;
const TOUCH_EVERY_MS = MINUTE;

export const SESSION_COOKIE = "__Host-sid";

export interface SessionRow {
  id_hash: string;
  user_id: string;
  state: SessionState;
  created_at: string;
  last_seen_at: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  revoked_at: string | null;
}

/** Sessions: 256-bit random token in the cookie, only its SHA-256 in the database. */
export class Sessions {
  constructor(
    private readonly db: Db,
    private readonly now: Now,
  ) {}

  private expiries(role: Role, state: SessionState, fromMs: number) {
    if (state !== "active") return { idle: isoSeconds(fromMs + PARTIAL_SESSION_MS), absolute: isoSeconds(fromMs + PARTIAL_SESSION_MS) };
    const l = LIFETIMES[role];
    return { idle: isoSeconds(fromMs + l.idleMs), absolute: isoSeconds(fromMs + l.absoluteMs) };
  }

  create(userId: string, role: Role, state: SessionState, ip: string | null, userAgent: string | null): { token: string; idHash: string } {
    const token = randomToken(32);
    const idHash = sha256Hex(token);
    const now = this.now();
    const e = this.expiries(role, state, now);
    run(
      this.db,
      "INSERT INTO sessions(id_hash, user_id, state, created_at, last_seen_at, idle_expires_at, absolute_expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?)",
      idHash, userId, state, isoSeconds(now), isoSeconds(now), e.idle, e.absolute, ip, userAgent ? userAgent.slice(0, 512) : null,
    );
    return { token, idHash };
  }

  /** The live session for a cookie token, or null (unknown, revoked, idle- or absolute-expired). */
  find(token: string | undefined): SessionRow | null {
    if (!token || token.length > 128) return null;
    const row = get<SessionRow>(this.db, "SELECT * FROM sessions WHERE id_hash = ?", sha256Hex(token));
    if (!row || row.revoked_at) return null;
    const now = isoSeconds(this.now());
    if (row.idle_expires_at <= now || row.absolute_expires_at <= now) return null;
    return row;
  }

  /** Sliding idle expiry; written at most once a minute. */
  touch(row: SessionRow, role: Role): void {
    if (row.state !== "active") return;
    const now = this.now();
    if (now - Date.parse(row.last_seen_at) < TOUCH_EVERY_MS) return;
    const idle = isoSeconds(Math.min(now + LIFETIMES[role].idleMs, Date.parse(row.absolute_expires_at)));
    run(this.db, "UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id_hash = ?", isoSeconds(now), idle, row.id_hash);
  }

  /**
   * Partial session -> active with full lifetimes from now. The session token ALWAYS changes on an upgrade to
   * active (from mfa_pending or enroll_required), against session fixation; the response carries the new csrfToken.
   * The old token stops working at once.
   */
  activate(row: SessionRow, role: Role): { token: string; idHash: string } {
    const now = this.now();
    const e = this.expiries(role, "active", now);
    const token = randomToken(32);
    const idHash = sha256Hex(token);
    run(this.db, "UPDATE sessions SET id_hash=?, state='active', last_seen_at=?, idle_expires_at=?, absolute_expires_at=? WHERE id_hash=?", idHash, isoSeconds(now), e.idle, e.absolute, row.id_hash);
    return { token, idHash };
  }

  revoke(idHash: string): void {
    run(this.db, "UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL", isoSeconds(this.now()), idHash);
  }

  /** Revokes every live session of the user except `keepIdHash`; returns how many. */
  revokeAll(userId: string, keepIdHash?: string): number {
    return run(
      this.db,
      "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id_hash <> ?",
      isoSeconds(this.now()), userId, keepIdHash ?? "",
    );
  }

  /**
   * Revokes all of the user's sessions and returns how many of them were still valid (not expired), which is the
   * count audited by mfa/reset, the CLI reset-mfa and sessions/revoke (contract v1.7 B2, v1.8). Expired rows are
   * marked revoked too but are not counted.
   */
  revokeAllLive(userId: string): number {
    const live = this.liveCount(userId);
    this.revokeAll(userId);
    return live;
  }

  liveCount(userId: string): number {
    const now = isoSeconds(this.now());
    return all(this.db, "SELECT 1 FROM sessions WHERE user_id=? AND revoked_at IS NULL AND idle_expires_at > ? AND absolute_expires_at > ?", userId, now, now).length;
  }
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return SESSION_COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + Math.max(0, Math.floor(maxAgeSeconds));
}

export function clearSessionCookie(): string {
  return SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
}

export function readSessionCookie(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) return part.slice(i + 1).trim();
  }
  return undefined;
}
