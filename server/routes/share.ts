import fs from "node:fs";
import { Router } from "express";
import { storagePath } from "../files/files";
import { ctx, h } from "../http/context";
import { RULES, keys } from "../throttle/throttle";
import type { Services } from "../services";
import { ledgerTimezone } from "../settings/ledger-timezone";
import { hashShareToken, findShareByTokenHash, recordShareAccess, sharePageStatus } from "../shares/share-pages";
import { buildShareView } from "../shares/share-view";
import { findSharePhoto } from "../time/photos";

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
 * GET /api/share/:token and GET /api/share/:token/photos/:photoId, anonymous and read-only.
 * No session, cookie or CSRF is read. Unknown, revoked, expired or out-of-scope requests get the exact same 404;
 * each 404 counts against share:ip:<ip> (30 in 5 minutes locks that IP for 10 minutes with 429).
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

  r.get("/share/:token/photos/:photoId", h((req, res) => {
    res.set(SHARE_HEADERS);
    const key = keys.shareIp(ctx(res).ipKey);
    s.throttle.assertNotLocked([key]);
    const now = s.now();
    const row = findShareByTokenHash(s.db, hashShareToken(String(req.params.token)));
    if (!row || sharePageStatus(row, now) !== "active" || !row.show_photos) {
      s.throttle.fail(key, RULES.shareIp);
      res.status(404).json(NOT_FOUND_BODY);
      return;
    }
    const f = findSharePhoto(s.db, row.id, String(req.params.photoId), row.range_start, row.range_end, ledgerTimezone(s.db));
    if (!f) {
      s.throttle.fail(key, RULES.shareIp);
      res.status(404).json(NOT_FOUND_BODY);
      return;
    }
    const bytes = fs.readFileSync(storagePath(s.config.filesDir, f.storage_key));
    res.set({
      "Content-Type": f.mime,
      "Content-Disposition": "inline",
      ...SHARE_HEADERS,
    });
    res.status(200).end(bytes);
  }));

  return r;
}
