import { useCallback, useEffect, useState } from "react";
import { formatMmSs, rateLimitText, remainingTimeLabel } from "./copy";

export interface Countdown {
  /** True while a 429 lock is running; submit buttons are disabled for this long. */
  locked: boolean;
  /** "尝试太频繁，请 N 分钟后再试。" fixed at the moment of the 429 (N does not tick down). */
  text: string;
  /** "还剩 m:ss", ticks every second. */
  remainingLabel: string;
  start(retryAfterSeconds: number | undefined): void;
  clear(): void;
}

/**
 * 429 too_many_attempts: the server's retryAfterSeconds is the truth, the page only counts it down. The deadline is
 * taken once, so re-renders and slow timers cannot stretch the lock. Without a usable retry time nothing is locked:
 * the generic text is shown and the server stays the judge.
 */
export function useCountdown(now: () => number): Countdown {
  const [lock, setLock] = useState<{ until: number; text: string } | null>(null);
  const [remaining, setRemaining] = useState(0);

  const start = useCallback(
    (secs: number | undefined) => {
      if (secs === undefined || !Number.isFinite(secs) || secs < 1) {
        setLock({ until: 0, text: rateLimitText(undefined) });
        setRemaining(0);
        return;
      }
      setLock({ until: now() + secs * 1000, text: rateLimitText(secs) });
      setRemaining(Math.ceil(secs));
    },
    [now],
  );
  const clear = useCallback(() => {
    setLock(null);
    setRemaining(0);
  }, []);

  useEffect(() => {
    if (!lock || lock.until === 0) return;
    const tick = () => {
      const left = Math.ceil((lock.until - now()) / 1000);
      if (left <= 0) {
        setLock(null);
        setRemaining(0);
      } else setRemaining(left);
    };
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [lock, now]);

  const active = lock !== null && lock.until !== 0 && remaining > 0;
  return {
    locked: active,
    text: lock?.text ?? "",
    remainingLabel: active ? remainingTimeLabel(formatMmSs(remaining)) : "",
    start,
    clear,
  };
}
