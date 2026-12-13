import { validationFailed } from "../http/errors";
import { charLength } from "../http/validate";

/** Admin reason for direct edits (v1.4 D8): required, 1–500 characters after trimming. */
export const REASON_MAX = 500;

export function parseReason(v: unknown, field = "reason"): string {
  if (typeof v !== "string") throw validationFailed(field);
  const t = v.trim();
  if (t === "" || charLength(t) > REASON_MAX) throw validationFailed(field);
  return t;
}
