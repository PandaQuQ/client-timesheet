import { useCallback, useEffect, useRef, useState } from "react";
import type { Project, TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY, splitNote, totalPrefix, weekRangeText } from "../copy";
import { serverToday, useEnv } from "../env";
import { pageErrorText } from "../errors";
import { entrySplit } from "../RecordsPage";
import { dayLabel, fmtMinutes, hm, localDate, rangeLabel } from "../time";
import { Back, entryTag, LoadError, Loading, Notice, Tag } from "../ui";
import { CustomRangeFields } from "../CustomRangeFields";
import { presetRange, RANGE_COPY, validateRange, type DateRange, type HistoryRange } from "../historyRange";
import { ADMIN_COPY, memberHoursTitle, useAdminCopy } from "./copy";
import { getActiveLocale } from "../../locale";
import { M3_COPY } from "./m3copy";
import { Chips } from "./m3ui";
import { memberEntryHref } from "./ReviewPage";

export const memberHref = (userId: string) => "#/members/" + encodeURIComponent(userId);

type Range = Exclude<HistoryRange, "all">;
const rangeOf = (r: Range, today: string): DateRange => presetRange(r, today) ?? presetRange("week", today)!;

const byNewest = (a: TimeEntry, b: TimeEntry) => (a.startedAt < b.startedAt ? 1 : -1);

/** 24a: one member's hours, every closed entry editable (25a). Void entries are hidden (contract v1.4 list default). */
export function MemberHours({ userId }: { userId: string }) {
  useAdminCopy();
  const env = useEnv();
  const [range, setRange] = useState<Range>("week");
  /** Applied range: preset of the selected chip, or the last valid custom range. */
  const [applied, setApplied] = useState<DateRange>(() => rangeOf("week", serverToday(env)));
  const [draft, setDraft] = useState<DateRange>(applied);
  const [hint, setHint] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const seq = useRef(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectFilter, setProjectFilter] = useState<string>("");
  const [data, setData] = useState<{ user: UserSummary | null; entries: TimeEntry[]; total: number; from: string; to: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 422 {field:'userIds'} on the totals call: "gone" (unknown id) or "generic" (empty value). Calm notice, never a toast. */
  const [totalsNotice, setTotalsNotice] = useState<"gone" | "generic" | null>(null);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError(null);
    setTotalsNotice(null);
    setMoreError(null);
    const { from, to } = applied;
    const pid = projectFilter || undefined;
    try {
      const [users, list, projRes] = await Promise.all([
        env.admin.users("all"),
        env.admin.entries(userId, from, to, undefined, pid),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
      ]);
      setProjects(projRes.projects);
      const entries = list.items.filter((e) => e.status !== "void").sort(byNewest);
      const user = users.items.find((u) => u.id === userId) ?? null;
      let total: number;
      try {
        total = (await env.admin.totals([userId], from, to, pid)).grandTotalMinutes;
      } catch (e) {
        if (!(e instanceof ApiError && e.is("validation_failed") && e.details?.field === "userIds")) {
          const t = pageErrorText(e);
          if (t && mine === seq.current) setError(t);
          return;
        }
        // The server does not tell empty apart from unknown, so decide from what this page sent and knows:
        // an empty id, or a member still in the user list, is the "should never happen" empty case.
        setTotalsNotice(!userId || user ? "generic" : "gone");
        total = entries.reduce((n, x) => n + (x.durationMinutes ?? 0), 0);
      }
      if (mine !== seq.current) return;
      setNextCursor(list.nextCursor);
      setData({ user, entries, total, from, to });
    } catch (e) {
      const t = pageErrorText(e);
      if (t && mine === seq.current) setError(t);
    }
  }, [env, userId, applied, projectFilter]);
  useEffect(() => {
    void load();
  }, [load]);

  const applyCustom = (r: DateRange) => {
    const problem = validateRange(r.from, r.to);
    setHint(problem);
    if (!problem) setApplied((a) => (a.from === r.from && a.to === r.to ? a : r));
  };
  const pickRange = (r: Range) => {
    setRange(r);
    setHint(null);
    if (r === "custom") {
      // Pre-fill with the range currently shown.
      setDraft(applied);
      return;
    }
    setApplied(rangeOf(r, serverToday(env)));
  };
  const changeDraft = (patch: Partial<DateRange>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    applyCustom(next);
  };

  const loadMore = async () => {
    if (!nextCursor || moreBusy || !data) return;
    const mine = seq.current;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const list = await env.admin.entries(userId, data.from, data.to, nextCursor);
      if (mine !== seq.current) return;
      const seen = new Set(data.entries.map((e) => e.id));
      const added = list.items.filter((e) => e.status !== "void" && !seen.has(e.id));
      setData({ ...data, entries: [...data.entries, ...added].sort(byNewest) });
      setNextCursor(list.nextCursor);
    } catch (e) {
      if (mine === seq.current && pageErrorText(e)) setMoreError(APP_COPY.generic);
    } finally {
      setMoreBusy(false);
    }
  };

  const name = data?.user?.displayName ?? "";
  const off = data?.user?.status === "disabled";
  const deleted = data?.user?.status === "deleted";
  const openEntry = off && data ? data.entries.find((e) => e.status === "open") : undefined;
  return (
    <main className="shell mid">
      <Back href="#/members">{ADMIN_COPY.membersTitle}</Back>
      <div className="head">
        <h1 className="title-tags">
          {memberHoursTitle(name)}
          {off && <Tag tone="warn">{M3_COPY.disabledTag}</Tag>}
          {deleted && <Tag tone="deleted">{M3_COPY.deletedTag}</Tag>}
        </h1>
        <p className="lede">{ADMIN_COPY.hoursLede}</p>
      </div>
      {openEntry && (
        <Notice icon="warn">
          <b>{M3_COPY.openEntry}</b>
          <span>{M3_COPY.openEntryDisabled}</span>
        </Notice>
      )}
      <Chips<Range>
        label={RANGE_COPY.rangeLabel}
        value={range}
        onChange={pickRange}
        options={[
          ["week", ADMIN_COPY.thisWeek],
          ["lastWeek", ADMIN_COPY.lastWeek],
          ["month", ADMIN_COPY.thisMonth],
          ["lastMonth", RANGE_COPY.lastMonth],
          ["custom", RANGE_COPY.custom],
        ] as const}
      />
      {range === "custom" && (
        <CustomRangeFields
          from={draft.from}
          to={draft.to}
          hint={hint}
          onFrom={(v) => changeDraft({ from: v })}
          onTo={(v) => changeDraft({ to: v })}
          onApply={() => applyCustom(draft)}
        />
      )}
      <div className="filters">
        <div className="frow">
          <span className="flab" id="mh-proj">{APP_COPY.projectFilterLabel}</span>
          <div className="fchips" role="group" aria-labelledby="mh-proj">
            <button
              type="button"
              className={projectFilter === "" ? "fchip on" : "fchip"}
              aria-pressed={projectFilter === ""}
              onClick={() => setProjectFilter("")}
            >
              {APP_COPY.allProjects}
            </button>
            {projects.map((p) => {
              const on = projectFilter === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={on ? "fchip on" : "fchip"}
                  aria-pressed={on}
                  onClick={() => setProjectFilter(p.id)}
                >
                  {p.name}
                </button>
              );
            })}
            <button
              type="button"
              className={projectFilter === "none" ? "fchip on" : "fchip"}
              aria-pressed={projectFilter === "none"}
              onClick={() => setProjectFilter("none")}
            >
              {APP_COPY.noProjectRecord}
            </button>
          </div>
        </div>
      </div>
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {totalsNotice && (
            <Notice>
              <span>{totalsNotice === "gone" ? ADMIN_COPY.userGone : APP_COPY.generic}</span>{" "}
              {totalsNotice === "gone" && (
                <button type="button" className="link" onClick={() => void load()}>
                  {ADMIN_COPY.refresh}
                </button>
              )}
            </Notice>
          )}
        <div className="card">
          <div className="sec-head">
            <h2>
              {weekRangeText(data.from.slice(5), data.to.slice(5))}
            </h2>
            <span className="muted small">{totalPrefix(fmtMinutes(data.total))}</span>
          </div>
          {data.entries.length === 0 ? (
            <p className="hintline">{ADMIN_COPY.noEntries}</p>
          ) : (
            <ul className="list">
              {data.entries.map((e) => {
                const open = e.status === "open";
                const tag = entryTag(e.latestChangeRequest);
                const split = open ? null : entrySplit(e, env.tz);
                return (
                  <li key={e.id} className="stack-m">
                    <div className="main">
                      <span className="t">
                        {dayLabel(localDate(e.startedAt, env.tz))}
                        {open ? <Tag tone="warn">{ADMIN_COPY.running}</Tag> : <Tag tone={tag.tone}>{tag.text}</Tag>}
                      </span>
                      <span className="s">
                        {open && off ? hm(e.startedAt, env.tz) + (getActiveLocale() === "en-GB" || getActiveLocale() === "hi" ? " – " : " 至 ") + M3_COPY.notOff : rangeLabel(e.startedAt, e.endedAt, env.tz)}
                        {e.durationMinutes != null ? (getActiveLocale() === "en-GB" || getActiveLocale() === "hi" ? ", " : "，") + fmtMinutes(e.durationMinutes) : ""}
                      </span>
                      {split && <span className="s">{splitNote(split, env.tz)}</span>}
                      <span className="proj-badges">
                        <span className={e.projectName ? "ptag" : "ptag none"}>{e.projectName ?? APP_COPY.noProjectRecord}</span>
                      </span>
                    </div>
                    {(!open || off) && (
                      <div className="row-act">
                        <a className="btn ghost sm" href={memberEntryHref(userId, e.id)} aria-label={ADMIN_COPY.edit + " " + dayLabel(localDate(e.startedAt, env.tz))}>
                          {ADMIN_COPY.edit}
                        </a>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {nextCursor && (
          <div className="load-more">
            <button type="button" className="btn ghost" disabled={moreBusy} aria-busy={moreBusy || undefined} onClick={() => void loadMore()}>
              {RANGE_COPY.loadMore}
            </button>
          </div>
        )}
        {moreError && (
          <Notice>
            <span>{moreError}</span>
          </Notice>
        )}
        </>
      )}
    </main>
  );
}
