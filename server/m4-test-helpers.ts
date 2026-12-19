import { createHash } from "node:crypto";
import { setDefaultProject, type M2 } from "./m2-test-helpers";
import { TrustedProxies } from "./lib/trusted-proxies";
import { bootstrapAdmin, inviteEmployee, startHarness, type Harness } from "./test-support";

export { adminCreate, at, clockIn, clockOut, errCode, errField, type M2 } from "./m2-test-helpers";

/** Same shape as withM2 (one admin, Amy and Ben), optionally trusting 127.0.0.1 so tests can set CF-Connecting-IP. */
export async function withShare(fn: (t: M2) => Promise<void>, o: { trustLoopback?: boolean } = {}): Promise<void> {
  const h = await startHarness(o.trustLoopback ? { config: { trustedProxies: TrustedProxies.parse(["127.0.0.1"]) } } : {});
  try {
    const admin = await bootstrapAdmin(h);
    const amy = await inviteEmployee(h, admin.client, "amy@example.test", "Amy");
    const ben = await inviteEmployee(h, admin.client, "ben@example.test", "Ben");
    const pr = await admin.client.post("/api/admin/projects", {
      name: "Default Project",
      memberIds: [admin.userId, amy.userId, ben.userId],
    });
    if (pr.status !== 201) throw new Error("default project " + pr.status + " " + JSON.stringify(pr.body));
    const defaultProjectId = pr.body.project.id as string;
    setDefaultProject([admin.client, amy.client, ben.client], defaultProjectId);
    await fn({ h, admin: { client: admin.client, userId: admin.userId }, amy, ben, defaultProjectId });
  } finally {
    await h.close();
  }
}

/** POST /api/share-pages as the admin with valid defaults for Amy and Ben in December 2026. */
export const createShare = (t: M2, over: Record<string, unknown> = {}) =>
  t.admin.client.post("/api/share-pages", { title: "12 月工时", userIds: [t.amy.userId, t.ben.userId], from: "2026-12-01", to: "2026-12-31", ...over });

export interface Raw {
  status: number;
  text: string;
  headers: Headers;
  json: any;
}

/** A bare fetch with no cookie and no Origin: what a client of the share link sends. */
export async function rawFetch(h: Harness, path: string, o: { method?: string; headers?: Record<string, string> } = {}): Promise<Raw> {
  const res = await fetch(h.base + path, { method: o.method ?? "GET", headers: o.headers });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, text, headers: res.headers, json };
}

export const shareGet = (h: Harness, token: string, headers: Record<string, string> = {}) => rawFetch(h, "/api/share/" + token, { headers });

/** Creates a page and returns its id and one-time token. */
export async function newShare(t: M2, over: Record<string, unknown> = {}): Promise<{ id: string; token: string; expiresAt: string | null }> {
  const r = await createShare(t, over);
  if (r.status !== 201) throw new Error("share create " + r.status + " " + JSON.stringify(r.body));
  return r.body;
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Every object key in a JSON value, recursively. */
export function allKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (out.push(k), allKeys(x, out));
  return out;
}

export const sharePageRow = (h: Harness, id: string) => h.s.db.prepare("SELECT * FROM share_pages WHERE id=?").get(id) as Record<string, any>;
export const shareAudits = (h: Harness, action?: string) =>
  (h.s.db.prepare("SELECT action, actor_user_id, actor_kind, target_kind, target_id, before, after, meta FROM audit_log WHERE action LIKE 'share.%'" + (action ? " AND action=?" : "") + " ORDER BY rowid").all(...(action ? [action] : [])) as any[]).map((r) => ({
    ...r,
    before: r.before ? JSON.parse(r.before) : null,
    after: r.after ? JSON.parse(r.after) : null,
  }));
