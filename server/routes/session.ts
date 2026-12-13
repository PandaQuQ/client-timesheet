import { Router } from "express";
import type { MfaMethod, SessionState } from "../../shared/contract";
import { csrfTokenFor } from "../auth/csrf";
import { authed, h } from "../http/context";
import { requireSession } from "../http/guards";
import { methodsOf, mfaState } from "../mfa/mfa";
import type { Services } from "../services";

/** v1.3 (PM 2026-12-13): resume a login after a page reload. No user profile in the body. */
export interface SessionStatusResponse {
  state: SessionState;
  methods: MfaMethod[];
  csrfToken: string;
}

const ALL_STATES: SessionState[] = ["mfa_pending", "enroll_required", "active"];

export function sessionRoutes(s: Services): Router {
  const r = Router();

  /**
   * GET /api/auth/session: callable in mfa_pending, enroll_required and active; no session -> 401.
   * methods = the second-step methods usable now (only in mfa_pending, as in the login response).
   */
  r.get("/auth/session", requireSession(s, ALL_STATES), h((_req, res) => {
    const { user, session } = authed(res);
    const out: SessionStatusResponse = {
      state: session.state,
      methods: session.state === "mfa_pending" ? methodsOf(mfaState(s.db, user.id)) : [],
      csrfToken: csrfTokenFor(s.config.csrfHmacKey, session.id_hash),
    };
    res.json(out);
  }));

  return r;
}
