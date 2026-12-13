/** UTC timestamps in the fixed contract format YYYY-MM-DDTHH:MM:SSZ (lexicographic order = time order). */
export function isoSeconds(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19) + "Z";
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Injectable clock. Every service takes one so tests can move time. */
export type Now = () => number;
