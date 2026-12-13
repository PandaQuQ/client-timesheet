import { test } from "node:test";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PNG_BYTES, errCode, errField, pdfOfSize, upload, withM2, type M2 } from "./m2-test-helpers";
import { TEST_ORIGIN } from "./test-support";
import { ConfigError, loadConfig } from "./config";
import { assertFilesDirOutsideStatic } from "./files/location";
import type { Client } from "./test-support";

const dirFiles = (t: M2) => (fs.existsSync(t.h.s.config.filesDir) ? fs.readdirSync(t.h.s.config.filesDir).sort() : []);
const fileRows = (t: M2) => (t.h.s.db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;

interface Raw {
  status: number;
  headers: Record<string, string>;
  body: string;
  closed: boolean;
  sentBytes: number;
}

/**
 * Sends a multipart upload over a raw socket and keeps sending the body slowly after the server has answered,
 * like a client that is still uploading. Resolves when the server closes the connection (or after timeoutMs).
 */
function rawUpload(t: M2, c: Client, parts: { name: string; data: Buffer }[], totalBody: number, timeoutMs = 5000): Promise<Raw> {
  const url = new URL(t.h.base);
  const boundary = "----raw" + randomUUID();
  const head = (p: { name: string; data?: Buffer }) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\n`);
  const first = Buffer.concat(parts.flatMap((p, i) => (i === 0 ? [head(p), p.data] : [Buffer.from("\r\n"), head(p), p.data])));
  const headers =
    `POST /api/files HTTP/1.1\r\nHost: ${url.host}\r\nOrigin: ${TEST_ORIGIN}\r\nCookie: ${c.cookie}\r\nX-CSRF-Token: ${c.csrf}\r\n` +
    `Content-Type: multipart/form-data; boundary=${boundary}\r\nContent-Length: ${totalBody}\r\n\r\n`;
  return new Promise((resolve, reject) => {
    const sock = net.connect(Number(url.port), url.hostname);
    let received = Buffer.alloc(0);
    let sentBytes = 0;
    let timer: NodeJS.Timeout | undefined;
    let feeder: NodeJS.Timeout | undefined;
    const done = (closed: boolean) => {
      clearTimeout(timer);
      clearInterval(feeder);
      sock.destroy();
      const text = received.toString("latin1");
      const split = text.indexOf("\r\n\r\n");
      const lines = text.slice(0, Math.max(split, 0)).split("\r\n");
      const hdrs: Record<string, string> = {};
      for (const l of lines.slice(1)) {
        const i = l.indexOf(":");
        if (i > 0) hdrs[l.slice(0, i).toLowerCase()] = l.slice(i + 1).trim();
      }
      resolve({ status: Number(lines[0]?.split(" ")[1] ?? 0), headers: hdrs, body: split >= 0 ? text.slice(split + 4) : "", closed, sentBytes });
    };
    sock.on("connect", () => {
      sock.write(headers);
      sock.write(first);
      sentBytes = first.length;
      feeder = setInterval(() => {
        if (sentBytes >= totalBody || sock.destroyed) return;
        const n = Math.min(64 * 1024, totalBody - sentBytes);
        sock.write(Buffer.alloc(n, 0x20));
        sentBytes += n;
      }, 20);
    });
    sock.on("data", (d) => (received = Buffer.concat([received, d])));
    sock.on("close", () => done(true));
    sock.on("error", () => undefined);
    timer = setTimeout(() => done(false), timeoutMs);
    sock.on("connect", () => undefined);
    void reject;
  });
}

test("upload errors: 413/422 send Connection: close, the full JSON error arrives, and the connection is closed without draining the body", () =>
  withM2(async (t) => {
    const before = dirFiles(t);
    const big = await upload(t.h, t.amy.client, [{ name: "file", filename: "a.pdf", data: pdfOfSize(5_242_881) }]);
    assert.deepEqual([big.status, errCode(big), big.headers.get("connection")], [413, "file_too_large", "close"]);
    const extra = await upload(t.h, t.amy.client, [
      { name: "file", filename: "a.png", data: PNG_BYTES },
      { name: "file", filename: "b.png", data: PNG_BYTES },
    ]);
    assert.deepEqual([extra.status, errField(extra), extra.headers.get("connection")], [422, "file", "close"]);
    const ok = await upload(t.h, t.amy.client, [{ name: "file", filename: "a.png", data: PNG_BYTES }]);
    assert.deepEqual([ok.status, ok.headers.get("connection")], [201, "keep-alive"], "a successful upload keeps the connection");

    // A 1 GiB declared body that the client keeps sending: the server answers early and closes instead of reading it all.
    const oneGiB = 1024 * 1024 * 1024;
    const r413 = await rawUpload(t, t.amy.client, [{ name: "file", data: pdfOfSize(5_242_881) }], oneGiB);
    assert.equal(JSON.parse(r413.body).error.code, "file_too_large", "full JSON error body received");
    assert.equal(r413.closed, true, "server closed the connection");
    assert.ok(r413.sentBytes < 64 * 1024 * 1024, "the rest of the body was not drained: sent " + r413.sentBytes);

    const r422 = await rawUpload(
      t,
      t.amy.client,
      [
        { name: "file", data: PNG_BYTES },
        { name: "file", data: PNG_BYTES },
      ],
      oneGiB,
    );
    assert.equal(r422.status, 422);
    assert.equal(r422.headers.connection, "close");
    assert.deepEqual([JSON.parse(r422.body).error.code, JSON.parse(r422.body).error.details.field], ["validation_failed", "file"]);
    assert.equal(r422.closed, true, "server closed the connection");

    assert.deepEqual(dirFiles(t), [...before, ok.body.id].sort(), "only the successful upload is on disk");
    assert.equal(fileRows(t), 1);
  }));

test("receipt upload: a failed COMMIT removes the written file and leaves no row", () =>
  withM2(async (t) => {
    const db = t.h.s.db;
    const before = dirFiles(t);
    const rows = fileRows(t);
    const exec = db.exec.bind(db);
    let failed = false;
    db.exec = (sql: string) => {
      if (sql === "COMMIT" && !failed) {
        failed = true;
        throw new Error("simulated COMMIT failure");
      }
      return exec(sql);
    };
    try {
      const r = await upload(t.h, t.amy.client, [{ name: "file", filename: "a.png", data: PNG_BYTES }]);
      assert.equal(r.status, 500);
    } finally {
      db.exec = exec;
    }
    assert.equal(failed, true);
    assert.deepEqual(dirFiles(t), before, "the orphan file is removed");
    assert.equal(fileRows(t), rows);
    const again = await upload(t.h, t.amy.client, [{ name: "file", filename: "a.png", data: PNG_BYTES }]);
    assert.equal(again.status, 201, "uploads work again afterwards");
  }));

test("admin totals: exactly 200 userIds is accepted, 201 is 422 {field:'userIds'}", () =>
  withM2(async (t) => {
    const ins = t.h.s.db.prepare(
      "INSERT INTO users(id, email, display_name, display_name_norm, role, status, password_hash, mfa_required, created_at, updated_at) VALUES (?,?,?,?,'employee','active','x',0,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')",
    );
    const ids = [t.admin.userId, t.amy.userId, t.ben.userId];
    for (let i = ids.length; i < 201; i++) {
      const id = "01USER" + String(i).padStart(20, "0");
      ins.run(id, `u${i}@example.test`, `U${i}`, `u${i}`);
      ids.push(id);
    }
    const q = (n: number) => "/api/admin/totals?from=2026-12-01&to=2026-12-01&userIds=" + ids.slice(0, n).join(",");
    const ok = await t.admin.client.get(q(200));
    assert.deepEqual([ok.status, ok.body.perUser.length], [200, 200]);
    const over = await t.admin.client.get(q(201));
    assert.deepEqual([over.status, errCode(over), errField(over)], [422, "validation_failed", "userIds"]);
  }));

test("loadConfig: FILES_DIR defaults to a files directory next to the database (/app/data/files in the image)", () => {
  const quiet = () => {};
  assert.equal(loadConfig({ DATABASE_PATH: "/app/data/timesheet.db" }, quiet).filesDir, "/app/data/files");
  assert.equal(loadConfig({ DATABASE_PATH: "/app/data/timesheet.db", FILES_DIR: "/srv/receipts" }, quiet).filesDir, "/srv/receipts");
});

test("startup check: FILES_DIR must not be STATIC_DIR or inside it (realpath, nearest existing ancestor)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ct-loc-"));
  try {
    const stat = path.join(root, "static");
    fs.mkdirSync(stat);
    fs.mkdirSync(path.join(root, "static2"));
    fs.mkdirSync(path.join(root, "receipts"));
    const rejects = (files: string, why: string) =>
      assert.throws(() => assertFilesDirOutsideStatic(files, stat), (e: Error) => e instanceof ConfigError && e.message.startsWith("FILES_DIR must not be inside STATIC_DIR: ") && e.message.includes(fs.realpathSync(stat)), why);
    rejects(stat, "equal");
    rejects(path.join(stat, "files"), "child");
    rejects(path.join(stat, "a", "b", "files"), "nonexistent FILES_DIR under static");
    fs.symlinkSync(stat, path.join(root, "link-to-static"));
    rejects(path.join(root, "link-to-static"), "symlink equal to static");
    rejects(path.join(root, "link-to-static", "files"), "symlink into static");
    assert.doesNotThrow(() => assertFilesDirOutsideStatic(path.join(root, "static2"), stat), "sibling with shared prefix");
    assert.doesNotThrow(() => assertFilesDirOutsideStatic(path.join(root, "receipts"), stat), "sibling");
    assert.doesNotThrow(() => assertFilesDirOutsideStatic(root, stat), "parent of static");
    // STATIC_DIR itself reached through a symlink is resolved too.
    fs.symlinkSync(path.join(root, "receipts"), path.join(root, "static-link"));
    assert.throws(() => assertFilesDirOutsideStatic(path.join(root, "receipts", "files"), path.join(root, "static-link")), ConfigError);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** Starts server/index.ts and returns its exit code and stderr; a server that keeps running is stopped and reported as exit null. */
async function bootServer(env: Record<string, string | undefined>): Promise<{ code: number | null; stderr: string }> {
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
  let stdout = "";
  child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve({ code: stdout.includes("listening") ? null : -1, stderr });
    }, 8000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

test("startup: STATIC_DIR unset, FILES_DIR under the default static dir (dist/client) -> refuse to start", async () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ct-boot-"));
  try {
    const base = { STATIC_DIR: undefined, DATABASE_PATH: path.join(tmp, "db.sqlite"), PORT: "0", HOST: "127.0.0.1" };
    const bad = await bootServer({ ...base, FILES_DIR: path.join(repo, "dist", "client", "receipts-test") });
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /config error: FILES_DIR must not be inside STATIC_DIR: /);
    assert.ok(bad.stderr.includes(path.join(fs.realpathSync(repo), "dist", "client")), bad.stderr);
    assert.equal(fs.existsSync(path.join(repo, "dist", "client", "receipts-test")), false, "nothing created");
    const ok = await bootServer({ ...base, FILES_DIR: path.join(tmp, "files") });
    assert.equal(ok.code, null, "FILES_DIR outside the default static dir: the server starts");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
