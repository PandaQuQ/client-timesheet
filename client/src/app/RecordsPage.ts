import { exportMonthXlsxLabel, myTimesheetXlsxHref } from "./reimbursementV210";
import { Show, batch, effect, h, onCleanup, signal } from "signal-dom";
import type { ChangeRequest, EntryRevision, MyProjectsResponse, TimeEntry, UserTotals } from "@shared/contract";
import { ApiError } from "../api/errors";
import { Chips, HoldButton } from "./admin/m3ui";
import { ADMIN_COPY } from "./admin/copy";
import {
  APP_COPY,
  reasonLine,
  selfVoidClosedBody,
  selfVoidDeadlineLine,
  splitDetail,
  splitNote,
  submittedAtLine,
  submittedStamp,
  totalPrefix,
  weekRangeText,
  withdrawnLine,
} from "./copy";
import { useLocale } from "../locale";
import { PhotoGalleryCard } from "./PhotoProofs";
import type { WorkScheduleResponse } from "../api/timesheet";
import { OvertimeSplitPanel } from "./OvertimeSplitPanel";
import { WORK_SCHEDULE_COPY } from "./workScheduleCopy";
import { EntryChangeSheet } from "./ChangeRequestSheet";
import { AttachmentStrip, RevisionHistoryCard } from "./AttachmentField";
import { serverNowMs, serverToday, useEnv, useTick } from "./env";
import { isRedirecting, pageErrorText } from "./errors";
import { addDays, dayLabel, fmtMinutes, hm, localDate, rangeLabel, splitByDay, stampLabel, weekStart } from "./time";
import { Back, Diff, entryTag, LoadError, Loading, Notice, SettledTag, Sheet, SplitIcon, Tag, UndoIcon, workTypeLabel } from "./ui";
import { settlementsHref } from "./SettlementsPage";
import { CustomRangeFields } from "./CustomRangeFields";
import { clampTotalsWindow, loadHistoryView, presetRange, RANGE_COPY, saveHistoryView, validateRange, type DateRange, type HistoryRange } from "./historyRange";
import type { LiveText } from "./errors";

type Filter = "all" | "pending" | "rejected";

/** Contract v1.10: closed entries can be self-voided within 15 minutes of endedAt (server clock). */
export const SELF_VOID_WINDOW_MS = 15 * 60 * 1000;

const visible = (e: TimeEntry) => e.status !== "void";

export function entrySplit(e: TimeEntry, tz: string): { date: string; label: string }[] | null {
  if (!e.endedAt) return null;
  const parts = splitByDay(e.startedAt, e.endedAt, tz);
  return parts.length > 1 ? parts.map((p) => ({ date: p.date, label: fmtMinutes(p.minutes) })) : null;
}

export function RecordsPage() {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const entries = signal<TimeEntry[] | null>(null);
  const totals = signal<UserTotals | null>(null);
  const error = signal<LiveText | null>(null);
  const viewKey = "ts:history:records:" + env.me.user.id;
  const saved = loadHistoryView<HistoryRange>(viewKey);
  const today = serverToday(env);
  const initialRange: HistoryRange = saved?.range ?? "all";
  const initialDraft: DateRange = saved?.custom ?? presetRange("month", today)!;
  const initialApplied: DateRange | null =
    initialRange === "custom" ? initialDraft : presetRange(initialRange, today);
  const validStatus = (s: string | undefined): Filter =>
    s === "pending" || s === "rejected" ? s : "all";
  const filter = signal<Filter>(validStatus(saved?.statusFilter));
  const projects = signal<MyProjectsResponse["projects"]>([]);
  const projectFilter = signal<string>(saved?.projectFilter ?? "");
  const range = signal<HistoryRange>(initialRange);
  const applied = signal<DateRange | null>(initialApplied);
  const draft = signal<DateRange>(initialDraft);
  const hint = signal<LiveText | null>(null);
  const nextCursor = signal<string | null>(null);
  const moreBusy = signal(false);
  const moreError = signal<LiveText | null>(null);
  const totalsWindow = signal<DateRange | null>(null);
  let seq = 0;
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const scope = isAdmin ? { userId: env.me.user.id } : {};

  env.ts
    .myProjects({ includeArchived: true })
    .then((res) => { if (!disposed) projects.set(res.projects); })
    .catch(() => {});

  const loadTotals = async (items: TimeEntry[], sel: DateRange | null, pid?: string): Promise<{ totals: UserTotals | null; window: DateRange | null }> => {
    if (sel) return { totals: await env.ts.meTotals(sel.from, sel.to, pid), window: sel };
    if (!items.length) return { totals: null, window: null };
    const from = weekStart(localDate(items[items.length - 1].startedAt, env.tz));
    const to = addDays(weekStart(localDate(items[0].startedAt, env.tz)), 6);
    const w = clampTotalsWindow(from, to);
    return { totals: await env.ts.meTotals(w.from, w.to, pid), window: w };
  };

  const load = async () => {
    const mine = ++seq;
    const sel = applied.peek();
    const pid = projectFilter.peek() || undefined;
    error.set(null);
    moreError.set(null);
    try {
      const selTotals = sel ? env.ts.meTotals(sel.from, sel.to, pid) : null;
      selTotals?.catch(() => undefined);
      const page = await env.ts.listEntries({
        limit: 200,
        ...(sel ?? {}),
        ...(pid ? { projectId: pid } : {}),
        ...scope,
      });
      if (disposed || mine !== seq) return;
      const items = page.items.filter(visible);
      const t = selTotals ? { totals: await selTotals, window: sel } : await loadTotals(items, sel, pid);
      if (disposed || mine !== seq) return;
      entries.set(items);
      nextCursor.set(page.nextCursor);
      if (t.totals || !sel) totals.set(t.totals ?? (items.length ? null : totals.peek()));
      totalsWindow.set(t.window);
    } catch (e) {
      if (disposed || mine !== seq) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    const r = range();
    const cur = applied();
    const pid = projectFilter();
    const st = filter();
    saveHistoryView(viewKey, {
      range: r,
      custom: r === "custom" && cur ? cur : undefined,
      projectFilter: pid || undefined,
      statusFilter: st !== "all" ? st : undefined,
    });
  });

  effect(() => {
    applied();
    projectFilter();
    void load();
  });

  const applyCustom = (r: DateRange) => {
    const problem = validateRange(r.from, r.to);
    hint.set(problem ? () => validateRange(r.from, r.to) ?? "" : null);
    if (!problem) {
      const cur = applied.peek();
      if (!cur || cur.from !== r.from || cur.to !== r.to) applied.set(r);
    }
  };
  const pickRange = (r: HistoryRange) => {
    range.set(r);
    hint.set(null);
    if (r === "custom") {
      const d = applied.peek() ?? presetRange("month", serverToday(env))!;
      draft.set(d);
      applyCustom(d);
      return;
    }
    applied.set(presetRange(r, serverToday(env)));
  };
  const changeDraft = (patch: Partial<DateRange>) => {
    const next = { ...draft.peek(), ...patch };
    draft.set(next);
    applyCustom(next);
  };

  const loadMore = async () => {
    const cur = nextCursor.peek();
    const list = entries.peek();
    if (!cur || moreBusy.peek() || !list) return;
    const mine = seq;
    const sel = applied.peek();
    const pid = projectFilter.peek() || undefined;
    moreBusy.set(true);
    moreError.set(null);
    try {
      const page = await env.ts.listEntries({
        limit: 200,
        cursor: cur,
        ...(sel ?? {}),
        ...(pid ? { projectId: pid } : {}),
        ...scope,
      });
      const seen = new Set(list.map((e) => e.id));
      const items = [...list, ...page.items.filter((e) => visible(e) && !seen.has(e.id))];
      const t = await loadTotals(items, sel, pid);
      if (disposed || mine !== seq) return;
      entries.set(items);
      nextCursor.set(page.nextCursor);
      if (t.totals) {
        totals.set(t.totals);
        totalsWindow.set(t.window);
      }
    } catch (e) {
      if (!disposed && mine === seq && pageErrorText(e)) moreError.set(() => APP_COPY.generic);
    } finally {
      moreBusy.set(false);
    }
  };

  const weekTotal = (ws: string) => {
    const tot = totals();
    if (!tot) return null;
    const we = addDays(ws, 6);
    const win = totalsWindow();
    if (win && (we < win.from || ws > win.to)) return null;
    return tot.days.filter((d) => d.date >= ws && d.date <= we).reduce((s, d) => s + d.totalMinutes, 0);
  };

  return h(
    "main",
    { class: "shell mid" },
    isAdmin ? Back({ href: "#/", children: () => APP_COPY.backToClock }) : null,
    h(
      "div",
      { class: "head" },
      h(
        "div",
        { class: "settle-head-row" },
        h("h1", () => APP_COPY.myRecords),
        h(
          "div",
          { class: "actions" },
          h(
            "a",
            {
              class: "btn ghost sm",
              "data-export-xlsx": "me",
              download: true,
              href: () => myTimesheetXlsxHref((applied()?.from ?? serverToday(env)).slice(0, 7)),
            },
            () => exportMonthXlsxLabel((applied()?.from ?? serverToday(env)).slice(0, 7), useLocale()),
          ),
          h("a", { class: "btn settle-quick-link", href: settlementsHref() }, () => {
            useLocale();
            return isAdmin ? APP_COPY.settlementsNavBtn : APP_COPY.memberSettlementsNavBtn;
          }),
        ),
      ),
      isAdmin ? null : h("p", { class: "lede" }, () => APP_COPY.recordsLede),
    ),
    h(
      "div",
      { class: "range-chips" },
      Chips<HistoryRange>({
        label: () => RANGE_COPY.rangeLabel,
        value: range,
        onChange: pickRange,
        options: () => {
          useLocale();
          return [
            ["all", RANGE_COPY.all],
            ["week", RANGE_COPY.week],
            ["lastWeek", RANGE_COPY.lastWeek],
            ["month", RANGE_COPY.month],
            ["lastMonth", RANGE_COPY.lastMonth],
            ["custom", RANGE_COPY.custom],
          ] as const;
        },
      }),
    ),
    Show({
      when: () => range() === "custom",
      children: () =>
        CustomRangeFields({
          from: () => draft().from,
          to: () => draft().to,
          hint: () => hint()?.() ?? null,
          onFrom: (v) => changeDraft({ from: v }),
          onTo: (v) => changeDraft({ to: v }),
          onApply: () => applyCustom(draft.peek()),
        }),
    }),
    h(
      "div",
      { class: "filters" },
      h(
        "div",
        { class: "frow" },
        h("span", { class: "flab", id: "fl-proj" }, () => APP_COPY.projectFilterLabel),
        h("div", { class: "fchips", role: "group", "aria-labelledby": "fl-proj" }, () => {
          useLocale();
          const pf = projectFilter();
          return [
            h(
              "button",
              { type: "button", class: pf === "" ? "fchip on" : "fchip", "aria-pressed": String(pf === ""), onClick: () => projectFilter.set("") },
              APP_COPY.allProjects,
            ),
            ...projects().map((p) => {
              const on = pf === p.id;
              return h(
                "button",
                { type: "button", class: on ? "fchip on" : "fchip", "aria-pressed": String(on), onClick: () => projectFilter.set(p.id) },
                p.name,
              );
            }),
            h(
              "button",
              { type: "button", class: pf === "none" ? "fchip on" : "fchip", "aria-pressed": String(pf === "none"), onClick: () => projectFilter.set("none") },
              APP_COPY.noProjectRecord,
            ),
          ];
        }),
      ),
    ),
    Show({
      when: () => entries(),
      fallback: () =>
        Show({
          when: () => error(),
          children: (err) => LoadError({ text: err, onRetry: () => void load() }),
          fallback: () => Loading({}),
        }),
      children: () => [
        !isAdmin
          ? Chips<Filter>({
              label: () => APP_COPY.filterLabel,
              value: filter,
              onChange: (v) => filter.set(v),
              options: () => {
                useLocale();
                const list = entries() ?? [];
                const pendingN = list.filter((e) => e.latestChangeRequest?.status === "pending").length;
                const rejectedN = list.filter((e) => e.latestChangeRequest?.status === "rejected").length;
                const opts: (readonly [Filter, string])[] = [["all", APP_COPY.filterAll]];
                if (pendingN > 0) opts.push(["pending", `${APP_COPY.crPendingTag} ${pendingN}`]);
                if (rejectedN > 0) opts.push(["rejected", `${APP_COPY.rejectedTag} ${rejectedN}`]);
                return opts;
              },
            })
          : null,
        Show({ when: () => error(), children: (err) => LoadError({ text: err, onRetry: () => void load() }) }),
        () => {
          const activeLocale = useLocale();
          const list = entries() ?? [];
          const f = filter();
          const shown = list.filter((e) => f === "all" || (e.status !== "open" && e.latestChangeRequest?.status === f));
          const weeks = new Map<string, TimeEntry[]>();
          for (const e of shown) {
            const ws = weekStart(localDate(e.startedAt, env.tz));
            weeks.set(ws, [...(weeks.get(ws) ?? []), e]);
          }
          if (!error() && weeks.size === 0) {
            return h("div", { class: "card" }, h("p", { class: "hintline" }, APP_COPY.noRecords));
          }
          return [...weeks.entries()].map(([ws, wlist]) => {
            const total = weekTotal(ws);
            return h(
              "div",
              { class: "card" },
              h(
                "div",
                { class: "sec-head" },
                h("h2", { dir: "ltr", class: "ltr-iso" }, weekRangeText(ws.slice(5), addDays(ws, 6).slice(5), activeLocale)),
                total !== null ? h("span", { class: "muted small" }, totalPrefix(fmtMinutes(total), activeLocale)) : null,
              ),
              h(
                "ul",
                { class: "list" },
                wlist.map((e) => {
                  const split = entrySplit(e, env.tz);
                  const tag = e.status === "open" ? null : isAdmin ? entryTag(null) : entryTag(e.latestChangeRequest);
                  return h(
                    "li",
                    { class: "click", "data-entry": e.id },
                    h(
                      "a",
                      { class: "row-link", href: "#/records/" + encodeURIComponent(e.id) },
                      h(
                        "div",
                        { class: "main" },
                        h("span", { class: "t" }, dayLabel(localDate(e.startedAt, env.tz))),
                        h("span", { class: "s" }, activeLocale === "ur" ? h("bdi", { dir: "ltr", class: "ltr-iso" }, rangeLabel(e.startedAt, e.endedAt, env.tz)) : rangeLabel(e.startedAt, e.endedAt, env.tz)),
                        h("span", { class: "proj-badges" }, h("span", { class: e.projectName ? "ptag" : "ptag none" }, e.projectName ?? APP_COPY.noProjectRecord)),
                      ),
                      h(
                        "div",
                        { class: "end" },
                        h("span", { class: "hours" }, e.durationMinutes !== null ? fmtMinutes(e.durationMinutes) : APP_COPY.runningTag),
                        e.isOvertime || tag || e.settled
                          ? h(
                              "span",
                              { class: "tag-row" },
                              SettledTag({ settled: e.settled }),
                              e.isOvertime ? Tag({ tone: "warn", children: APP_COPY.overtimeTag }) : null,
                              tag ? Tag({ tone: tag.tone, children: tag.text }) : null,
                            )
                          : null,
                      ),
                      split ? h("div", { class: "split-note" }, SplitIcon(), h("span", splitNote(split, env.tz))) : null,
                    ),
                  );
                }),
              ),
            );
          });
        },
        Show({
          when: () => nextCursor(),
          children: () =>
            h(
              "div",
              { class: "load-more" },
              h(
                "button",
                {
                  type: "button",
                  class: "btn ghost",
                  disabled: moreBusy,
                  "aria-busy": () => (moreBusy() ? "true" : null),
                  onClick: () => void loadMore(),
                },
                () => RANGE_COPY.loadMore,
              ),
            ),
        }),
        Show({ when: () => moreError(), children: (msg) => Notice({ children: h("span", msg) }) }),
        Show({ when: () => !error(), children: () => h("p", { class: "hintline" }, () => APP_COPY.recordsProjectHint) }),
      ],
    }),
  );
}

function crTimeDiffs(cr: ChangeRequest, entry: TimeEntry, tz: string) {
  const d = cr.proposedDiff as { startedAt?: string; endedAt?: string; isOvertime?: boolean };
  const rows: { k: string; before: string; after: string }[] = [];
  if (d.startedAt) rows.push({ k: APP_COPY.startLabel, before: hm(entry.startedAt, tz), after: hm(d.startedAt, tz) });
  if (d.endedAt) rows.push({ k: APP_COPY.endLabel, before: entry.endedAt ? hm(entry.endedAt, tz) : "—", after: hm(d.endedAt, tz) });
  if (typeof d.isOvertime === "boolean" && d.isOvertime !== Boolean(entry.isOvertime)) {
    rows.push({ k: APP_COPY.workType, before: workTypeLabel(entry.isOvertime), after: workTypeLabel(d.isOvertime) });
  }
  return rows;
}

export function RecordDetail({ id }: { id: string }) {
  const env = useEnv();
  const entry = signal<TimeEntry | null>(null);
  const cr = signal<ChangeRequest | null>(null);
  const revisions = signal<EntryRevision[]>([]);
  const workSchedule = signal<WorkScheduleResponse | null>(null);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const infoNotice = signal<LiveText | null>(null);
  const expiredNotice = signal<LiveText | null>(null);
  const voidExpired = signal(false);
  const sheet = signal(false);
  const voidSheet = signal(false);
  const projectArchived = signal(false);
  const busy = signal(false);
  const tick = useTick(15000);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    error.set(null);
    try {
      const [e] = await Promise.all([env.ts.getEntry(id), env.serverClock.isSynced ? Promise.resolve(null) : env.clock.status().catch(() => null)]);
      if (disposed) return;
      const [nextCr, adminProjects, revRes, sched] = await Promise.all([
        e.latestChangeRequest ? env.ts.getChangeRequest(e.latestChangeRequest.id).catch(() => null) : Promise.resolve(null),
        env.me.user.role === "admin" && e.projectId ? env.admin.projects().catch(() => null) : Promise.resolve(null),
        env.ts.entryRevisions(id).catch(() => ({ items: [] as EntryRevision[] })),
        env.ts.workSchedule().catch(() => null),
      ]);
      if (!disposed) batch(() => {
        entry.set(e);
        cr.set(nextCr);
        revisions.set(revRes.items);
        workSchedule.set(sched);
        projectArchived.set(Boolean(e.projectId && adminProjects?.projects.find((p) => p.id === e.projectId)?.status === "archived"));
      });
    } catch (e) {
      if (disposed) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };
  void load();

  const withdraw = async () => {
    const crId = cr.peek()?.id ?? entry.peek()?.latestChangeRequest?.id;
    if (!crId) return;
    busy.set(true);
    notice.set(null);
    try {
      await env.ts.withdrawChangeRequest(crId);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      notice.set(() => pageErrorText(e) ?? "");
      if (e instanceof ApiError && e.is("change_request_not_pending")) await load();
    } finally {
      busy.set(false);
    }
  };

  const selfVoid = async () => {
    const curEntry = entry.peek();
    if (!curEntry) return;
    busy.set(true);
    notice.set(null);
    expiredNotice.set(null);
    try {
      await env.ts.selfVoidEntry(curEntry.id, curEntry.version);
      voidSheet.set(false);
      env.navigate("#/records");
    } catch (e) {
      if (isRedirecting(e)) return;
      voidSheet.set(false);
      if (e instanceof ApiError && e.is("void_window_expired")) {
        voidExpired.set(true);
        expiredNotice.set(() => APP_COPY.voidWindowExpired);
      } else {
        notice.set(() => pageErrorText(e) ?? "");
        if (e instanceof ApiError && (e.is("version_conflict") || e.is("change_request_pending") || e.is("not_found") || e.is("validation_failed"))) {
          await load();
        }
      }
    } finally {
      busy.set(false);
    }
  };

  const adminVoid = async () => {
    const curEntry = entry.peek();
    if (!curEntry || busy.peek()) return;
    busy.set(true);
    notice.set(null);
    try {
      await env.admin.voidEntry(curEntry.id, ADMIN_COPY.defaultDeleteReason);
      env.navigate("#/records");
    } catch (e) {
      if (isRedirecting(e)) return;
      notice.set(() => pageErrorText(e) ?? "");
      if (e instanceof ApiError && (e.is("not_found") || e.is("validation_failed"))) await load();
    } finally {
      busy.set(false);
    }
  };

  return h("main", { class: "shell mid" }, () => {
    const activeLocale = useLocale();
    tick();
    const e = entry();
    const back = Back({ href: "#/records", children: APP_COPY.myRecords });
    if (!e || e.status === "void") {
      return [
        back,
        e
          ? Notice({ tone: "bad", children: APP_COPY.notFound })
          : error()
            ? LoadError({ text: error()!, onRetry: () => void load() })
            : Loading({}),
      ];
    }

    const tz = env.tz;
    const lcr = e.latestChangeRequest;
    const status = lcr?.status ?? null;
    const tag = e.status === "open" ? null : entryTag(lcr);
    const split = entrySplit(e, tz);
    const date = localDate(e.startedAt, tz);
    const endedMs = e.endedAt ? Date.parse(e.endedAt) : NaN;
    const deadlineMs = endedMs + SELF_VOID_WINDOW_MS;
    const within15m = Number.isFinite(endedMs) && serverNowMs(env) - endedMs <= SELF_VOID_WINDOW_MS;
    const canSelfVoid =
      !e.settled &&
      e.status === "closed" &&
      Number.isFinite(endedMs) &&
      status !== "pending" &&
      !voidExpired() &&
      !projectArchived();
    const curCr = cr();
    const reqCardHead = curCr
      ? h("div", { class: "sec-head" }, h("h2", APP_COPY.myChangeRequest), h("span", { class: "muted small" }, submittedStamp(stampLabel(curCr.createdAt, tz), activeLocale)))
      : null;
    const diffs = curCr
      ? h("div", { class: "diffs" }, crTimeDiffs(curCr, e, tz).map((r) => Diff({ beforeLabel: r.k, before: r.before, afterLabel: r.k, after: r.after })))
      : null;

    const isSettled = Boolean(e.settled);
    const canDirectEdit = !isSettled && Boolean(e.canDirectEdit) && e.status === "closed" && status !== "pending";
    return [
      expiredNotice() ? Notice({ children: h("span", expiredNotice()!) }) : null,
      infoNotice() ? Notice({ tone: "info", children: h("span", infoNotice()!) }) : null,
      isSettled ? Notice({ tone: "info", children: h("span", APP_COPY.recordSettledHint) }) : null,
      back,
      h(
        "div",
        { class: "head row" },
        h(
          "div",
          { class: "head" },
          h("h1", dayLabel(date)),
          h(
            "p",
            { class: "lede" },
            activeLocale === "ur" ? h("bdi", { dir: "ltr", class: "ltr-iso" }, rangeLabel(e.startedAt, e.endedAt, tz)) : rangeLabel(e.startedAt, e.endedAt, tz),
            e.durationMinutes !== null
              ? (activeLocale === "en-GB" || activeLocale === "hi" ? ", " : activeLocale === "ur" ? "، " : "，") + totalPrefix(fmtMinutes(e.durationMinutes), activeLocale)
              : "",
          ),
          h("div", { class: "proj-badges" }, h("span", { class: e.projectName ? "ptag" : "ptag none" }, e.projectName ?? APP_COPY.noProjectRecord)),
          e.source === "manual" || (e.source === "clock" && Date.parse(e.createdAt) - Date.parse(e.startedAt) > 120_000)
            ? h("p", { class: "entry-meta" }, h("span", APP_COPY.manualSourceMeta), h("span", submittedAtLine(stampLabel(e.createdAt, tz))))
            : null,
        ),
        e.settled || tag
          ? h(
              "span",
              { class: "tag-row" },
              SettledTag({ settled: e.settled, settlementId: e.settlementId, withLink: true }),
              tag ? Tag({ tone: tag.tone, children: tag.text }) : null,
            )
          : null,
      ),
      e.note ? h("section", { class: "card" }, h("h2", APP_COPY.noteSectionTitle), h("p", e.note)) : null,
      e.photos && e.photos.length > 0 ? PhotoGalleryCard({ photos: e.photos }) : null,
      split
        ? h(
            "div",
            { class: "card" },
            h("h2", APP_COPY.splitTitle),
            h("div", { class: "split-note" }, SplitIcon(), h("span", splitDetail(env.tz))),
            h("ul", { class: "list" }, split.map((p) => h("li", h("span", { class: "t" }, dayLabel(p.date)), h("span", { class: "hours" }, p.label)))),
          )
        : null,
      e.status === "open"
        ? h("div", { class: "card" }, h("p", { class: "hintline" }, APP_COPY.openRecord))
        : status === "pending"
          ? h(
              "div",
              { class: "card req", "data-state": "pending" },
              reqCardHead,
              diffs,
              curCr ? h("div", { class: "quote" }, curCr.reason) : null,
              AttachmentStrip({ attachments: curCr?.attachments }),
              h("p", { class: "hintline" }, APP_COPY.crWaitRecord),
              Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
              h(
                "div",
                { class: "actions" },
                h("button", { type: "button", class: "btn danger", disabled: busy, onClick: () => void withdraw() }, UndoIcon(), APP_COPY.withdraw),
                h("button", { type: "button", class: "btn ghost", "aria-disabled": "true", disabled: true }, APP_COPY.inReview),
              ),
            )
          : status === "rejected"
            ? h(
                "div",
                { class: "card req", "data-state": "rejected" },
                reqCardHead,
                diffs,
                curCr ? h("div", { class: "quote" }, curCr.reason) : null,
                AttachmentStrip({ attachments: curCr?.attachments }),
                Notice({
                  tone: "bad",
                  children: [h("b", APP_COPY.rejectedTitle), curCr?.reviewNote ? h("span", reasonLine(curCr.reviewNote, activeLocale)) : null],
                }),
                canSelfVoid && within15m ? h("p", { class: "hintline" }, selfVoidDeadlineLine(deadlineMs, tz)) : null,
                Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
                isSettled
                  ? null
                  : OvertimeSplitPanel({
                      entry: e,
                      workSchedule: workSchedule(),
                      onSplitDone: () => {
                        infoNotice.set(() => WORK_SCHEDULE_COPY.splitDone);
                        void load();
                      },
                      onRequestChange: () => {
                        infoNotice.set(null);
                        sheet.set(true);
                      },
                    }),
                h(
                  "div",
                  { class: "actions" },
                  isSettled ? null : h("button", { type: "button", class: "btn", onClick: () => { infoNotice.set(null); sheet.set(true); } }, canDirectEdit ? APP_COPY.editRecord : APP_COPY.requestAgain),
                  canSelfVoid
                    ? h("button", { type: "button", class: "btn danger", disabled: busy, onClick: () => voidSheet.set(true) }, APP_COPY.selfVoidAction)
                    : null,
                ),
              )
            : h(
                "div",
                { class: "card", "data-state": status ?? "none" },
                h(
                  "p",
                  { class: "hintline" },
                  canSelfVoid && within15m
                    ? selfVoidDeadlineLine(deadlineMs, tz)
                    : status === "withdrawn" && lcr
                      ? withdrawnLine(lcr.updatedAt, tz)
                      : canDirectEdit
                        ? APP_COPY.directEditHint
                        : APP_COPY.recordLocked,
                ),
                Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
                isSettled
                  ? null
                  : OvertimeSplitPanel({
                      entry: e,
                      workSchedule: workSchedule(),
                      onSplitDone: () => {
                        infoNotice.set(() => WORK_SCHEDULE_COPY.splitDone);
                        void load();
                      },
                      onRequestChange: () => {
                        infoNotice.set(null);
                        sheet.set(true);
                      },
                    }),
                h(
                  "div",
                  { class: "actions" },
                  isSettled ? null : h("button", { type: "button", class: "btn", onClick: () => { infoNotice.set(null); sheet.set(true); } }, canDirectEdit ? APP_COPY.editRecord : APP_COPY.requestChange),
                  canSelfVoid
                    ? h("button", { type: "button", class: "btn danger", disabled: busy, onClick: () => voidSheet.set(true) }, APP_COPY.selfVoidAction)
                    : null,
                ),
              ),
      RevisionHistoryCard({ revisions: revisions(), tz }),
      env.me.user.role === "admin" && !projectArchived()
        ? h(
            "div",
            { class: "card" },
            h(
              "div",
              { class: "danger-zone", style: "margin-top:0;padding-top:0;border-top:none" },
              h(
                "div",
                { class: "danger-zone-head" },
                h(
                  "div",
                  {},
                  h("p", { class: "danger-zone-title" }, () => ADMIN_COPY.deleteEntryTitle),
                  h("p", { class: "danger-zone-hint" }, () => ADMIN_COPY.deleteEntryHint),
                ),
                HoldButton({
                  label: () => ADMIN_COPY.holdToDeleteEntry,
                  danger: true,
                  disabled: () => busy(),
                  onConfirm: () => void adminVoid(),
                }),
              ),
            ),
          )
        : null,
      Show({
        when: () => sheet(),
        children: () =>
          EntryChangeSheet({
            entry: e,
            direct: canDirectEdit,
            onClose: () => sheet.set(false),
            onDirectSaved: () => {
              sheet.set(false);
              infoNotice.set(() => APP_COPY.recordUpdated);
              void load();
            },
            onSubmitted: (nextCr) => {
              sheet.set(false);
              if (nextCr) infoNotice.set(() => APP_COPY.crSubmittedWait);
              void load();
            },
          }),
      }),
      Show({
        when: () => voidSheet(),
        children: () =>
          Sheet({
            label: () => APP_COPY.selfVoidClosedTitle,
            onClose: () => { if (!busy.peek()) voidSheet.set(false); },
            children: [
              h("div", { class: "sheet-title" }, h("h2", () => APP_COPY.selfVoidClosedTitle)),
              h(
                "div",
                { class: "sbody" },
                h("p", selfVoidClosedBody(rangeLabel(e.startedAt, e.endedAt, tz), e.durationMinutes !== null ? fmtMinutes(e.durationMinutes) : null)),
              ),
              h(
                "div",
                { class: "actions end" },
                h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: () => voidSheet.set(false) }, () => APP_COPY.cancel),
                h("button", { type: "button", class: "btn danger", disabled: busy, onClick: () => void selfVoid() }, () => APP_COPY.selfVoidAction),
              ),
            ],
          }),
      }),
    ];
  });
}
