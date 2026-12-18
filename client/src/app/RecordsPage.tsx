import { useCallback, useEffect, useState } from "react";
import type { ChangeRequest, TimeEntry, UserTotals } from "@shared/contract";
import { ApiError } from "../api/errors";
import { APP_COPY, selfVoidClosedBody, selfVoidDeadlineLine, splitDetail, splitNote, withdrawnLine } from "./copy";
import { EntryChangeSheet } from "./ChangeRequestSheet";
import { serverNowMs, useEnv, useTick } from "./env";
import { isRedirecting, pageErrorText } from "./errors";
import { addDays, dayLabel, fmtMinutes, hm, localDate, rangeLabel, splitByDay, stampLabel, weekStart } from "./time";
import { Back, Diff, entryTag, LoadError, Loading, Notice, Sheet, SplitIcon, Tag, UndoIcon } from "./ui";

type Filter = "all" | "pending" | "rejected";

/** Contract v1.10: closed entries can be self-voided within 15 minutes of endedAt (server clock). */
export const SELF_VOID_WINDOW_MS = 15 * 60 * 1000;

/** Visible to the employee: void entries are hidden (wireframe SPEC 9.2). */
const visible = (e: TimeEntry) => e.status !== "void";

/** Per-day split label for an entry that crosses local midnight, or null. */
export function entrySplit(e: TimeEntry, tz: string): { date: string; label: string }[] | null {
  if (!e.endedAt) return null;
  const parts = splitByDay(e.startedAt, e.endedAt, tz);
  return parts.length > 1 ? parts.map((p) => ({ date: p.date, label: fmtMinutes(p.minutes) })) : null;
}

/** 12a: my records grouped by ledger week. Tag only from latestChangeRequest; open entries untagged; void hidden. */
export function RecordsPage() {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const [totals, setTotals] = useState<UserTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await env.ts.listEntries({ limit: 200, ...(isAdmin ? { userId: env.me.user.id } : {}) });
      const items = page.items.filter(visible);
      setEntries(items);
      if (items.length) {
        const from = weekStart(localDate(items[items.length - 1].startedAt, env.tz));
        const to = addDays(weekStart(localDate(items[0].startedAt, env.tz)), 6);
        setTotals(await env.ts.meTotals(from, to));
      }
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, isAdmin]);
  useEffect(() => {
    void load();
  }, [load]);

  const head = (
    <>
      {isAdmin && <Back href="#/">{APP_COPY.backToClock}</Back>}
      <div className="head">
        <h1>{APP_COPY.myRecords}</h1>
        <p className="lede">{isAdmin ? APP_COPY.adminRecordsLede : APP_COPY.recordsLede}</p>
      </div>
    </>
  );
  if (!entries)
    return (
      <main className="shell mid">
        {head}
        {error ? <LoadError text={error} onRetry={() => void load()} /> : <Loading />}
      </main>
    );

  const pendingN = entries.filter((e) => e.latestChangeRequest?.status === "pending").length;
  const rejectedN = entries.filter((e) => e.latestChangeRequest?.status === "rejected").length;
  const shown = entries.filter(
    (e) => filter === "all" || (e.status !== "open" && e.latestChangeRequest?.status === filter),
  );
  const weeks = new Map<string, TimeEntry[]>();
  for (const e of shown) {
    const ws = weekStart(localDate(e.startedAt, env.tz));
    weeks.set(ws, [...(weeks.get(ws) ?? []), e]);
  }
  const weekTotal = (ws: string) =>
    totals ? totals.days.filter((d) => d.date >= ws && d.date <= addDays(ws, 6)).reduce((s, d) => s + d.totalMinutes, 0) : null;

  return (
    <main className="shell mid">
      {head}
      {!isAdmin && (
      <div className="chips" role="group" aria-label="筛选">
        <button type="button" className={filter === "all" ? "chip on" : "chip"} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
          全部
        </button>
        {pendingN > 0 && (
          <button type="button" className={filter === "pending" ? "chip on" : "chip"} aria-pressed={filter === "pending"} onClick={() => setFilter("pending")}>
            {APP_COPY.crPendingTag} {pendingN}
          </button>
        )}
        {rejectedN > 0 && (
          <button type="button" className={filter === "rejected" ? "chip on" : "chip"} aria-pressed={filter === "rejected"} onClick={() => setFilter("rejected")}>
            {APP_COPY.rejectedTag} {rejectedN}
          </button>
        )}
      </div>
      )}
      {weeks.size === 0 && (
        <div className="card">
          <p className="hintline">{APP_COPY.noRecords}</p>
        </div>
      )}
      {[...weeks.entries()].map(([ws, list]) => {
        const total = weekTotal(ws);
        return (
          <div className="card" key={ws}>
            <div className="sec-head">
              <h2>
                {ws.slice(5)} 至 {addDays(ws, 6).slice(5)}
              </h2>
              {total !== null && <span className="muted small">共 {fmtMinutes(total)}</span>}
            </div>
            <ul className="list">
              {list.map((e) => {
                const split = entrySplit(e, env.tz);
                const tag = e.status === "open" ? null : isAdmin ? entryTag(null) : entryTag(e.latestChangeRequest);
                return (
                  <li key={e.id} className="click" data-entry={e.id}>
                    <a className="row-link" href={"#/records/" + encodeURIComponent(e.id)}>
                      <div className="main">
                        <span className="t">{dayLabel(localDate(e.startedAt, env.tz))}</span>
                        <span className="s">{rangeLabel(e.startedAt, e.endedAt, env.tz)}</span>
                      </div>
                      <div className="end">
                        <span className="hours">{e.durationMinutes !== null ? fmtMinutes(e.durationMinutes) : "进行中"}</span>
                        {tag && <Tag tone={tag.tone}>{tag.text}</Tag>}
                      </div>
                      {split && (
                        <div className="split-note">
                          <SplitIcon />
                          <span>{splitNote(split, env.tz)}</span>
                        </div>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </main>
  );
}

function crTimeDiffs(cr: ChangeRequest, entry: TimeEntry, tz: string) {
  const d = cr.proposedDiff as { startedAt?: string; endedAt?: string };
  const rows: { k: string; before: string; after: string }[] = [];
  if (d.startedAt) rows.push({ k: "上班", before: hm(entry.startedAt, tz), after: hm(d.startedAt, tz) });
  if (d.endedAt) rows.push({ k: "下班", before: entry.endedAt ? hm(entry.endedAt, tz) : "—", after: hm(d.endedAt, tz) });
  return rows;
}

/**
 * 13b pending (grey 「已在审批中」 + 撤回申请), 13c rejected (reason + 再发一个申请), 13d submitted (申请修改),
 * 13f withdrawn (tag back to 已提交 + 「你撤回了…记录保持原样」). The change-request card comes from
 * GET /api/change-requests/:id of latestChangeRequest.id.
 */
export function RecordDetail({ id }: { id: string }) {
  const env = useEnv();
  const [entry, setEntry] = useState<TimeEntry | null>(null);
  const [cr, setCr] = useState<ChangeRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expiredNotice, setExpiredNotice] = useState<string | null>(null);
  const [voidExpired, setVoidExpired] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [voidSheet, setVoidSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  useTick(15000); // re-check the 15-minute self-void window while the page stays open

  const load = useCallback(async () => {
    setError(null);
    try {
      const [e] = await Promise.all([env.ts.getEntry(id), env.serverClock.isSynced ? Promise.resolve(null) : env.clock.status().catch(() => null)]);
      setEntry(e);
      setCr(e.latestChangeRequest ? await env.ts.getChangeRequest(e.latestChangeRequest.id).catch(() => null) : null);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, id]);
  useEffect(() => {
    setEntry(null);
    setNotice(null);
    setExpiredNotice(null);
    setVoidExpired(false);
    setVoidSheet(false);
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

  const selfVoid = async () => {
    if (!entry) return;
    setBusy(true);
    setNotice(null);
    setExpiredNotice(null);
    try {
      await env.ts.selfVoidEntry(entry.id, entry.version);
      setVoidSheet(false);
      env.navigate("#/records");
    } catch (e) {
      if (isRedirecting(e)) return;
      setVoidSheet(false);
      if (e instanceof ApiError && e.is("void_window_expired")) {
        setVoidExpired(true);
        setExpiredNotice(APP_COPY.voidWindowExpired);
      } else {
        setNotice(pageErrorText(e));
        if (e instanceof ApiError && (e.is("version_conflict") || e.is("change_request_pending") || e.is("not_found") || e.is("validation_failed"))) {
          await load();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const back = <Back href="#/records">{APP_COPY.myRecords}</Back>;
  if (!entry || entry.status === "void")
    return (
      <main className="shell mid">
        {back}
        {entry ? <Notice tone="bad">{APP_COPY.notFound}</Notice> : error ? <LoadError text={error} onRetry={() => void load()} /> : <Loading />}
      </main>
    );

  const tz = env.tz;
  const lcr = entry.latestChangeRequest;
  const status = lcr?.status ?? null;
  const tag = entry.status === "open" ? null : entryTag(lcr);
  const split = entrySplit(entry, tz);
  const date = localDate(entry.startedAt, tz);
  const endedMs = entry.endedAt ? Date.parse(entry.endedAt) : NaN;
  const deadlineMs = endedMs + SELF_VOID_WINDOW_MS;
  const canSelfVoid =
    entry.status === "closed" &&
    Number.isFinite(endedMs) &&
    serverNowMs(env) - endedMs <= SELF_VOID_WINDOW_MS &&
    status !== "pending" &&
    !voidExpired;
  const reqCardHead = cr && (
    <div className="sec-head">
      <h2>我的修改申请</h2>
      <span className="muted small">{stampLabel(cr.createdAt, tz)} 提交</span>
    </div>
  );
  const diffs = cr && (
    <div className="diffs">
      {crTimeDiffs(cr, entry, tz).map((r) => (
        <Diff key={r.k} beforeLabel={r.k} before={r.before} afterLabel={r.k} after={r.after} />
      ))}
    </div>
  );

  return (
    <main className="shell mid">
      {expiredNotice && (
        <Notice>
          <span>{expiredNotice}</span>
        </Notice>
      )}
      {back}
      <div className="head row">
        <div className="head">
          <h1>{dayLabel(date)}</h1>
          <p className="lede">
            {rangeLabel(entry.startedAt, entry.endedAt, tz)}
            {entry.durationMinutes !== null && "，共 " + fmtMinutes(entry.durationMinutes)}
          </p>
        </div>
        {tag && <Tag tone={tag.tone}>{tag.text}</Tag>}
      </div>
      {split && (
        <div className="card">
          <h2>{APP_COPY.splitTitle}</h2>
          <div className="split-note">
            <SplitIcon />
            <span>{splitDetail(env.tz)}</span>
          </div>
          <ul className="list">
            {split.map((p) => (
              <li key={p.date}>
                <span className="t">{dayLabel(p.date)}</span>
                <span className="hours">{p.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {entry.status === "open" ? (
        <div className="card">
          <p className="hintline">{APP_COPY.openRecord}</p>
        </div>
      ) : status === "pending" ? (
        <div className="card req" data-state="pending">
          {reqCardHead}
          {diffs}
          {cr && <div className="quote">{cr.reason}</div>}
          <p className="hintline">{APP_COPY.crWaitRecord}</p>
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
      ) : status === "rejected" ? (
        <div className="card req" data-state="rejected">
          {reqCardHead}
          {diffs}
          {cr && <div className="quote">{cr.reason}</div>}
          <Notice tone="bad">
            <b>{APP_COPY.rejectedTitle}</b>
            {cr?.reviewNote && <span>理由：{cr.reviewNote}</span>}
          </Notice>
          {canSelfVoid && <p className="hintline">{selfVoidDeadlineLine(deadlineMs, tz)}</p>}
          {notice && <Notice tone="bad">{notice}</Notice>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => setSheet(true)}>
              {APP_COPY.requestAgain}
            </button>
            {canSelfVoid && (
              <button type="button" className="btn danger" disabled={busy} onClick={() => setVoidSheet(true)}>
                {APP_COPY.selfVoidAction}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="card" data-state={status ?? "none"}>
          <p className="hintline">
            {canSelfVoid
              ? selfVoidDeadlineLine(deadlineMs, tz)
              : status === "withdrawn" && lcr
                ? withdrawnLine(lcr.updatedAt, tz)
                : APP_COPY.recordLocked}
          </p>
          {notice && <Notice tone="bad">{notice}</Notice>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => setSheet(true)}>
              {APP_COPY.requestChange}
            </button>
            {canSelfVoid && (
              <button type="button" className="btn danger" disabled={busy} onClick={() => setVoidSheet(true)}>
                {APP_COPY.selfVoidAction}
              </button>
            )}
          </div>
        </div>
      )}
      {sheet && (
        <EntryChangeSheet
          entry={entry}
          onClose={() => setSheet(false)}
          onSubmitted={() => {
            setSheet(false);
            void load();
          }}
        />
      )}
      {voidSheet && (
        <Sheet
          label={APP_COPY.selfVoidClosedTitle}
          onClose={() => {
            if (!busy) setVoidSheet(false);
          }}
        >
          <div className="sheet-title">
            <h2>{APP_COPY.selfVoidClosedTitle}</h2>
          </div>
          <div className="sbody">
            <p>
              {selfVoidClosedBody(
                rangeLabel(entry.startedAt, entry.endedAt, tz),
                entry.durationMinutes !== null ? fmtMinutes(entry.durationMinutes) : null,
              )}
            </p>
          </div>
          <div className="actions end">
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setVoidSheet(false)}>
              {APP_COPY.cancel}
            </button>
            <button type="button" className="btn danger" disabled={busy} onClick={() => void selfVoid()}>
              {APP_COPY.selfVoidAction}
            </button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
