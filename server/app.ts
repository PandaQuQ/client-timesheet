import express, { type Express, type Request, type Response } from "express";
import path from "node:path";
import { baseHeaders, entryForPath, htmlHeaders, type Entry } from "./security-headers";

/**
 * STUB. This only serves the built static files with the right security headers per HTML entry.
 * /api/* is owned by the backend engineer, who will replace or extend this server (sessions, CSRF,
 * Turnstile verification, rate limits, the real API). Until then every /api request answers a bare 404.
 * No request logging on purpose: share URLs carry their token in the path (contract section 8 #15).
 */
const ENTRY_FILE: Record<Entry, string> = {
  app: "index.html",
  login: "login/index.html",
  register: "register/index.html",
  redeem: "redeem/index.html",
  share: "s/index.html",
};

export function createApp(opts: { staticDir: string }): Express {
  const root = path.resolve(opts.staticDir);
  const app = express();
  app.disable("x-powered-by");

  // Default headers on every response, including 404s and /api.
  app.use((_req, res, next) => {
    res.set(baseHeaders());
    next();
  });

  app.use("/api", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(404).json({ error: { code: "not_found", message: "接口尚未实现" } });
  });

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
