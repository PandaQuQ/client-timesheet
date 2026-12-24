import { Show, h, signal } from "signal-dom";
import { CHANGE_ATTACHMENT_MAX_FILES, type ChangeAttachment, type EntryRevision } from "@shared/contract";
import { ApiError } from "../api/errors";
import { APP_COPY, CATEGORY_LABEL, receiptTruncatedLine, sizeLabel } from "./copy";
import { IMAGE_FILE_ACCEPT, RECEIPT_IMAGE_TYPES } from "./positions";
import { useLocale } from "../locale";
import type { AppEnv } from "./env";
import { isRedirecting, pageErrorText, type LiveText } from "./errors";
import { fmtMinutes, hm, mdLabel, stampLabel } from "./time";
import { FileIcon, money, Tag, workTypeLabel } from "./ui";

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
const ATTACHMENT_TYPES = [...RECEIPT_IMAGE_TYPES, "application/pdf"];
const PDF_MIME_ALIASES = new Set([
  "application/pdf",
  "application/x-pdf",
  "application/acrobat",
  "applications/vnd.pdf",
  "text/pdf",
  "text/x-pdf",
]);
const GENERIC_BINARY_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"]);
const ATTACHMENT_ANY_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|pdf)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export interface AttachmentSlot {
  key: number;
  file?: File;
  id?: string;
  name: string;
  size: number;
  mime: string;
  status: "uploading" | "ready" | "error";
  error?: LiveText;
}

export function isPdfAttachment(mime: string, name?: string): boolean {
  const m = (mime ?? "").toLowerCase();
  return PDF_MIME_ALIASES.has(m) || m.includes("pdf") || (Boolean(name) && PDF_EXT_RE.test(name!));
}

function validateAttachmentFile(file: File): LiveText | null {
  if (file.size > MAX_ATTACHMENT_BYTES) return () => APP_COPY.fileTooLarge;
  const fileType = (file.type ?? "").toLowerCase();
  const isPdfLike = PDF_MIME_ALIASES.has(fileType) || (Boolean(file.name) && PDF_EXT_RE.test(file.name) && fileType !== "image/svg+xml");
  const typeOk = isPdfLike || (!GENERIC_BINARY_MIMES.has(fileType) ? ATTACHMENT_TYPES.includes(fileType) : !file.name || ATTACHMENT_ANY_EXT_RE.test(file.name));
  return typeOk ? null : () => APP_COPY.unsupportedFileType;
}

let attFieldSeq = 0;

export function createAttachmentPicker(env: AppEnv) {
  let slotSeq = 0;
  let fileEl: HTMLInputElement | null = null;
  const slots = signal<AttachmentSlot[]>([]);
  const truncateNote = signal<LiveText | null>(null);
  const labelId = "att-label-" + ++attFieldSeq;
  const noteId = labelId + "-note";

  const readySlots = () => slots().filter((s) => s.status === "ready" && s.id);
  const readyIds = () => slots.peek().filter((s) => s.status === "ready" && s.id).map((s) => s.id!);
  const uploading = () => slots().some((s) => s.status === "uploading");

  const uploadSlot = async (key: number, file: File) => {
    const preErr = validateAttachmentFile(file);
    if (preErr) {
      slots.update((list) => list.map((s) => (s.key === key ? { ...s, status: "error", error: preErr } : s)));
      return;
    }
    slots.update((list) => list.map((s) => (s.key === key ? { ...s, status: "uploading", error: undefined } : s)));
    try {
      const up = await env.ts.uploadFile(file, file.name);
      const mime = up.mime || file.type;
      slots.update((list) =>
        list.map((s) => (s.key === key ? { ...s, id: up.id, size: up.sizeBytes, mime, status: "ready", error: undefined } : s)),
      );
    } catch (e) {
      if (isRedirecting(e)) return;
      const err: LiveText =
        e instanceof ApiError && e.is("file_too_large")
          ? () => APP_COPY.fileTooLarge
          : e instanceof ApiError && e.is("unsupported_file_type")
            ? () => APP_COPY.unsupportedFileType
            : () => pageErrorText(e) ?? APP_COPY.generic;
      slots.update((list) => list.map((s) => (s.key === key ? { ...s, status: "error", error: err } : s)));
    }
  };

  const pickFiles = async (fileList: FileList | null) => {
    const incoming = fileList ? Array.from(fileList) : [];
    if (fileEl) fileEl.value = "";
    if (incoming.length === 0) return;
    truncateNote.set(null);
    const remaining = Math.max(0, CHANGE_ATTACHMENT_MAX_FILES - slots.peek().length);
    if (remaining === 0) {
      truncateNote.set(() => receiptTruncatedLine(0, CHANGE_ATTACHMENT_MAX_FILES));
      return;
    }
    const batchFiles = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      truncateNote.set(() => receiptTruncatedLine(batchFiles.length, CHANGE_ATTACHMENT_MAX_FILES));
    }
    const newSlots: AttachmentSlot[] = batchFiles.map((file) => ({
      key: ++slotSeq,
      file,
      name: file.name,
      size: file.size,
      mime: file.type,
      status: "uploading",
    }));
    slots.update((list) => [...list, ...newSlots]);
    await Promise.allSettled(newSlots.map((slot) => uploadSlot(slot.key, slot.file!)));
  };

  const removeSlot = (key: number) => {
    slots.update((list) => list.filter((s) => s.key !== key));
    truncateNote.set(null);
  };

  const clear = () => {
    slots.set([]);
    truncateNote.set(null);
  };

  const render = (opts?: { error?: () => LiveText | undefined }) =>
    h(
      "div",
      { class: () => (opts?.error?.() ? "fld err" : "fld"), "data-testid": "attachment-picker" },
      h(
        "div",
        { class: "sec-head" },
        h("span", { class: "lab", id: labelId }, () => APP_COPY.attachmentsOptionalLabel),
        h("span", { class: "muted small" }, () => `${readySlots().length} / ${CHANGE_ATTACHMENT_MAX_FILES}`),
      ),
      () => {
        const list = slots();
        if (list.length === 0) return null;
        return h(
          "div",
          { class: "receipt-list" },
          list.map((slot) => {
            const isPdf = isPdfAttachment(slot.mime, slot.name);
            return h(
              "div",
              { class: slot.status === "error" ? "receipt is-err" : "receipt" },
              h("div", { class: "ph" }, isPdf ? h("span", { class: "pdf-badge" }, "PDF") : FileIcon()),
              h(
                "div",
                { class: "nm" },
                h("b", slot.name),
                slot.status === "uploading"
                  ? h("span", { class: "muted small" }, () => APP_COPY.uploading)
                  : slot.status === "error"
                    ? h("span", { class: "msg small", role: "alert" }, slot.error ?? (() => APP_COPY.generic))
                    : h("span", { class: "muted small" }, sizeLabel(slot.size)),
              ),
              slot.status === "error" && slot.file
                ? h("button", { type: "button", class: "btn ghost sm", onClick: () => void uploadSlot(slot.key, slot.file!) }, () => APP_COPY.retry)
                : null,
              h("button", { type: "button", class: "btn ghost sm push", onClick: () => removeSlot(slot.key) }, () => APP_COPY.remove),
            );
          }),
        );
      },
      () =>
        slots().length < CHANGE_ATTACHMENT_MAX_FILES
          ? h(
              "label",
              { class: "drop" },
              FileIcon(),
              () => (uploading() ? APP_COPY.uploading : APP_COPY.addAttachment),
              h("input", {
                ref: (el) => { fileEl = el as HTMLInputElement; },
                type: "file",
                multiple: true,
                accept: IMAGE_FILE_ACCEPT + ",application/pdf,.pdf",
                "aria-labelledby": labelId,
                "aria-describedby": noteId,
                onChange: (e: Event) => void pickFiles((e.target as HTMLInputElement).files),
              }),
            )
          : null,
      Show({ when: () => truncateNote(), children: (msg) => h("div", { class: "hint", role: "status" }, msg) }),
      () => {
        useLocale();
        const err = opts?.error?.();
        if (err) return h("div", { class: "msg", id: noteId, role: "alert" }, err);
        return h("div", { class: "hint", id: noteId }, APP_COPY.attachmentsHint);
      },
    );

  return { slots, readySlots, readyIds, uploading, clear, render };
}

export type AttachmentLike = { id: string; mime: string; sizeBytes: number; filename?: string };

/** Compact horizontal thumbnail strip (images + PDF pills). Returns null when empty. */
export function AttachmentStrip({
  attachments,
  label,
  testId,
}: {
  attachments?: readonly AttachmentLike[] | null;
  label?: string | (() => string);
  testId?: string;
}) {
  if (!attachments || attachments.length === 0) return null;
  return h(
    "div",
    { class: "att-block", ...(testId ? { "data-testid": testId } : {}) },
    label ? h("span", { class: "att-label muted small" }, label) : null,
    h(
      "div",
      { class: "att-strip" },
      attachments.map((att, idx) => {
        const href = "/api/files/" + encodeURIComponent(att.id);
        const name = att.filename || `${APP_COPY.attachmentsLabel} ${idx + 1}`;
        const isImg = att.mime.toLowerCase().startsWith("image/") && !isPdfAttachment(att.mime, att.filename);
        if (isImg) {
          return h(
            "a",
            { class: "att-thumb", href, target: "_blank", rel: "noopener", title: name },
            h("img", { src: href, alt: name, loading: "lazy" }),
          );
        }
        return h(
          "a",
          { class: "att-pill", href, target: "_blank", rel: "noopener", download: true, title: name },
          h("span", { class: "pdf-badge" }, isPdfAttachment(att.mime, att.filename) ? "PDF" : "FILE"),
          h("span", { class: "att-pill-name" }, att.filename || (att.sizeBytes > 0 ? sizeLabel(att.sizeBytes) : `#${idx + 1}`)),
        );
      }),
    ),
  );
}

function revisionKindLabel(kind: EntryRevision["kind"]): string {
  if (kind === "direct_edit") return APP_COPY.revisionKindDirect;
  if (kind === "admin_edit") return APP_COPY.revisionKindAdmin;
  return APP_COPY.revisionKindCr;
}

function formatRevVal(key: string, v: unknown, tz: string, currency = "GBP"): string {
  if (v == null || v === "") return "—";
  if ((key === "startedAt" || key === "endedAt") && typeof v === "string") return hm(v, tz);
  if (key === "durationMinutes" && typeof v === "number") return fmtMinutes(v);
  if (key === "isOvertime" && typeof v === "boolean") return workTypeLabel(v);
  if (key === "amountMinor" && typeof v === "number") return money(v, currency);
  if (key === "expenseDate" && typeof v === "string") return mdLabel(v);
  if (key === "category" && typeof v === "string" && v in CATEGORY_LABEL) return CATEGORY_LABEL[v as keyof typeof CATEGORY_LABEL];
  return String(v);
}

function revisionDiffs(rev: EntryRevision, tz: string): { label: string; from: string; to: string }[] {
  const keys: [string, string][] =
    rev.targetKind === "time_entry"
      ? [
          ["startedAt", APP_COPY.startLabel],
          ["endedAt", APP_COPY.endLabel],
          ["durationMinutes", APP_COPY.afterDuration],
          ["isOvertime", APP_COPY.workType],
          ["note", APP_COPY.noteSectionTitle],
        ]
      : [
          ["category", APP_COPY.category],
          ["amountMinor", APP_COPY.amountLabel],
          ["expenseDate", APP_COPY.dateLabel],
          ["description", APP_COPY.descriptionLabel],
        ];
  const cur = typeof rev.after.currency === "string" ? rev.after.currency : typeof rev.before.currency === "string" ? rev.before.currency : "GBP";
  return keys
    .filter(([k]) => k in rev.after && rev.before[k] !== rev.after[k])
    .map(([k, label]) => ({
      label,
      from: formatRevVal(k, rev.before[k], tz, cur),
      to: formatRevVal(k, rev.after[k], tz, cur),
    }));
}

export function RevisionHistoryCard({ revisions, tz }: { revisions: readonly EntryRevision[]; tz: string }) {
  if (!revisions || revisions.length === 0) return null;
  return h(
    "section",
    { class: "card", "data-testid": "revision-history" },
    h("div", { class: "sec-head" }, h("h2", () => APP_COPY.revisionHistoryTitle)),
    h(
      "ol",
      { class: "audit rev-list" },
      revisions.map((rev) => {
        const changes = revisionDiffs(rev, tz);
        return h(
          "li",
          { class: "rev-item", "data-revision": rev.id },
          h(
            "div",
            { class: "when" },
            h("span", stampLabel(rev.createdAt, tz)),
            h("span", rev.actorDisplayName),
            Tag({ tone: rev.kind === "direct_edit" ? "ok" : "", children: () => revisionKindLabel(rev.kind) }),
          ),
          changes.map((c) => h("div", { class: "ch" }, h("span", c.label), h("s", c.from), h("span", c.to))),
          rev.reason ? h("div", { class: "nt" }, rev.reason) : null,
          AttachmentStrip({ attachments: rev.attachments as ChangeAttachment[] }),
        );
      }),
    ),
  );
}
