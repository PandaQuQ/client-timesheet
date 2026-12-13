import fs from "node:fs";
import path from "node:path";
import { ConfigError } from "../config";

/**
 * Startup check (PM review, 2026-12-13): receipts must not be stored where they would be served as static files.
 * FILES_DIR is created lazily, so a path that does not exist yet is resolved by realpath-ing its nearest existing
 * ancestor and appending the remaining segments. The same is done for STATIC_DIR.
 */
export function resolveNearest(p: string): string {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      const parent = path.dirname(cur);
      if (parent === cur) return path.join(cur, ...rest);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/** True when `child` is `parent` or lies below it, judged by path.relative rather than string prefixes. */
export function isSameOrInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/**
 * Throws ConfigError when FILES_DIR is STATIC_DIR or inside it. `staticDir` must be the directory the app actually
 * serves, i.e. the same value passed to createApp (the default ../dist/client when STATIC_DIR is unset). createApp
 * has no mode without static files, so there is no case in which this check is skipped.
 */
export function assertFilesDirOutsideStatic(filesDir: string, staticDir: string): void {
  const files = resolveNearest(filesDir);
  const stat = resolveNearest(staticDir);
  if (isSameOrInside(files, stat)) {
    throw new ConfigError(`FILES_DIR must not be inside STATIC_DIR: FILES_DIR resolves to ${files}, STATIC_DIR resolves to ${stat}`);
  }
}
