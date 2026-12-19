import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { ChangeRequest, Reimbursement, TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useCountdown } from "../../auth/countdown";
import { Fld } from "../ChangeRequestSheet";
import { APP_COPY, CATEGORY_LABEL, receiptLine, submittedStamp } from "../copy";
import { useEnv } from "../env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "../errors";
import { dayLabel, fmtMinutes, hm, localDate, mdLabel, rangeLabel, stampLabel } from "../time";
import { Diff, LoadError, Loading, money, Notice, Tag } from "../ui";
import { ADMIN_COPY, diffAfterLabel, diffBeforeLabel, notApprovedOverlap, notApprovedReason, rejectHintFor, reviewEntryTitle, reviewExpenseTitle, reviewFallbackTitle, useAdminCopy } from "./copy";
import { pendingCount } from "./pending";

type Target = { kind: "time_entry"; entry: TimeEntry } | { kind: "reimbursement"; reimbursement: Reimbursement } | null;
interface Item {
  cr: ChangeRequest;
  target: Target;
}

export const memberEntryHref = (userId: string, entryId: string) =>
  "#/members/" + encodeURIComponent(userId) + "/entries/" + encodeURIComponent(entryId);

/** Display name from GET /api/users (contract: names are not on change requests or audit rows). */
export function nameOf(users: Map<string, UserSummary>, id: string | null): string {
  if (!id) return "—";
  return users.get(id)?.displayName ?? "—";
}

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

/** Before / after rows of a change request against the target as it is now. */
function diffRows(cr: ChangeRequest, target: Target, tz: string): { k: string; before: string; after: string }[] {
  const d = cr.proposedDiff;
  const rows: { k: string; before: string; after: string }[] = [];
  if (target?.kind === "time_entry") {
    const e = target.entry;
    if (cr.op === "void") return [{ k: ADMIN_COPY.entryKind, before: rangeLabel(e.startedAt, e.endedAt, tz), after: ADMIN_COPY.voidAfter }];
    const start = typeof d.startedAt === "string" ? d.startedAt : e.startedAt;
    const end = typeof d.endedAt === "string" ? d.endedAt : e.endedAt;
    if (typeof d.startedAt === "string") rows.push({ k: ADMIN_COPY.start, before: hm(e.startedAt, tz), after: hm(d.startedAt, tz) });
    if (typeof d.endedAt === "string") rows.push({ k: ADMIN_COPY.end, before: e.endedAt ? hm(e.endedAt, tz) : "—", after: hm(d.endedAt, tz) });
    if ("note" in d) rows.push({ k: ADMIN_COPY.note, before: e.note || "—", after: typeof d.note === "string" && d.note ? d.note : "—" });
    if (("startedAt" in d || "endedAt" in d) && end)
      rows.push({ k: ADMIN_COPY.duration, before: fmtMinutes(e.durationMinutes ?? 0), after: fmtMinutes(minutesBetween(start, end)) });
    return rows;
  }
  if (target?.kind === "reimbursement") {
    const r = target.reimbursement;
    if (cr.op === "void") return [{ k: ADMIN_COPY.reimbursementKind, before: money(r.amountMinor, r.currency), after: ADMIN_COPY.voidAfter }];
    if (typeof d.category === "string" && d.category !== r.category && d.category in CATEGORY_LABEL)
      rows.push({ k: ADMIN_COPY.categoryLabel, before: CATEGORY_LABEL[r.category], after: CATEGORY_LABEL[d.category as keyof typeof CATEGORY_LABEL] });
    if (typeof d.amountMinor === "number") rows.push({ k: ADMIN_COPY.amountLabel, before: money(r.amountMinor, r.currency), after: money(d.amountMinor, typeof d.currency === "string" ? d.currency : r.currency) });
    if (typeof d.expenseDate === "string") rows.push({ k: ADMIN_COPY.dateLabel, before: mdLabel(r.expenseDate), after: mdLabel(d.expenseDate) });
    if (typeof d.description === "string") rows.push({ k: ADMIN_COPY.descriptionLabel, before: r.description, after: d.description });
    if ("receiptFileId" in d) rows.push({ k: ADMIN_COPY.receiptLabel, before: r.receipt ? receiptLine(r.receipt) : r.receiptFileId ? APP_COPY.receiptAttached : APP_COPY.noReceipt, after: d.receiptFileId ? APP_COPY.receiptAttached : APP_COPY.noReceipt });
  }
  return rows;
}

function titleOf(item: Item, who: string, tz: string): string {
  const t = item.target;
  if (t?.kind === "time_entry") return reviewEntryTitle(who, dayLabel(localDate(t.entry.startedAt, tz)));
  if (t?.kind === "reimbursement") return reviewExpenseTitle(who, mdLabel(t.reimbursement.expenseDate));
  return reviewFallbackTitle(who, item.cr.targetKind === "time_entry");
}

type CardNotice =
  | { kind: "targetChanged" }
  | { kind: "overlap"; conflicting: { id: string; startedAt: string; endedAt: string | null } }
  | { kind: "voided" }
  | { kind: "notPending" }
  | { kind: "text"; text: string };

/** One pending request: 23a (approve / reject), 23b (reject note), 23c (target_changed), 23d (entry_overlap). */
function RequestCard({ item, users, onDone, onRefresh }: { item: Item; users: Map<string, UserSummary>; onDone(id: string): void; onRefresh(): void }) {
  const env = useEnv();
  const { cr, target } = item;
  const self = cr.requesterId === env.me.user.id;
  const who = nameOf(users, cr.requesterId) + (self ? ADMIN_COPY.you : "");
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const [notice, setNotice] = useState<CardNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [selfRefused, setSelfRefused] = useState(false);
  const countdown = useCountdown(env.now);

  const fail = (e: unknown) => {
    if (isRedirecting(e)) return;
    const conflicting = overlapOf(e);
    const field = failedField(e);
    if (conflicting) setNotice({ kind: "overlap", conflicting });
    else if (e instanceof ApiError && e.is("target_changed")) setNotice({ kind: "targetChanged" });
    else if (field === "status") setNotice({ kind: "voided" });
    else if (e instanceof ApiError && e.is("change_request_not_pending")) setNotice({ kind: "notPending" });
    else if (e instanceof ApiError && e.is("self_approval_forbidden")) setSelfRefused(true);
    else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
    else if (field === "startedAt" || field === "endedAt")
      setNotice({ kind: "text", text: notApprovedReason(timeErrorText(e)) });
    else setNotice({ kind: "text", text: pageErrorText(e) ?? APP_COPY.generic });
  };

  const approve = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await env.admin.approve(cr.id);
      onDone(cr.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const reject = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!note.trim()) return setNoteError(ADMIN_COPY.rejectNoteRequired);
    setNoteError(undefined);
    setBusy(true);
    setNotice(null);
    try {
      await env.admin.reject(cr.id, { note: note.trim() });
      onDone(cr.id);
    } catch (e) {
      if (failedField(e) === "note") setNoteError(ADMIN_COPY.rejectNoteRequired);
      else fail(e);
    } finally {
      setBusy(false);
    }
  };

  const stale = notice?.kind === "targetChanged" || notice?.kind === "voided" || notice?.kind === "notPending";
  
  const targetUser = target?.kind === "time_entry" ? target.entry.userId : target?.kind === "reimbursement" ? target.reimbursement.userId : cr.requesterId;
  const rows = diffRows(cr, target, env.tz);

  return (
    <div className="card req" data-testid={"cr-" + cr.id}>
      <div className="meta">
        <div className="who2">
          <h2>{titleOf(item, who, env.tz)}</h2>
          <span className="muted small">{submittedStamp(stampLabel(cr.createdAt, env.tz))}</span>
          {target?.kind === "reimbursement" && (
            <span className="muted small">
              {CATEGORY_LABEL[target.reimbursement.category]}<span className="gap-sep">{target.reimbursement.receipt ? receiptLine(target.reimbursement.receipt) : APP_COPY.noReceipt}</span>
            </span>
          )}
        </div>
        <Tag tone="warn">{ADMIN_COPY.pendingTag}</Tag>
      </div>
      {rows.length > 0 && (
        <div className="diffs">
          {rows.map((r) => (
            <Diff key={r.k} beforeLabel={diffBeforeLabel(r.k)} before={r.before} afterLabel={diffAfterLabel(r.k)} after={r.after} />
          ))}
        </div>
      )}
      <div className="quote">{cr.reason}</div>
      {notice?.kind === "targetChanged" && (
        <Notice>
          <b>{ADMIN_COPY.targetChangedTitle}</b>
          <span>{ADMIN_COPY.targetChangedBody}</span>
        </Notice>
      )}
      {notice?.kind === "overlap" && (
        <Notice tone="bad">
          <b>{notApprovedOverlap(notice.conflicting, env.tz)}</b>
          <span>
            {ADMIN_COPY.overlapPending}
            <a href={memberEntryHref(targetUser, notice.conflicting.id)}>{APP_COPY.viewConflict}</a>
          </span>
        </Notice>
      )}
      {notice?.kind === "voided" && (
        <Notice>
          <b>{ADMIN_COPY.voided}</b>
        </Notice>
      )}
      {notice?.kind === "notPending" && (
        <Notice>
          <b>{APP_COPY.crNotPending}</b>
        </Notice>
      )}
      {notice?.kind === "text" && <Notice tone="bad">{notice.text}</Notice>}
      {countdown.locked && (
        <Notice tone="bad">
          {countdown.text}
          <span className="cd">{countdown.remainingLabel}</span>
        </Notice>
      )}
      {self || selfRefused ? (
        /* PM final: no 批准 / 驳回 on the admin's own request; only this grey line (also for a 403 fallback). */
        <div className="last-hint">{ADMIN_COPY.selfApproval}</div>
      ) : rejecting ? (
        <form className="sheet-form" onSubmit={(e) => void reject(e)} noValidate>
          <Fld label={ADMIN_COPY.rejectNoteLabel} error={noteError} hint={rejectHintFor(nameOf(users, cr.requesterId))}>
            {(id, d) => <textarea id={id} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-describedby={d} aria-invalid={noteError ? true : undefined} />}
          </Fld>
          <div className="actions end">
            <button type="button" className="btn ghost" onClick={() => setRejecting(false)}>
              {APP_COPY.cancel}
            </button>
            <button type="submit" className="btn danger" disabled={busy || countdown.locked}>
              {ADMIN_COPY.confirmReject}
            </button>
          </div>
        </form>
      ) : stale ? (
        <div className="actions">
          <button type="button" className="btn" onClick={onRefresh}>
            {ADMIN_COPY.refresh}
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setRejecting(true)}>
            {ADMIN_COPY.reject}
          </button>
          <button type="button" className="btn" disabled aria-disabled="true">
            {ADMIN_COPY.approve}
          </button>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="btn" disabled={busy || countdown.locked} onClick={() => void approve()}>
            {ADMIN_COPY.approve}
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setRejecting(true)}>
            {ADMIN_COPY.reject}
          </button>
        </div>
      )}
    </div>
  );
}

/** 23a-23d: the admin's review queue. The nav badge count is the length of this list. */
export function ReviewPage() {
  useAdminCopy();
  const env = useEnv();
  const [items, setItems] = useState<Item[] | null>(null);
  const [users, setUsers] = useState<Map<string, UserSummary>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [gen, setGen] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [list, us] = await Promise.all([env.admin.pendingChangeRequests(), env.admin.users()]);
      const targets = await Promise.all(
        list.items.map(async (cr): Promise<Target> => {
          try {
            return cr.targetKind === "time_entry"
              ? { kind: "time_entry", entry: await env.ts.getEntry(cr.targetId) }
              : { kind: "reimbursement", reimbursement: await env.ts.getReimbursement(cr.targetId) };
          } catch (e) {
            if (isRedirecting(e)) throw e;
            return null;
          }
        }),
      );
      setUsers(new Map(us.items.map((u) => [u.id, u])));
      setItems(list.items.map((cr, i) => ({ cr, target: targets[i] })));
      setGen((g) => g + 1);
      pendingCount.set(list.items.length);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = (id: string) => {
    const next = (items ?? []).filter((x) => x.cr.id !== id);
    setItems(next);
    pendingCount.set(next.length);
  };

  return (
    <main className="shell">
      <div className="head">
        <h1>{ADMIN_COPY.reviewTitle}</h1>
        <p className="lede">{ADMIN_COPY.reviewLede}</p>
      </div>
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : !items ? (
        <Loading />
      ) : items.length === 0 ? (
        <p className="hintline">{ADMIN_COPY.noPending}</p>
      ) : (
        <div className="stack">
          {items.map((it) => (
            <RequestCard key={it.cr.id + ":" + gen} item={it} users={users} onDone={done} onRefresh={() => void load()} />
          ))}
        </div>
      )}
    </main>
  );
}
