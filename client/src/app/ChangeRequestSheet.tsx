import { useId, useState, type FormEvent } from "react";
import type { ChangeRequest, LatestChangeRequest, Reimbursement, TimeEntry, ReimbursementCategory } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, overlapText, CATEGORIES, CATEGORY_LABEL, useAppCopy } from "./copy";
import { useLocale } from "../locale";
import { serverNowMs, useEnv } from "./env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "./errors";
import { addDays, dayLabel, fmtMinutes, hm, localDate, rangeLabel, toIsoMinute, zonedToUtcMs } from "./time";
import { Diff, entryTag, FieldMessage, money, Notice, Sheet, Tag } from "./ui";

interface Field {
  label: string;
  error?: React.ReactNode;
  hint?: string;
  children: (id: string, describedBy: string) => React.ReactNode;
}

export function Fld({ label, error, hint, children }: Field) {
  const id = useId();
  const noteId = id + "-note";
  return (
    <div className={error ? "fld err" : "fld"}>
      <label htmlFor={id}>{label}</label>
      {children(id, noteId)}
      {error ? (
        <FieldMessage id={noteId}>{error}</FieldMessage>
      ) : (
        <div className="hint" id={noteId}>
          {hint}
        </div>
      )}
    </div>
  );
}

function SheetHead({ title, tag }: { title: string; tag: LatestChangeRequest | null }) {
  const t = entryTag(tag);
  return (
    <div className="sec-head sheet-head">
      <h2>{title}</h2>
      <Tag tone={t.tone}>{t.text}</Tag>
    </div>
  );
}

function ConflictLink({ id, onOpen }: { id: string; onOpen(id: string): void }) {
  return (
    <a
      href={"#/records/" + encodeURIComponent(id)}
      onClick={(e) => {
        e.preventDefault();
        onOpen(id);
      }}
    >
      {APP_COPY.viewConflict}
    </a>
  );
}

/**
 * 13a / 13e: change request for one closed time entry. New start, new end, required reason, duration before and after.
 * An end time at or before the start time means the next day (the wireframe's 「次日」). Errors stay in the sheet:
 * entry_overlap and the G2 「不能晚于现在。」 sit under the field they concern.
 */
export function EntryChangeSheet({
  entry,
  onClose,
  onSubmitted,
}: {
  entry: TimeEntry;
  onClose(): void;
  onSubmitted(cr: ChangeRequest | null): void;
}) {
  const activeLocale = useLocale();
  useAppCopy();
  const env = useEnv();
  const tz = env.tz;
  const startDate = localDate(entry.startedAt, tz);
  const [start, setStart] = useState(hm(entry.startedAt, tz));
  const [end, setEnd] = useState(entry.endedAt ? hm(entry.endedAt, tz) : "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ start?: React.ReactNode; end?: React.ReactNode; reason?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(env.now);

  const startMs = /^\d\d:\d\d$/.test(start) ? zonedToUtcMs(startDate, start, tz) : NaN;
  const endSameDay = /^\d\d:\d\d$/.test(end) ? zonedToUtcMs(startDate, end, tz) : NaN;
  const endMs = endSameDay > startMs ? endSameDay : /^\d\d:\d\d$/.test(end) ? zonedToUtcMs(addDays(startDate, 1), end, tz) : NaN;
  const nextDay = Number.isFinite(endMs) && localDate(endMs, tz) !== startDate;
  const afterMinutes = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.round((endMs - startMs) / 60000) : null;
  const before = entry.durationMinutes ?? 0;

  const openConflict = (id: string) => {
    onClose();
    env.navigate("#/records/" + encodeURIComponent(id));
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const next: typeof errors = {};
    const nowMinute = Math.floor(serverNowMs(env) / 60000) * 60000;
    if (!reason.trim()) next.reason = APP_COPY.reasonRequired;
    if (!Number.isFinite(startMs)) next.start = APP_COPY.fieldInvalid;
    else if (startMs > nowMinute) next.start = APP_COPY.notInFuture;
    if (!Number.isFinite(endMs)) next.end = APP_COPY.fieldInvalid;
    else if (endMs <= startMs) next.end = APP_COPY.endBeforeStart;
    else if (endMs > nowMinute) next.end = APP_COPY.notInFuture;
    const diff: { startedAt?: string; endedAt?: string } = {};
    if (Number.isFinite(startMs) && toIsoMinute(startMs) !== entry.startedAt) diff.startedAt = toIsoMinute(startMs);
    if (Number.isFinite(endMs) && toIsoMinute(endMs) !== entry.endedAt) diff.endedAt = toIsoMinute(endMs);
    if (!next.start && !next.end && Object.keys(diff).length === 0) next.form = APP_COPY.noChange;
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const cr = await env.ts.createChangeRequest({ targetKind: "time_entry", targetId: entry.id, op: "update", proposedDiff: diff, reason: reason.trim() });
      onSubmitted(cr);
    } catch (e) {
      if (isRedirecting(e)) return;
      const conflict = overlapOf(e);
      const field = failedField(e);
      if (conflict) {
        setErrors({
          end: (
            <>
              {overlapText(conflict, tz)}
              <ConflictLink id={conflict.id} onOpen={openConflict} />
            </>
          ),
        });
      } else if (field === "startedAt" || field === "endedAt") {
        const text = timeErrorText(e);
        setErrors(field === "startedAt" ? { start: text } : { end: text });
      } else if (field === "reason") {
        setErrors({ reason: APP_COPY.reasonRequired });
      } else if (e instanceof ApiError && e.is("change_request_pending")) {
        onSubmitted(null);
      } else if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else {
        setErrors({ form: pageErrorText(e) ?? APP_COPY.generic });
      }
    } finally {
      setBusy(false);
    }
  };

  const title = APP_COPY.requestChange + " " + dayLabel(startDate);
  return (
    <Sheet label={APP_COPY.requestChange} onClose={onClose}>
      <form className="sheet-form" onSubmit={(e) => void submit(e)} noValidate>
        <SheetHead title={title} tag={entry.latestChangeRequest} />
        <p className="hintline">
          {activeLocale === "en-GB" ? "Currently " + rangeLabel(entry.startedAt, entry.endedAt, tz) + " (" + fmtMinutes(before) + "). " + APP_COPY.crSubmitHint : activeLocale === "hi" ? "वर्तमान: " + rangeLabel(entry.startedAt, entry.endedAt, tz) + " (" + fmtMinutes(before) + ")। " + APP_COPY.crSubmitHint : activeLocale === "zh-HK" ? "現為 " + rangeLabel(entry.startedAt, entry.endedAt, tz) + "，" + fmtMinutes(before) + "。" + APP_COPY.crSubmitHint : "现在是 " + rangeLabel(entry.startedAt, entry.endedAt, tz) + "，" + fmtMinutes(before) + "。" + APP_COPY.crSubmitHint}
        </p>
        <div className="pair">
          <Fld label={APP_COPY.startLabel} error={errors.start}>
            {(id, d) => <input id={id} type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-describedby={d} aria-invalid={errors.start ? true : undefined} />}
          </Fld>
          <Fld label={APP_COPY.endLabel} error={errors.end} hint={nextDay ? APP_COPY.nextDayHint : undefined}>
            {(id, d) => <input id={id} type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-describedby={d} aria-invalid={errors.end ? true : undefined} />}
          </Fld>
        </div>
        <Fld label={APP_COPY.reasonFieldLabel} error={errors.reason}>
          {(id, d) => <textarea id={id} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-describedby={d} />}
        </Fld>
        <Diff beforeLabel={APP_COPY.beforeDuration} before={fmtMinutes(before)} afterLabel={APP_COPY.afterDuration} after={afterMinutes !== null && afterMinutes > 0 ? fmtMinutes(afterMinutes) : "—"} />
        {errors.form && <Notice tone="bad">{errors.form}</Notice>}
        {countdown.locked && (
          <Notice tone="bad">
            {countdown.text}
            <span className="cd">{countdown.remainingLabel}</span>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {APP_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy || countdown.locked}>
            {APP_COPY.submitRequest}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** "8.40" -> 840; null when not a positive amount with at most two decimals. */
export function parseAmount(raw: string): number | null {
  const v = raw.trim().replace(/^£/, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return null;
  const minor = Math.round(Number(v) * 100);
  return minor > 0 && minor <= 100000000 ? minor : null;
}

/** 17a: change request for a reimbursement (amount, date, description) with a required reason. */
export function ReimbursementChangeSheet({
  item,
  onClose,
  onSubmitted,
}: {
  item: Reimbursement;
  onClose(): void;
  onSubmitted(cr: ChangeRequest | null): void;
}) {
  const activeLocale = useLocale(); useAppCopy();
  const env = useEnv();
  const [amount, setAmount] = useState((item.amountMinor / 100).toFixed(2));
  const [date, setDate] = useState(item.expenseDate);
  const [text, setText] = useState(item.description);
  const [category, setCategory] = useState<ReimbursementCategory>(item.category);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; date?: string; text?: string; category?: string; reason?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(env.now);
  const minor = parseAmount(amount);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const next: typeof errors = {};
    if (minor === null) next.amount = APP_COPY.amountInvalid;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = APP_COPY.dateRequired;
    if (!reason.trim()) next.reason = APP_COPY.reasonRequired;
    const diff: { amountMinor?: number; expenseDate?: string; description?: string; category?: ReimbursementCategory } = {};
    if (category !== item.category) diff.category = category;
    if (minor !== null && minor !== item.amountMinor) diff.amountMinor = minor;
    if (date !== item.expenseDate) diff.expenseDate = date;
    const description = text.trim();
    if (description !== item.description) diff.description = description;
    if (!description) next.text = APP_COPY.descriptionRequired;
    if (!next.amount && !next.date && Object.keys(diff).length === 0) next.form = APP_COPY.noChange;
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const cr = await env.ts.createChangeRequest({ targetKind: "reimbursement", targetId: item.id, op: "update", proposedDiff: diff, reason: reason.trim() });
      onSubmitted(cr);
    } catch (e) {
      if (isRedirecting(e)) return;
      const field = failedField(e);
      if (field === "amountMinor") setErrors({ amount: APP_COPY.amountInvalid });
      else if (field === "expenseDate") setErrors({ date: APP_COPY.fieldInvalid });
      else if (field === "description") setErrors({ text: APP_COPY.fieldInvalid });
      else if (field === "category") setErrors({ category: APP_COPY.categoryRequired });
      else if (field === "reason") setErrors({ reason: APP_COPY.reasonRequired });
      else if (e instanceof ApiError && e.is("change_request_pending")) onSubmitted(null);
      else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
      else setErrors({ form: pageErrorText(e) ?? APP_COPY.generic });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label={APP_COPY.requestChange} onClose={onClose}>
      <form className="sheet-form" onSubmit={(e) => void submit(e)} noValidate>
        <SheetHead title={APP_COPY.requestChange + " " + (item.description || APP_COPY.reimbursementDefaultTitle) + (activeLocale === "en-GB" || activeLocale === "hi" ? ", " : "，") + money(item.amountMinor, item.currency)} tag={null} />
        <p className="hintline">{APP_COPY.crSubmitHint}</p>
        <div className="pair">
          <Fld label={APP_COPY.dateLabel} error={errors.date}>
            {(id, d) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-describedby={d} />}
          </Fld>
          <Fld label={APP_COPY.amountLabel} error={errors.amount}>
            {(id, d) => (
              <div className="pre">
                <span>£</span>
                <input id={id} type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={d} />
              </div>
            )}
          </Fld>
        </div>
        <Fld label={APP_COPY.category} error={errors.category}>
          {(id, d) => (
            <select id={id} value={category} onChange={(e) => setCategory(e.target.value as ReimbursementCategory)} aria-describedby={d}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          )}
        </Fld>
        <Fld label={APP_COPY.descriptionLabel} error={errors.text}>
          {(id, d) => <textarea id={id} value={text} maxLength={280} onChange={(e) => setText(e.target.value)} aria-describedby={d} />}
        </Fld>
        <Fld label={APP_COPY.reasonFieldLabel} error={errors.reason}>
          {(id, d) => <textarea id={id} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-describedby={d} />}
        </Fld>
        <Diff beforeLabel={APP_COPY.amountBefore} before={money(item.amountMinor, item.currency)} afterLabel={APP_COPY.amountAfter} after={minor !== null ? money(minor, item.currency) : "—"} />
        {errors.form && <Notice tone="bad">{errors.form}</Notice>}
        {countdown.locked && (
          <Notice tone="bad">
            {countdown.text}
            <span className="cd">{countdown.remainingLabel}</span>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {APP_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy || countdown.locked}>
            {APP_COPY.submitRequest}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
