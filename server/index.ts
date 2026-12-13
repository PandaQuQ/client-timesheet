import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { ConfigError, loadConfig } from "./config";
import { createServices } from "./services";
import { assertFilesDirOutsideStatic } from "./files/location";

const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = process.env.STATIC_DIR ?? path.resolve(here, "../dist/client");
// Loopback by default; the container sets HOST=0.0.0.0 (the Cloudflare tunnel is the only way in).
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);

try {
  // Refuses to start in production without https origins and every secret (contract section 8 #2, #16).
  const config = loadConfig();
  // Receipts must never be served as static files. Skipped when STATIC_DIR is unset or blank.
  assertFilesDirOutsideStatic(config.filesDir, process.env.STATIC_DIR);
  const services = createServices(config);
  createApp({ staticDir, services }).listen(port, host, () => {
    console.log("client-timesheet listening on " + host + ":" + port);
  });
} catch (e) {
  if (e instanceof ConfigError) {
    console.error("config error: " + e.message);
    process.exit(1);
  }
  throw e;
}
