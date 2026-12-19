import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { ShareResponse, ShareSlice, ShareUser } from "@shared/contract";
import { dayLabel, fmtMinutes, mdLabel, rangeLabel, stampLabel } from "../app/time";
import { tzDisplayName } from "../app/tz";
import { useSlidingIndicator } from "../components/useSlidingIndicator";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { useLocalLocale } from "../locale";
import { fetchShare, tokenFromPath, type ShareResult } from "./api";
import { generatedLine, rateLimitedMinutes, rangeLine, SHARE_COPY as C, tzLine } from "./copy";

type View = { kind: "loading" } | ShareResult;

function Frame({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) {
  const [locale, chooseLocale] = useLocalLocale();
  return (
    <>
      <header className="top">
        <div className="brand">{C.brand}</div>
        <LanguageSwitcher locale={locale} onChoose={chooseLocale} />
      </header>
      <main className={narrow ? "shell narrow" : "shell share"}>{children}</main>
    </>
  );
}

function Calm({ title, line, action }: { title: string; line?: string; action?: React.ReactNode }) {
  return (
    <Frame narrow>
      <section className="card calm">
        <h1>{title}</h1>
        {line && <p className="muted">{line}</p>}
        {action}
      </section>
    </Frame>
  );
}

function ShareSkeleton() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  if (!shown) return null;
  return (
    <div className="sk-wrap" role="status" aria-busy="true">
      <div className="sk sk-hero" aria-hidden="true" />
      <div className="sk-list" aria-hidden="true">
        <div className="sk-row">
          <span className="sk sk-line w-55" />
          <span className="sk sk-bar" />
        </div>
        <div className="sk-row">
          <span className="sk sk-line w-45" />
          <span className="sk sk-bar" />
        </div>
      </div>
    </div>
  );
}

const bar = (minutes: number, max: number): CSSProperties => ({ "--w": (max > 0 ? Math.round((minutes / max) * 100) : 0) + "%" } as CSSProperties);

function Header({ data }: { data: ShareResponse }) {
  const tz = data.page.timezone;
  const city = tzDisplayName(tz).city;
  return (
    <div className="head">
      <h1>{data.page.title}</h1>
      <p className="meta muted">
        <span>{rangeLine(mdLabel(data.page.from), mdLabel(data.page.to))}</span>
        <span>{tzLine(city)}</span>
        <span>{generatedLine(stampLabel(data.page.generatedAt, tz))}</span>
      </p>
    </div>
  );
}

function Totals({ data }: { data: ShareResponse }) {
  const { users, totals } = data;
  if (totals.grandTotalMinutes === 0)
    return (
      <section className="card">
        <div className="empty">
          <h2>{C.emptyAll}</h2>
          <p className="muted">{C.emptyAllLine}</p>
        </div>
      </section>
    );
  const names = new Map(users.map((u) => [u.key, u.displayName]));
  const max = Math.max(...totals.perUser.map((p) => p.totalMinutes), 0);
  const range = rangeLine(mdLabel(data.page.from), mdLabel(data.page.to));
  return (
    <>
      <section className="card totals">
        <h2 className="sr-only">{C.perUser}</h2>
        <div className="inv">
          <span className="lbl">{C.grandTotal}</span>
          <span className="grand num">{fmtMinutes(totals.grandTotalMinutes)}</span>
          <span className="sub">
            {users.length} 人，{range}
          </span>
        </div>
        <ul className="list people">
          {users.map((u) => {
            const total = totals.perUser.find((p) => p.key === u.key)?.totalMinutes ?? u.totalMinutes;
            const isLead = max > 0 && total === max;
            return (
              <li key={u.key}>
                <div className="main">
                  <span className="t">{u.displayName}</span>
                </div>
                <div className="end">
                  <span className="hours">{fmtMinutes(total)}</span>
                </div>
                <span className={isLead ? "dbar lead full" : "dbar full"} aria-hidden="true">
                  <i style={bar(total, max)} />
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card">
        <h2>{C.byDay}</h2>
        <div className="daytable" style={{ "--n": users.length } as CSSProperties}>
          <div className="dayhead" aria-hidden="true">
            <span>{C.dateCol}</span>
            {users.map((u) => (
              <span key={u.key} className="hc">
                {u.displayName}
              </span>
            ))}
            <span className="hc">{C.sum}</span>
          </div>
          <ul className="dayrows">
            {totals.days.map((d) => (
              <li key={d.date} className={d.totalMinutes === 0 ? "dayrow zero" : "dayrow"}>
                <span className="dd">{dayLabel(d.date)}</span>
                <span className="ucs">
                  {users.map((u) => {
                    const m = d.byUser[u.key] ?? 0;
                    return (
                      <span key={u.key} className={m === 0 ? "uc z" : "uc"}>
                        <span className="un">{names.get(u.key)}</span> <b>{m === 0 ? C.dash : fmtMinutes(m)}</b>
                      </span>
                    );
                  })}
                </span>
                <span className="dt">{fmtMinutes(d.totalMinutes)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

function sliceText(s: ShareSlice, tz: string) {
  return (
    <span>
      {rangeLabel(s.startedAt, s.endedAt, tz)}
      {s.continuesToNext && <span className="tag mute cont">{C.continuesToNext}</span>}
      {s.continuesFromPrev && <span className="tag mute cont">{C.continuesFromPrev}</span>}
    </span>
  );
}

function UserTab({ user, tz }: { user: ShareUser; tz: string }) {
  if (user.days.length === 0 || user.totalMinutes === 0)
    return (
      <section className="card">
        <div className="empty">
          <h2>{C.emptyUser}</h2>
        </div>
      </section>
    );
  const max = Math.max(...user.days.map((d) => d.minutes));
  const split = user.days.some((d) => d.slices.some((s) => s.continuesFromPrev || s.continuesToNext));
  return (
    <section className="card">
      <div className="sumline">
        <span>{C.userTotal}</span>
        <span className="big">{fmtMinutes(user.totalMinutes)}</span>
      </div>
      <ul className="list">
        {user.days.map((d) => {
          const isLead = max > 0 && d.minutes === max;
          return (
            <li key={d.date}>
              <div className="main">
                <span className="t">{dayLabel(d.date)}</span>
                <span className="s meta">
                  {d.slices.map((s, i) => (
                    <span key={i}>{sliceText(s, tz)}</span>
                  ))}
                </span>
              </div>
              <div className="end">
                <span className="hours">{fmtMinutes(d.minutes)}</span>
              </div>
              <span className={isLead ? "dbar lead full" : "dbar full"} aria-hidden="true">
                <i style={bar(d.minutes, max)} />
              </span>
            </li>
          );
        })}
      </ul>
      {split && (
        <div className="split-note">
          <span>{"跨过午夜，按" + tzDisplayName(tz).city + "时间拆到两天。"}</span>
        </div>
      )}
    </section>
  );
}

function ShareTabs({ users, activeKey, onSelect }: { users: ShareUser[]; activeKey: string; onSelect(key: string): void }) {
  const ref = useRef<HTMLElement | null>(null);
  useSlidingIndicator(ref, activeKey);
  return (
    <nav ref={ref} className="ptabs utabs" aria-label={C.tabsLabel}>
      <a href="#" className={activeKey === "" ? "on" : undefined} aria-current={activeKey === "" ? "page" : undefined} onClick={() => onSelect("")}>
        {C.totalsTab}
      </a>
      {users.map((u) => (
        <a key={u.key} href={"#" + u.key} className={activeKey === u.key ? "on" : undefined} aria-current={activeKey === u.key ? "page" : undefined} onClick={() => onSelect(u.key)}>
          {u.displayName}
        </a>
      ))}
      <span className="ind" aria-hidden="true" />
    </nav>
  );
}

/** Anonymous, read-only share page at /s/<token> (screens 30-33). */
export function SharePage({ pathname = window.location.pathname, f }: { pathname?: string; f?: typeof fetch }) {
  const token = tokenFromPath(pathname);
  const [view, setView] = useState<View>(token ? { kind: "loading" } : { kind: "invalid" });
  const [tab, setTab] = useState<string>(() => window.location.hash.replace(/^#/, ""));

  const load = useCallback(() => {
    if (!token) return;
    setView({ kind: "loading" });
    void fetchShare(token, f).then(setView);
  }, [token, f]);
  useEffect(load, [load]);
  useEffect(() => {
    const cb = () => setTab(window.location.hash.replace(/^#/, ""));
    window.addEventListener("hashchange", cb);
    return () => window.removeEventListener("hashchange", cb);
  }, []);
  useEffect(() => {
    document.body.classList.add("public");
  }, []);

  if (view.kind === "loading") return <Frame><ShareSkeleton /></Frame>;
  if (view.kind === "invalid") return <Calm title={C.invalid} line={C.invalidLine} />;
  if (view.kind === "limited")
    return <Calm title={view.retryAfterSeconds ? rateLimitedMinutes(Math.ceil(view.retryAfterSeconds / 60)) : C.rateLimited} line={C.rateLimitedLine} />;
  if (view.kind === "error") return <Calm title={C.generic} />;

  const data = view.data;
  const user = data.users.find((u) => u.key === tab);
  return (
    <Frame>
      <Header data={data} />
      <ShareTabs users={data.users} activeKey={user ? user.key : ""} onSelect={setTab} />
      <div key={user ? user.key : "totals"} className="fade-in stack">
        {user ? <UserTab user={user} tz={data.page.timezone} /> : <Totals data={data} />}
      </div>
    </Frame>
  );
}
