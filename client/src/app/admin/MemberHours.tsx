import { useCallback, useEffect, useState } from "react";
import type { TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY, splitNote } from "../copy";
import { serverToday, useEnv } from "../env";
import { pageErrorText } from "../errors";
import { entrySplit } from "../RecordsPage";
import { addDays, dayLabel, fmtMinutes, localDate, rangeLabel, weekStart } from "../time";
import { Back, entryTag, LoadError, Loading, Notice, Tag } from "../ui";
import { ADMIN_COPY } from "./copy";
import { memberEntryHref } from "./ReviewPage";

export const memberHref = (userId: string) => "#/members/" + encodeURIComponent(userId);

/** Minimal member list: the way into 24a until the M3 member-management screens exist. */
export function MembersPage() {
  const env = useEnv();
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    env.admin
      .users()
      .then((r) => setUsers(r.items.filter((u) => u.status === "active")))
      .catch((e: unknown) => {
        const t = pageErrorText(e);
        if (t) setError(t);
      });
  }, [env]);
  useEffect(load, [load]);
  return (
    <main className="shell mid">
      <div className="head">
        <h1>{ADMIN_COPY.membersTitle}</h1>
        <p className="lede">{ADMIN_COPY.membersLede}</p>
      </div>
      {error ? (
        <LoadError text={error} onRetry={load} />
      ) : !users ? (
        <Loading />
      ) : (
        <div className="card">
          <ul className="list">
            {users.map((u) => (
              <li key={u.id}>
                <div className="main">
                  <span className="t">
                    {u.displayName}
                    {u.id === env.me.user.id ? ADMIN_COPY.you : ""}
                  </span>
                  <span className="s">{u.role === "admin" ? ADMIN_COPY.adminRole : "成员"}</span>
                </div>
                <div className="row-act">
                  <a className="btn ghost sm" href={memberHref(u.id)}>
                    {ADMIN_COPY.viewHours}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}

type Range = "week" | "lastWeek" | "month";
function rangeOf(r: Range, today: string): { from: string; to: string } {
  if (r === "month") {
    const from = today.slice(0, 8) + "01";
    const next = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1));
    return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
  }
  const ws = weekStart(today);
  const from = r === "week" ? ws : addDays(ws, -7);
  return { from, to: addDays(from, 6) };
}

/** 24a: one member's hours, every closed entry editable (25a). Void entries are hidden (contract v1.4 list default). */
export function MemberHours({ userId }: { userId: string }) {
  const env = useEnv();
  const [range, setRange] = useState<Range>("week");
  const [data, setData] = useState<{ user: UserSummary | null; entries: TimeEntry[]; total: number; from: string; to: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 422 {field:'userIds'} on the totals call: "gone" (unknown id) or "generic" (empty value). Calm notice, never a toast. */
  const [totalsNotice, setTotalsNotice] = useState<"gone" | "generic" | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setTotalsNotice(null);
    const { from, to } = rangeOf(range, serverToday(env));
    try {
      const [users, list] = await Promise.all([env.admin.users(), env.admin.entries(userId, from, to)]);
      const entries = list.items.filter((e) => e.status !== "void").sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
      const user = users.items.find((u) => u.id === userId) ?? null;
      let total: number;
      try {
        total = (await env.admin.totals([userId], from, to)).grandTotalMinutes;
      } catch (e) {
        if (!(e instanceof ApiError && e.is("validation_failed") && e.details?.field === "userIds")) {
          const t = pageErrorText(e);
          if (t) setError(t);
          return;
        }
        // The server does not tell empty apart from unknown, so decide from what this page sent and knows:
        // an empty id, or a member still in the user list, is the "should never happen" empty case.
        setTotalsNotice(!userId || user ? "generic" : "gone");
        total = entries.reduce((n, x) => n + (x.durationMinutes ?? 0), 0);
      }
      setData({ user, entries, total, from, to });
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, userId, range]);
  useEffect(() => {
    void load();
  }, [load]);

  const name = data?.user?.displayName ?? "";
  return (
    <main className="shell mid">
      <Back href="#/members">{ADMIN_COPY.membersTitle}</Back>
      <div className="head">
        <h1>{name ? name + " 的工时" : "工时"}</h1>
        <p className="lede">{ADMIN_COPY.hoursLede}</p>
      </div>
      <div className="chips" role="group" aria-label="时间范围">
        {(
          [
            ["week", ADMIN_COPY.thisWeek],
            ["lastWeek", ADMIN_COPY.lastWeek],
            ["month", ADMIN_COPY.thisMonth],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" className={range === k ? "chip on" : "chip"} aria-pressed={range === k} onClick={() => setRange(k)}>
            {label}
          </button>
        ))}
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
              {data.from.slice(5)} 至 {data.to.slice(5)}
            </h2>
            <span className="muted small">共 {fmtMinutes(data.total)}</span>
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
                        {rangeLabel(e.startedAt, e.endedAt, env.tz)}
                        {e.durationMinutes != null ? "，" + fmtMinutes(e.durationMinutes) : ""}
                      </span>
                      {split && <span className="s">{splitNote(split)}</span>}
                    </div>
                    {!open && (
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
        </>
      )}
    </main>
  );
}
