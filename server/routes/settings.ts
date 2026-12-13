import { Router } from "express";
import type { AdminSettings, AdminTimezonesResponse } from "../../shared/contract";
import { tx } from "../db";
import { h } from "../http/context";
import { validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import type { Services } from "../services";
import { canonicalTimezone, ledgerTimezone, setLedgerTimezone, supportedTimezones } from "../settings/ledger-timezone";
import { audit } from "./shared";

/** Contract §5.6 v1.6 (M3): ledger timezone settings. Admin only; employees get 404 from requireAdmin. */
export function settingsRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];

  r.get("/admin/settings", ...admin, h((_req, res) => {
    res.json({ ledgerTimezone: ledgerTimezone(s.db) } satisfies AdminSettings);
  }));

  r.get("/admin/settings/timezones", ...admin, h((_req, res) => {
    res.json({ timezones: [...supportedTimezones()] } satisfies AdminTimezonesResponse);
  }));

  r.patch("/admin/settings", ...admin, h((req, res) => {
    const b = body<{ ledgerTimezone: unknown }>(req, res, { ledgerTimezone: { type: "json" } });
    const next = canonicalTimezone(b.ledgerTimezone);
    if (next === null) throw validationFailed("ledgerTimezone");
    const out = tx(s.db, () => {
      const current = ledgerTimezone(s.db);
      // An alias that resolves to the current name is no change: 200, no audit (contract §5.6).
      if (next !== current) {
        setLedgerTimezone(s.db, next);
        audit(s, res, {
          action: "settings.ledger_timezone_changed",
          targetKind: "settings",
          targetId: "ledger_timezone",
          before: { ledgerTimezone: current },
          after: { ledgerTimezone: next },
        });
      }
      return { ledgerTimezone: next } satisfies AdminSettings;
    });
    res.json(out);
  }));

  return r;
}
