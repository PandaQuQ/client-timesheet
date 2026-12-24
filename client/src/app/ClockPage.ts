import { Show, h, onCleanup, signal } from "signal-dom";
import type { MyProjectsResponse, TimeEntry, UserTotals } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { Toast, type ToastState } from "../components/Toast";
import { ChevR } from "./admin/m3ui";
import { APP_COPY, selfVoidOpenBody, totalPrefix, weekRangeText } from "./copy";
import { useLocale } from "../locale";
import { tzTimeLabel } from "./tz";
import { serverNowMs, serverToday, useEnv, useTick } from "./env";
import { isRedirecting, pageErrorText } from "./errors";
import { ManualEntrySheet, type EntrySheetMode } from "./ManualEntrySheet";
import { PhotoUploader, type PendingPhoto } from "./PhotoProofs";
import type { WorkScheduleResponse } from "../api/timesheet";
import { OvertimeSplitPanel } from "./OvertimeSplitPanel";
import { WORK_SCHEDULE_COPY } from "./workScheduleCopy";
import { addDays, durationDisplay, fmtHoursShort, fmtMinutes, hm, longDayLabel, rangeLabel, weekChars, weekStart, zonedToUtcMs } from "./time";
import { entryTag, LoadError, Loading, Notice, SettledTag, Sheet, Tag, WorkTypeSeg } from "./ui";
import { InstallBanner } from "./PwaInstallUi";
import { useChangePulse } from "./motion";
import type { LiveText } from "./errors";

type Data = { open: TimeEntry | null; today: TimeEntry[]; week: UserTotals | null; date: string; projects: MyProjectsResponse };

export function tzLabel(tz: string): string {
  return tzTimeLabel(tz);
}

function SwitchIcon() {
  return h(
    "svg",
    { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    h("path", { d: "M7 4L3 8l4 4" }),
    h("path", { d: "M3 8h14" }),
    h("path", { d: "M17 12l4 4-4 4" }),
    h("path", { d: "M21 16H7" }),
  );
}

function ClockIcon() {
  return h(
    "svg",
    { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    h("circle", { cx: "12", cy: "12", r: "9" }),
    h("path", { d: "M12 7v5l3 2" }),
  );
}

function Timeline({ entries, date, nowMs, tz }: { entries: () => TimeEntry[]; date: () => string; nowMs: () => number; tz: () => string }) {
  return h(
    "div",
    { class: "tl" },
    h(
      "div",
      { class: "tl-track", role: "img", "aria-label": () => APP_COPY.todaySegments },
      () => {
        const d = date();
        const t = tz();
        const now = nowMs();
        const dayStart = zonedToUtcMs(d, "00:00", t);
        const dayEnd = zonedToUtcMs(addDays(d, 1), "00:00", t);
        const span = dayEnd - dayStart;
        return entries().map((e) => {
          const s = Math.max(dayStart, Date.parse(e.startedAt));
          const end = Math.min(dayEnd, e.endedAt ? Date.parse(e.endedAt) : Math.max(now, s));
          const left = ((s - dayStart) / span) * 100;
          const width = Math.max(0.2, ((end - s) / span) * 100);
          const minutes = e.endedAt ? (e.durationMinutes ?? 0) : Math.floor((now - Date.parse(e.startedAt)) / 60000);
          return h(
            "div",
            {
              class: e.status === "open" ? "tl-seg live" : "tl-seg",
              style: { left: left.toFixed(2) + "%", width: width.toFixed(2) + "%" },
            },
            width >= 9 && minutes >= 1 ? fmtMinutes(minutes) : "",
          );
        });
      },
    ),
    h("div", { class: "tl-axis", "aria-hidden": "true" }, h("span", "0"), h("span", "6"), h("span", "12"), h("span", "18"), h("span", "24")),
  );
}

function Week({
  totals,
  today,
  totalRef,
}: {
  totals: () => UserTotals | null;
  today: () => string;
  totalRef: (el: HTMLSpanElement) => void;
}) {
  return h(
    "section",
    { class: "card" },
    h(
      "div",
      { class: "sec-head" },
      h("h2", () => APP_COPY.thisWeekHeading),
      h("span", { class: "muted small" }, () => {
        const start = weekStart(today());
        return h("span", { dir: "ltr", class: "ltr-iso" }, weekRangeText(start.slice(5), addDays(start, 6).slice(5)));
      }),
    ),
    h("div", { class: "week" }, () => {
      useLocale();
      const td = today();
      const start = weekStart(td);
      const tot = totals();
      const chars = weekChars();
      return Array.from({ length: 7 }, (_, i) => {
        const date = addDays(start, i);
        const minutes = tot?.days.find((d) => d.date === date)?.totalMinutes ?? 0;
        const height = (minutes > 0 ? Math.max(4, Math.round((Math.min(minutes, 720) / 480) * 62)) : 3) + "px";
        return h(
          "div",
          { class: date === td ? "d now" : "d" },
          h("span", { class: "v" }, fmtHoursShort(minutes)),
          h("div", { class: minutes > 0 ? "b" : "b zero", style: { height } }),
          h("span", chars[i]),
        );
      });
    }),
    h(
      "div",
      { class: "sumline" },
      h("span", { class: "muted" }, () => APP_COPY.thisWeekLogged),
      h("span", { ref: (el) => totalRef(el as HTMLSpanElement), class: "big" }, () => durationDisplay(totals()?.grandTotalMinutes ?? 0)),
    ),
  );
}

export function ClockPage() {
  const env = useEnv();
  const tick = useTick(1000);
  const isAdmin = env.me.user.role === "admin";
  const data = signal<Data | null>(null);
  const loadError = signal<LiveText | null>(null);
  const busy = signal(false);
  const note = signal("");
  const isOvertime = signal(false);
  const photos = signal<PendingPhoto[]>([]);
  const notice = signal<LiveText | null>(null);
  const infoNotice = signal<LiveText | null>(null);
  const voidSheet = signal(false);
  const entrySheet = signal<EntrySheetMode | null>(null);
  const projectSheet = signal(false);
  const selectedProjectId = signal<string | null>(null);
  const manualPicked = signal(false);
  const toast = signal<ToastState | null>(null);
  const workSchedule = signal<WorkScheduleResponse | null>(null);
  const countdown = useCountdown(env.now);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    loadError.set(null);
    try {
      const status = await env.clock.status();
      if (disposed) return;
      const date = serverToday(env);
      const ws = weekStart(date);
      const [today, week, projects, sched] = await Promise.all([
        env.ts.listEntries({ from: date, to: date, ...(isAdmin ? { userId: env.me.user.id } : {}) }),
        env.ts.meTotals(ws, addDays(ws, 6)),
        env.ts.myProjects(),
        env.ts.workSchedule().catch(() => null),
      ]);
      if (disposed) return;
      const entries = today.items.filter((e) => e.status !== "void");
      if (status.open && !entries.some((e) => e.id === status.open!.id)) entries.push(status.open);
      entries.sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1));
      workSchedule.set(sched);
      data.set({ open: status.open, today: entries, week, date, projects });
      const cur = selectedProjectId.peek();
      if (!cur || !projects.projects.some((p) => p.id === cur)) {
        manualPicked.set(false);
        selectedProjectId.set(projects.defaultProjectId ?? projects.projects[0]?.id ?? null);
      }
    } catch (e) {
      if (disposed) return;
      const text = pageErrorText(e);
      if (text) loadError.set(() => pageErrorText(e) ?? "");
    }
  };

  void load();

  const act = async (kind: "in" | "out") => {
    busy.set(true);
    notice.set(null);
    infoNotice.set(null);
    const d = data.peek();
    const readyIds = photos
      .peek()
      .filter((p): p is PendingPhoto & { fileId: string } => p.status === "ready" && typeof p.fileId === "string")
      .map((p) => p.fileId);
    const trimmed = note.peek().trim();
    const activeList = d?.projects.projects ?? [];
    const curPid = selectedProjectId.peek();
    const effectivePid =
      (curPid && activeList.some((p) => p.id === curPid) ? curPid : null) ??
      d?.projects.defaultProjectId ??
      activeList[0]?.id ??
      null;
    const basePayload = {
      ...(trimmed ? { note: trimmed } : {}),
      ...(readyIds.length > 0 ? { photoIds: readyIds } : {}),
    };
    try {
      if (kind === "in") {
        if (!effectivePid) {
          notice.set(() => APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.clockIn({ ...basePayload, projectId: effectivePid, isOvertime: isOvertime.peek() });
      } else {
        await env.clock.clockOut(basePayload);
      }
      note.set("");
      photos.set([]);
      isOvertime.set(false);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      if (e instanceof ApiError && e.is("entry_too_short")) {
        toast.set({ id: Date.now(), text: () => APP_COPY.tooShort });
      } else if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else {
        notice.set(() => pageErrorText(e) ?? "");
        if (
          e instanceof ApiError &&
          (e.is("already_clocked_in") || e.is("not_clocked_in") || e.is("project_not_assigned") || e.is("project_archived"))
        ) {
          await load();
        }
      }
    } finally {
      busy.set(false);
    }
  };

  const selfVoid = async () => {
    const open = data.peek()?.open;
    if (!open) return;
    busy.set(true);
    notice.set(null);
    infoNotice.set(null);
    try {
      await env.ts.selfVoidEntry(open.id, open.version);
      voidSheet.set(false);
      note.set("");
      photos.set([]);
      infoNotice.set(() => APP_COPY.selfVoidDone);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      voidSheet.set(false);
      if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else {
        notice.set(() => pageErrorText(e) ?? "");
        if (
          e instanceof ApiError &&
          (e.is("version_conflict") || e.is("change_request_pending") || e.is("not_found") || e.is("validation_failed"))
        ) {
          await load();
        }
      }
    } finally {
      busy.set(false);
    }
  };

  let heroEl: HTMLElement | null = null;
  let stampEl: HTMLDivElement | null = null;
  let weekTotalEl: HTMLSpanElement | null = null;

  const punchKey = () => {
    const d = data();
    const motionPhase = d ? (d.open ? "open" : d.today.some((e) => e.status === "closed") ? "done" : "idle") : "loading";
    return motionPhase + "|" + (d?.open?.id ?? "") + "|" + (infoNotice() ?? "");
  };
  useChangePulse(() => heroEl, punchKey, "is-punch", 480);
  useChangePulse(() => stampEl, punchKey, "is-stamp", 260);
  useChangePulse(() => weekTotalEl, () => data()?.week?.grandTotalMinutes ?? null, "is-roll", 220);

  const title = () => (isAdmin ? APP_COPY.navClock : APP_COPY.navToday);

  return Show({
    when: () => data(),
    fallback: () =>
      h(
        "main",
        { class: "shell" },
        h("div", { class: "head" }, h("h1", title)),
        Show({
          when: () => loadError(),
          children: (err) => LoadError({ text: err, onRetry: () => void load() }),
          fallback: () => Loading({ variant: "clock" }),
        }),
      ),
    children: () => {
      const getData = () => data()!;
      const nowMs = () => {
        tick();
        return serverNowMs(env);
      };
      const getOpen = () => getData().open;
      const closedToday = () => getData().today.filter((e) => e.status === "closed");
      const getLast = () => {
        const list = closedToday();
        return list[list.length - 1];
      };
      const activeProjects = () => getData().projects.projects;
      const effectiveProjectId = () => {
        const list = activeProjects();
        const cur = selectedProjectId();
        return (cur && list.some((p) => p.id === cur) ? cur : null) ?? getData().projects.defaultProjectId ?? list[0]?.id ?? null;
      };
      const selectedProject = () => activeProjects().find((p) => p.id === effectiveProjectId()) ?? null;
      const noProjects = () => !getOpen() && activeProjects().length === 0;

      return h(
        "main",
        { class: "shell fade-in" },
        Show({
          when: () => infoNotice(),
          children: (msg) => Notice({ tone: "info", children: h("span", msg) }),
        }),
        h("div", { class: "head" }, h("h1", title), h("p", { class: "lede" }, () => longDayLabel(getData().date))),
        InstallBanner(),
        h(
          "div",
          { class: "cols wide-l" },
          h(
            "div",
            { class: "stack" },
            h(
              "section",
              { ref: (el) => { heroEl = el as HTMLElement; }, class: "inv clock-hero" },
              h("span", { class: "punch-sweep", "aria-hidden": "true" }),
              h(
                "div",
                { class: "clock" },
                h(
                  "div",
                  { class: "clock-top" },
                  h("span", { class: "k" }, () => {
                    const l = useLocale();
                    return tzLabel(env.tz) + (l === "ur" ? "، " : l === "en-GB" || l === "hi" ? ", " : "，") + longDayLabel(getData().date);
                  }),
                  Show({
                    when: () => Boolean(getOpen()),
                    children: () =>
                      h(
                        "span",
                        { class: "clock-top-tags" },
                        Show({
                          when: () => Boolean(getOpen()?.isOvertime),
                          children: () => Tag({ tone: "warn", children: () => APP_COPY.overtimeTag }),
                        }),
                        h("span", { class: "live" }, h("i", { "aria-hidden": "true" }), () => APP_COPY.runningTag),
                      ),
                  }),
                ),
                h("div", { class: "time", "aria-label": () => APP_COPY.currentTimeAria }, () => hm(nowMs(), env.tz)),
                h(
                  "div",
                  {
                    ref: (el) => { stampEl = el as HTMLDivElement; },
                    class: "state clock-fade clock-stamp",
                    "data-testid": "clock-state",
                  },
                  () => {
                    tick();
                    const l = useLocale();
                    const open = getOpen();
                    if (open) {
                      const elapsed = env.serverClock.elapsedSeconds(open.startedAt, env.now());
                      const startHm = hm(open.startedAt, env.tz);
                      const dur = elapsed < 60 ? APP_COPY.underAMinute : fmtMinutes(Math.floor(elapsed / 60));
                      if (l === "en-GB") return ["Started at ", h("b", startHm), ", elapsed ", h("b", dur)];
                      if (l === "hi") return [h("b", startHm), " से शुरू, बीता समय ", h("b", dur)];
                      if (l === "ur") return [h("b", { dir: "ltr" }, startHm), " سے شروع، گزرا وقت ", h("b", dur)];
                      if (l === "zh-HK") return ["由 ", h("b", startHm), " 開始，已上班 ", h("b", dur)];
                      return ["从 ", h("b", startHm), " 开始，已上班 ", h("b", dur)];
                    }
                    const last = getLast();
                    if (last) {
                      const raw = rangeLabel(last.startedAt, last.endedAt, env.tz);
                      const rng = l === "ur" ? "\u2066" + raw + "\u2069" : raw;
                      const tot = totalPrefix(fmtMinutes(last.durationMinutes ?? 0), l);
                      const tail =
                        l === "en-GB"
                          ? rng + ", " + tot + ", " + APP_COPY.submitted + "."
                          : l === "hi"
                            ? rng + ", " + tot + ", " + APP_COPY.submitted + "।"
                            : l === "ur"
                              ? rng + "، " + tot + "، " + APP_COPY.submitted + "۔"
                              : rng + "，" + tot + "，" + APP_COPY.submitted + "。";
                      return [h("b", APP_COPY.clockedOutTodayBold), tail];
                    }
                    return h("b", APP_COPY.notClockedYet);
                  },
                ),
                h(
                  "div",
                  { class: "clock-actions" },
                  () => {
                    useLocale();
                    const open = getOpen();
                    if (open) {
                      return h(
                        "div",
                        { class: "proj-row locked", "aria-label": APP_COPY.currentProject },
                        h(
                          "div",
                          { class: "proj-main" },
                          h("span", { class: "proj-k" }, APP_COPY.currentProject),
                          h("span", { class: "proj-v" }, open.projectName ?? APP_COPY.noProjectRecord),
                        ),
                        h("span", { class: "proj-lock" }, APP_COPY.projectLockedHint),
                      );
                    }
                    if (noProjects()) {
                      return h(
                        "div",
                        { class: "proj-row blocked", "aria-label": APP_COPY.currentProject },
                        h(
                          "div",
                          { class: "proj-main" },
                          h("span", { class: "proj-k" }, APP_COPY.currentProject),
                          h("span", { class: "proj-v" }, APP_COPY.noAssignedProjects),
                        ),
                      );
                    }
                    return h(
                      "div",
                      { class: "proj-row", "aria-label": APP_COPY.currentProject },
                      h(
                        "div",
                        { class: "proj-main" },
                        h("span", { class: "proj-k" }, APP_COPY.currentProject),
                        h("span", { class: "proj-v" }, selectedProject()?.name ?? ""),
                        null,
                      ),
                      activeProjects().length > 1
                        ? h(
                            "button",
                            {
                              type: "button",
                              class: "proj-switch",
                              disabled: () => busy() || countdown.locked,
                              onClick: () => projectSheet.set(true),
                            },
                            SwitchIcon(),
                            APP_COPY.switchProject,
                          )
                        : null,
                    );
                  },
                  Show({
                    when: () => !getOpen() && !noProjects(),
                    children: () =>
                      h(
                        "div",
                        { class: "worktype-row" },
                        h("span", { class: "proj-k" }, () => APP_COPY.workType),
                        WorkTypeSeg({
                          value: isOvertime,
                          onChange: (v) => isOvertime.set(v),
                          disabled: () => busy() || countdown.locked,
                        }),
                      ),
                  }),
                  () => {
                    useLocale();
                    const open = getOpen();
                    if (open) {
                      return [
                        h(
                          "button",
                          {
                            type: "button",
                            class: "btn big",
                            disabled: () => busy() || countdown.locked,
                            "aria-busy": () => (busy() ? "true" : null),
                            onClick: () => void act("out"),
                          },
                          APP_COPY.clockOut,
                        ),
                        h(
                          "div",
                          { class: "void-row" },
                          h(
                            "button",
                            {
                              type: "button",
                              class: "textbtn danger",
                              disabled: () => busy() || countdown.locked,
                              onClick: () => voidSheet.set(true),
                            },
                            APP_COPY.selfVoidOpen,
                          ),
                        ),
                      ];
                    }
                    const last = getLast();
                    return h(
                      "button",
                      {
                        type: "button",
                        class: last ? "btn big ghost" : "btn big",
                        disabled: () => busy() || countdown.locked || noProjects(),
                        "aria-busy": () => (busy() ? "true" : null),
                        onClick: () => void act("in"),
                      },
                      last ? APP_COPY.clockAgain : APP_COPY.clockIn,
                    );
                  },
                  h(
                    "div",
                    { class: "clock-sub-actions" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "clock-sub-btn",
                        disabled: () => busy() || countdown.locked || (!getOpen() && noProjects()),
                        onClick: () => entrySheet.set("manual"),
                      },
                      ClockIcon(),
                      () => APP_COPY.manualEntryBtn,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        class: "clock-sub-btn",
                        disabled: () => busy() || countdown.locked || (!getOpen() && noProjects()),
                        onClick: () => entrySheet.set("customClock"),
                      },
                      () => APP_COPY.customTimeBtn,
                    ),
                  ),
                ),
                Show({
                  when: () => countdown.locked,
                  children: () =>
                    Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
                }),
                Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
              ),
              h(
                "div",
                { class: "note" },
                h("label", { for: "clock-note" }, () => APP_COPY.noteOptionalLabel),
                h("input", {
                  id: "clock-note",
                  type: "text",
                  value: note,
                  maxlength: "500",
                  placeholder: () => APP_COPY.notePlaceholder,
                  onInput: (e: Event) => note.set((e.target as HTMLInputElement).value),
                  onChange: (e: Event) => note.set((e.target as HTMLInputElement).value),
                }),
              ),
              PhotoUploader({
                photos,
                onChange: (fn) => photos.update(fn),
                uploadFile: env.ts.uploadFile,
                existingPhotos: () => getOpen()?.photos ?? [],
                disabled: () => busy() || countdown.locked,
                inputId: "clock-photo-input",
              }),
            ),
            h(
              "section",
              { class: "card" },
              h("h2", { class: "sub" }, () => APP_COPY.todaySegments),
              Timeline({ entries: () => getData().today, date: () => getData().date, nowMs, tz: () => env.tz }),
              Show({
                when: () => getData().today.length === 0,
                children: () => h("p", { class: "hintline" }, () => APP_COPY.noSegmentsToday),
              }),
              Show({
                when: () => !getOpen() && closedToday().length > 0,
                children: () =>
                  h("ul", { class: "list" }, () => {
                    useLocale();
                    return closedToday().map((e) => {
                      const tag = entryTag(e.latestChangeRequest);
                      return h(
                        "li",
                        { class: "clock-seg-item" },
                        h(
                          "div",
                          { class: "clock-seg-top" },
                          h(
                            "div",
                            { class: "main" },
                            h("span", { class: "t" }, useLocale() === "ur" ? h("bdi", { dir: "ltr", class: "ltr-iso" }, rangeLabel(e.startedAt, e.endedAt, env.tz)) : rangeLabel(e.startedAt, e.endedAt, env.tz)),
                            h("span", { class: "s" }, fmtMinutes(e.durationMinutes ?? 0)),
                          ),
                          h("span", { class: "tag-row" }, SettledTag({ settled: e.settled }), Tag({ tone: tag.tone, children: tag.text })),
                        ),
                        OvertimeSplitPanel({
                          entry: e,
                          workSchedule: workSchedule(),
                          onSplitDone: () => {
                            infoNotice.set(() => WORK_SCHEDULE_COPY.splitDone);
                            void load();
                          },
                        }),
                      );
                    });
                  }),
              }),
            ),
            () => {
              useLocale();
              if (isAdmin) {
                return [
                  null,
                  h(
                    "section",
                    { class: "card entries mine", "aria-label": APP_COPY.mySectionAria },
                    h(
                      "ul",
                      { class: "list" },
                      h(
                        "li",
                        h(
                          "a",
                          { class: "row-link", href: "#/records" },
                          h("span", { class: "main" }, h("span", { class: "t" }, APP_COPY.myRecords), h("span", { class: "s" }, APP_COPY.myRecordsSub)),
                          h("span", { class: "go" }, ChevR()),
                        ),
                      ),
                      h(
                        "li",
                        h(
                          "a",
                          { class: "row-link", href: "#/reimbursements" },
                          h("span", { class: "main" }, h("span", { class: "t" }, APP_COPY.myReimbursements), h("span", { class: "s" }, APP_COPY.myReimbursementsSub)),
                          h("span", { class: "go" }, ChevR()),
                        ),
                      ),
                    ),
                  ),
                ];
              }
              if (getOpen()) return h("p", { class: "hintline" }, APP_COPY.hintRunning);
              if (getLast()) return null;
              return null;
            },
          ),
          h(
            "div",
            { class: "stack" },
            Week({
              totals: () => getData().week,
              today: () => getData().date,
              totalRef: (el) => { weekTotalEl = el; },
            }),
          ),
        ),
        Show({
          when: () => entrySheet(),
          children: (mode) =>
            ManualEntrySheet({
              initialMode: mode,
              openEntry: getOpen(),
              projects: activeProjects(),
              selectedProjectId: effectiveProjectId(),
              onClose: () => entrySheet.set(null),
              onSaved: () => {
                entrySheet.set(null);
                infoNotice.set(() => APP_COPY.recordSaved);
                void load();
              },
            }),
        }),
        Show({
          when: () => projectSheet(),
          children: () =>
            Sheet({
              label: () => APP_COPY.switchProject,
              onClose: () => projectSheet.set(false),
              children: [
                h("div", { class: "sheet-title" }, h("h2", () => APP_COPY.switchProject)),
                h(
                  "div",
                  { class: "sbody" },
                  h(
                    "div",
                    { class: "chklist", role: "radiogroup", "aria-label": () => APP_COPY.switchProject },
                    activeProjects().map((p) => {
                      const on = p.id === effectiveProjectId();
                      return h(
                        "button",
                        {
                          type: "button",
                          role: "radio",
                          "aria-checked": String(on),
                          class: on ? "chk on" : "chk",
                          onClick: () => {
                            selectedProjectId.set(p.id);
                            manualPicked.set(true);
                            projectSheet.set(false);
                          },
                        },
                        h(
                          "span",
                          { class: "box", "aria-hidden": "true" },
                          on
                            ? h(
                                "svg",
                                { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" },
                                h("path", { d: "M5 12.5l4.5 4.5L19 7.5" }),
                              )
                            : null,
                        ),
                        h("span", p.name),
                      );
                    }),
                  ),
                ),
                h("div", { class: "actions end" }, h("button", { type: "button", class: "btn ghost", onClick: () => projectSheet.set(false) }, () => APP_COPY.cancel)),
              ],
            }),
        }),
        Show({
          when: () => voidSheet() && getOpen(),
          children: (open) =>
            Sheet({
              label: () => APP_COPY.selfVoidOpenTitle,
              onClose: () => { if (!busy.peek()) voidSheet.set(false); },
              children: [
                h("div", { class: "sheet-title" }, h("h2", () => APP_COPY.selfVoidOpenTitle)),
                h("div", { class: "sbody" }, h("p", () => selfVoidOpenBody(open.startedAt, env.tz))),
                h(
                  "div",
                  { class: "actions end" },
                  h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: () => voidSheet.set(false) }, () => APP_COPY.cancel),
                  h(
                    "button",
                    {
                      type: "button",
                      class: "btn danger",
                      disabled: busy,
                      "aria-busy": () => (busy() ? "true" : null),
                      onClick: () => void selfVoid(),
                    },
                    () => APP_COPY.selfVoidAction,
                  ),
                ),
              ],
            }),
        }),
        Toast({ toast, onClose: () => toast.set(null) }),
      );
    },
  });
}
