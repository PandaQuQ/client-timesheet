import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import type { MyProjectsResponse, TimeEntry, UserTotals } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { Toast, type ToastState } from "../components/Toast";
import { ChevR } from "./admin/m3ui";
import { APP_COPY, selfVoidOpenBody, totalPrefix, useAppCopy, weekRangeText } from "./copy";
import { useLocale } from "../locale";
import { tzTimeLabel } from "./tz";
import { serverNowMs, serverToday, useEnv, useTick } from "./env";
import { isRedirecting, pageErrorText } from "./errors";
import { ManualEntrySheet, type EntrySheetMode } from "./ManualEntrySheet";
import { PhotoUploader, type PendingPhoto } from "./PhotoProofs";
import { addDays, fmtHoursShort, fmtMinutes, hm, longDayLabel, rangeLabel, weekChars, weekStart, zonedToUtcMs } from "./time";
import { entryTag, LoadError, Loading, Notice, Sheet, Tag } from "./ui";
import { InstallBanner } from "./PwaInstall";
import { useChangePulse } from "./motion";

type Data = { open: TimeEntry | null; today: TimeEntry[]; week: UserTotals | null; date: string; projects: MyProjectsResponse };

export function tzLabel(tz: string): string {
  return tzTimeLabel(tz);
}

function SwitchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 4L3 8l4 4" />
      <path d="M3 8h14" />
      <path d="M17 12l4 4-4 4" />
      <path d="M21 16H7" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** Today's segments on a 0-24 h axis (ledger timezone). The running one ends at server now and is amber. */
function Timeline({ entries, date, nowMs, tz }: { entries: TimeEntry[]; date: string; nowMs: number; tz: string }) {
  const dayStart = zonedToUtcMs(date, "00:00", tz);
  const dayEnd = zonedToUtcMs(addDays(date, 1), "00:00", tz);
  const span = dayEnd - dayStart;
  return (
    <div className="tl">
      <div className="tl-track" role="img" aria-label={APP_COPY.todaySegments}>
        {entries.map((e) => {
          const s = Math.max(dayStart, Date.parse(e.startedAt));
          const end = Math.min(dayEnd, e.endedAt ? Date.parse(e.endedAt) : Math.max(nowMs, s));
          const left = ((s - dayStart) / span) * 100;
          const width = Math.max(0.2, ((end - s) / span) * 100);
          const minutes = e.endedAt ? (e.durationMinutes ?? 0) : Math.floor((nowMs - Date.parse(e.startedAt)) / 60000);
          return (
            <div
              key={e.id}
              className={e.status === "open" ? "tl-seg live" : "tl-seg"}
              style={{ left: left.toFixed(2) + "%", width: width.toFixed(2) + "%" }}
            >
              {width >= 9 && minutes >= 1 ? fmtMinutes(minutes) : ""}
            </div>
          );
        })}
      </div>
      <div className="tl-axis" aria-hidden="true">
        <span>0</span>
        <span>6</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
    </div>
  );
}

/** This week (Monday to Sunday, ledger dates) from GET /api/me/totals; square bars on a baseline rule. */
function Week({ totals, today, totalRef }: { totals: UserTotals | null; today: string; totalRef?: Ref<HTMLSpanElement> }) {
  const start = weekStart(today);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    return { date, minutes: totals?.days.find((d) => d.date === date)?.totalMinutes ?? 0 };
  });
  return (
    <section className="card">
      <div className="sec-head">
        <h2>{APP_COPY.thisWeekHeading}</h2>
        <span className="muted small">
          {weekRangeText(start.slice(5), addDays(start, 6).slice(5))}
        </span>
      </div>
      <div className="week">
        {days.map((d, i) => (
          <div key={d.date} className={d.date === today ? "d now" : "d"}>
            <span className="v">{fmtHoursShort(d.minutes)}</span>
            <div className={d.minutes > 0 ? "b" : "b zero"} style={{ height: (d.minutes > 0 ? Math.max(4, Math.round((Math.min(d.minutes, 720) / 480) * 62)) : 3) + "px" }} />
            <span>{weekChars()[i]}</span>
          </div>
        ))}
      </div>
      <div className="sumline">
        <span className="muted">{APP_COPY.thisWeekLogged}</span>
        <span ref={totalRef} className="big">{fmtMinutes(totals?.grandTotalMinutes ?? 0)}</span>
      </div>
    </section>
  );
}

/**
 * 10a idle, 10b running, 10c done (can clock another segment), 10d under a minute (toast, shift keeps running),
 * 10e the admin's own punch page, plus v1.12 optional photo proofs & custom-time/manual-entry sheet (38a/38b).
 */
export function ClockPage() {
  const activeLocale = useLocale();
  const c = useAppCopy();
  const env = useEnv();
  useTick(1000);
  const isAdmin = env.me.user.role === "admin";
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [voidSheet, setVoidSheet] = useState(false);
  const [entrySheet, setEntrySheet] = useState<EntrySheetMode | null>(null);
  const [projectSheet, setProjectSheet] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [manualPicked, setManualPicked] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const countdown = useCountdown(env.now);
  const closeToast = useCallback(() => setToast(null), []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const status = await env.clock.status();
      const date = serverToday(env);
      const ws = weekStart(date);
      const [today, week, projects] = await Promise.all([
        env.ts.listEntries({ from: date, to: date, ...(isAdmin ? { userId: env.me.user.id } : {}) }),
        env.ts.meTotals(ws, addDays(ws, 6)),
        env.ts.myProjects(),
      ]);
      const entries = today.items.filter((e) => e.status !== "void");
      if (status.open && !entries.some((e) => e.id === status.open!.id)) entries.push(status.open);
      entries.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
      setData({ open: status.open, today: entries, week, date, projects });
      setSelectedProjectId((cur) => {
        if (cur && projects.projects.some((p) => p.id === cur)) return cur;
        setManualPicked(false);
        return projects.defaultProjectId ?? projects.projects[0]?.id ?? null;
      });
    } catch (e) {
      const text = pageErrorText(e);
      if (text) setLoadError(text);
    }
  }, [env, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (kind: "in" | "out") => {
    setBusy(true);
    setNotice(null);
    setInfoNotice(null);
    const readyIds = photos
      .filter((p): p is PendingPhoto & { fileId: string } => p.status === "ready" && typeof p.fileId === "string")
      .map((p) => p.fileId);
    const trimmed = note.trim();
    const activeList = data?.projects.projects ?? [];
    const effectivePid =
      (selectedProjectId && activeList.some((p) => p.id === selectedProjectId) ? selectedProjectId : null) ??
      data?.projects.defaultProjectId ??
      activeList[0]?.id ??
      null;
    const basePayload = {
      ...(trimmed ? { note: trimmed } : {}),
      ...(readyIds.length > 0 ? { photoIds: readyIds } : {}),
    };
    try {
      if (kind === "in") {
        if (!effectivePid) {
          setNotice(APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.clockIn({ ...basePayload, projectId: effectivePid });
      } else {
        await env.clock.clockOut(basePayload);
      }
      setNote("");
      setPhotos([]);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      if (e instanceof ApiError && e.is("entry_too_short")) {
        setToast({ id: Date.now(), text: APP_COPY.tooShort });
      } else if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else {
        setNotice(pageErrorText(e));
        if (e instanceof ApiError && (e.is("already_clocked_in") || e.is("not_clocked_in") || e.is("project_not_assigned") || e.is("project_archived"))) await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const selfVoid = async () => {
    if (!data?.open) return;
    setBusy(true);
    setNotice(null);
    setInfoNotice(null);
    try {
      await env.ts.selfVoidEntry(data.open.id, data.open.version);
      setVoidSheet(false);
      setNote("");
      setPhotos([]);
      setInfoNotice(APP_COPY.selfVoidDone);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      setVoidSheet(false);
      if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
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

  // Mechanical punch feedback: when the clock state (or the info notice) changes, the hero plays the amber sweep.
  const heroRef = useRef<HTMLElement | null>(null);
  const stampRef = useRef<HTMLDivElement | null>(null);
  const weekTotalRef = useRef<HTMLSpanElement | null>(null);
  const motionPhase = data ? (data.open ? "open" : data.today.some((e) => e.status === "closed") ? "done" : "idle") : "loading";
  const punchKey = motionPhase + "|" + (data?.open?.id ?? "") + "|" + (infoNotice ?? "");
  useChangePulse(heroRef, punchKey, "is-punch", 480);
  useChangePulse(stampRef, punchKey, "is-stamp", 260);
  useChangePulse(weekTotalRef, data?.week?.grandTotalMinutes ?? null, "is-roll", 220);

  const title = isAdmin ? c.navClock : c.navToday;
  if (!data) {
    return (
      <main className="shell">
        <div className="head">
          <h1>{title}</h1>
        </div>
        {loadError ? <LoadError text={loadError} onRetry={() => void load()} /> : <Loading variant="clock" />}
      </main>
    );
  }

  const nowMs = serverNowMs(env);
  const today = data.date;
  const open = data.open;
  const closedToday = data.today.filter((e) => e.status === "closed");
  const last = closedToday[closedToday.length - 1];
  const elapsed = open ? env.serverClock.elapsedSeconds(open.startedAt, env.now()) : 0;
  const locked = countdown.locked;
  const phase = open ? "open" : last ? "done" : "idle";
  const activeProjects = data.projects.projects;
  const effectiveProjectId =
    (selectedProjectId && activeProjects.some((p) => p.id === selectedProjectId) ? selectedProjectId : null) ??
    data.projects.defaultProjectId ??
    activeProjects[0]?.id ??
    null;
  const selectedProject = activeProjects.find((p) => p.id === effectiveProjectId) ?? null;
  const noProjects = !open && activeProjects.length === 0;
  const showAutoHint = !open && !manualPicked && Boolean(selectedProject) && effectiveProjectId === data.projects.defaultProjectId;

  return (
    <main className="shell fade-in">
      {infoNotice && (
        <Notice tone="info">
          <span>{infoNotice}</span>
        </Notice>
      )}
      <div className="head">
        <h1>{title}</h1>
        <p className="lede">{longDayLabel(today)}</p>
      </div>
      <InstallBanner />
      <div className="cols wide-l">
        <div className="stack">
          <section ref={heroRef} className="inv clock-hero">
            <span className="punch-sweep" aria-hidden="true" />
            <div className="clock">
              <div className="clock-top">
                <span className="k">
                  {tzLabel(env.tz)}{activeLocale === "en-GB" || activeLocale === "hi" ? ", " : "，"}{longDayLabel(today)}
                </span>
                {open && (
                  <span className="live">
                    <i aria-hidden="true" />{c.runningTag}</span>
                )}
              </div>
              <div className="time" aria-label={c.currentTimeAria}>
                {hm(nowMs, env.tz)}
              </div>
              <div ref={stampRef} key={phase} className="state clock-fade clock-stamp" data-testid="clock-state">
                {open ? (
                  <>
                    {activeLocale === "en-GB" ? (<>Started at <b>{hm(open.startedAt, env.tz)}</b>, elapsed <b>{elapsed < 60 ? c.underAMinute : fmtMinutes(Math.floor(elapsed / 60))}</b></>) : activeLocale === "hi" ? (<><b>{hm(open.startedAt, env.tz)}</b> से शुरू, बीता समय <b>{elapsed < 60 ? c.underAMinute : fmtMinutes(Math.floor(elapsed / 60))}</b></>) : activeLocale === "zh-HK" ? (<>由 <b>{hm(open.startedAt, env.tz)}</b> 開始，已上班 <b>{elapsed < 60 ? c.underAMinute : fmtMinutes(Math.floor(elapsed / 60))}</b></>) : (<>从 <b>{hm(open.startedAt, env.tz)}</b> 开始，已上班 <b>{elapsed < 60 ? c.underAMinute : fmtMinutes(Math.floor(elapsed / 60))}</b></>)}
                  </>
                ) : last ? (
                  <>
                    <b>{c.clockedOutTodayBold}</b>
                    {activeLocale === "en-GB" ? rangeLabel(last.startedAt, last.endedAt, env.tz) + ", " + totalPrefix(fmtMinutes(last.durationMinutes ?? 0), activeLocale) + ", " + c.submitted + "." : activeLocale === "hi" ? rangeLabel(last.startedAt, last.endedAt, env.tz) + ", " + totalPrefix(fmtMinutes(last.durationMinutes ?? 0), activeLocale) + ", " + c.submitted + "।" : rangeLabel(last.startedAt, last.endedAt, env.tz) + "，" + totalPrefix(fmtMinutes(last.durationMinutes ?? 0), activeLocale) + "，" + c.submitted + "。"}
                  </>
                ) : (
                  <>
                    <b>{APP_COPY.notClockedYet}</b>
                    {activeLocale === "en-GB" || activeLocale === "hi" ? " " : ""}
                    {APP_COPY.systemTime}
                  </>
                )}
              </div>
              <div className="clock-actions">
                {open ? (
                  <div className="proj-row" aria-label={APP_COPY.currentProject}>
                    <div className="proj-main">
                      <span className="proj-k">{APP_COPY.currentProject}</span>
                      <span className="proj-v">{open.projectName ?? APP_COPY.noProjectRecord}</span>
                    </div>
                    <span className="proj-lock">{APP_COPY.projectLockedHint}</span>
                  </div>
                ) : noProjects ? (
                  <div className="proj-row blocked" aria-label={APP_COPY.currentProject}>
                    <div className="proj-main">
                      <span className="proj-k">{APP_COPY.currentProject}</span>
                      <span className="proj-v">{APP_COPY.noAssignedProjects}</span>
                    </div>
                  </div>
                ) : (
                  <div className="proj-row" aria-label={APP_COPY.currentProject}>
                    <div className="proj-main">
                      <span className="proj-k">{APP_COPY.currentProject}</span>
                      <span className="proj-v">{selectedProject?.name}</span>
                      {showAutoHint && <span className="proj-auto">{APP_COPY.autoSelectedProject}</span>}
                    </div>
                    {activeProjects.length > 1 && (
                      <button type="button" className="proj-switch" disabled={busy || locked} onClick={() => setProjectSheet(true)}>
                        <SwitchIcon />
                        {APP_COPY.switchProject}
                      </button>
                    )}
                  </div>
                )}
                {open ? (
                  <>
                    <button type="button" className="btn big" disabled={busy || locked} aria-busy={busy || undefined} onClick={() => void act("out")}>
                      {APP_COPY.clockOut}
                    </button>
                    <div className="void-row">
                      <button type="button" className="textbtn danger" disabled={busy || locked} onClick={() => setVoidSheet(true)}>
                        {APP_COPY.selfVoidOpen}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className={last ? "btn big ghost" : "btn big"}
                    disabled={busy || locked || noProjects}
                    aria-busy={busy || undefined}
                    onClick={() => void act("in")}
                  >
                    {last ? APP_COPY.clockAgain : APP_COPY.clockIn}
                  </button>
                )}
                <div className="clock-sub-actions">
                  <button type="button" className="clock-sub-btn" disabled={busy || locked || (!open && noProjects)} onClick={() => setEntrySheet("manual")}>
                    <ClockIcon />
                    {APP_COPY.manualEntryBtn}
                  </button>
                  <button type="button" className="clock-sub-btn" disabled={busy || locked || (!open && noProjects)} onClick={() => setEntrySheet("customClock")}>
                    {APP_COPY.customTimeBtn}
                  </button>
                </div>
              </div>
              {locked && (
                <Notice tone="bad">
                  {countdown.text}
                  <span className="cd">{countdown.remainingLabel}</span>
                </Notice>
              )}
              {notice && <Notice tone="bad">{notice}</Notice>}
            </div>
            <div className="note">
              <label htmlFor="clock-note">{c.noteOptionalLabel}</label>
              <input id="clock-note" type="text" value={note} maxLength={500} placeholder={APP_COPY.notePlaceholder} onChange={(e) => setNote(e.target.value)} />
            </div>
            <PhotoUploader
              photos={photos}
              onChange={setPhotos}
              uploadFile={env.ts.uploadFile}
              existingPhotos={open?.photos ?? []}
              disabled={busy || locked}
              inputId="clock-photo-input"
            />
          </section>
          <section className="card">
            <h2 className="sub">{c.todaySegments}</h2>
            <Timeline entries={data.today} date={today} nowMs={nowMs} tz={env.tz} />
            {data.today.length === 0 && <p className="hintline">{APP_COPY.noSegmentsToday}</p>}
            {!open && closedToday.length > 0 && (
              <ul className="list">
                {closedToday.map((e) => {
                  const tag = entryTag(e.latestChangeRequest);
                  return (
                    <li key={e.id}>
                      <div className="main">
                        <span className="t">{rangeLabel(e.startedAt, e.endedAt, env.tz)}</span>
                        <span className="s">{fmtMinutes(e.durationMinutes ?? 0)}</span>
                      </div>
                      <Tag tone={tag.tone}>{tag.text}</Tag>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {isAdmin ? (
            <>
              <Notice tone="info">
                <b>{APP_COPY.adminSelfTitle}</b>
                <span>{APP_COPY.adminSelfBody}</span>
              </Notice>
              <section className="card entries mine" aria-label={c.mySectionAria}>
                <ul className="list">
                  <li>
                    <a className="row-link" href="#/records">
                      <span className="main">
                        <span className="t">{APP_COPY.myRecords}</span>
                        <span className="s">{APP_COPY.myRecordsSub}</span>
                      </span>
                      <span className="go">
                        <ChevR />
                      </span>
                    </a>
                  </li>
                  <li>
                    <a className="row-link" href="#/reimbursements">
                      <span className="main">
                        <span className="t">{APP_COPY.myReimbursements}</span>
                        <span className="s">{APP_COPY.myReimbursementsSub}</span>
                      </span>
                      <span className="go">
                        <ChevR />
                      </span>
                    </a>
                  </li>
                </ul>
              </section>
            </>
          ) : open ? (
            <p className="hintline">{APP_COPY.hintRunning}</p>
          ) : last ? null : (
            <p className="hintline">{APP_COPY.hintIdle}</p>
          )}
        </div>
        <div className="stack">
          <Week totals={data.week} today={today} totalRef={weekTotalRef} />
        </div>
      </div>
      {entrySheet && (
        <ManualEntrySheet
          initialMode={entrySheet}
          openEntry={open}
          projects={activeProjects}
          selectedProjectId={effectiveProjectId}
          onClose={() => setEntrySheet(null)}
          onSaved={() => {
            setEntrySheet(null);
            setInfoNotice(APP_COPY.recordSaved);
            void load();
          }}
        />
      )}
      {projectSheet && (
        <Sheet label={APP_COPY.switchProject} onClose={() => setProjectSheet(false)}>
          <div className="sheet-title">
            <h2>{APP_COPY.switchProject}</h2>
          </div>
          <div className="sbody">
            <div className="chklist" role="radiogroup" aria-label={APP_COPY.switchProject}>
              {activeProjects.map((p) => {
                const on = p.id === effectiveProjectId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? "chk on" : "chk"}
                    onClick={() => {
                      setSelectedProjectId(p.id);
                      setManualPicked(true);
                      setProjectSheet(false);
                    }}
                  >
                    <span className="box" aria-hidden="true">
                      {on && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      )}
                    </span>
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="actions end">
            <button type="button" className="btn ghost" onClick={() => setProjectSheet(false)}>
              {APP_COPY.cancel}
            </button>
          </div>
        </Sheet>
      )}
      {voidSheet && open && (
        <Sheet
          label={APP_COPY.selfVoidOpenTitle}
          onClose={() => {
            if (!busy) setVoidSheet(false);
          }}
        >
          <div className="sheet-title">
            <h2>{APP_COPY.selfVoidOpenTitle}</h2>
          </div>
          <div className="sbody">
            <p>{selfVoidOpenBody(open.startedAt, env.tz)}</p>
          </div>
          <div className="actions end">
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setVoidSheet(false)}>
              {APP_COPY.cancel}
            </button>
            <button type="button" className="btn danger" disabled={busy} aria-busy={busy || undefined} onClick={() => void selfVoid()}>
              {APP_COPY.selfVoidAction}
            </button>
          </div>
        </Sheet>
      )}
      <Toast toast={toast} onClose={closeToast} />
    </main>
  );
}
