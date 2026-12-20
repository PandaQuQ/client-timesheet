import express, { type ErrorRequestHandler, type Express, type Request, type Response } from "express";
import path from "node:path";
import { baseHeaders, entryForPath, htmlHeaders, API_HEADERS, type Entry } from "./security-headers";
import type { Services } from "./services";
import { contextMiddleware, ctx } from "./http/context";
import { closeAbandonedUpload } from "./files/upload";
import { ApiError } from "./http/errors";
import { logServerError } from "./http/logger";
import { authRoutes } from "./routes/auth";
import { mfaRoutes } from "./routes/mfa";
import { meRoutes } from "./routes/me";
import { sessionRoutes } from "./routes/session";
import { userRoutes } from "./routes/users";
import { registrationCodeRoutes } from "./routes/registration-codes";
import { clockRoutes } from "./routes/clock";
import { timeEntryRoutes } from "./routes/time-entries";
import { reimbursementRoutes } from "./routes/reimbursements";
import { changeRequestRoutes } from "./routes/change-requests";
import { settingsRoutes } from "./routes/settings";
import { reportRoutes } from "./routes/reports";
import { sharePageAdminRoutes } from "./routes/share-pages";
import { shareRoutes } from "./routes/share";
import { projectRoutes } from "./routes/projects";
import { positionRoutes } from "./routes/positions";

/**
 * HTTP entry point: /api (JSON, sessions, CSRF, Turnstile, rate limits) plus the built static files with the
 * right security headers per HTML entry. No access log on purpose: share URLs carry their token in the path
 * (contract section 8 #15); only server errors are logged, redacted.
 */
const ENTRY_FILE: Record<Entry, string> = {
  app: "index.html",
  login: "login/index.html",
  register: "register/index.html",
  redeem: "redeem/index.html",
  share: "s/index.html",
};

function apiRouter(s: Services): express.Router {
  const api = express.Router();
  api.use(contextMiddleware(s));
  api.use((_req, res, next) => {
    res.set(API_HEADERS);
    next();
  });
  const json = express.json({ limit: "64kb", type: "application/json", strict: true });
  api.use((req, res, next) => {
    json(req, res, (err?: unknown) => {
      if (err) ctx(res).badJson = true;
      next();
    });
  });
  api.use(meRoutes(s));
  api.use(sessionRoutes(s));
  api.use(authRoutes(s));
  api.use(mfaRoutes(s));
  api.use(userRoutes(s));
  api.use(registrationCodeRoutes(s));
  api.use(projectRoutes(s));
  api.use(positionRoutes(s));
  api.use(clockRoutes(s));
  api.use(timeEntryRoutes(s));
  api.use(reimbursementRoutes(s));
  api.use(changeRequestRoutes(s));
  api.use(reportRoutes(s));
  api.use(settingsRoutes(s));
  api.use(sharePageAdminRoutes(s));
  api.use(shareRoutes(s));
  api.use((_req, _res, next) => next(new ApiError("not_found")));
  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    const c = ctx(res);
    const e = err instanceof ApiError ? err : new ApiError("internal_error");
    if (!(err instanceof ApiError)) logServerError(s.log, c?.requestId ?? "-", req.method, req.originalUrl, err);
    if (res.headersSent) return;
    if (e.headers) res.set(e.headers);
    if (e.status === 413 || e.status === 422) closeAbandonedUpload(req, res);
    res.status(e.status).json({ error: { code: e.code, message: e.message, requestId: c?.requestId, ...(e.details ? { details: e.details } : {}) } });
  };
  api.use(onError);
  return api;
}

export function createApp(opts: { staticDir: string; services: Services }): Express {
  const root = path.resolve(opts.staticDir);
  const app = express();
  app.disable("x-powered-by");
  app.set("query parser", "simple");

  // Default headers on every response, including 404s and /api.
  app.use((_req, res, next) => {
    res.set(baseHeaders());
    next();
  });

  app.use("/api", apiRouter(opts.services));

  // HTML entries: GET/HEAD only, each with its own CSP.
  app.use((req: Request, res: Response, next) => {
    const entry = entryForPath(req.path);
    if (!entry) return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.set("Allow", "GET, HEAD");
      res.status(405).type("text/plain").send("Method Not Allowed");
      return;
    }
    res.set(htmlHeaders(entry));
    res.sendFile(path.join(root, ENTRY_FILE[entry]), { dotfiles: "deny" }, (err) => {
      if (err && !res.headersSent) res.status(404).type("text/plain").send("Not Found");
    });
  });

  // Hashed build assets and public files. Never directory indexes, never dotfiles (.vite/manifest.json).
  app.use(
    express.static(root, {
      index: false,
      redirect: false,
      dotfiles: "ignore",
      setHeaders(res, filePath) {
        if (filePath.includes(path.sep + "assets" + path.sep)) res.set("Cache-Control", "public, max-age=31536000, immutable");
      },
    }),
  );

  app.use((_req, res) => {
    res.status(404).type("text/plain").send("Not Found");
  });
  return app;
}
