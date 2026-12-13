import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";

const here = path.dirname(fileURLToPath(import.meta.url));
const staticDir = process.env.STATIC_DIR ?? path.resolve(here, "../dist/client");
// Loopback by default; the container sets HOST=0.0.0.0 (the Cloudflare tunnel is the only way in).
const host = process.env.HOST ?? "127.0.0.1";
const port = Number(process.env.PORT ?? 8787);

createApp({ staticDir }).listen(port, host, () => {
  console.log("static server stub listening on " + host + ":" + port);
});
