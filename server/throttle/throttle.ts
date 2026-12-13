import type { Db } from "../db";
import { get, run } from "../db";
import { MINUTE, type Now } from "../lib/time";
import { tooManyAttempts } from "../http/errors";

export interface ThrottleRule {
  threshold: number;
  windowMs: number;
  lockMs: number;
}

/** Contract section 8 rate-limit table. */
export const RULES = {
  loginAccount: { threshold: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  loginIp: { threshold: 20, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  mfaUser: { threshold: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  codeIp: { threshold: 10, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  shareIp: { threshold: 30, windowMs: 5 * MINUTE, lockMs: 10 * MINUTE },
} satisfies Record<string, ThrottleRule>;

export const keys = {
  loginAccount: (emailHash: string) => "login:acct:" + emailHash,
  loginIp: (ipKey: string) => "login:ip:" + ipKey,
  mfaUser: (userId: string) => "mfa:user:" + userId,
  codeIp: (ipKey: string) => "code:ip:" + ipKey,
  /** Contract 1.9 and 8: every 404 on GET /api/share/:token. */
  shareIp: (ipKey: string) => "share:ip:" + ipKey,
};

interface Row {
  fail_count: number;
  window_start: number;
  locked_until: number | null;
}

/**
 * auth_throttle counters. Unknown accounts are counted like real ones, so a lock never reveals whether an
 * account exists. Attempts during a lock neither count nor extend it.
 */
export class Throttle {
  constructor(
    private readonly db: Db,
    private readonly now: Now,
  ) {}

  /** Remaining lock in ms: the longest among the keys; 0 = not locked. */
  remaining(keyList: string[]): number {
    const now = this.now();
    let max = 0;
    for (const key of keyList) {
      const row = get<Row>(this.db, "SELECT fail_count, window_start, locked_until FROM auth_throttle WHERE key = ?", key);
      if (row?.locked_until && row.locked_until > now) max = Math.max(max, row.locked_until - now);
    }
    return max;
  }

  /** Throws 429 (Retry-After = longest active lock) when any key is locked. */
  assertNotLocked(keyList: string[]): void {
    const ms = this.remaining(keyList);
    if (ms > 0) throw tooManyAttempts(ms);
  }

  /** Records one failure; returns true when this failure started a lock. */
  fail(key: string, rule: ThrottleRule): boolean {
    const now = this.now();
    const row = get<Row>(this.db, "SELECT fail_count, window_start, locked_until FROM auth_throttle WHERE key = ?", key);
    if (row?.locked_until && row.locked_until > now) return false;
    let count = 1;
    let windowStart = now;
    if (row && now - row.window_start < rule.windowMs) {
      count = row.fail_count + 1;
      windowStart = row.window_start;
    }
    if (count >= rule.threshold) {
      run(this.db, "INSERT INTO auth_throttle(key, fail_count, window_start, locked_until) VALUES (?,0,?,?) ON CONFLICT(key) DO UPDATE SET fail_count=0, window_start=excluded.window_start, locked_until=excluded.locked_until", key, now, now + rule.lockMs);
      return true;
    }
    run(this.db, "INSERT INTO auth_throttle(key, fail_count, window_start, locked_until) VALUES (?,?,?,NULL) ON CONFLICT(key) DO UPDATE SET fail_count=excluded.fail_count, window_start=excluded.window_start, locked_until=NULL", key, count, windowStart);
    return false;
  }

  reset(key: string): void {
    run(this.db, "DELETE FROM auth_throttle WHERE key = ?", key);
  }
}
