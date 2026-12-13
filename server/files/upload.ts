import Busboy from "busboy";
import type { Request, Response } from "express";
import { Transform, type TransformCallback } from "node:stream";
import { ApiError, validationFailed } from "../http/errors";
import type { UploadReceiptFieldName } from "../../shared/contract";
import { MAX_FILE_BYTES, sniffMime, type FileMime } from "./files";

const FIELD: UploadReceiptFieldName = "file";

/** PM 2026-12-13: busboy limits for POST /api/files, fixed as written. */
export const UPLOAD_LIMITS = { files: 1, fileSize: MAX_FILE_BYTES, fields: 0, parts: 1 } as const;

/** Request body cap: the 5 MiB file plus room for its part headers and boundaries. Bigger bodies are 413. */
const BODY_SLACK_BYTES = 64 * 1024;
const HEADER_CAP = 16 * 1024;

/**
 * Minimal streaming reader of the raw multipart body, used for the two things busboy cannot report with the
 * fixed limits:
 * - Size: busboy raises the file 'limit' event as soon as a file reaches fileSize, so an exactly 5 MiB file
 *   raises it too and busboy skips the rest of the part. Here the first part's body bytes are counted; as soon as
 *   the count passes maxBytes the file is over the limit (a few bytes after crossing it), and the upload is aborted.
 * - Parts: with parts: 1, busboy stops after the first part and silently ignores later parts. Here the closing
 *   delimiter "--boundary--" is required, and only transport padding, CRLF or an epilogue may follow it.
 * Memory stays bounded: only the current header block (capped) and a small delimiter-sized carry are kept.
 */
class MultipartInspector {
  parts = 0;
  firstPartBytes = 0;
  closed = false;
  malformed = false;
  private state: "preamble" | "headers" | "body" | "done" = "preamble";
  private buf = Buffer.alloc(0);
  private readonly open: Buffer;
  private readonly next: Buffer;
  private started = false;

  constructor(
    boundary: string,
    private readonly maxBytes: number,
  ) {
    this.open = Buffer.from("--" + boundary);
    this.next = Buffer.from("\r\n--" + boundary);
  }

  /** Returns "too_large" as soon as the first part's body exceeds maxBytes. */
  push(chunk: Buffer): "too_large" | null {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      if (this.state === "preamble") {
        if (!this.started) {
          // The first delimiter has no leading CRLF; tolerate a preamble by searching for it.
          const i = this.buf.indexOf(this.open);
          if (i < 0) {
            this.buf = this.buf.subarray(Math.max(0, this.buf.length - this.open.length));
            return null;
          }
          this.started = true;
          this.buf = this.buf.subarray(i + this.open.length);
        }
        if (this.buf.length < 2) return null;
        if (this.buf.subarray(0, 2).equals(Buffer.from("--"))) {
          this.closed = true;
          this.state = "done";
          return null;
        }
        this.state = "headers";
        this.parts++;
        continue;
      }
      if (this.state === "headers") {
        const i = this.buf.indexOf("\r\n\r\n");
        if (i < 0) {
          if (this.buf.length > HEADER_CAP) this.malformed = true;
          return null;
        }
        this.buf = this.buf.subarray(i + 4);
        this.state = "body";
        continue;
      }
      if (this.state === "body") {
        const i = this.buf.indexOf(this.next);
        if (i < 0) {
          const safe = Math.max(0, this.buf.length - this.next.length);
          if (this.parts === 1) this.firstPartBytes += safe;
          this.buf = this.buf.subarray(safe);
          return this.parts === 1 && this.firstPartBytes > this.maxBytes ? "too_large" : null;
        }
        if (this.parts === 1) this.firstPartBytes += i;
        this.buf = this.buf.subarray(i + this.next.length);
        if (this.parts === 1 && this.firstPartBytes > this.maxBytes) return "too_large";
        this.state = "preamble";
        this.started = true;
        continue;
      }
      return null;
    }
  }

  /** True when the body held exactly one part and ended with the closing delimiter. */
  exactlyOnePart(): boolean {
    return this.closed && this.parts === 1 && !this.malformed;
  }

  /** True when bytes follow the closing delimiter that look like another part. */
  extraAfterClose(): boolean {
    if (!this.closed) return false;
    return this.buf.indexOf(this.next) >= 0 || this.buf.indexOf(this.open) >= 0;
  }
}

function boundaryOf(contentType: string | undefined): string | null {
  const m = /(?:^|;)\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType ?? "");
  return m ? (m[1] ?? m[2]) : null;
}

class Tap extends Transform {
  total = 0;
  tooLargeBody = false;
  overLimit = false;
  constructor(
    readonly inspector: MultipartInspector,
    private readonly maxBody: number,
  ) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.total += chunk.length;
    if (this.total > this.maxBody) {
      this.tooLargeBody = true;
      // Keep counting (the inspector keeps only a small buffer) but push nothing downstream, so busboy and the
      // buffered file stop growing while the size decision is still accurate.
      if (this.inspector.push(chunk) === "too_large") this.overLimit = true;
      // Nothing is pushed downstream here, so the "data" listener would never see it: signal directly.
      this.emit("body-too-large");
      cb();
      return;
    }
    if (this.inspector.push(chunk) === "too_large") this.overLimit = true;
    cb(null, chunk);
  }
}

/**
 * Reads POST /api/files (v1.4 G3): multipart/form-data with exactly one file part named "file" and nothing else.
 * Over 5 MiB -> 413 file_too_large; missing, misnamed or extra parts -> 422 {field:'file'}; content not
 * jpeg/png/webp/pdf by magic bytes -> 415 unsupported_file_type. busboy runs with UPLOAD_LIMITS.
 *
 * On an oversized file the upload is aborted as soon as that is known: streams are destroyed, buffered bytes are
 * dropped and 413 is returned. Nothing is written to disk before the whole upload has been accepted, so there is
 * never a partial file to clean up. The rest of the request is not drained: req.resume() would read an unbounded
 * body. Instead reading stops, the upload is marked as abandoned, the error response carries `Connection: close`,
 * and the connection is closed once that response has been flushed (PM review P2, 2026-12-13).
 */
const abandoned = new WeakSet<Request>();

/** Stops reading the rest of an abandoned upload's body and marks it so the error response closes the connection. */
function abandonUpload(req: Request): void {
  abandoned.add(req);
  req.unpipe();
  req.pause();
}

/**
 * For an error response to an abandoned upload (413/422): sends `Connection: close` and, once the response has been
 * flushed, half-closes the connection (FIN, then destroy after a grace period) so the client receives the full JSON
 * error and the connection is not reused.
 */
/** After the graceful close, a client that keeps the connection open is cut off after this long. */
const CLOSE_GRACE_MS = 2000;

export function closeAbandonedUpload(req: Request, res: Response): void {
  if (!abandoned.has(req)) return;
  res.setHeader("Connection", "close");
  res.once("finish", () => {
    // Half-close gracefully (FIN) instead of destroy() (RST), so the error response already written is not lost.
    const sock = req.socket;
    if (!sock.destroyed) {
      sock.end();
      setTimeout(() => sock.destroy(), CLOSE_GRACE_MS).unref();
    }
  });
}

export function readReceiptUpload(req: Request, maxBytes = MAX_FILE_BYTES): Promise<{ bytes: Buffer; mime: FileMime }> {
  return new Promise((resolve, reject) => {
    const boundary = boundaryOf(req.headers["content-type"]);
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!boundary || type !== "multipart/form-data") {
      abandonUpload(req);
      reject(validationFailed("file"));
      return;
    }
    let bb: Busboy.Busboy;
    try {
      bb = Busboy({ headers: req.headers, limits: { ...UPLOAD_LIMITS, fileSize: maxBytes } });
    } catch {
      abandonUpload(req);
      reject(validationFailed("file"));
      return;
    }
    const tap = new Tap(new MultipartInspector(boundary, maxBytes), maxBytes + BODY_SLACK_BYTES);

    let chunks: Buffer[] = [];
    let files = 0;
    let bad = false;
    let settled = false;

    const finish = (err: ApiError | null, value?: { bytes: Buffer; mime: FileMime }) => {
      if (settled) return;
      settled = true;
      if (err) {
        chunks = [];
        req.unpipe(tap);
        tap.unpipe(bb);
        tap.destroy();
        bb.destroy();
        abandonUpload(req);
        reject(err);
      } else resolve(value!);
    };

    bb.on("file", (name, stream) => {
      files++;
      if (name !== FIELD || files > 1) {
        bad = true;
        finish(validationFailed("file"));
        stream.resume();
        return;
      }
      stream.on("data", (c: Buffer) => {
        if (!settled) chunks.push(c);
      });
    });
    bb.on("field", () => {
      bad = true;
      finish(validationFailed("file"));
    });
    for (const ev of ["filesLimit", "fieldsLimit"] as const) bb.on(ev, () => {
      bad = true;
      finish(validationFailed("file"));
    });
    bb.on("error", () => finish(validationFailed("file")));
    // Destroying busboy mid-upload (early abort) errors its file stream; that is expected.
    bb.on("file", (_n, stream) => stream.on("error", () => undefined));
    tap.on("error", () => finish(validationFailed("file")));
    req.on("error", () => finish(validationFailed("file")));
    req.on("aborted", () => finish(validationFailed("file")));

    tap.on("data", () => {
      if (settled) return;
      if (tap.overLimit) finish(new ApiError("file_too_large"));
    });
    tap.on("body-too-large", () => {
      if (settled) return;
      // By the time the body passes maxBytes + 64 KiB, an oversized file has already been counted past maxBytes
      // (the count lags by at most one delimiter). So: file over the limit -> 413, otherwise the excess is
      // preamble, extra parts or epilogue -> 422, as when such a body ends.
      finish(tap.overLimit ? new ApiError("file_too_large") : validationFailed("file"));
    });

    bb.on("close", () => {
      if (settled) return;
      const ins = tap.inspector;
      if (tap.tooLargeBody || ins.firstPartBytes > maxBytes) return finish(new ApiError("file_too_large"));
      if (bad || files !== 1 || !ins.exactlyOnePart() || ins.extraAfterClose()) return finish(validationFailed("file"));
      const bytes = Buffer.concat(chunks);
      if (bytes.length > maxBytes) return finish(new ApiError("file_too_large"));
      const mime = sniffMime(bytes);
      if (!mime) return finish(new ApiError("unsupported_file_type"));
      finish(null, { bytes, mime });
    });
    req.pipe(tap).pipe(bb);
  });
}
