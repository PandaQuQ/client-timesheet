import type { NextFunction, Request, RequestHandler, Response } from "express";
import { randomUUID } from "node:crypto";
import type { SessionRow } from "../auth/sessions";
import type { UserRow } from "../users/users";
import { clientIp, ipRateKey } from "../lib/ip";
import type { Services } from "../services";

export interface RequestCtx {
  requestId: string;
  ip: string;
  /** IPv4, or the IPv6 /64, for rate-limit keys. */
  ipKey: string;
  userAgent: string | null;
  session?: SessionRow;
  user?: UserRow;
  /** Set when the JSON body could not be parsed; handlers answer 422. */
  badJson?: boolean;
}

export function ctx(res: Response): RequestCtx {
  return res.locals.ctx as RequestCtx;
}

/** The authenticated user and session; only call behind requireSession(). */
export function authed(res: Response): { user: UserRow; session: SessionRow } {
  const c = ctx(res);
  if (!c.user || !c.session) throw new Error("authed() used without requireSession()");
  return { user: c.user, session: c.session };
}

export function contextMiddleware(s: Services): RequestHandler {
  return (req, res, next) => {
    const ip = clientIp(req, s.config.trustedProxies);
    const ua = req.headers["user-agent"];
    res.locals.ctx = { requestId: randomUUID(), ip, ipKey: ipRateKey(ip), userAgent: typeof ua === "string" ? ua : null } satisfies RequestCtx;
    next();
  };
}

/** Wraps an async handler so rejections reach the error middleware (Express 4). */
export function h(fn: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .catch(next);
  };
}
