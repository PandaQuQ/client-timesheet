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

export default defineConfig({
  plugins: [react(), entryDevRewrite()],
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
