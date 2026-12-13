import Busboy from "busboy";
import type { Request } from "express";
import { ApiError, validationFailed } from "../http/errors";
import type { UploadReceiptFieldName } from "../../shared/contract";
import { MAX_FILE_BYTES, sniffMime, type FileMime } from "./files";

const FIELD: UploadReceiptFieldName = "file";

/**
 * Reads POST /api/files (v1.4 G3): multipart/form-data with exactly one file part named "file" and nothing else.
 * Over 5 MiB -> 413 file_too_large; missing, misnamed or extra parts -> 422 {field:'file'}; content not
 * jpeg/png/webp/pdf by magic bytes -> 415 unsupported_file_type. The whole request is always read to the end
 * (Busboy keeps draining after a limit), so the client always gets the JSON error.
 */
export function readReceiptUpload(req: Request, maxBytes = MAX_FILE_BYTES): Promise<{ bytes: Buffer; mime: FileMime }> {
  return new Promise((resolve, reject) => {
    let bb: Busboy.Busboy;
    try {
      bb = Busboy({ headers: req.headers, limits: { files: 1, fields: 0, parts: 2, fileSize: maxBytes + 1 } });
    } catch {
      req.resume();
      reject(validationFailed("file"));
      return;
    }
    const chunks: Buffer[] = [];
    let files = 0;
    let bad = false;
    let tooLarge = false;
    bb.on("file", (name, stream) => {
      files++;
      if (name !== FIELD || files > 1) {
        bad = true;
        stream.resume();
        return;
      }
      stream.on("data", (c: Buffer) => {
        if (!tooLarge) chunks.push(c);
      });
      stream.on("limit", () => {
        tooLarge = true;
      });
    });
    bb.on("field", () => {
      bad = true;
    });
    for (const ev of ["partsLimit", "filesLimit", "fieldsLimit"] as const) bb.on(ev, () => {
      bad = true;
    });
    bb.on("error", () => {
      req.unpipe(bb);
      req.resume();
      reject(validationFailed("file"));
    });
    bb.on("close", () => {
      const bytes = Buffer.concat(chunks);
      // Busboy stops at maxBytes + 1, so any file over the limit is detected without buffering it whole.
      if (tooLarge || bytes.length > maxBytes) return reject(new ApiError("file_too_large"));
      if (bad || files !== 1) return reject(validationFailed("file"));
      const mime = sniffMime(bytes);
      if (!mime) return reject(new ApiError("unsupported_file_type"));
      resolve({ bytes, mime });
    });
    req.pipe(bb);
  });
}
