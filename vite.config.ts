import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Multi-page build: exactly five HTML entries, one per CSP profile (contract §8 #10).
 * Navigation between entries is a full page load. There is deliberately no /reset entry:
 * password_reset codes are redeemed on /redeem.
 */
export const ENTRIES = {
  app: "client/index.html",
  login: "client/login/index.html",
  register: "client/register/index.html",
  redeem: "client/redeem/index.html",
  share: "client/s/index.html",
} as const;

/** Dev only: mirror the production routing (/login -> login/index.html, /s/<token> -> s/index.html). */
function entryDevRewrite(): Plugin {
  return {
    name: "entry-dev-rewrite",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? "";
        const m = /^\/(login|register|redeem)\/?(?:[?#]|$)/.exec(url);
        if (m) req.url = "/" + m[1] + "/index.html";
        else if (/^\/s\/[^?#]+/.test(url)) req.url = "/s/index.html";
        next();
      });
    },
  };
}

/**
 * DEV ONLY MOCK. The server stub (backend-owned) answers every /api with 404, so the dev server answers
 * GET /api/config itself with Cloudflare's documented "always passes" Turnstile TEST site key:
 * https://developers.cloudflare.com/turnstile/troubleshooting/testing/
 * It exists only in `vite dev` (apply: "serve"); it is never part of a build, and the production bundle has no key.
 * Set DEV_CONFIG_MOCK=off to forward /api/config to the real backend instead (once it exists).
 */
export const DEV_TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";

function devConfigMock(): Plugin {
  return {
    name: "dev-only-api-config-mock",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (process.env.DEV_CONFIG_MOCK === "off") return next();
        if (req.method !== "GET" || (req.url ?? "").split("?")[0] !== "/api/config") return next();
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify({ turnstileSiteKey: DEV_TURNSTILE_TEST_SITE_KEY, appName: "工时账本 (dev mock)" }));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), entryDevRewrite(), devConfigMock()],
  root: path.resolve(__dirname, "client"),
  appType: "mpa",
  resolve: { alias: { "@shared": path.resolve(__dirname, "shared") } },
  build: {
    outDir: path.resolve(__dirname, "dist/client"),
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      input: Object.fromEntries(Object.entries(ENTRIES).map(([k, v]) => [k, path.resolve(__dirname, v)])),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    fs: { allow: [path.resolve(__dirname)] },
    proxy: { "/api": "http://127.0.0.1:8787" },
  },
});
