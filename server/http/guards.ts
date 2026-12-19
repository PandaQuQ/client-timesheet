import type { Request, RequestHandler, Response } from "express";
import type { SessionState } from "../../shared/contract";
import { csrfTokenValid } from "../auth/csrf";
import { clearSessionCookie, readSessionCookie } from "../auth/sessions";
import { run } from "../db";
import { hasSecondFactor, mfaState } from "../mfa/mfa";
import type { Services } from "../services";
import { findUserById } from "../users/users";
import { ctx } from "./context";
import { ApiError, validationFailed } from "./errors";
import { parseObject, type Schema } from "./validate";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function hasBody(req: Request): boolean {
  const len = req.headers["content-length"];
  return (len !== undefined && len !== "0") || req.headers["transfer-encoding"] !== undefined;
}

/**
 * CSRF parts 2 and 3 (contract section 3): Origin must equal APP_ORIGIN; a body must be application/json.
 * v1.4: POST /api/files passes multipart=true, which only relaxes part 3 (multipart/form-data is accepted);
 * the Origin check here and the X-CSRF-Token check in requireSession still apply.
 */
function originAndTypeOk(s: Services, req: Request, multipart = false): boolean {
  if (req.headers.origin !== s.config.appOrigin) return false;
  if (!hasBody(req)) return true;
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  return type === "application/json" || (multipart && type === "multipart/form-data");
}

/** Writes without a session (login, register, redeem): Origin + JSON only; Turnstile is checked in the handler. */
export function publicWrite(s: Services): RequestHandler {
  return (req, _res, next) => {
    next(originAndTypeOk(s, req) ? undefined : new ApiError("csrf_invalid"));
  };
}

/**
 * Session gate. Order (contract section 0): 401 unauthenticated, then 403 csrf_invalid, then 403 mfa_required.
 * `states` lists the session states this endpoint accepts. A full (active) session calling an endpoint that
 * only exists for partial sessions gets 404.
 */
export function requireSession(s: Services, states: readonly SessionState[] = ["active"], opts: { multipart?: boolean } = {}): RequestHandler {
  return (req, res, next) => {
    const c = ctx(res);
    const session = s.sessions.find(readSessionCookie(req.headers.cookie));
    const user = session ? findUserById(s.db, session.user_id) : undefined;
    if (!session || !user || user.status !== "active") {
      res.setHeader("Set-Cookie", clearSessionCookie());
      return next(new ApiError("unauthenticated"));
    }
    if (!SAFE.has(req.method) && (!originAndTypeOk(s, req, opts.multipart) || !csrfTokenValid(s.config.csrfHmacKey, session.id_hash, header(req, "x-csrf-token")))) {
      return next(new ApiError("csrf_invalid"));
    }
    // Defence in depth: an admin without a second factor is never "active" (contract section 8 #4).
    if (session.state === "active" && user.role === "admin" && !hasSecondFactor(mfaState(s.db, user.id))) {
      run(s.db, "UPDATE sessions SET state='enroll_required' WHERE id_hash=?", session.id_hash);
      session.state = "enroll_required";
    }
    if (!states.includes(session.state)) {
      if (session.state === "active") return next(new ApiError("not_found"));
      return next(new ApiError("mfa_required", { state: session.state }));
    }
    s.sessions.touch(session, user.role, user.session_timeout_hours);
    c.session = session;
    c.user = user;
    next();
  };
}

/** Admin-only endpoints answer 404 to everyone else (no existence leak, contract section 0). */
export function requireAdmin(): RequestHandler {
  return (_req, res, next) => {
    next(ctx(res).user?.role === "admin" ? undefined : new ApiError("not_found"));
  };
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === "string" ? v : undefined;
}

/** Strictly parsed JSON body (422 validation_failed on bad JSON, unknown or invalid fields). */
export function body<T>(req: Request, res: Response, schema: Schema): T {
  if (ctx(res).badJson) throw validationFailed("body");
  return parseObject<T>(req.body, schema);
}
