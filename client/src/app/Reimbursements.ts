import { Show, h, onCleanup, signal, type Child } from "signal-dom";
import { REIMBURSEMENT_MAX_RECEIPTS, type ChangeRequest, type EntryRevision, type Reimbursement, type ReimbursementCategory } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, CATEGORY_LABEL, receiptLine, receiptTruncatedLine, sizeLabel, submittedStamp, withdrawnLine } from "./copy";
import { availableReimbursementCategories, IMAGE_FILE_ACCEPT, isVehicleEnergyCategory, RECEIPT_IMAGE_TYPES, userAllowsChargingFuel } from "./positions";
import { getActiveLocale, useLocale } from "../locale";
import { Fld, parseAmount, ReimbursementChangeSheet } from "./ChangeRequestSheet";
import { AttachmentStrip, RevisionHistoryCard } from "./AttachmentField";
import { serverToday, useEnv } from "./env";
import { failedField, isRedirecting, pageErrorText } from "./errors";
import { mdLabel, stampLabel } from "./time";
import { Back, Diff, FileIcon, LoadError, Loading, money, Notice, PlusIcon, SettledTag, Tag, UndoIcon, type Tone } from "./ui";
import type { LiveText } from "./errors";
import {
  REIMBURSEMENT_DESCRIPTION_MIN_LEN,
  TRANSPORT_MODES,
  categoryOptionLabel,
  formatTripParts,
  reasonPlaceholderFor,
  receiptKindPrefix,
  reimbV210Copy,
  unicodeLength,
  type ReceiptAttachmentInput,
  type ReceiptKind,
  type ReimbursementReceiptV210,
  type ReimbursementV210,
  type TransportMode,
} from "./reimbursementV210";

function fieldBefore(label: string) {
  const l = getActiveLocale();
  if (l === "en-GB") return label + " (before)";
  if (l === "hi") return label + " (पहले)";
  if (l === "ur") return label + " (پہلے)";
  return label + " 改前";
}
function fieldAfter(label: string) {
  const l = getActiveLocale();
  if (l === "zh-HK") return label + " 改後";
  if (l === "en-GB") return label + " (after)";
  if (l === "hi") return label + " (बाद में)";
  if (l === "ur") return label + " (بعد میں)";
  return label + " 改后";
}

export const MAX_RECEIPT_BYTES = 50 * 1024 * 1024;
export const RECEIPT_TYPES = [...RECEIPT_IMAGE_TYPES, "application/pdf"];
const PDF_MIME_ALIASES = new Set([
  "application/pdf",
  "application/x-pdf",
  "application/acrobat",
  "applications/vnd.pdf",
  "text/pdf",
  "text/x-pdf",
]);
const GENERIC_BINARY_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"]);
const RECEIPT_ANY_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|pdf)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export function reimbursementStatus(status: string): { text: string; tone: Tone } {
  if (status === "approved") return { text: APP_COPY.reimbursementApproved, tone: "ok" };
  if (status === "rejected") return { text: APP_COPY.rejectedTag, tone: "bad" };
  return { text: APP_COPY.submitted, tone: "" };
}

const visible = (r: Reimbursement) => r.status !== "void";

type HanSegmenter = {
  segment(text: string): Iterable<{ segment: string }>;
};
type HanSegmenterConstructor = new (locale: string, options: { granularity: "word" }) => HanSegmenter;

const HAN = /\p{Script=Han}/u;
const HAN_SUFFIX = /^[场場费費车車站室的了票們们]$/u;
const CLOSING_PUNCTUATION = /^[，。、；：！？,.!?;:）)」』】》]+$/u;
const OPENING_PUNCTUATION = /^[（(「『【《]+$/u;

/** Add break opportunities between Chinese words without splitting individual compound words. */
function reimbursementReason(text: string, locale: string): Child {
  const Ctor = (Intl as typeof Intl & { Segmenter?: HanSegmenterConstructor }).Segmenter;
  if (!HAN.test(text) || !Ctor) return text;
  const segments = Array.from(new Ctor(locale === "zh-HK" ? "zh-HK" : "zh-CN", { granularity: "word" }).segment(text), (x) => x.segment);
  const chunks: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    let part = segments[i];
    const previous = chunks[chunks.length - 1];
    if (previous !== undefined) {
      if (
        CLOSING_PUNCTUATION.test(part) ||
        OPENING_PUNCTUATION.test(previous) ||
        (HAN.test(previous) && HAN_SUFFIX.test(part)) ||
        (/^[到去在和与與从從往至]$/u.test(previous) && HAN.test(part))
      ) {
        chunks[chunks.length - 1] += part;
        continue;
      }
    }
    // Transliterated names are often split into single characters.
    if (Array.from(part).length === 1 && HAN.test(part) && !/^[到去在和与與从從往至]$/u.test(part)) {
      while (segments[i + 1] && HAN.test(segments[i + 1])) {
        const next = segments[++i];
        part += next;
        if (Array.from(next).length > 1) break;
      }
    }
    chunks.push(part);
  }
  const result: Child[] = [];
  chunks.forEach((chunk, i) => {
    const previous = chunks[i - 1];
    if (
      previous !== undefined &&
      (HAN.test(Array.from(previous).at(-1) ?? "") || HAN.test(Array.from(chunk)[0] ?? "")) &&
      !/\s$/.test(previous) &&
      !/^\s/.test(chunk)
    ) {
      result.push(h("wbr"));
    }
    result.push(chunk);
  });
  return result;
}

function titleOf(r: Reimbursement): { title: string; sub: Child } {
  return {
    title: r.description || APP_COPY.reimbursementDefaultTitle,
    sub: [CATEGORY_LABEL[r.category], h("span", { class: "gap-sep" }, mdLabel(r.expenseDate))],
  };
}

export function ReimbursementsPage() {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const items = signal<Reimbursement[] | null>(null);
  const error = signal<LiveText | null>(null);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    error.set(null);
    try {
      const page = await env.ts.listReimbursements({ limit: 200, ...(isAdmin ? { userId: env.me.user.id } : {}) });
      if (!disposed) items.set(page.items.filter(visible));
    } catch (e) {
      if (disposed) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };
  void load();

  return h(
    "main",
    { class: "shell mid" },
    isAdmin ? Back({ href: "#/", children: () => APP_COPY.backToClock }) : null,
    h(
      "div",
      { class: "head row" },
      h("div", { class: "head" }, h("h1", () => APP_COPY.myReimbursements), h("p", { class: "lede" }, () => APP_COPY.reimbursementsLede)),
      h("a", { class: "btn", href: "#/reimbursements/new" }, PlusIcon(), () => APP_COPY.newReimbursement),
    ),
    () => {
      useLocale();
      const list = items();
      if (!list) {
        return error() ? LoadError({ text: error()!, onRetry: () => void load() }) : Loading({});
      }
      return [
        h(
          "div",
          { class: "card" },
          list.length === 0
            ? h("p", { class: "hintline" }, APP_COPY.noReimbursements)
            : h(
                "ul",
                { class: "list" },
                list.map((r) => {
                  const t = titleOf(r);
                  const s = reimbursementStatus(r.status);
                  return h(
                    "li",
                    { class: "click", "data-reimbursement": r.id },
                    h(
                      "a",
                      { class: "row-link", href: "#/reimbursements/" + encodeURIComponent(r.id) },
                      h("div", { class: "main" }, h("span", { class: "t" }, t.title), h("span", { class: "s" }, t.sub)),
                      h(
                        "div",
                        { class: "end" },
                        h("span", { class: "hours" }, money(r.amountMinor, r.currency)),
                        h(
                          "span",
                          { class: "row-act" },
                          SettledTag({ settled: r.settled }),
                          Tag({ tone: s.tone, children: s.text }),
                          !isAdmin && r.latestChangeRequest?.status === "pending" ? Tag({ tone: "warn", children: APP_COPY.inReview }) : null,
                        ),
                      ),
                    ),
                  );
                }),
              ),
        ),
        null,
      ];
    },
  );
}

const kb = sizeLabel;

interface ReceiptSlot {
  key: number;
  file?: File;
  id?: string;
  name: string;
  size: number;
  mime: string;
  status: "uploading" | "ready" | "error";
  error?: LiveText;
}

export function ReimbursementNew() {
  const env = useEnv();
  let formEl: HTMLFormElement | undefined;
  let fileEl: HTMLInputElement | undefined;
  let invoiceFileEl: HTMLInputElement | undefined;
  let platformFileEl: HTMLInputElement | undefined;
  let slotSeq = 0;

  type SlotErrorMap = {
    date?: LiveText;
    amount?: LiveText;
    category?: LiveText;
    transportMode?: LiveText;
    transportFrom?: LiveText;
    transportTo?: LiveText;
    text?: LiveText;
    receipt?: LiveText;
    invoice?: LiveText;
    platform?: LiveText;
    form?: LiveText;
  };

  const date = signal(serverToday(env));
  const amount = signal("");
  const text = signal("");
  const category = signal<ReimbursementCategory | "">("");
  const transportMode = signal<TransportMode | "">("");
  const transportFrom = signal("");
  const transportTo = signal("");

  const receipts = signal<ReceiptSlot[]>([]);
  const invoiceReceipts = signal<ReceiptSlot[]>([]);
  const platformReceipts = signal<ReceiptSlot[]>([]);
  const truncateNote = signal<LiveText | null>(null);
  const invoiceTruncateNote = signal<LiveText | null>(null);
  const platformTruncateNote = signal<LiveText | null>(null);

  const allowChargingFuel = () => userAllowsChargingFuel(env.me.user);
  const isTransport = () => category() === "transport";
  const needsReceipt = () => isVehicleEnergyCategory(category());
  const readyReceipts = () => receipts().filter((s) => s.status === "ready" && s.id);
  const readyInvoice = () => invoiceReceipts().filter((s) => s.status === "ready" && s.id);
  const readyPlatform = () => platformReceipts().filter((s) => s.status === "ready" && s.id);
  const uploading = () =>
    isTransport()
      ? invoiceReceipts().some((s) => s.status === "uploading") || platformReceipts().some((s) => s.status === "uploading")
      : receipts().some((s) => s.status === "uploading");
  const receiptMissing = () => needsReceipt() && readyReceipts().length === 0;
  const errors = signal<SlotErrorMap>({});
  const busy = signal(false);
  const countdown = useCountdown(env.now);

  const validateFile = (file: File): LiveText | null => {
    if (file.size > MAX_RECEIPT_BYTES) return () => APP_COPY.fileTooLarge;
    const fileType = (file.type ?? "").toLowerCase();
    const isPdfLike = PDF_MIME_ALIASES.has(fileType) || (Boolean(file.name) && PDF_EXT_RE.test(file.name) && fileType !== "image/svg+xml");
    const typeOk = isPdfLike || (!GENERIC_BINARY_MIMES.has(fileType) ? RECEIPT_TYPES.includes(fileType) : !file.name || RECEIPT_ANY_EXT_RE.test(file.name));
    return typeOk ? null : () => APP_COPY.unsupportedFileType;
  };

  const listSignalOf = (bucket: ReceiptKind) =>
    bucket === "invoice" ? invoiceReceipts : bucket === "platform_screenshot" ? platformReceipts : receipts;

  const uploadSlotIn = async (bucket: ReceiptKind, key: number, file: File) => {
    const target = listSignalOf(bucket);
    const preErr = validateFile(file);
    if (preErr) {
      target.update((list) => list.map((s) => (s.key === key ? { ...s, status: "error", error: preErr } : s)));
      return;
    }
    target.update((list) => list.map((s) => (s.key === key ? { ...s, status: "uploading", error: undefined } : s)));
    try {
      const up = await env.ts.uploadFile(file, file.name);
      const mime = up.mime || file.type;
      target.update((list) =>
        list.map((s) => (s.key === key ? { ...s, id: up.id, size: up.sizeBytes, mime, status: "ready", error: undefined } : s)),
      );
    } catch (e) {
      if (isRedirecting(e)) return;
      const receiptError: LiveText =
        e instanceof ApiError && e.is("file_too_large")
          ? () => APP_COPY.fileTooLarge
          : e instanceof ApiError && e.is("unsupported_file_type")
            ? () => APP_COPY.unsupportedFileType
            : () => pageErrorText(e) ?? APP_COPY.generic;
      target.update((list) => list.map((s) => (s.key === key ? { ...s, status: "error", error: receiptError } : s)));
    }
  };

  const pickFilesIn = async (bucket: ReceiptKind, fileList: FileList | null) => {
    const incoming = fileList ? Array.from(fileList) : [];
    if (bucket === "invoice" && invoiceFileEl) invoiceFileEl.value = "";
    else if (bucket === "platform_screenshot" && platformFileEl) platformFileEl.value = "";
    else if (bucket === "general" && fileEl) fileEl.value = "";
    if (incoming.length === 0) return;

    const target = listSignalOf(bucket);
    const noteSig = bucket === "invoice" ? invoiceTruncateNote : bucket === "platform_screenshot" ? platformTruncateNote : truncateNote;
    if (bucket === "invoice") errors.update((e) => ({ ...e, invoice: undefined, receipt: undefined }));
    else if (bucket === "platform_screenshot") errors.update((e) => ({ ...e, platform: undefined, receipt: undefined }));
    else errors.update((e) => ({ ...e, receipt: undefined }));
    noteSig.set(null);

    const usedCount =
      bucket === "general"
        ? receipts.peek().length
        : invoiceReceipts.peek().length + platformReceipts.peek().length;
    const remaining = Math.max(0, REIMBURSEMENT_MAX_RECEIPTS - usedCount);
    if (remaining === 0) {
      noteSig.set(() => receiptTruncatedLine(0, REIMBURSEMENT_MAX_RECEIPTS));
      return;
    }
    const batchFiles = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      const kept = batchFiles.length;
      noteSig.set(() => receiptTruncatedLine(kept, REIMBURSEMENT_MAX_RECEIPTS));
    }

    const newSlots: ReceiptSlot[] = batchFiles.map((file) => ({
      key: ++slotSeq,
      file,
      name: file.name,
      size: file.size,
      mime: file.type,
      status: "uploading",
    }));
    target.update((list) => [...list, ...newSlots]);
    await Promise.allSettled(newSlots.map((slot) => uploadSlotIn(bucket, slot.key, slot.file!)));
  };

  const removeSlotIn = (bucket: ReceiptKind, key: number) => {
    listSignalOf(bucket).update((list) => list.filter((s) => s.key !== key));
    if (bucket === "invoice") invoiceTruncateNote.set(null);
    else if (bucket === "platform_screenshot") platformTruncateNote.set(null);
    else truncateNote.set(null);
  };

  const scrollFirstError = () => {
    const first = formEl?.querySelector(".fld.err");
    if (first && typeof first.scrollIntoView === "function") {
      first.scrollIntoView({ block: "center" });
    }
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    const minor = parseAmount(amount.peek());
    const cat = category.peek();
    const next: SlotErrorMap = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.peek())) next.date = () => APP_COPY.dateRequired;
    if (minor === null) next.amount = () => APP_COPY.amountInvalid;
    if (!cat) next.category = () => APP_COPY.categoryRequired;

    const trimmedDesc = text.peek().trim();
    if (unicodeLength(trimmedDesc) < REIMBURSEMENT_DESCRIPTION_MIN_LEN) {
      next.text = () => reimbV210Copy().reasonTooShort;
    }

    let receiptItems: ReceiptAttachmentInput[] = [];
    let readyIds: string[] = [];
    if (cat === "transport") {
      if (!transportMode.peek()) next.transportMode = () => reimbV210Copy().transportModeRequired;
      if (transportMode.peek() === "parking") {
        if (!transportFrom.peek().trim()) next.transportFrom = () => reimbV210Copy().parkingLocationRequired;
      } else if (transportMode.peek() !== "fuel") {
        if (!transportFrom.peek().trim()) next.transportFrom = () => reimbV210Copy().transportFromRequired;
        if (!transportTo.peek().trim()) next.transportTo = () => reimbV210Copy().transportToRequired;
      }
      const invIds = invoiceReceipts.peek().filter((s) => s.status === "ready" && s.id).map((s) => s.id!);
      const platIds = platformReceipts.peek().filter((s) => s.status === "ready" && s.id).map((s) => s.id!);
      if (invIds.length === 0) next.invoice = () => reimbV210Copy().invoiceRequired;
      if (platIds.length === 0) next.platform = () => reimbV210Copy().platformScreenshotRequired;
      receiptItems = [
        ...invIds.map((fileId) => ({ fileId, kind: "invoice" as const })),
        ...platIds.map((fileId) => ({ fileId, kind: "platform_screenshot" as const })),
      ];
      readyIds = [...invIds, ...platIds];
    } else {
      readyIds = receipts.peek().filter((s) => s.status === "ready" && s.id).map((s) => s.id!);
      receiptItems = readyIds.map((fileId) => ({ fileId, kind: "general" as const }));
      if (cat && isVehicleEnergyCategory(cat) && readyIds.length === 0) {
        next.receipt = () => APP_COPY.chargingFuelPhotoRequired;
      }
    }

    errors.set(next);
    if (Object.keys(next).length || minor === null || !cat) {
      scrollFirstError();
      return;
    }
    busy.set(true);
    try {
      const r = await env.ts.createReimbursement({
        amountMinor: minor,
        currency: "GBP",
        expenseDate: date.peek(),
        category: cat,
        description: trimmedDesc,
        ...(cat === "transport"
          ? {
              transportMode: transportMode.peek() as TransportMode,
              transportFrom: transportMode.peek() === "fuel" ? null : transportFrom.peek().trim(),
              transportTo: transportMode.peek() === "fuel" || transportMode.peek() === "parking" ? null : transportTo.peek().trim(),
            }
          : {}),
        ...(receiptItems.length > 0 ? { receiptItems, receiptFileIds: readyIds, receiptFileId: readyIds[0] } : {}),
      });
      env.navigate("#/reimbursements/" + encodeURIComponent(r.id));
    } catch (e) {
      if (isRedirecting(e)) return;
      const field = failedField(e);
      if (field === "amountMinor") errors.set({ amount: () => APP_COPY.amountInvalid });
      else if (field === "expenseDate") errors.set({ date: () => APP_COPY.fieldInvalid });
      else if (field === "description") errors.set({ text: () => reimbV210Copy().reasonTooShort });
      else if (field === "transportMode") errors.set({ transportMode: () => reimbV210Copy().transportModeRequired });
      else if (field === "transportFrom") errors.set({ transportFrom: () => (transportMode() === "parking" ? reimbV210Copy().parkingLocationRequired : reimbV210Copy().transportFromRequired) });
      else if (field === "transportTo") errors.set({ transportTo: () => reimbV210Copy().transportToRequired });
      else if (e instanceof ApiError && e.is("position_reimbursement_not_allowed")) errors.set({ category: () => APP_COPY.positionReimbursementNotAllowed });
      else if (field === "category") errors.set({ category: () => APP_COPY.categoryRequired });
      else if (field === "receiptItems") {
        if (cat === "transport") {
          const invLen = readyInvoice().length;
          const platLen = readyPlatform().length;
          errors.set({
            ...(invLen === 0 ? { invoice: () => reimbV210Copy().invoiceRequired } : {}),
            ...(platLen === 0 ? { platform: () => reimbV210Copy().platformScreenshotRequired } : {}),
            ...(invLen > 0 && platLen > 0 ? { form: () => reimbV210Copy().transportReceiptsRequired } : {}),
          });
        } else {
          errors.set({ receipt: () => APP_COPY.fieldInvalid });
        }
      }
      else if (field === "receiptFileId" || field === "receiptFileIds") errors.set({ receipt: isVehicleEnergyCategory(cat) ? () => APP_COPY.chargingFuelPhotoRequired : () => APP_COPY.fieldInvalid });
      else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
      else errors.set({ form: () => pageErrorText(e) ?? APP_COPY.generic });
      scrollFirstError();
    } finally {
      busy.set(false);
    }
  };

  const renderSlotList = (bucket: ReceiptKind, list: ReceiptSlot[]) => {
    if (list.length === 0) return null;
    return h(
      "div",
      { class: "receipt-list" },
      list.map((slot) => {
        const isPdf = slot.mime.toLowerCase().includes("pdf") || PDF_EXT_RE.test(slot.name);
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
                : h("span", { class: "muted small" }, kb(slot.size)),
          ),
          slot.status === "error" && slot.file
            ? h("button", { type: "button", class: "btn ghost sm", onClick: () => void uploadSlotIn(bucket, slot.key, slot.file!) }, () => APP_COPY.retry)
            : null,
          h("button", { type: "button", class: "btn ghost sm push", onClick: () => removeSlotIn(bucket, slot.key) }, () => APP_COPY.remove),
        );
      }),
    );
  };

  const renderTransportSlot = (bucket: "invoice" | "platform_screenshot") => {
    const isInv = bucket === "invoice";
    const listSig = isInv ? invoiceReceipts : platformReceipts;
    const readyFn = isInv ? readyInvoice : readyPlatform;
    const truncSig = isInv ? invoiceTruncateNote : platformTruncateNote;
    const errFn = () => (isInv ? errors().invoice : errors().platform);
    const labelId = isInv ? "receipt-invoice-label" : "receipt-platform-label";
    const noteId = isInv ? "receipt-invoice-note" : "receipt-platform-note";
    const totalCount = () => invoiceReceipts().length + platformReceipts().length;
    return h(
      "div",
      { class: () => (errFn() ? "fld err" : "fld"), "data-receipt-slot": bucket },
      h(
        "div",
        { class: "reimb-slot-head" },
        h(
          "span",
          { class: "reimb-slot-title" },
          h("span", { class: "lab", id: labelId }, () => {
            const loc = useLocale();
            return isInv ? reimbV210Copy(loc).invoiceSlotLabel : reimbV210Copy(loc).platformSlotLabel;
          }),
          h("span", { class: "muted small" }, () => {
            const loc = useLocale();
            return isInv ? reimbV210Copy(loc).invoiceSlotSub : reimbV210Copy(loc).platformSlotSub;
          }),
          Tag({ tone: "", children: () => reimbV210Copy(useLocale()).requiredBadge }),
        ),
        h("span", { class: "muted small" }, () => `${readyFn().length} / ${REIMBURSEMENT_MAX_RECEIPTS}`),
      ),
      () => renderSlotList(bucket, listSig()),
      () =>
        totalCount() < REIMBURSEMENT_MAX_RECEIPTS
          ? h(
              "label",
              { class: "drop" },
              FileIcon(),
              () => {
                const loc = useLocale();
                if (listSig().some((s) => s.status === "uploading")) return APP_COPY.uploading;
                return isInv ? reimbV210Copy(loc).addInvoice : reimbV210Copy(loc).addPlatformScreenshot;
              },
              h("input", {
                ref: (el) => {
                  if (isInv) invoiceFileEl = el as HTMLInputElement;
                  else platformFileEl = el as HTMLInputElement;
                },
                type: "file",
                multiple: true,
                accept: IMAGE_FILE_ACCEPT + ",application/pdf,.pdf",
                "aria-labelledby": labelId,
                "aria-describedby": noteId,
                onChange: (e: Event) => void pickFilesIn(bucket, (e.target as HTMLInputElement).files),
              }),
            )
          : null,
      Show({ when: () => truncSig(), children: (msg) => h("div", { class: "hint", role: "status" }, msg) }),
      () => {
        useLocale();
        const err = errFn();
        if (err) return h("div", { class: "msg", id: noteId, role: "alert" }, err);
        return h("div", { class: "hint", id: noteId }, () => APP_COPY.receiptHint);
      },
    );
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/reimbursements", children: () => APP_COPY.myReimbursements }),
    h("div", { class: "head" }, h("h1", () => APP_COPY.newReimbursement)),
    h(
      "form",
      {
        ref: (el) => { formEl = el as HTMLFormElement; },
        class: "card sheet-form",
        onSubmit: (e: Event) => void submit(e),
        novalidate: true,
      },
      h(
        "div",
        { class: "pair" },
        Fld({
          label: () => APP_COPY.dateLabel,
          error: () => errors().date,
          children: (id, d) =>
            h("input", {
              id,
              type: "date",
              value: date,
              onInput: (e: Event) => date.set((e.target as HTMLInputElement).value),
              onChange: (e: Event) => date.set((e.target as HTMLInputElement).value),
              "aria-describedby": d,
            }),
        }),
        Fld({
          label: () => APP_COPY.amountLabel,
          error: () => errors().amount,
          children: (id, d) =>
            h(
              "div",
              { class: "pre" },
              h("span", "£"),
              h("input", {
                id,
                type: "text",
                inputmode: "decimal",
                placeholder: "0.00",
                value: amount,
                onInput: (e: Event) => amount.set((e.target as HTMLInputElement).value),
                onChange: (e: Event) => amount.set((e.target as HTMLInputElement).value),
                "aria-describedby": d,
              }),
            ),
        }),
      ),
      Fld({
        label: () => APP_COPY.category,
        error: () => errors().category,
        children: (id, d) =>
          h(
            "select",
            {
              id,
              value: category,
              onChange: (e: Event) => {
                category.set((e.target as HTMLSelectElement).value as ReimbursementCategory);
                errors.update((prev) => ({ ...prev, category: undefined }));
              },
              "aria-describedby": d,
              "aria-invalid": () => (errors().category ? "true" : null),
            },
            () => {
              const loc = useLocale();
              return [
                h("option", { value: "", disabled: true, selected: category() === "" }, APP_COPY.categoryPick),
                ...availableReimbursementCategories(allowChargingFuel(), category()).map((c) =>
                  h("option", { value: c, selected: category() === c }, categoryOptionLabel(c, CATEGORY_LABEL[c], loc)),
                ),
              ];
            },
          ),
      }),
      Show({
        when: isTransport,
        children: () =>
          h(
            "div",
            { class: "reimb-subpanel", "data-transport-panel": "1" },
            Fld({
              label: () => reimbV210Copy(useLocale()).transportModeLabel,
              error: () => errors().transportMode,
              children: (id, d) =>
                h(
                  "select",
                  {
                    id,
                    value: transportMode,
                    onChange: (e: Event) => {
                      const previousMode = transportMode.peek();
                      const nextMode = (e.target as HTMLSelectElement).value as TransportMode;
                      transportMode.set(nextMode);
                      const special = (m: TransportMode | "") => m === "fuel" || m === "parking";
                      if (previousMode !== nextMode && (special(previousMode) || special(nextMode))) {
                        transportFrom.set("");
                        transportTo.set("");
                        errors.update((prev) => ({ ...prev, transportMode: undefined, transportFrom: undefined, transportTo: undefined }));
                      } else {
                        errors.update((prev) => ({ ...prev, transportMode: undefined }));
                      }
                    },
                    "aria-describedby": d,
                    "aria-invalid": () => (errors().transportMode ? "true" : null),
                  },
                  () => {
                    const loc = useLocale();
                    const c = reimbV210Copy(loc);
                    return [
                      h("option", { value: "", disabled: true, selected: transportMode() === "" }, c.transportModePick),
                      ...TRANSPORT_MODES.map((m) => h("option", { value: m, selected: transportMode() === m }, c.modes[m])),
                    ];
                  },
                ),
            }),
            Show({
              when: () => transportMode() === "parking",
              children: () =>
                Fld({
                  label: () => reimbV210Copy(useLocale()).parkingLocationLabel,
                  error: () => errors().transportFrom,
                  children: (id, d) =>
                    h("input", {
                      id,
                      type: "text",
                      required: true,
                      maxlength: "120",
                      "data-parking-location": "1",
                      value: transportFrom,
                      onInput: (e: Event) => {
                        transportFrom.set((e.target as HTMLInputElement).value);
                        errors.update((prev) => ({ ...prev, transportFrom: undefined }));
                      },
                      onChange: (e: Event) => transportFrom.set((e.target as HTMLInputElement).value),
                      "aria-describedby": d,
                      "aria-required": "true",
                      "aria-invalid": () => (errors().transportFrom ? "true" : null),
                    }),
                }),
            }),
            Show({
              when: () => transportMode() !== "fuel" && transportMode() !== "parking",
              children: () =>
                h(
                  "div",
                  { class: "pair" },
                  Fld({
                    label: () => reimbV210Copy(useLocale()).transportFromLabel,
                    error: () => errors().transportFrom,
                    children: (id, d) =>
                      h("input", {
                        id,
                        type: "text",
                        maxlength: "120",
                        placeholder: () => reimbV210Copy(useLocale()).transportFromPlaceholder,
                        value: transportFrom,
                        onInput: (e: Event) => {
                          transportFrom.set((e.target as HTMLInputElement).value);
                          errors.update((prev) => ({ ...prev, transportFrom: undefined }));
                        },
                        onChange: (e: Event) => transportFrom.set((e.target as HTMLInputElement).value),
                        "aria-describedby": d,
                      }),
                  }),
                  Fld({
                    label: () => reimbV210Copy(useLocale()).transportToLabel,
                    error: () => errors().transportTo,
                    children: (id, d) =>
                      h("input", {
                        id,
                        type: "text",
                        maxlength: "120",
                        placeholder: () => reimbV210Copy(useLocale()).transportToPlaceholder,
                        value: transportTo,
                        onInput: (e: Event) => {
                          transportTo.set((e.target as HTMLInputElement).value);
                          errors.update((prev) => ({ ...prev, transportTo: undefined }));
                        },
                        onChange: (e: Event) => transportTo.set((e.target as HTMLInputElement).value),
                        "aria-describedby": d,
                      }),
                  }),
                ),
            }),
          ),
      }),
      Fld({
        label: () => reimbV210Copy(useLocale()).reasonLabel,
        error: () => errors().text,
        children: (id, d) =>
          h("textarea", {
            id,
            rows: "2",
            value: text,
            maxlength: "500",
            placeholder: () => reasonPlaceholderFor(category(), useLocale()),
            onInput: (e: Event) => {
              text.set((e.target as HTMLTextAreaElement).value);
              if (unicodeLength((e.target as HTMLTextAreaElement).value) >= REIMBURSEMENT_DESCRIPTION_MIN_LEN) {
                errors.update((prev) => ({ ...prev, text: undefined }));
              }
            },
            onChange: (e: Event) => text.set((e.target as HTMLTextAreaElement).value),
            "aria-describedby": d,
          }),
      }),
      () => {
        if (isTransport()) {
          return h(
            "div",
            { class: "reimb-receipt-slots" },
            renderTransportSlot("invoice"),
            renderTransportSlot("platform_screenshot"),
          );
        }
        return h(
          "div",
          { class: () => (errors().receipt || receiptMissing() ? "fld err" : "fld") },
          h(
            "div",
            { class: "sec-head" },
            h("span", { class: "lab", id: "receipt-label" }, () => (needsReceipt() ? APP_COPY.receiptPhotoRequiredLabel : APP_COPY.receiptLabel)),
            h("span", { class: "muted small" }, () => `${readyReceipts().length} / ${REIMBURSEMENT_MAX_RECEIPTS}`),
          ),
          () => renderSlotList("general", receipts()),
          () =>
            receipts().length < REIMBURSEMENT_MAX_RECEIPTS
              ? h(
                  "label",
                  { class: "drop" },
                  FileIcon(),
                  () => (uploading() ? APP_COPY.uploading : APP_COPY.addReceipt),
                  h("input", {
                    ref: (el) => { fileEl = el as HTMLInputElement; },
                    type: "file",
                    multiple: true,
                    accept: IMAGE_FILE_ACCEPT + ",application/pdf,.pdf",
                    "aria-labelledby": "receipt-label",
                    "aria-describedby": "receipt-note",
                    onChange: (e: Event) => void pickFilesIn("general", (e.target as HTMLInputElement).files),
                  }),
                )
              : null,
          Show({ when: () => truncateNote(), children: (msg) => h("div", { class: "hint", role: "status" }, msg) }),
          () => {
            useLocale();
            const err = errors().receipt ?? (receiptMissing() ? APP_COPY.chargingFuelPhotoRequired : null);
            if (err) return h("div", { class: "msg", id: "receipt-note", role: "alert" }, err);
            return h("div", { class: "hint", id: "receipt-note" }, () => APP_COPY.receiptHint);
          },
        );
      },
      Show({ when: () => errors().form, children: (msg) => Notice({ tone: "bad", children: msg }) }),
      Show({
        when: () => countdown.locked,
        children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
      }),
      h(
        "div",
        { class: "actions end" },
        h("a", { class: "btn ghost", href: "#/reimbursements" }, () => APP_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || uploading() || countdown.locked || receiptMissing() }, () => APP_COPY.newReimbursement),
      ),
    ),
  );
}

function crMoneyDiff(cr: ChangeRequest, r: Reimbursement) {
  const d = cr.proposedDiff as { amountMinor?: number; expenseDate?: string; description?: string; category?: ReimbursementCategory };
  const rows: { k: string; ka: string; before: string; after: string }[] = [];
  if (d.category && d.category !== r.category) {
    rows.push({ k: fieldBefore(APP_COPY.category), ka: fieldAfter(APP_COPY.category), before: CATEGORY_LABEL[r.category], after: CATEGORY_LABEL[d.category] });
  }
  if (typeof d.amountMinor === "number") {
    rows.push({ k: APP_COPY.amountBefore, ka: APP_COPY.amountAfter, before: money(r.amountMinor, r.currency), after: money(d.amountMinor, r.currency) });
  }
  if (d.expenseDate) {
    rows.push({ k: fieldBefore(APP_COPY.dateLabel), ka: fieldAfter(APP_COPY.dateLabel), before: mdLabel(r.expenseDate), after: mdLabel(d.expenseDate) });
  }
  if (typeof d.description === "string") {
    rows.push({ k: fieldBefore(APP_COPY.descriptionLabel), ka: fieldAfter(APP_COPY.descriptionLabel), before: r.description || "—", after: d.description || "—" });
  }
  return rows;
}

export function ReimbursementDetail({ id }: { id: string }) {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const item = signal<Reimbursement | null>(null);
  const cr = signal<ChangeRequest | null>(null);
  const revisions = signal<EntryRevision[]>([]);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const infoNotice = signal<LiveText | null>(null);
  const sheet = signal(false);
  const busy = signal(false);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    error.set(null);
    try {
      const [r, revRes] = await Promise.all([
        env.ts.getReimbursement(id),
        env.ts.reimbursementRevisions(id).catch(() => ({ items: [] as EntryRevision[] })),
      ]);
      if (disposed) return;
      item.set(r);
      revisions.set(revRes.items);
      const nextCr = !isAdmin && r.latestChangeRequest?.status === "pending" ? await env.ts.getChangeRequest(r.latestChangeRequest.id).catch(() => null) : null;
      if (!disposed) cr.set(nextCr);
    } catch (e) {
      if (disposed) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };
  void load();

  const withdraw = async () => {
    const crId = cr.peek()?.id ?? item.peek()?.latestChangeRequest?.id;
    if (!crId) return;
    busy.set(true);
    notice.set(null);
    try {
      await env.ts.withdrawChangeRequest(crId);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      notice.set(() => pageErrorText(e) ?? "");
      if (e instanceof ApiError && e.is("change_request_not_pending")) await load();
    } finally {
      busy.set(false);
    }
  };

  return h("main", { class: "shell mid" }, () => {
    const activeLocale = useLocale();
    const r = item();
    const back = Back({ href: "#/reimbursements", children: APP_COPY.myReimbursements });
    if (!r || !visible(r)) {
      return [
        back,
        r
          ? Notice({ tone: "bad", children: APP_COPY.notFound })
          : error()
            ? LoadError({ text: error()!, onRetry: () => void load() })
            : Loading({}),
      ];
    }

    const tz = env.tz;
    const t = titleOf(r);
    const s = reimbursementStatus(r.status);
    const lcr = r.latestChangeRequest;
    const pending = lcr?.status === "pending";
    const curCr = cr();

    return [
      infoNotice() ? Notice({ tone: "info", children: h("span", infoNotice()!) }) : null,
      back,
      h(
        "div",
        { class: "head row" },
        h(
          "div",
          { class: "head" },
          h(
            "h1",
            { class: "reimb-detail-title" },
            h("span", { class: "reimb-detail-reason" }, reimbursementReason(t.title, activeLocale)),
            h("span", { dir: "ltr", class: "ltr-iso reimb-detail-amount" }, money(r.amountMinor, r.currency)),
          ),
          h("p", { class: "lede" }, t.sub),
        ),
        h("span", { class: "row-act" }, SettledTag({ settled: r.settled, settlementId: r.settlementId, withLink: true }), Tag({ tone: s.tone, children: s.text }), !isAdmin && pending ? Tag({ tone: "warn", children: APP_COPY.inReview }) : null),
      ),
      h(
        "div",
        { class: "card" },
        h(
          "ul",
          { class: "list" },
          h("li", h("span", { class: "t" }, APP_COPY.category), h("span", { class: "s" }, categoryOptionLabel(r.category, CATEGORY_LABEL[r.category], activeLocale))),
          (() => {
            const trip = formatTripParts(r as ReimbursementV210, activeLocale);
            if (!trip) return null;
            return h(
              "li",
              { "data-trip-row": "1" },
              h("span", { class: "t" }, reimbV210Copy(activeLocale).transportTripLabel),
              h(
                "span",
                { class: "s" },
                trip.mode ? h("span", trip.mode) : null,
                trip.route ? h("span", { class: trip.mode ? "gap-sep" : "" }, trip.route) : null,
              ),
            );
          })(),
          (() => {
            const extR = r as ReimbursementV210;
            const list: ReimbursementReceiptV210[] =
              extR.receipts && extR.receipts.length > 0
                ? extR.receipts
                : r.receiptFileId
                  ? [{ id: r.receiptFileId, mime: (r.receipt?.mime ?? "application/octet-stream") as ReimbursementReceiptV210["mime"], sizeBytes: r.receipt?.sizeBytes ?? 0 }]
                  : [];
            return h(
              "li",
              h("span", { class: "t" }, list.length > 1 ? `${APP_COPY.receiptLabel} (${list.length})` : APP_COPY.receiptLabel),
              list.length > 0
                ? h(
                    "div",
                    { class: "receipt-links" },
                    list.map((rec, idx) => {
                      const prefix = receiptKindPrefix(rec.kind, activeLocale);
                      const baseText =
                        rec.sizeBytes > 0
                          ? receiptLine({ mime: rec.mime as Parameters<typeof receiptLine>[0]["mime"], sizeBytes: rec.sizeBytes })
                          : `${APP_COPY.receiptAttached} #${idx + 1}`;
                      return h(
                        "a",
                        { class: "s", href: "/api/files/" + encodeURIComponent(rec.id), download: true },
                        prefix ? h("span", { class: "receipt-kind-prefix" }, prefix) : null,
                        baseText,
                      );
                    }),
                  )
                : h("span", { class: "s" }, APP_COPY.noReceipt),
            );
          })(),
          r.decisionNote ? h("li", h("span", { class: "t" }, APP_COPY.noteSectionTitle), h("span", { class: "s" }, r.decisionNote)) : null,
        ),
        h("p", { class: "hintline" }, isAdmin ? APP_COPY.adminReimbursementLocked : APP_COPY.reimbursementLocked),
      ),
      isAdmin
        ? (r.status === "submitted" ? Notice({ tone: "info", children: h("span", APP_COPY.adminSelfReimbursementNotice) }) : null)
        : pending
          ? h(
              "div",
              { class: "card req", "data-state": "pending" },
              h("div", { class: "sec-head" }, h("h2", APP_COPY.myChangeRequest), curCr ? h("span", { class: "muted small" }, submittedStamp(stampLabel(curCr.createdAt, tz), activeLocale)) : null),
              curCr ? h("div", { class: "diffs" }, crMoneyDiff(curCr, r).map((row) => Diff({ beforeLabel: row.k, before: row.before, afterLabel: row.ka, after: row.after }))) : null,
              curCr ? h("div", { class: "quote" }, curCr.reason) : null,
              AttachmentStrip({ attachments: curCr?.attachments }),
              h("p", { class: "hintline" }, APP_COPY.crWaitReimbursement),
              Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
              h(
                "div",
                { class: "actions" },
                h("button", { type: "button", class: "btn danger", disabled: busy, onClick: () => void withdraw() }, UndoIcon(), APP_COPY.withdraw),
                h("button", { type: "button", class: "btn ghost", "aria-disabled": "true", disabled: true }, APP_COPY.inReview),
              ),
            )
          : h(
              "div",
              { class: "card req", "data-state": lcr?.status ?? "none" },
              h("div", { class: "sec-head" }, h("h2", APP_COPY.requestChange)),
              lcr?.status === "rejected" ? h("p", { class: "hintline" }, APP_COPY.lastRejected, " ", stampLabel(lcr.updatedAt, tz)) : null,
              lcr?.status === "withdrawn" ? h("p", { class: "hintline" }, withdrawnLine(lcr.updatedAt, tz, "reimbursement")) : null,
              Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
              h(
                "div",
                { class: "actions" },
                h("button", { type: "button", class: "btn", onClick: () => sheet.set(true) }, lcr?.status === "rejected" ? APP_COPY.requestAgain : APP_COPY.requestChange),
              ),
            ),
      RevisionHistoryCard({ revisions: revisions(), tz }),
      Show({
        when: () => !isAdmin && sheet(),
        children: () =>
          ReimbursementChangeSheet({
            item: r,
            onClose: () => sheet.set(false),
            onSubmitted: (nextCr) => {
              sheet.set(false);
              cr.set(nextCr);
              if (nextCr) infoNotice.set(() => APP_COPY.crSubmittedWait);
              void load();
            },
          }),
      }),
    ];
  });
}
