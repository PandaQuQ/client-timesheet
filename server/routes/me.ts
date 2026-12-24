import { Router } from "express";
import {
  SESSION_TIMEOUT_MAX_HOURS,
  SESSION_TIMEOUT_MIN_HOURS,
  USER_LOCALES,
  type AuditAction,
  type MeResponse,
  type PatchMePreferencesRequest,
  type PatchMePreferencesResponse,
  type PublicConfig,
  type SessionUser,
} from "../../shared/contract";
import { csrfTokenFor } from "../auth/csrf";
import { run, tx } from "../db";
import { authed, h } from "../http/context";
import { validationFailed } from "../http/errors";
import { body, requireSession } from "../http/guards";
import { isValidTimezone } from "../http/validate";
import { isoSeconds } from "../lib/time";
import { hasSecondFactor, methodsOf, mfaState } from "../mfa/mfa";
import type { Services } from "../services";
import { cleanDisplayName, findUserById, toSessionUser, toUserPreferences, updateDisplayName } from "../users/users";
import { hasClockedIn, ledgerTimezone } from "../users/onboarding";
import { audit } from "./shared";

const PREFS_AUDIT = {
  sessionTimeout: "user.session_timeout_changed",
  locale: "user.locale_changed",
} as const satisfies Record<string, AuditAction>;

export function meRoutes(s: Services): Router {
  const r = Router();

  /** Anonymous cross-origin server identity & version probe for client setup. */
  r.options("/probe", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
    res.setHeader("Access-Control-Max-Age", "600");
    res.status(204).end();
  });

  r.get("/probe", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
    res.json({
      service: "client-timesheet",
      ok: true,
      version: process.env.APP_VERSION?.trim() || "2.8.2",
      apiVersion: "2.8.2",
    });
  });

  /** Public values only (contract 5.1). The Turnstile secret never leaves the server. */
  r.get("/config", (_req, res) => {
    const out: PublicConfig = {
      turnstileSiteKey: s.config.turnstileSiteKey,
      appName: s.config.appName,
      appDownloadUrl: s.config.appDownloadUrl,
    };
    res.json(out);
  });

  r.get("/me", requireSession(s), h((_req, res) => {
    const { user, session } = authed(res);
    const st = mfaState(s.db, user.id);
    const enrolled = hasSecondFactor(st);
    const required = user.mfa_required === 1;
    const out: MeResponse = {
      user: toSessionUser(user, s.db),
      csrfToken: csrfTokenFor(s.config.csrfHmacKey, session.id_hash),
      mfa: { required, enrolled, methods: methodsOf(st) },
      onboarding: { mfaDone: enrolled || !required, hasClockedIn: hasClockedIn(s.db, user.id) },
      ledgerTimezone: ledgerTimezone(s.db),
      preferences: toUserPreferences(user),
    };
    res.json(out);
  }));

  r.patch("/me", requireSession(s), h((req, res) => {
    const b = body<{ displayName?: string; timezone?: string }>(req, res, {
      displayName: { type: "string", max: 200, optional: true },
      timezone: { type: "string", max: 64, optional: true },
    });
    if (b.displayName === undefined && b.timezone === undefined) throw validationFailed("body");
    const { user } = authed(res);
    const name = b.displayName !== undefined ? cleanDisplayName(b.displayName) : undefined;
    if (b.timezone !== undefined && !isValidTimezone(b.timezone)) throw validationFailed("timezone");
    const updated = tx(s.db, () => {
      const now = s.now();
      if (name !== undefined && name !== user.display_name) updateDisplayName(s.db, now, user.id, name);
      if (b.timezone !== undefined) run(s.db, "UPDATE users SET timezone=?, updated_at=? WHERE id=?", b.timezone, isoSeconds(now), user.id);
      const after = findUserById(s.db, user.id)!;
      audit(s, res, {
        action: "user.profile_updated",
        targetKind: "user",
        targetId: user.id,
        before: { displayName: user.display_name, timezone: user.timezone },
        after: { displayName: after.display_name, timezone: after.timezone },
      });
      return after;
    });
    const out: SessionUser = toSessionUser(updated, s.db);
    res.json(out);
  }));

  /** Contract 5.1 (v1.11): per-user session timeout (1..720 h or null) and locale preferences. */
  r.patch("/me/preferences", requireSession(s), h((req, res) => {
    const b = body<PatchMePreferencesRequest>(req, res, {
      sessionTimeoutHours: {
        type: "int",
        min: SESSION_TIMEOUT_MIN_HOURS,
        max: SESSION_TIMEOUT_MAX_HOURS,
        optional: true,
        nullable: true,
      },
      locale: { type: "enum", values: USER_LOCALES, optional: true },
    });
    if (b.sessionTimeoutHours === undefined && b.locale === undefined) throw validationFailed("body");
    const { user } = authed(res);
    const timeoutChanged = b.sessionTimeoutHours !== undefined && b.sessionTimeoutHours !== user.session_timeout_hours;
    const localeChanged = b.locale !== undefined && b.locale !== user.locale;
    if (!timeoutChanged && !localeChanged) {
      const out: PatchMePreferencesResponse = { preferences: toUserPreferences(user) };
      res.json(out);
      return;
    }
    const updated = tx(s.db, () => {
      const nowIso = isoSeconds(s.now());
      const nextTimeout = b.sessionTimeoutHours !== undefined ? b.sessionTimeoutHours : user.session_timeout_hours;
      const nextLocale = b.locale !== undefined ? b.locale : user.locale;
      run(
        s.db,
        "UPDATE users SET session_timeout_hours=?, locale=?, updated_at=? WHERE id=?",
        nextTimeout, nextLocale, nowIso, user.id,
      );
      if (timeoutChanged) {
        s.sessions.recomputeForUser(user.id, user.role, nextTimeout);
        audit(s, res, {
          action: PREFS_AUDIT.sessionTimeout,
          targetKind: "user",
          targetId: user.id,
          before: { sessionTimeoutHours: user.session_timeout_hours },
          after: { sessionTimeoutHours: nextTimeout },
        });
      }
      if (localeChanged) {
        audit(s, res, {
          action: PREFS_AUDIT.locale,
          targetKind: "user",
          targetId: user.id,
          before: { locale: user.locale },
          after: { locale: nextLocale },
        });
      }
      return findUserById(s.db, user.id)!;
    });
    const out: PatchMePreferencesResponse = { preferences: toUserPreferences(updated) };
    res.json(out);
  }));

  return r;
}
