import { Router } from "express";
import { ctx, h } from "../http/context";
import { RULES } from "../throttle/throttle";
import type { Services } from "../services";
import { ledgerTimezone } from "../settings/ledger-timezone";
import { hashShareToken, findShareByTokenHash, recordShareAccess, sharePageStatus } from "../shares/share-pages";
import { buildShareView } from "../shares/share-view";
import { keys } from "../throttle/throttle";

/** Contract 6.2 and 8 #9: headers on every response of the share endpoint, errors included. */
const SHARE_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

/** The one body for an unknown, revoked or expired token (contract 6.2): no requestId, so the bytes are identical. */
const NOT_FOUND_BODY = { error: { code: "not_found", message: "链接无效或已撤销" } };

/**
 * GET /api/share/:token, anonymous and read-only (HEAD works through GET; every other method has no handler).
 * No session, cookie or CSRF is read. Unknown, revoked and expired tokens get the same 404 after the same single
 * index lookup; each 404 counts against share:ip:<ip> (30 in 5 minutes locks that IP for 10 minutes with 429, which
 * does not depend on any token's state).
 */
export function shareRoutes(s: Services): Router {
  const r = Router();

  r.get("/share/:token", h((req, res) => {
    res.set(SHARE_HEADERS);
    const key = keys.shareIp(ctx(res).ipKey);
    s.throttle.assertNotLocked([key]);
    const now = s.now();
    const row = findShareByTokenHash(s.db, hashShareToken(String(req.params.token)));
    if (!row || sharePageStatus(row, now) !== "active") {
      s.throttle.fail(key, RULES.shareIp);
      res.status(404).json(NOT_FOUND_BODY);
      return;
    }
    recordShareAccess(s.db, now, row.id);
    res.json(buildShareView(s.db, row, now, ledgerTimezone(s.db)));
  }));

  return r;
}
