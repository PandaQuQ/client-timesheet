import { Show, h, onCleanup, signal, type Child } from "signal-dom";
import type { ChangeRequest, Reimbursement, ReimbursementCategory } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, CATEGORY_LABEL, receiptLine, sizeLabel, submittedStamp, withdrawnLine } from "./copy";
import { availableReimbursementCategories, IMAGE_FILE_ACCEPT, isAllowedImageReceiptMime, isVehicleEnergyCategory, RECEIPT_IMAGE_TYPES, userAllowsChargingFuel } from "./positions";
import { getActiveLocale, useLocale } from "../locale";
import { Fld, parseAmount, ReimbursementChangeSheet } from "./ChangeRequestSheet";
import { serverToday, useEnv } from "./env";
import { failedField, isRedirecting, pageErrorText } from "./errors";
import { mdLabel, stampLabel } from "./time";
import { Back, Diff, FileIcon, LoadError, Loading, money, Notice, PlusIcon, Tag, UndoIcon, type Tone } from "./ui";
import type { LiveText } from "./errors";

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
const RECEIPT_IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i;
const RECEIPT_ANY_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp|pdf)$/i;
const PDF_EXT_RE = /\.pdf$/i;

export function reimbursementStatus(status: string): { text: string; tone: Tone } {
  if (status === "approved") return { text: APP_COPY.reimbursementApproved, tone: "ok" };
  if (status === "rejected") return { text: APP_COPY.rejectedTag, tone: "bad" };
  return { text: APP_COPY.submitted, tone: "" };
}

const visible = (r: Reimbursement) => r.status !== "void";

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
                          Tag({ tone: s.tone, children: s.text }),
                          !isAdmin && r.latestChangeRequest?.status === "pending" ? Tag({ tone: "warn", children: APP_COPY.inReview }) : null,
                        ),
                      ),
                    ),
                  );
                }),
              ),
        ),
        !isAdmin ? h("p", { class: "hintline" }, APP_COPY.statusLegend) : null,
      ];
    },
  );
}

const kb = sizeLabel;

export function ReimbursementNew() {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  let fileEl: HTMLInputElement | null = null;
  const date = signal(serverToday(env));
  const amount = signal("");
  const text = signal("");
  const receipt = signal<{ id: string; name: string; size: number; mime: string } | null>(null);
  const allowChargingFuel = () => userAllowsChargingFuel(env.me.user);
  const needsPhotoReceipt = () => isVehicleEnergyCategory(category());
  const photoReceiptMissing = () => {
    if (!needsPhotoReceipt()) return false;
    const rec = receipt();
    return !rec || !isAllowedImageReceiptMime(rec.mime);
  };
  const uploading = signal(false);
  const category = signal<ReimbursementCategory | "">("");
  const errors = signal<{ date?: LiveText; amount?: LiveText; category?: LiveText; text?: LiveText; receipt?: LiveText; form?: LiveText }>({});
  const busy = signal(false);
  const countdown = useCountdown(env.now);

  const pick = async (file: File | undefined) => {
    if (fileEl) fileEl.value = "";
    if (!file) return;
    errors.update((e) => ({ ...e, receipt: undefined }));
    if (file.size > MAX_RECEIPT_BYTES) {
      errors.update((e) => ({ ...e, receipt: () => APP_COPY.fileTooLarge }));
      return;
    }
    const photoOnly = needsPhotoReceipt();
    const allowedTypes = photoOnly ? RECEIPT_IMAGE_TYPES : RECEIPT_TYPES;
    const extRe = photoOnly ? RECEIPT_IMAGE_EXT_RE : RECEIPT_ANY_EXT_RE;
    const fileType = (file.type ?? "").toLowerCase();
    const isPdfLike = !photoOnly && (PDF_MIME_ALIASES.has(fileType) || (Boolean(file.name) && PDF_EXT_RE.test(file.name) && fileType !== "image/svg+xml"));
    const typeOk = isPdfLike || (!GENERIC_BINARY_MIMES.has(fileType) ? allowedTypes.includes(fileType) : !file.name || extRe.test(file.name));
    if (!typeOk) {
      errors.update((e) => ({
        ...e,
        receipt: needsPhotoReceipt() ? () => APP_COPY.chargingFuelPhotoRequired : () => APP_COPY.unsupportedFileType,
      }));
      return;
    }
    uploading.set(true);
    try {
      const up = await env.ts.uploadFile(file, file.name);
      const mime = up.mime || file.type;
      receipt.set({ id: up.id, name: file.name, size: up.sizeBytes, mime });
    } catch (e) {
      if (isRedirecting(e)) return;
      // Translate when drawn, so the message follows a later language change.
      const receiptError: LiveText =
        e instanceof ApiError && e.is("file_too_large")
          ? () => APP_COPY.fileTooLarge
          : e instanceof ApiError && e.is("unsupported_file_type")
            ? () => APP_COPY.unsupportedFileType
            : () => pageErrorText(e) ?? APP_COPY.generic;
      errors.update((x) => ({ ...x, receipt: receiptError }));
    } finally {
      uploading.set(false);
    }
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    const minor = parseAmount(amount.peek());
    const cat = category.peek();
    const next: { date?: LiveText; amount?: LiveText; category?: LiveText; text?: LiveText; receipt?: LiveText; form?: LiveText } = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.peek())) next.date = () => APP_COPY.dateRequired;
    if (minor === null) next.amount = () => APP_COPY.amountInvalid;
    if (!cat) next.category = () => APP_COPY.categoryRequired;
    if (!text.peek().trim()) next.text = () => APP_COPY.descriptionRequired;
    if (cat && isVehicleEnergyCategory(cat)) {
      const rec = receipt.peek();
      if (!rec || !isAllowedImageReceiptMime(rec.mime)) {
        next.receipt = () => APP_COPY.chargingFuelPhotoRequired;
      }
    }
    errors.set(next);
    if (Object.keys(next).length || minor === null || !cat) return;
    busy.set(true);
    try {
      const rec = receipt.peek();
      const r = await env.ts.createReimbursement({
        amountMinor: minor,
        currency: "GBP",
        expenseDate: date.peek(),
        category: cat,
        description: text.peek().trim(),
        ...(rec ? { receiptFileId: rec.id } : {}),
      });
      env.navigate("#/reimbursements/" + encodeURIComponent(r.id));
    } catch (e) {
      if (isRedirecting(e)) return;
      const field = failedField(e);
      if (field === "amountMinor") errors.set({ amount: () => APP_COPY.amountInvalid });
      else if (field === "expenseDate") errors.set({ date: () => APP_COPY.fieldInvalid });
      else if (field === "description") errors.set({ text: () => APP_COPY.fieldInvalid });
      else if (e instanceof ApiError && e.is("position_reimbursement_not_allowed")) errors.set({ category: () => APP_COPY.positionReimbursementNotAllowed });
      else if (field === "category") errors.set({ category: () => APP_COPY.categoryRequired });
      else if (field === "receiptFileId") errors.set({ receipt: isVehicleEnergyCategory(cat) ? () => APP_COPY.chargingFuelPhotoRequired : () => APP_COPY.fieldInvalid });
      else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
      else errors.set({ form: () => pageErrorText(e) ?? APP_COPY.generic });
    } finally {
      busy.set(false);
    }
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/reimbursements", children: () => APP_COPY.myReimbursements }),
    h("div", { class: "head" }, h("h1", () => APP_COPY.newReimbursement), h("p", { class: "lede" }, () => (isAdmin ? APP_COPY.adminReimbursementLocked : APP_COPY.newReimbursementLede))),
    h(
      "form",
      { class: "card sheet-form", onSubmit: (e: Event) => void submit(e), novalidate: true },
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
              onChange: (e: Event) => category.set((e.target as HTMLSelectElement).value as ReimbursementCategory),
              "aria-describedby": d,
              "aria-invalid": () => (errors().category ? "true" : null),
            },
            () => {
              useLocale();
              return [
                h("option", { value: "", disabled: true, selected: category() === "" }, APP_COPY.categoryPick),
                ...availableReimbursementCategories(allowChargingFuel(), category()).map((c) => h("option", { value: c, selected: category() === c }, CATEGORY_LABEL[c])),
              ];
            },
          ),
      }),
      Fld({
        label: () => APP_COPY.descriptionLabel,
        error: () => errors().text,
        children: (id, d) =>
          h("textarea", {
            id,
            value: text,
            maxlength: "280",
            onInput: (e: Event) => text.set((e.target as HTMLTextAreaElement).value),
            onChange: (e: Event) => text.set((e.target as HTMLTextAreaElement).value),
            "aria-describedby": d,
          }),
      }),
      h(
        "div",
        { class: () => (errors().receipt || photoReceiptMissing() ? "fld err" : "fld") },
        h("span", { class: "lab", id: "receipt-label" }, () => (needsPhotoReceipt() ? APP_COPY.receiptPhotoRequiredLabel : APP_COPY.receiptLabel)),
        Show({
          when: () => receipt(),
          children: (rec) =>
            h(
              "div",
              { class: "receipt" },
              h("div", { class: "ph" }, FileIcon()),
              h("div", { class: "nm" }, h("b", rec.name), h("span", { class: "muted small" }, kb(rec.size))),
              h("button", { type: "button", class: "btn ghost sm push", onClick: () => receipt.set(null) }, () => APP_COPY.remove),
            ),
          fallback: () =>
            h(
              "label",
              { class: "drop" },
              FileIcon(),
              () => (uploading() ? APP_COPY.uploading : needsPhotoReceipt() ? APP_COPY.addPhotoReceipt : APP_COPY.addReceipt),
              h("input", {
                ref: (el) => { fileEl = el as HTMLInputElement; },
                type: "file",
                accept: () => (needsPhotoReceipt() ? IMAGE_FILE_ACCEPT : IMAGE_FILE_ACCEPT + ",application/pdf,.pdf"),
                "aria-labelledby": "receipt-label",
                "aria-describedby": "receipt-note",
                disabled: uploading,
                onChange: (e: Event) => void pick((e.target as HTMLInputElement).files?.[0]),
              }),
            ),
        }),
        () => {
          useLocale();
          const err = errors().receipt ?? (photoReceiptMissing() ? APP_COPY.chargingFuelPhotoRequired : null);
          if (err) return h("div", { class: "msg", id: "receipt-note", role: "alert" }, err);
          return h("div", { class: "hint", id: "receipt-note" }, () => (needsPhotoReceipt() ? APP_COPY.receiptPhotoHint : APP_COPY.receiptHint));
        },
      ),
      Show({ when: () => errors().form, children: (msg) => Notice({ tone: "bad", children: msg }) }),
      Show({
        when: () => countdown.locked,
        children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
      }),
      h(
        "div",
        { class: "actions end" },
        h("a", { class: "btn ghost", href: "#/reimbursements" }, () => APP_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || uploading() || countdown.locked || photoReceiptMissing() }, () => APP_COPY.newReimbursement),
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
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const sheet = signal(false);
  const busy = signal(false);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    error.set(null);
    try {
      const r = await env.ts.getReimbursement(id);
      if (disposed) return;
      item.set(r);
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
      back,
      h(
        "div",
        { class: "head row" },
        h(
          "div",
          { class: "head" },
          h("h1", t.title, activeLocale === "ur" ? "، " : activeLocale === "en-GB" || activeLocale === "hi" ? ", " : "，", h("span", { dir: "ltr", class: "ltr-iso" }, money(r.amountMinor, r.currency))),
          h("p", { class: "lede" }, t.sub),
        ),
        h("span", { class: "row-act" }, Tag({ tone: s.tone, children: s.text }), !isAdmin && pending ? Tag({ tone: "warn", children: APP_COPY.inReview }) : null),
      ),
      h(
        "div",
        { class: "card" },
        h(
          "ul",
          { class: "list" },
          h("li", h("span", { class: "t" }, APP_COPY.category), h("span", { class: "s" }, CATEGORY_LABEL[r.category])),
          h(
            "li",
            h("span", { class: "t" }, APP_COPY.receiptLabel),
            r.receiptFileId
              ? h("a", { class: "s", href: "/api/files/" + encodeURIComponent(r.receiptFileId), download: true }, r.receipt ? receiptLine(r.receipt) : APP_COPY.receiptAttached)
              : h("span", { class: "s" }, APP_COPY.noReceipt),
          ),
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
      Show({
        when: () => !isAdmin && sheet(),
        children: () =>
          ReimbursementChangeSheet({
            item: r,
            onClose: () => sheet.set(false),
            onSubmitted: (nextCr) => {
              sheet.set(false);
              cr.set(nextCr);
              void load();
            },
          }),
      }),
    ];
  });
}
