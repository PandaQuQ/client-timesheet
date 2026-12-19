import type { Response } from "express";
import type { Role, SessionState } from "../../shared/contract";
import { writeAudit, type AuditEvent } from "../audit/audit";
import { csrfTokenFor } from "../auth/csrf";
import { PARTIAL_SESSION_MS, clearSessionCookie, effectiveLifetime, sessionCookie } from "../auth/sessions";
import { ctx } from "../http/context";
import { ApiError } from "../http/errors";
import type { Services } from "../services";

/** Audit with the request's actor, IP and user agent filled in. */
export function audit(s: Services, res: Response, e: Omit<AuditEvent, "actorKind" | "ip" | "userAgent"> & { actorKind?: AuditEvent["actorKind"] }): void {
  const c = ctx(res);
  const actorUserId = e.actorUserId !== undefined ? e.actorUserId : (c.user?.id ?? null);
  writeAudit(s.db, s.now(), {
    ...e,
    actorUserId,
    actorKind: e.actorKind ?? (actorUserId ? "user" : "anonymous"),
    ip: c.ip,
    userAgent: c.userAgent,
    meta: { requestId: c.requestId, ...(e.meta ?? {}) },
  });
}

/** Starts a session, sets the cookie, returns the CSRF token for the response body. */
export function startSession(
  s: Services,
  res: Response,
  userId: string,
  role: Role,
  state: SessionState,
  sessionTimeoutHours: number | null = null,
): { csrfToken: string; idHash: string } {
  const c = ctx(res);
  const { token, idHash } = s.sessions.create(userId, role, state, c.ip, c.userAgent, sessionTimeoutHours);
  const maxAge = state === "active" ? effectiveLifetime(role, sessionTimeoutHours).absoluteMs : PARTIAL_SESSION_MS;
  res.setHeader("Set-Cookie", sessionCookie(token, maxAge / 1000));
  return { csrfToken: csrfTokenFor(s.config.csrfHmacKey, idHash), idHash };
}

export function setRotatedCookie(res: Response, token: string, role: Role, sessionTimeoutHours: number | null = null): void {
  res.setHeader("Set-Cookie", sessionCookie(token, effectiveLifetime(role, sessionTimeoutHours).absoluteMs / 1000));
}

export function clearCookie(res: Response): void {
  res.setHeader("Set-Cookie", clearSessionCookie());
}

/** Turnstile (contract section 8 #6): fail closed, 400 turnstile_failed. */
export async function requireTurnstile(s: Services, res: Response, token: string): Promise<void> {
  if (!(await s.turnstile(token, ctx(res).ip))) throw new ApiError("turnstile_failed");
}
