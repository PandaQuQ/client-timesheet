/**
 * Corrects for a wrong phone clock. Every response that carries serverNow (clock/status, clock/in, clock/out,
 * and the details of clock 409s) calls observe(); offset = serverNow - client receive time. The offset ignores
 * one-way network latency (a few hundred ms at most), which is fine for a running timer that shows seconds.
 * serverNow is for display only; it is never sent back and never used for billing.
 */
export class ServerClock {
  private offset = 0;
  private synced = false;

  observe(serverNowIso: string, receivedAtMs: number = Date.now()): void {
    const t = Date.parse(serverNowIso);
    if (Number.isNaN(t)) return;
    this.offset = t - receivedAtMs;
    this.synced = true;
  }

  get offsetMs(): number {
    return this.offset;
  }

  get isSynced(): boolean {
    return this.synced;
  }

  /** Server time in epoch ms, derived from the device clock. */
  now(clientNowMs: number = Date.now()): number {
    return clientNowMs + this.offset;
  }

  /** Whole seconds a running entry has been open, never negative. */
  elapsedSeconds(startedAtIso: string, clientNowMs: number = Date.now()): number {
    const start = Date.parse(startedAtIso);
    if (Number.isNaN(start)) return 0;
    return Math.max(0, Math.floor((this.now(clientNowMs) - start) / 1000));
  }
}

/** 3725 -> "1:02:05" */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h + ":" + String(m).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
}
