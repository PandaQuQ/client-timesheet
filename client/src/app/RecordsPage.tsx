import { useCallback, useEffect, useState } from "react";
import type { ChangeRequest, TimeEntry, UserTotals } from "@shared/contract";
import { ApiError } from "../api/errors";
import { APP_COPY, splitDetail, splitNote, withdrawnLine } from "./copy";
import { EntryChangeSheet } from "./ChangeRequestSheet";
import { useEnv } from "./env";
import { isRedirecting, pageErrorText } from "./errors";
import { addDays, dayLabel, fmtMinutes, hm, localDate, rangeLabel, splitByDay, stampLabel, weekStart } from "./time";
import { Back, Diff, entryTag, LoadError, Loading, Notice, SplitIcon, Tag, UndoIcon } from "./ui";

type Filter = "all" | "pending" | "rejected";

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
  const [entries, setEntries] = useState<TimeEntry[] | null>(null);
  const [totals, setTotals] = useState<UserTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    setError(null);
    try {
      const page = await env.ts.listEntries({ limit: 200 });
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
  }, [env]);
  useEffect(() => {
    void load();
  }, [load]);

  const head = (
    <div className="head">
      <h1>我的记录</h1>
      <p className="lede">{APP_COPY.recordsLede}</p>
    </div>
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
                const tag = e.status === "open" ? null : entryTag(e.latestChangeRequest);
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
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const e = await env.ts.getEntry(id);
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

  const back = <Back href="#/records">我的记录</Back>;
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
          <div className="actions">
            <button type="button" className="btn" onClick={() => setSheet(true)}>
              {APP_COPY.requestAgain}
            </button>
          </div>
        </div>
      ) : (
        <div className="card" data-state={status ?? "none"}>
          <p className="hintline">{status === "withdrawn" && lcr ? withdrawnLine(lcr.updatedAt, tz) : APP_COPY.recordLocked}</p>
          {notice && <Notice tone="bad">{notice}</Notice>}
          <div className="actions">
            <button type="button" className="btn" onClick={() => setSheet(true)}>
              {APP_COPY.requestChange}
            </button>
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
    </main>
  );
}
