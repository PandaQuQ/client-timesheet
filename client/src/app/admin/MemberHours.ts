import { employeeTimesheetXlsxHref, exportMonthXlsxLabel } from "../reimbursementV210";
import { Show, effect, h, onCleanup, signal } from "signal-dom";
import type { Project, TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY, splitNote, totalPrefix, weekRangeText } from "../copy";
import { serverToday, useEnv } from "../env";
import { pageErrorText } from "../errors";
import { entrySplit } from "../RecordsPage";
import { dayLabel, fmtMinutes, hm, localDate, rangeLabel } from "../time";
import { Back, entryTag, LoadError, Loading, Notice, SettledTag, Tag } from "../ui";
import { PayRatesCard } from "../PayRatesCard";
import { CustomRangeFields } from "../CustomRangeFields";
import { loadHistoryView, presetRange, RANGE_COPY, saveHistoryView, validateRange, type DateRange, type HistoryRange } from "../historyRange";
import { ADMIN_COPY, memberHoursTitle } from "./copy";
import { useLocale } from "../../locale";
import { M3_COPY } from "./m3copy";
import { Chips } from "./m3ui";
import { memberEntryHref } from "./ReviewPage";
import { settlementsHref } from "../SettlementsPage";
import type { LiveText } from "../errors";

export const memberHref = (userId: string) => "#/members/" + encodeURIComponent(userId);

type Range = Exclude<HistoryRange, "all">;
const rangeOf = (r: Range, today: string): DateRange => presetRange(r, today) ?? presetRange("week", today)!;
const byNewest = (a: TimeEntry, b: TimeEntry) => (a.startedAt < b.startedAt ? 1 : -1);

export function MemberHours({ userId }: { userId: string }) {
  const env = useEnv();
  const viewKey = "ts:history:member:" + env.me.user.id + ":" + userId;
  const saved = loadHistoryView<Range>(viewKey, ["week", "lastWeek", "month", "lastMonth", "custom"]);
  const today = serverToday(env);
  const initialKind: Range = saved?.range ?? "week";
  const initialRange: DateRange =
    initialKind === "custom" && saved?.custom ? saved.custom : rangeOf(initialKind, today);
  const range = signal<Range>(initialKind);
  const applied = signal<DateRange>(initialRange);
  const draft = signal<DateRange>(initialRange);
  const hint = signal<LiveText | null>(null);
  const nextCursor = signal<string | null>(null);
  const moreBusy = signal(false);
  const moreError = signal<LiveText | null>(null);
  const projects = signal<Project[]>([]);
  const projectFilter = signal(saved?.projectFilter ?? "");
  const data = signal<{ user: UserSummary | null; entries: TimeEntry[]; total: number; from: string; to: string } | null>(null);
  const error = signal<LiveText | null>(null);
  const totalsNotice = signal<"gone" | "generic" | null>(null);
  let seq = 0;
  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    const mine = ++seq;
    error.set(null);
    totalsNotice.set(null);
    moreError.set(null);
    const { from, to } = applied.peek();
    const pid = projectFilter.peek() || undefined;
    try {
      const totalsPromise = env.admin.totals([userId], from, to, pid);
      totalsPromise.catch(() => undefined);
      const [users, list, projRes] = await Promise.all([
        env.admin.users("all"),
        env.admin.entries(userId, from, to, undefined, pid),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
      ]);
      if (disposed || mine !== seq) return;
      projects.set(projRes.projects);
      const entries = list.items.filter((e) => e.status !== "void").sort(byNewest);
      const user = users.items.find((u) => u.id === userId) ?? null;
      let total: number;
      try {
        total = (await totalsPromise).grandTotalMinutes;
      } catch (e) {
        if (!(e instanceof ApiError && e.is("validation_failed") && e.details?.field === "userIds")) {
          const t = pageErrorText(e);
          if (t && !disposed && mine === seq) error.set(() => pageErrorText(e) ?? "");
          return;
        }
        totalsNotice.set(!userId || user ? "generic" : "gone");
        total = entries.reduce((n, x) => n + (x.durationMinutes ?? 0), 0);
      }
      if (disposed || mine !== seq) return;
      nextCursor.set(list.nextCursor);
      data.set({ user, entries, total, from, to });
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
    saveHistoryView(viewKey, {
      range: r,
      custom: r === "custom" ? cur : undefined,
      projectFilter: pid || undefined,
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
      if (cur.from !== r.from || cur.to !== r.to) applied.set(r);
    }
  };
  const pickRange = (r: Range) => {
    range.set(r);
    hint.set(null);
    if (r === "custom") {
      draft.set(applied.peek());
      return;
    }
    applied.set(rangeOf(r, serverToday(env)));
  };
  const changeDraft = (patch: Partial<DateRange>) => {
    const next = { ...draft.peek(), ...patch };
    draft.set(next);
    applyCustom(next);
  };

  const loadMore = async () => {
    const cur = nextCursor.peek();
    const d = data.peek();
    if (!cur || moreBusy.peek() || !d) return;
    const mine = seq;
    moreBusy.set(true);
    moreError.set(null);
    try {
      const list = await env.admin.entries(userId, d.from, d.to, cur, projectFilter.peek() || undefined);
      if (disposed || mine !== seq) return;
      const seen = new Set(d.entries.map((e) => e.id));
      const added = list.items.filter((e) => e.status !== "void" && !seen.has(e.id));
      data.set({ ...d, entries: [...d.entries, ...added].sort(byNewest) });
      nextCursor.set(list.nextCursor);
    } catch (e) {
      if (!disposed && mine === seq && pageErrorText(e)) moreError.set(() => APP_COPY.generic);
    } finally {
      moreBusy.set(false);
    }
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => ADMIN_COPY.membersTitle }),
    h(
      "div",
      { class: "head" },
      h("h1", { class: "title-tags" }, () => {
        useLocale();
        const d = data();
        const name = d?.user?.displayName ?? "";
        const off = d?.user?.status === "disabled";
        const deleted = d?.user?.status === "deleted";
        return [
          memberHoursTitle(name),
          off ? Tag({ tone: "warn", children: M3_COPY.disabledTag }) : null,
          deleted ? Tag({ tone: "deleted", children: M3_COPY.deletedTag }) : null,
        ];
      }),
      h(
        "div",
        { class: "actions" },
        h(
          "a",
          {
            class: "btn ghost sm",
            "data-export-xlsx": "admin",
            download: true,
            href: () => employeeTimesheetXlsxHref(userId, applied().from.slice(0, 7)),
          },
          () => exportMonthXlsxLabel(applied().from.slice(0, 7), useLocale()),
        ),
        h("a", { class: "btn settle-quick-link", href: settlementsHref(userId) }, () => {
          useLocale();
          return APP_COPY.settlementsNavBtn;
        }),
      ),
    ),
    Show({
      when: () => {
        const d = data();
        return d && d.user?.status === "disabled" && d.entries.some((e) => e.status === "open");
      },
      children: () => Notice({ icon: "warn", children: [h("b", () => M3_COPY.openEntry), h("span", () => M3_COPY.openEntryDisabled)] }),
    }),
    Chips<Range>({
      label: () => RANGE_COPY.rangeLabel,
      value: range,
      onChange: pickRange,
      options: () => {
        useLocale();
        return [
          ["week", ADMIN_COPY.thisWeek],
          ["lastWeek", ADMIN_COPY.lastWeek],
          ["month", ADMIN_COPY.thisMonth],
          ["lastMonth", RANGE_COPY.lastMonth],
          ["custom", RANGE_COPY.custom],
        ] as const;
      },
    }),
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
        h("span", { class: "flab", id: "mh-proj" }, () => APP_COPY.projectFilterLabel),
        h("div", { class: "fchips", role: "group", "aria-labelledby": "mh-proj" }, () => {
          useLocale();
          const pf = projectFilter();
          return [
            h("button", { type: "button", class: pf === "" ? "fchip on" : "fchip", "aria-pressed": String(pf === ""), onClick: () => projectFilter.set("") }, APP_COPY.allProjects),
            ...projects().map((p) => {
              const on = pf === p.id;
              return h("button", { type: "button", class: on ? "fchip on" : "fchip", "aria-pressed": String(on), onClick: () => projectFilter.set(p.id) }, p.name);
            }),
            h("button", { type: "button", class: pf === "none" ? "fchip on" : "fchip", "aria-pressed": String(pf === "none"), onClick: () => projectFilter.set("none") }, APP_COPY.noProjectRecord),
          ];
        }),
      ),
    ),
    () => {
      const l = useLocale();
      if (error()) return LoadError({ text: error()!, onRetry: () => void load() });
      const d = data();
      if (!d) return Loading({});
      const off = d.user?.status === "disabled";
      const tn = totalsNotice();
      return [
        tn
          ? Notice({
              children: [
                h("span", tn === "gone" ? ADMIN_COPY.userGone : APP_COPY.generic),
                " ",
                tn === "gone" ? h("button", { type: "button", class: "link", onClick: () => void load() }, ADMIN_COPY.refresh) : null,
              ],
            })
          : null,
        h(
          "div",
          { class: "card" },
          h(
            "div",
            { class: "sec-head" },
            h("h2", { dir: "ltr", class: "ltr-iso" }, weekRangeText(d.from.slice(5), d.to.slice(5))),
            h("span", { class: "muted small" }, totalPrefix(fmtMinutes(d.total))),
          ),
          d.entries.length === 0
            ? h("p", { class: "hintline" }, ADMIN_COPY.noEntries)
            : h(
                "ul",
                { class: "list" },
                d.entries.map((e) => {
                  const open = e.status === "open";
                  const tag = entryTag(e.latestChangeRequest);
                  const split = open ? null : entrySplit(e, env.tz);
                  return h(
                    "li",
                    { class: "stack-m" },
                    h(
                      "div",
                      { class: "main" },
                      h(
                        "span",
                        { class: "t" },
                        dayLabel(localDate(e.startedAt, env.tz)),
                        h(
                          "span",
                          { class: "tag-row" },
                          SettledTag({ settled: e.settled }),
                          e.isOvertime ? Tag({ tone: "warn", children: APP_COPY.overtimeTag }) : null,
                          open ? Tag({ tone: "warn", children: ADMIN_COPY.running }) : Tag({ tone: tag.tone, children: tag.text }),
                        ),
                      ),
                      h(
                        "span",
                        { class: "s" },
                        open && off
                          ? hm(e.startedAt, env.tz) + (l === "en-GB" || l === "hi" ? " – " : " 至 ") + M3_COPY.notOff
                          : rangeLabel(e.startedAt, e.endedAt, env.tz),
                        e.durationMinutes != null ? (l === "en-GB" || l === "hi" ? ", " : "，") + fmtMinutes(e.durationMinutes) : "",
                      ),
                      split ? h("span", { class: "s" }, splitNote(split, env.tz)) : null,
                      h("span", { class: "proj-badges" }, h("span", { class: e.projectName ? "ptag" : "ptag none" }, e.projectName ?? APP_COPY.noProjectRecord)),
                    ),
                    !open || off
                      ? h(
                          "div",
                          { class: "row-act" },
                          h(
                            "a",
                            {
                              class: "btn ghost sm",
                              href: memberEntryHref(userId, e.id),
                              "aria-label": ADMIN_COPY.edit + " " + dayLabel(localDate(e.startedAt, env.tz)),
                            },
                            ADMIN_COPY.edit,
                          ),
                        )
                      : null,
                  );
                }),
              ),
        ),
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
        PayRatesCard({ adminUserId: userId }),
      ];
    },
  );
}
