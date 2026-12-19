import { randomUUID } from "node:crypto";
import { Client, TEST_ORIGIN, bootstrapAdmin, inviteEmployee, startHarness, type Harness, type Res } from "./test-support";

const defaultProjectByClient = new WeakMap<Client, string>();

export const defaultProjectFor = (c: Client) => defaultProjectByClient.get(c);

export function setDefaultProject(clients: readonly Client[], projectId: string): void {
  for (const c of clients) defaultProjectByClient.set(c, projectId);
}

/** Shared setup for the M2 tests: one admin, two employees, and a default assigned project. */
export async function withM2(fn: (t: M2) => Promise<void>): Promise<void> {
  const h = await startHarness();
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

export interface M2 {
  h: Harness;
  admin: { client: Client; userId: string };
  amy: { client: Client; userId: string };
  ben: { client: Client; userId: string };
  defaultProjectId: string;
}

/** Moves the fake clock to an absolute UTC instant. */
export const at = (h: Harness, iso: string) => {
  h.clock.t = Date.parse(iso);
};

export const clockIn = (c: Client, b: Record<string, unknown> = {}, key: string = randomUUID()) => {
  const def = defaultProjectByClient.get(c);
  const body = "projectId" in b || !def ? b : { projectId: def, ...b };
  return c.post("/api/clock/in", body, { headers: { "Idempotency-Key": key } });
};
export const clockOut = (c: Client, b: Record<string, unknown> = {}, key: string = randomUUID()) => c.post("/api/clock/out", b, { headers: { "Idempotency-Key": key } });

/** Admin direct create (contract 5.6). */
export const adminCreate = (t: M2, userId: string, startedAt: string, endedAt: string, extra: Record<string, unknown> = {}) =>
  t.admin.client.post("/api/admin/time-entries", { userId, startedAt, endedAt, reason: "fix", ...extra });

export const errCode = (r: Res) => (r.body?.error?.code as string | undefined) ?? String(r.status);
export const errField = (r: Res) => r.body?.error?.details?.field as string | undefined;

export interface Part {
  name: string;
  filename?: string;
  contentType?: string;
  data: Buffer | string;
}

/** Raw multipart POST /api/files with the client's cookie, CSRF token and Origin (overridable). */
export async function upload(h: Harness, c: Client, parts: Part[], o: { csrf?: string | null; origin?: string | null; contentType?: string } = {}): Promise<Res> {
  const boundary = "----ctboundary" + randomUUID();
  const chunks: Buffer[] = [];
  for (const p of parts) {
    let head = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + p.name + "\"";
    if (p.filename !== undefined) head += "; filename=\"" + p.filename + "\"";
    head += "\r\n";
    if (p.contentType) head += "Content-Type: " + p.contentType + "\r\n";
    chunks.push(Buffer.from(head + "\r\n"), Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data), Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from("--" + boundary + "--\r\n"));
  const headers: Record<string, string> = { "Content-Type": o.contentType ?? "multipart/form-data; boundary=" + boundary };
  const origin = o.origin === undefined ? TEST_ORIGIN : o.origin;
  if (origin) headers.Origin = origin;
  if (c.cookie) headers.Cookie = c.cookie;
  const csrf = o.csrf === undefined ? c.csrf : o.csrf;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(h.base + "/api/files", { method: "POST", headers, body: Buffer.concat(chunks) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
}

export const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest-of-png")]);
export const pdfOfSize = (n: number) => Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(n - 9, 0x20)]);

/** Uploads a small PNG as c and returns its id. */
export async function uploadPng(h: Harness, c: Client): Promise<string> {
  const r = await upload(h, c, [{ name: "file", filename: "r.png", contentType: "image/png", data: PNG_BYTES }]);
  if (r.status !== 201) throw new Error("upload " + r.status + " " + JSON.stringify(r.body));
  return r.body.id as string;
}

export { startHarness };
