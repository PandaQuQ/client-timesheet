import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "./app";

/** Tiny fixture of the built layout: five HTML entries, one asset, one dotfile. */
export function makeFixtureDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ct-static-"));
  const page = (t: string) => "<!doctype html><title>" + t + "</title>";
  for (const [file, t] of [["index.html", "app"], ["login/index.html", "login"], ["register/index.html", "register"], ["redeem/index.html", "redeem"], ["s/index.html", "share"]]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), page(t));
  }
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "assets/app-abc123.js"), "export {};");
  fs.writeFileSync(path.join(dir, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  fs.mkdirSync(path.join(dir, ".vite"));
  fs.writeFileSync(path.join(dir, ".vite/manifest.json"), "{}");
  return dir;
}

export async function listen(staticDir: string): Promise<{ base: string; close(): Promise<void> }> {
  const server = createApp({ staticDir }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return { base: "http://127.0.0.1:" + port, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
