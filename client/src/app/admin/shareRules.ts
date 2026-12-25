/**
 * M4 admin form rules, mirroring contract v1.9 §6.1:
 * - title: trimmed, 1-80 characters (Unicode code points)
 * - userIds: de-duplicated, 1-200
 * - expiresAt: a whole-minute future instant, or null = never expires; omitted on create = 30 days
 */
import type { IsoMinute } from "@shared/contract";
import { toIsoMinute } from "../time";

export const SHARE_TITLE_MAX = 80;
export const SHARE_PASSWORD_MIN = 4;
export const SHARE_PASSWORD_MAX = 128;
export const SHARE_USER_IDS_MAX = 200;
export const SHARE_DEFAULT_EXPIRY_DAYS = 30;
const DAY_MS = 86_400_000;

export const titleLength = (title: string) => [...title.trim()].length;
export const titleOk = (title: string) => {
  const n = titleLength(title);
  return n >= 1 && n <= SHARE_TITLE_MAX;
};

export const dedupeIds = (ids: readonly string[]) => [...new Set(ids)];
export const userIdsOk = (ids: readonly string[]) => {
  const n = dedupeIds(ids).length;
  return n >= 1 && n <= SHARE_USER_IDS_MAX;
};

/** Whole minute, strictly in the future, or null. */
export const expiresAtOk = (value: IsoMinute | null, nowMs: number) => {
  if (value === null) return true;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms % 60_000 === 0 && ms > nowMs;
};

/** now + days, truncated to the whole minute (the server default for 30 days). */
export const expiryAfterDays = (nowMs: number, days: number): IsoMinute => toIsoMinute(nowMs + days * DAY_MS);

export const sharePasswordOk = (password: string) => {
  const n = [...password].length;
  return n >= SHARE_PASSWORD_MIN && n <= SHARE_PASSWORD_MAX;
};
