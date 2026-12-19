import { type ReactNode, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { ChangeRequest, Reimbursement, ReimbursementCategory } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, CATEGORIES, CATEGORY_LABEL, receiptLine, sizeLabel, submittedStamp, useAppCopy, withdrawnLine } from "./copy";
import { getActiveLocale, useLocale } from "../locale";
function fieldBefore(label: string) {
  const l = getActiveLocale();
  if (l === "en-GB") return label + " (before)";
  if (l === "hi") return label + " (पहले)";
  return label + " 改前";
}
function fieldAfter(label: string) {
  const l = getActiveLocale();
  if (l === "zh-HK") return label + " 改後";
  if (l === "en-GB") return label + " (after)";
  if (l === "hi") return label + " (बाद में)";
  return label + " 改后";
}
import { Fld, parseAmount, ReimbursementChangeSheet } from "./ChangeRequestSheet";
import { serverToday, useEnv } from "./env";
import { failedField, isRedirecting, pageErrorText } from "./errors";
import { mdLabel, stampLabel } from "./time";
import { Back, Diff, FileIcon, LoadError, Loading, money, Notice, PlusIcon, Tag, UndoIcon, type Tone } from "./ui";

export const MAX_RECEIPT_BYTES = 5242880;
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** The reimbursement's own status (the admin's decision), separate from any change request. */
export function reimbursementStatus(status: string): { text: string; tone: Tone } {
  if (status === "approved") return { text: APP_COPY.reimbursementApproved, tone: "ok" };
  if (status === "rejected") return { text: APP_COPY.rejectedTag, tone: "bad" };
  return { text: APP_COPY.submitted, tone: "" };
}

/** Contract v1.4 (G1): void reimbursements are hidden from the employee, like void entries. */
const visible = (r: Reimbursement) => r.status !== "void";

function titleOf(r: Reimbursement): { title: string; sub: ReactNode } {
  return { title: r.description || APP_COPY.reimbursementDefaultTitle, sub: (
      <>
        {CATEGORY_LABEL[r.category]}<span className="gap-sep">{mdLabel(r.expenseDate)}</span>
      </>
    ),
  };
}

/** 16b: left tag = the reimbursement's own status, right tag only while a change request is pending. */
export function ReimbursementsPage() {
  useAppCopy();
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const [items, setItems] = useState<Reimbursement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await env.ts.listReimbursements({ limit: 200, ...(isAdmin ? { userId: env.me.user.id } : {}) });
      setItems(page.items.filter(visible));
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, isAdmin]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="shell mid">
      {isAdmin && <Back href="#/">{APP_COPY.backToClock}</Back>}
      <div className="head row">
        <div className="head">
          <h1>{APP_COPY.myReimbursements}</h1>
          <p className="lede">{APP_COPY.reimbursementsLede}</p>
        </div>
        <a className="btn" href="#/reimbursements/new">
          <PlusIcon />
          {APP_COPY.newReimbursement}
        </a>
      </div>
      {!items ? (
        error ? (
          <LoadError text={error} onRetry={() => void load()} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <div className="card">
            {items.length === 0 ? (
              <p className="hintline">{APP_COPY.noReimbursements}</p>
            ) : (
              <ul className="list">
                {items.map((r) => {
                  const t = titleOf(r);
                  const s = reimbursementStatus(r.status);
                  return (
                    <li key={r.id} className="click" data-reimbursement={r.id}>
                      <a className="row-link" href={"#/reimbursements/" + encodeURIComponent(r.id)}>
                        <div className="main">
                          <span className="t">{t.title}</span>
                          <span className="s">{t.sub}</span>
                        </div>
                        <div className="end">
                          <span className="hours">{money(r.amountMinor, r.currency)}</span>
                          <span className="row-act">
                            <Tag tone={s.tone}>{s.text}</Tag>
                            {!isAdmin && r.latestChangeRequest?.status === "pending" && <Tag tone="warn">{APP_COPY.inReview}</Tag>}
                          </span>
                        </div>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {!isAdmin && <p className="hintline">{APP_COPY.statusLegend}</p>}
        </>
      )}
    </main>
  );
}

/** Same size rules as the receipt line (SPEC §12.2). */
const kb = sizeLabel;

/**
 * 15a: date, amount, description, receipt (<= 5 MiB, jpeg/png/webp/pdf). The receipt is uploaded when picked
 * (POST /api/files, field "file"); 413 / 415 and the client-side checks show under the receipt field and nothing else
 * in the form is lost. After submitting the employee cannot edit it.
 * The category select arrives with contract v1.5 (reimbursement.category); until then there is no category and nothing
 * is written into the description (UI decision, 2026-12-13).
 */
export function ReimbursementNew() {
  useAppCopy();
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const fileRef = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(() => serverToday(env));
  const [amount, setAmount] = useState("");
  const [text, setText] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; name: string; size: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [category, setCategory] = useState<ReimbursementCategory | "">("");
  const [errors, setErrors] = useState<{ date?: string; amount?: string; category?: string; text?: string; receipt?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(env.now);

  const pick = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setErrors((e) => ({ ...e, receipt: undefined }));
    if (file.size > MAX_RECEIPT_BYTES) return setErrors((e) => ({ ...e, receipt: APP_COPY.fileTooLarge }));
    if (file.type && !RECEIPT_TYPES.includes(file.type)) return setErrors((e) => ({ ...e, receipt: APP_COPY.unsupportedFileType }));
    setUploading(true);
    try {
      const up = await env.ts.uploadFile(file, file.name);
      setReceipt({ id: up.id, name: file.name, size: up.sizeBytes });
    } catch (e) {
      if (isRedirecting(e)) return;
      const text = e instanceof ApiError && e.is("file_too_large") ? APP_COPY.fileTooLarge : e instanceof ApiError && e.is("unsupported_file_type") ? APP_COPY.unsupportedFileType : pageErrorText(e);
      setErrors((x) => ({ ...x, receipt: text ?? APP_COPY.generic }));
    } finally {
      setUploading(false);
    }
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const minor = parseAmount(amount);
    const next: typeof errors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = APP_COPY.dateRequired;
    if (minor === null) next.amount = APP_COPY.amountInvalid;
    if (!category) next.category = APP_COPY.categoryRequired;
    if (!text.trim()) next.text = APP_COPY.descriptionRequired;
    setErrors(next);
    if (Object.keys(next).length || minor === null || !category) return;
    setBusy(true);
    try {
      const r = await env.ts.createReimbursement({
        amountMinor: minor,
        currency: "GBP",
        expenseDate: date,
        category,
        description: text.trim(),
        ...(receipt ? { receiptFileId: receipt.id } : {}),
      });
      env.navigate("#/reimbursements/" + encodeURIComponent(r.id));
    } catch (e) {
      if (isRedirecting(e)) return;
      const field = failedField(e);
      if (field === "amountMinor") setErrors({ amount: APP_COPY.amountInvalid });
      else if (field === "expenseDate") setErrors({ date: APP_COPY.fieldInvalid });
      else if (field === "description") setErrors({ text: APP_COPY.fieldInvalid });
      else if (field === "category") setErrors({ category: APP_COPY.categoryRequired });
      else if (field === "receiptFileId") setErrors({ receipt: APP_COPY.fieldInvalid });
      else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
      else setErrors({ form: pageErrorText(e) ?? APP_COPY.generic });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="shell mid">
      <Back href="#/reimbursements">{APP_COPY.myReimbursements}</Back>
      <div className="head">
        <h1>{APP_COPY.newReimbursement}</h1>
        <p className="lede">{isAdmin ? APP_COPY.adminReimbursementLocked : APP_COPY.newReimbursementLede}</p>
      </div>
      <form className="card sheet-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="pair">
          <Fld label={APP_COPY.dateLabel} error={errors.date}>
            {(id, d) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-describedby={d} />}
          </Fld>
          <Fld label={APP_COPY.amountLabel} error={errors.amount}>
            {(id, d) => (
              <div className="pre">
                <span>£</span>
                <input id={id} type="text" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={d} />
              </div>
            )}
          </Fld>
        </div>
        <Fld label={APP_COPY.category} error={errors.category}>
          {(id, d) => (
            <select id={id} value={category} onChange={(e) => setCategory(e.target.value as ReimbursementCategory)} aria-describedby={d} aria-invalid={errors.category ? true : undefined}>
              <option value="" disabled>
                {APP_COPY.categoryPick}
              </option>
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
        <div className={errors.receipt ? "fld err" : "fld"}>
          <span className="lab" id="receipt-label">
            {APP_COPY.receiptLabel}
          </span>
          {receipt && (
            <div className="receipt">
              <div className="ph">
                <FileIcon />
              </div>
              <div className="nm">
                <b>{receipt.name}</b>
                <span className="muted small">{kb(receipt.size)}</span>
              </div>
              <button type="button" className="btn ghost sm push" onClick={() => setReceipt(null)}>
                {APP_COPY.remove}
              </button>
            </div>
          )}
          {!receipt && (
            <label className="drop">
              <FileIcon />
              {uploading ? APP_COPY.uploading : APP_COPY.addReceipt}
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                aria-labelledby="receipt-label"
                aria-describedby="receipt-note"
                disabled={uploading}
                onChange={(e) => void pick(e.target.files?.[0])}
              />
            </label>
          )}
          {errors.receipt ? (
            <div className="msg" id="receipt-note" role="alert">
              {errors.receipt}
            </div>
          ) : (
            <div className="hint" id="receipt-note">
              {APP_COPY.receiptHint}
            </div>
          )}
        </div>
        {errors.form && <Notice tone="bad">{errors.form}</Notice>}
        {countdown.locked && (
          <Notice tone="bad">
            {countdown.text}
            <span className="cd">{countdown.remainingLabel}</span>
          </Notice>
        )}
        <div className="actions end">
          <a className="btn ghost" href="#/reimbursements">
            {APP_COPY.cancel}
          </a>
          <button type="submit" className="btn" disabled={busy || uploading || countdown.locked}>
            {APP_COPY.newReimbursement}
          </button>
        </div>
      </form>
    </main>
  );
}

function crMoneyDiff(cr: ChangeRequest, r: Reimbursement) {
  const d = cr.proposedDiff as { amountMinor?: number; expenseDate?: string; description?: string; category?: ReimbursementCategory };
  const rows: { k: string; ka: string; before: string; after: string }[] = [];
  /* Only when the category actually changes: 「餐饮 → 交通」. */
  if (d.category && d.category !== r.category) rows.push({ k: fieldBefore(APP_COPY.category), ka: fieldAfter(APP_COPY.category), before: CATEGORY_LABEL[r.category], after: CATEGORY_LABEL[d.category] });
  if (typeof d.amountMinor === "number") rows.push({ k: APP_COPY.amountBefore, ka: APP_COPY.amountAfter, before: money(r.amountMinor, r.currency), after: money(d.amountMinor, r.currency) });
  if (d.expenseDate) rows.push({ k: fieldBefore(APP_COPY.dateLabel), ka: fieldAfter(APP_COPY.dateLabel), before: mdLabel(r.expenseDate), after: mdLabel(d.expenseDate) });
  if (typeof d.description === "string") rows.push({ k: fieldBefore(APP_COPY.descriptionLabel), ka: fieldAfter(APP_COPY.descriptionLabel), before: r.description || "—", after: d.description || "—" });
  return rows;
}

/**
 * 17a: same pattern as 13b. pending: grey 「已在审批中」 + 撤回申请; rejected: 「再发一个申请」 and a grey line
 * 「上次修改申请被驳回」 with latestChangeRequest.updatedAt; otherwise 「申请修改」.
 */
export function ReimbursementDetail({ id }: { id: string }) {
  useAppCopy();
  const activeLocale = useLocale();
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const [item, setItem] = useState<Reimbursement | null>(null);
  const [cr, setCr] = useState<ChangeRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await env.ts.getReimbursement(id);
      setItem(r);
      setCr(!isAdmin && r.latestChangeRequest?.status === "pending" ? await env.ts.getChangeRequest(r.latestChangeRequest.id).catch(() => null) : null);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, id, isAdmin]);
  useEffect(() => {
    setItem(null);
    void load();
  }, [load]);

  const withdraw = async () => {
    if (!cr) return;
    setBusy(true);
    setNotice(null);
    try {
      await env.ts.withdrawChangeRequest(cr.id);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      setNotice(pageErrorText(e));
      if (e instanceof ApiError && e.is("change_request_not_pending")) await load();
    } finally {
      setBusy(false);
    }
  };

  const back = <Back href="#/reimbursements">{APP_COPY.myReimbursements}</Back>;
  if (!item || !visible(item))
    return (
      <main className="shell mid">
        {back}
        {item ? <Notice tone="bad">{APP_COPY.notFound}</Notice> : error ? <LoadError text={error} onRetry={() => void load()} /> : <Loading />}
      </main>
    );

  const tz = env.tz;
  const t = titleOf(item);
  const s = reimbursementStatus(item.status);
  const lcr = item.latestChangeRequest;
  const pending = lcr?.status === "pending";
  return (
    <main className="shell mid">
      {back}
      <div className="head row">
        <div className="head">
          <h1>
            {t.title}{activeLocale === "en-GB" || activeLocale === "hi" ? ", " : "，"}{money(item.amountMinor, item.currency)}
          </h1>
          <p className="lede">{t.sub}</p>
        </div>
        <span className="row-act">
          <Tag tone={s.tone}>{s.text}</Tag>
          {!isAdmin && pending && <Tag tone="warn">{APP_COPY.inReview}</Tag>}
        </span>
      </div>
      <div className="card">
        <ul className="list">
          <li>
            <span className="t">{APP_COPY.category}</span>
            <span className="s">{CATEGORY_LABEL[item.category]}</span>
          </li>
          <li>
            <span className="t">{APP_COPY.receiptLabel}</span>
            {item.receiptFileId ? (
              <a className="s" href={"/api/files/" + encodeURIComponent(item.receiptFileId)} download>
                {item.receipt ? receiptLine(item.receipt) : APP_COPY.receiptAttached}
              </a>
            ) : (
              <span className="s">{APP_COPY.noReceipt}</span>
            )}
          </li>
          {item.decisionNote && (
            <li>
              <span className="t">{APP_COPY.noteSectionTitle}</span>
              <span className="s">{item.decisionNote}</span>
            </li>
          )}
        </ul>
        <p className="hintline">{isAdmin ? APP_COPY.adminReimbursementLocked : APP_COPY.reimbursementLocked}</p>
      </div>
      {isAdmin ? (
        item.status === "submitted" ? (
          <Notice tone="info">
            <span>{APP_COPY.adminSelfReimbursementNotice}</span>
          </Notice>
        ) : null
      ) : pending ? (
        <div className="card req" data-state="pending">
          <div className="sec-head">
            <h2>{APP_COPY.myChangeRequest}</h2>
            {cr && <span className="muted small">{submittedStamp(stampLabel(cr.createdAt, tz), activeLocale)}</span>}
          </div>
          {cr && (
            <div className="diffs">
              {crMoneyDiff(cr, item).map((r) => (
                <Diff key={r.k} beforeLabel={r.k} before={r.before} afterLabel={r.ka} after={r.after} />
              ))}
            </div>
          )}
          {cr && <div className="quote">{cr.reason}</div>}
          <p className="hintline">{APP_COPY.crWaitReimbursement}</p>
          {notice && <Notice tone="bad">{notice}</Notice>}
          <div className="actions">
            <button type="button" className="btn danger" disabled={busy} onClick={() => void withdraw()}>
              <UndoIcon />
              {APP_COPY.withdraw}
            </button>
            <button type="button" className="btn ghost" aria-disabled="true" disabled>
              {APP_COPY.inReview}
            </button>
          </div>
        </div>
      ) : (
        <div className="card req" data-state={lcr?.status ?? "none"}>
          <div className="sec-head">
            <h2>{APP_COPY.requestChange}</h2>
          </div>
          {lcr?.status === "rejected" && (
            <p className="hintline">
              {APP_COPY.lastRejected} {stampLabel(lcr.updatedAt, tz)}
            </p>
          )}
          {lcr?.status === "withdrawn" && <p className="hintline">{withdrawnLine(lcr.updatedAt, tz, "reimbursement")}</p>}
          {notice && <Notice tone="bad">{notice}</Notice>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => setSheet(true)}>
              {lcr?.status === "rejected" ? APP_COPY.requestAgain : APP_COPY.requestChange}
            </button>
          </div>
        </div>
      )}
      {!isAdmin && sheet && (
        <ReimbursementChangeSheet
          item={item}
          onClose={() => setSheet(false)}
          onSubmitted={() => {
            setSheet(false);
            void load();
          }}
        />
      )}
    </main>
  );
}
