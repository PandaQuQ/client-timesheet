import { effect, onCleanup, signal } from "signal-dom";
import { formatMmSs, rateLimitText, remainingTimeLabel } from "./copy";
import { useLocale } from "../locale";

export interface Countdown {
  /** True while a 429 lock is running; submit buttons are disabled for this long. */
  readonly locked: boolean;
  /** "尝试太频繁，请 N 分钟后再试。" with N fixed at the moment of the 429 (N does not tick down); translated in the current language. */
  readonly text: string;
  /** "还剩 m:ss", ticks every second. */
  readonly remainingLabel: string;
  start(retryAfterSeconds: number | undefined): void;
  clear(): void;
}

/**
 * 429 too_many_attempts: the server's retryAfterSeconds is the truth, the page only counts it down.
 */
export function useCountdown(now: () => number): Countdown {
  const lock = signal<{ until: number; secs: number | undefined } | null>(null);
  const remaining = signal(0);

  const start = (secs: number | undefined) => {
    if (secs === undefined || !Number.isFinite(secs) || secs < 1) {
      lock.set({ until: 0, secs: undefined });
      remaining.set(0);
      return;
    }
    lock.set({ until: now() + secs * 1000, secs });
    remaining.set(Math.ceil(secs));
  };

  const clear = () => {
    lock.set(null);
    remaining.set(0);
  };

  effect(() => {
    const l = lock();
    if (!l || l.until === 0) return;
    const tick = () => {
      const left = Math.ceil((l.until - now()) / 1000);
      if (left <= 0) {
        lock.set(null);
        remaining.set(0);
      } else {
        remaining.set(left);
      }
    };
    const id = setInterval(tick, 250);
    onCleanup(() => clearInterval(id));
  });

  const isActive = () => {
    const l = lock();
    return l !== null && l.until !== 0 && remaining() > 0;
  };

  return {
    get locked() {
      return isActive();
    },
    get text() {
      const l = lock();
      // useLocale() subscribes the reader, so the sentence follows a later language switch.
      return l ? rateLimitText(l.secs, useLocale()) : "";
    },
    get remainingLabel() {
      return isActive() ? remainingTimeLabel(formatMmSs(remaining()), useLocale()) : "";
    },
    start,
    clear,
  };
}
