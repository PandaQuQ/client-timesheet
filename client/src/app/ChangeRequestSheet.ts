import { Show, h, signal, type Child } from "signal-dom";
import type { ChangeRequest, LatestChangeRequest, Reimbursement, TimeEntry, ReimbursementCategory } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, overlapText, CATEGORY_LABEL } from "./copy";
import { availableReimbursementCategories, isVehicleEnergyCategory, userAllowsChargingFuel } from "./positions";
import { useLocale } from "../locale";
import { serverNowMs, useEnv } from "./env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "./errors";
import { dayLabel, fmtMinutes, hm, localDate, rangeLabel, toIsoMinute } from "./time";
import { DateTimeRangeFields, dateTimeToUtcMs } from "./DateTimeRangeFields";
import { Diff, entryTag, FieldMessage, money, Notice, Sheet, Tag , WorkTypeSeg } from "./ui";
import { createAttachmentPicker } from "./AttachmentField";
import type { LiveText } from "./errors";

let fldSeq = 0;

interface Field {
  label: string | (() => string);
  error?: Child | (() => Child);
  hint?: string | (() => string | undefined);
  children: (id: string, describedBy: string) => Child;
}

export function Fld({ label, error, hint, children }: Field) {
  const id = "app-fld-" + ++fldSeq;
  const noteId = id + "-note";
  const getErr = () => (typeof error === "function" ? (error as () => Child)() : error);
  const getHint = () => (typeof hint === "function" ? (hint as () => string | undefined)() : hint);

  return h(
    "div",
    { class: () => (getErr() ? "fld err" : "fld") },
    h("label", { for: id }, label),
    children(id, noteId),
    () => {
      const err = getErr();
      if (err) return FieldMessage({ id: noteId, children: err });
      return h("div", { class: "hint", id: noteId }, getHint() ?? "");
    },
  );
}

function SheetHead({ title, tag }: { title: Child | (() => Child); tag: LatestChangeRequest | null }) {
  return h(
    "div",
    { class: "sec-head sheet-head" },
    h("h2", title),
    () => {
      const t = entryTag(tag);
      return Tag({ tone: t.tone, children: t.text });
    },
  );
}

function ConflictLink({ id, onOpen }: { id: string; onOpen(id: string): void }) {
  return h(
    "a",
    {
      href: "#/records/" + encodeURIComponent(id),
      onClick: (e: Event) => {
        e.preventDefault();
        onOpen(id);
      },
    },
    () => APP_COPY.viewConflict,
  );
}

export function EntryChangeSheet({
  entry,
  direct = Boolean(entry.canDirectEdit),
  onClose,
  onSubmitted,
  onDirectSaved,
}: {
  entry: TimeEntry;
  direct?: boolean;
  onClose(): void;
  onSubmitted(cr: ChangeRequest | null): void;
  onDirectSaved?(updated: TimeEntry): void;
}) {
  const env = useEnv();
  const attachments = createAttachmentPicker(env);
  const tz = env.tz;
  const startDay = localDate(entry.startedAt, tz);
  const startDate = signal(startDay);
  const start = signal(hm(entry.startedAt, tz));
  const endDate = signal(localDate(entry.endedAt ?? entry.startedAt, tz));
  const end = signal(entry.endedAt ? hm(entry.endedAt, tz) : "");
  const isOvertime = signal(Boolean(entry.isOvertime));
  const reason = signal("");
  const errors = signal<{ start?: Child; end?: Child; reason?: LiveText; form?: LiveText }>({});
  const busy = signal(false);
  const countdown = useCountdown(env.now);

  const calc = () => {
    const startMs = dateTimeToUtcMs(startDate(), start(), tz);
    const endMs = dateTimeToUtcMs(endDate(), end(), tz);
    const rangeInvalid = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs;
    const afterMinutes = Number.isFinite(startMs) && Number.isFinite(endMs) && !rangeInvalid ? Math.round((endMs - startMs) / 60000) : null;
    return { startMs, endMs, rangeInvalid, afterMinutes };
  };
  const endError = () => (calc().rangeInvalid ? APP_COPY.endBeforeStart : errors().end);

  const before = entry.durationMinutes ?? 0;

  const openConflict = (id: string) => {
    onClose();
    env.navigate("#/records/" + encodeURIComponent(id));
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    const { startMs, endMs, rangeInvalid } = calc();
    const next: { start?: Child; end?: Child; reason?: LiveText; form?: LiveText } = {};
    const nowMinute = Math.floor(serverNowMs(env) / 60000) * 60000;
    const trimmedReason = reason.peek().trim();
    const attIds = attachments.readyIds();
    if (!direct && !trimmedReason) next.reason = () => APP_COPY.reasonRequired;
    if (!Number.isFinite(startMs)) next.start = () => APP_COPY.fieldInvalid;
    else if (startMs > nowMinute) next.start = () => APP_COPY.notInFuture;
    if (!Number.isFinite(endMs)) next.end = () => APP_COPY.fieldInvalid;
    else if (rangeInvalid) next.end = () => APP_COPY.endBeforeStart;
    else if (endMs > nowMinute) next.end = () => APP_COPY.notInFuture;
    const diff: { startedAt?: string; endedAt?: string; isOvertime?: boolean } = {};
    if (Number.isFinite(startMs) && toIsoMinute(startMs) !== entry.startedAt) diff.startedAt = toIsoMinute(startMs);
    if (Number.isFinite(endMs) && toIsoMinute(endMs) !== entry.endedAt) diff.endedAt = toIsoMinute(endMs);
    if (isOvertime.peek() !== Boolean(entry.isOvertime)) diff.isOvertime = isOvertime.peek();
    if (!next.start && !next.end && Object.keys(diff).length === 0 && (!direct || attIds.length === 0)) next.form = () => APP_COPY.noChange;
    errors.set(next);
    if (Object.keys(next).length) return;
    busy.set(true);
    try {
      if (direct) {
        const res = await env.ts.patchEntry(entry.id, {
          ...diff,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
          expectedVersion: entry.version,
          ...(attIds.length > 0 ? { attachmentFileIds: attIds } : {}),
        });
        if (onDirectSaved) onDirectSaved(res.entry);
        else onSubmitted(null);
      } else {
        const cr = await env.ts.createChangeRequest({
          targetKind: "time_entry",
          targetId: entry.id,
          op: "update",
          proposedDiff: diff,
          reason: trimmedReason,
          ...(attIds.length > 0 ? { attachmentFileIds: attIds } : {}),
        });
        onSubmitted(cr);
      }
    } catch (e) {
      if (isRedirecting(e)) return;
      const conflict = overlapOf(e);
      const field = failedField(e);
      if (conflict) {
        errors.set({
          end: [() => overlapText(conflict, tz, useLocale()), ConflictLink({ id: conflict.id, onOpen: openConflict })],
        });
      } else if (field === "startedAt" || field === "endedAt") {
        errors.set(field === "startedAt" ? { start: () => timeErrorText(e) } : { end: () => timeErrorText(e) });
      } else if (field === "reason") {
        errors.set({ reason: () => APP_COPY.reasonRequired });
      } else if (e instanceof ApiError && e.is("change_request_pending")) {
        onSubmitted(null);
      } else if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else {
        errors.set({ form: () => pageErrorText(e) ?? APP_COPY.generic });
      }
    } finally {
      busy.set(false);
    }
  };

  return Sheet({
    label: () => (direct ? APP_COPY.editRecord : APP_COPY.requestChange),
    onClose,
    children: h(
      "form",
      { class: "sheet-form", onSubmit: (e: Event) => void submit(e), novalidate: true },
      SheetHead({
        title: () => [(direct ? APP_COPY.editRecord : APP_COPY.requestChange) + " ", h("bdi", { dir: "ltr", class: "ltr-iso" }, dayLabel(startDay))],
        tag: entry.latestChangeRequest,
      }),
      h("p", { class: "hintline" }, () => {
        const activeLocale = useLocale();
        const hint = direct ? APP_COPY.directEditHint : APP_COPY.crSubmitHint;
        // Isolate the time range so "09:00–17:00" keeps its order inside RTL Urdu text.
        const r = h("bdi", { dir: "ltr", class: "ltr-iso" }, rangeLabel(entry.startedAt, entry.endedAt, tz));
        const b = fmtMinutes(before);
        if (activeLocale === "en-GB") return ["Currently ", r, " (" + b + "). " + hint];
        if (activeLocale === "hi") return ["वर्तमान: ", r, " (" + b + ")। " + hint];
        if (activeLocale === "ur") return ["فی الحال: ", r, " (" + b + ")۔ " + hint];
        if (activeLocale === "zh-HK") return ["現為 ", r, "，" + b + "。" + hint];
        return ["现在是 ", r, "，" + b + "。" + hint];
      }),
      DateTimeRangeFields({
        startLabel: () => APP_COPY.startLabel,
        endLabel: () => APP_COPY.endLabel,
        startDate,
        startTime: start,
        endDate,
        endTime: end,
        startError: () => errors().start,
        endError,
        onEdit: () => errors.set({}),
      }),
      h(
        "div",
        { class: "fld" },
        h("span", { class: "lab" }, () => APP_COPY.workType),
        WorkTypeSeg({
          value: isOvertime,
          onChange: (v) => {
            isOvertime.set(v);
            errors.set({});
          },
          disabled: busy,
        }),
      ),
      Fld({
        label: () => (direct ? APP_COPY.reasonOptionalLabel : APP_COPY.reasonFieldLabel),
        error: () => errors().reason,
        children: (id, d) =>
          h("textarea", {
            id,
            value: reason,
            maxlength: "500",
            onInput: (e: Event) => reason.set((e.target as HTMLTextAreaElement).value),
            onChange: (e: Event) => reason.set((e.target as HTMLTextAreaElement).value),
            "aria-describedby": d,
            "aria-invalid": () => (errors().reason ? "true" : null),
          }),
      }),
      attachments.render(),
      () => {
        const { afterMinutes } = calc();
        return Diff({
          beforeLabel: APP_COPY.beforeDuration,
          before: fmtMinutes(before),
          afterLabel: APP_COPY.afterDuration,
          after: afterMinutes !== null ? fmtMinutes(afterMinutes) : "—",
        });
      },
      Show({ when: () => errors().form, children: (msg) => Notice({ tone: "bad", children: msg }) }),
      Show({
        when: () => countdown.locked,
        children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
      }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () => APP_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || attachments.uploading() || countdown.locked || calc().rangeInvalid }, () => (direct ? APP_COPY.saveChanges : APP_COPY.submitRequest)),
      ),
    ),
  });
}

/** "8.40" -> 840; null when not a positive amount with at most two decimals. */
export function parseAmount(raw: string): number | null {
  const v = raw.trim().replace(/^£/, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return null;
  const minor = Math.round(Number(v) * 100);
  return minor > 0 && minor <= 100000000 ? minor : null;
}

export function ReimbursementChangeSheet({
  item,
  onClose,
  onSubmitted,
}: {
  item: Reimbursement;
  onClose(): void;
  onSubmitted(cr: ChangeRequest | null): void;
}) {
  const env = useEnv();
  const attachments = createAttachmentPicker(env);
  const amount = signal((item.amountMinor / 100).toFixed(2));
  const date = signal(item.expenseDate);
  const text = signal(item.description);
  const category = signal<ReimbursementCategory>(item.category);
  const reason = signal("");
  const errors = signal<{ amount?: LiveText; date?: LiveText; text?: LiveText; category?: LiveText; reason?: LiveText; form?: LiveText }>({});
  const busy = signal(false);
  const countdown = useCountdown(env.now);
  const allowChargingFuel = () => userAllowsChargingFuel(env.me.user);
  const hasAnyReceipt = () => (item.receipts?.length ?? 0) > 0 || Boolean(item.receiptFileId);
  const photoReceiptMissing = () => isVehicleEnergyCategory(category()) && !hasAnyReceipt();

  const submit = async (ev: Event) => {
    ev.preventDefault();
    const minor = parseAmount(amount.peek());
    const next: { amount?: LiveText; date?: LiveText; text?: LiveText; category?: LiveText; reason?: LiveText; form?: LiveText } = {};
    if (minor === null) next.amount = () => APP_COPY.amountInvalid;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.peek())) next.date = () => APP_COPY.dateRequired;
    if (!reason.peek().trim()) next.reason = () => APP_COPY.reasonRequired;
    const diff: { amountMinor?: number; expenseDate?: string; description?: string; category?: ReimbursementCategory } = {};
    if (category.peek() !== item.category) diff.category = category.peek();
    if (minor !== null && minor !== item.amountMinor) diff.amountMinor = minor;
    if (date.peek() !== item.expenseDate) diff.expenseDate = date.peek();
    const description = text.peek().trim();
    if (description !== item.description) diff.description = description;
    if (!description) next.text = () => APP_COPY.descriptionRequired;
    if (isVehicleEnergyCategory(category.peek()) && !hasAnyReceipt()) {
      next.category = () => APP_COPY.chargingFuelPhotoRequired;
    }
    if (!next.amount && !next.date && !next.category && Object.keys(diff).length === 0) next.form = () => APP_COPY.noChange;
    errors.set(next);
    if (Object.keys(next).length) return;
    busy.set(true);
    try {
      const attIds = attachments.readyIds();
      const cr = await env.ts.createChangeRequest({
        targetKind: "reimbursement",
        targetId: item.id,
        op: "update",
        proposedDiff: diff,
        reason: reason.peek().trim(),
        ...(attIds.length > 0 ? { attachmentFileIds: attIds } : {}),
      });
      onSubmitted(cr);
    } catch (e) {
      if (isRedirecting(e)) return;
      const field = failedField(e);
      if (field === "amountMinor") errors.set({ amount: () => APP_COPY.amountInvalid });
      else if (field === "expenseDate") errors.set({ date: () => APP_COPY.fieldInvalid });
      else if (field === "description") errors.set({ text: () => APP_COPY.fieldInvalid });
      else if (e instanceof ApiError && e.is("position_reimbursement_not_allowed")) errors.set({ category: () => APP_COPY.positionReimbursementNotAllowed });
      else if (field === "receiptFileId") errors.set({ category: () => APP_COPY.chargingFuelPhotoRequired });
      else if (field === "category") errors.set({ category: () => APP_COPY.categoryRequired });
      else if (field === "reason") errors.set({ reason: () => APP_COPY.reasonRequired });
      else if (e instanceof ApiError && e.is("change_request_pending")) onSubmitted(null);
      else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
      else errors.set({ form: () => pageErrorText(e) ?? APP_COPY.generic });
    } finally {
      busy.set(false);
    }
  };

  return Sheet({
    label: () => APP_COPY.requestChange,
    onClose,
    children: h(
      "form",
      { class: "sheet-form", onSubmit: (e: Event) => void submit(e), novalidate: true },
      SheetHead({
        title: () => {
          const l = useLocale();
          return (
            APP_COPY.requestChange +
            " " +
            (item.description || APP_COPY.reimbursementDefaultTitle) +
            (l === "ur" ? "، " : l === "en-GB" || l === "hi" ? ", " : "，") +
            money(item.amountMinor, item.currency)
          );
        },
        tag: null,
      }),
      h("p", { class: "hintline" }, () => APP_COPY.crSubmitHint),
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
        error: () => errors().category ?? (photoReceiptMissing() ? APP_COPY.chargingFuelPhotoRequired : undefined),
        children: (id, d) =>
          h(
            "select",
            {
              id,
              value: category,
              onChange: (e: Event) => category.set((e.target as HTMLSelectElement).value as ReimbursementCategory),
              "aria-describedby": d,
            },
            () => availableReimbursementCategories(allowChargingFuel(), item.category).map((c) => h("option", { value: c, selected: c === category() }, CATEGORY_LABEL[c])),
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
      Fld({
        label: () => APP_COPY.reasonFieldLabel,
        error: () => errors().reason,
        children: (id, d) =>
          h("textarea", {
            id,
            value: reason,
            maxlength: "500",
            onInput: (e: Event) => reason.set((e.target as HTMLTextAreaElement).value),
            onChange: (e: Event) => reason.set((e.target as HTMLTextAreaElement).value),
            "aria-describedby": d,
          }),
      }),
      attachments.render(),
      () => {
        const minor = parseAmount(amount());
        return Diff({
          beforeLabel: APP_COPY.amountBefore,
          before: money(item.amountMinor, item.currency),
          afterLabel: APP_COPY.amountAfter,
          after: minor !== null ? money(minor, item.currency) : "—",
        });
      },
      Show({ when: () => errors().form, children: (msg) => Notice({ tone: "bad", children: msg }) }),
      Show({
        when: () => countdown.locked,
        children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
      }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () => APP_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || attachments.uploading() || countdown.locked || photoReceiptMissing() }, () => APP_COPY.submitRequest),
      ),
    ),
  });
}
