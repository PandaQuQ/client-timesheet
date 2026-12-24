import { Show, batch, h, onCleanup, signal } from "signal-dom";
import type { Id, MyProjectsResponse } from "@shared/contract";
import {
  SYSTEM_DEFAULT_WORK_SCHEDULE,
  type WorkSchedule,
  type WorkScheduleResponse,
  type Workday,
} from "../api/timesheet";
import { useLocale } from "../locale";
import { useEnv } from "./env";
import { isRedirecting, pageErrorText, type LiveText } from "./errors";
import { weekChars } from "./time";
import { Notice } from "./ui";
import { ALL_WORKDAYS } from "./workSchedule";
import { WORK_SCHEDULE_COPY } from "./workScheduleCopy";

function formatRange(s: WorkSchedule): string {
  return `${s.startTime} – ${s.endTime}`;
}

function validateSchedule(startTime: string, endTime: string, workdays: Workday[]): LiveText | null {
  if (!startTime || !endTime || startTime === endTime) return () => WORK_SCHEDULE_COPY.invalidSameTime;
  if (workdays.length === 0) return () => WORK_SCHEDULE_COPY.invalidNoWorkday;
  return null;
}

function toggleWorkday(list: Workday[], day: Workday): Workday[] {
  const has = list.includes(day);
  const next = has ? list.filter((d) => d !== day) : [...list, day];
  return next.sort((a, b) => a - b);
}

function WorkdayPicker({
  selected,
  disabled,
  onToggle,
}: {
  selected: () => Workday[];
  disabled: () => boolean;
  onToggle: (day: Workday) => void;
}) {
  return h(
    "div",
    { class: "ws-days", role: "group", "aria-label": () => WORK_SCHEDULE_COPY.workdays },
    () => {
      const chars = weekChars(useLocale());
      const cur = selected();
      return ALL_WORKDAYS.map((day, idx) => {
        const active = cur.includes(day);
        return h(
          "button",
          {
            type: "button",
            class: active ? "ws-day on" : "ws-day",
            "aria-pressed": String(active),
            disabled,
            onClick: () => onToggle(day),
          },
          chars[idx],
        );
      });
    },
  );
}

/**
 * v2.8 AccountPage section: "我的工作时间"
 * - Top: Personal default shift (start/end time pickers + workdays + Save / Reset to system default)
 * - Bottom: Compact list of user's assigned projects with inline expand editor (no stacked modals)
 */
export function WorkScheduleCard({
  onNotice,
}: {
  onNotice?: (n: { tone: "info" | "bad"; text: LiveText }) => void;
} = {}) {
  const env = useEnv();
  const ws = signal<WorkScheduleResponse | null>(null);
  const projects = signal<MyProjectsResponse["projects"]>([]);
  const loading = signal(true);
  const loadErr = signal<LiveText | null>(null);

  // Personal default editor state
  const defStart = signal<string>(SYSTEM_DEFAULT_WORK_SCHEDULE.startTime);
  const defEnd = signal<string>(SYSTEM_DEFAULT_WORK_SCHEDULE.endTime);
  const defDays = signal<Workday[]>([...SYSTEM_DEFAULT_WORK_SCHEDULE.workdays]);
  const defBusy = signal(false);
  const defErr = signal<LiveText | null>(null);

  // Per-project inline editor state (at most one expanded row at a time)
  const expandedProjectId = signal<Id | null>(null);
  const projStart = signal<string>(SYSTEM_DEFAULT_WORK_SCHEDULE.startTime);
  const projEnd = signal<string>(SYSTEM_DEFAULT_WORK_SCHEDULE.endTime);
  const projDays = signal<Workday[]>([...SYSTEM_DEFAULT_WORK_SCHEDULE.workdays]);
  const projBusy = signal(false);
  const projErr = signal<LiveText | null>(null);

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const syncDefaultForm = (data: WorkScheduleResponse) => {
    const base = data.defaultSchedule ?? data.systemFallback;
    defStart.set(base.startTime);
    defEnd.set(base.endTime);
    defDays.set([...base.workdays]);
  };

  const load = async () => {
    loading.set(true);
    loadErr.set(null);
    try {
      const [sched, projRes] = await Promise.all([
        env.ts.workSchedule(),
        env.ts.myProjects().catch(() => ({ projects: [] as MyProjectsResponse["projects"] })),
      ]);
      if (disposed) return;
      batch(() => {
        ws.set(sched);
        projects.set(projRes.projects.filter((p) => p.status !== "archived"));
        syncDefaultForm(sched);
        loading.set(false);
      });
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      batch(() => {
        loadErr.set(() => pageErrorText(e) ?? "");
        loading.set(false);
      });
    }
  };
  void load();

  const saveDefault = async (e: Event) => {
    e.preventDefault();
    if (defBusy.peek()) return;
    const err = validateSchedule(defStart.peek(), defEnd.peek(), defDays.peek());
    if (err) {
      defErr.set(err);
      return;
    }
    defBusy.set(true);
    defErr.set(null);
    try {
      const updated = await env.ts.updateWorkSchedule({
        schedule: {
          startTime: defStart.peek(),
          endTime: defEnd.peek(),
          workdays: [...defDays.peek()],
        },
      });
      if (disposed) return;
      batch(() => {
        ws.set(updated);
        syncDefaultForm(updated);
        defBusy.set(false);
      });
      onNotice?.({ tone: "info", text: () => WORK_SCHEDULE_COPY.savedDefault });
    } catch (err) {
      if (disposed || isRedirecting(err)) return;
      batch(() => {
        defErr.set(() => pageErrorText(err) ?? "");
        defBusy.set(false);
      });
    }
  };

  const resetDefault = async () => {
    if (defBusy.peek()) return;
    defBusy.set(true);
    defErr.set(null);
    try {
      const updated = await env.ts.updateWorkSchedule({ schedule: null });
      if (disposed) return;
      batch(() => {
        ws.set(updated);
        syncDefaultForm(updated);
        defBusy.set(false);
      });
      onNotice?.({ tone: "info", text: () => WORK_SCHEDULE_COPY.resetDefaultDone });
    } catch (err) {
      if (disposed || isRedirecting(err)) return;
      batch(() => {
        defErr.set(() => pageErrorText(err) ?? "");
        defBusy.set(false);
      });
    }
  };

  const toggleProjectRow = (projectId: Id) => {
    if (expandedProjectId.peek() === projectId) {
      expandedProjectId.set(null);
      projErr.set(null);
      return;
    }
    const cur = ws.peek();
    const ov = cur?.projectOverrides.find((o) => o.projectId === projectId)?.schedule;
    const base = ov ?? cur?.defaultSchedule ?? cur?.systemFallback ?? SYSTEM_DEFAULT_WORK_SCHEDULE;
    batch(() => {
      expandedProjectId.set(projectId);
      projStart.set(base.startTime);
      projEnd.set(base.endTime);
      projDays.set([...base.workdays]);
      projErr.set(null);
    });
  };

  const saveProject = async (projectId: Id, e: Event) => {
    e.preventDefault();
    if (projBusy.peek()) return;
    const err = validateSchedule(projStart.peek(), projEnd.peek(), projDays.peek());
    if (err) {
      projErr.set(err);
      return;
    }
    projBusy.set(true);
    projErr.set(null);
    try {
      const updated = await env.ts.updateProjectWorkSchedule(projectId, {
        schedule: {
          startTime: projStart.peek(),
          endTime: projEnd.peek(),
          workdays: [...projDays.peek()],
        },
      });
      if (disposed) return;
      batch(() => {
        ws.set(updated);
        expandedProjectId.set(null);
        projBusy.set(false);
      });
      onNotice?.({ tone: "info", text: () => WORK_SCHEDULE_COPY.savedProject });
    } catch (err) {
      if (disposed || isRedirecting(err)) return;
      batch(() => {
        projErr.set(() => pageErrorText(err) ?? "");
        projBusy.set(false);
      });
    }
  };

  const resetProject = async (projectId: Id) => {
    if (projBusy.peek()) return;
    projBusy.set(true);
    projErr.set(null);
    try {
      const updated = await env.ts.deleteProjectWorkSchedule(projectId);
      if (disposed) return;
      batch(() => {
        ws.set(updated);
        expandedProjectId.set(null);
        projBusy.set(false);
      });
      onNotice?.({ tone: "info", text: () => WORK_SCHEDULE_COPY.resetProjectDone });
    } catch (err) {
      if (disposed || isRedirecting(err)) return;
      batch(() => {
        projErr.set(() => pageErrorText(err) ?? "");
        projBusy.set(false);
      });
    }
  };

  return h(
    "section",
    { class: "card ws-card", "aria-labelledby": "acct-work-schedule", "data-testid": "work-schedule-card" },
    h("h2", { id: "acct-work-schedule" }, () => WORK_SCHEDULE_COPY.sectionTitle),
    h("p", { class: "note" }, () => WORK_SCHEDULE_COPY.sectionHint),
    Show({
      when: () => Boolean(loadErr()),
      children: () => Notice({ tone: "bad", children: () => loadErr()!() }),
    }),
    Show({
      when: () => !loading() && !loadErr(),
      children: () => [
        // 1. Personal Default Shift
        h(
          "form",
          { class: "ws-default", novalidate: true, onSubmit: (e: Event) => void saveDefault(e) },
          h(
            "div",
            { class: "ws-subhead" },
            h("h3", () => WORK_SCHEDULE_COPY.defaultTitle),
            Show({
              when: () => ws()?.defaultSchedule === null,
              children: () => h("span", { class: "ws-pill mute" }, () => WORK_SCHEDULE_COPY.usingSystemFallback),
            }),
          ),
          h("p", { class: "note" }, () => WORK_SCHEDULE_COPY.defaultHint),
          h(
            "div",
            { class: "ws-time-row" },
            h(
              "label",
              { class: "ws-time-fld" },
              h("span", () => WORK_SCHEDULE_COPY.startTime),
              h("input", {
                type: "time",
                dir: "ltr",
                "data-testid": "ws-default-start",
                value: defStart,
                disabled: defBusy,
                onInput: (e: Event) => defStart.set((e.target as HTMLInputElement).value),
                onChange: (e: Event) => defStart.set((e.target as HTMLInputElement).value),
              }),
            ),
            h(
              "label",
              { class: "ws-time-fld" },
              h("span", () => WORK_SCHEDULE_COPY.endTime),
              h("input", {
                type: "time",
                dir: "ltr",
                "data-testid": "ws-default-end",
                value: defEnd,
                disabled: defBusy,
                onInput: (e: Event) => defEnd.set((e.target as HTMLInputElement).value),
                onChange: (e: Event) => defEnd.set((e.target as HTMLInputElement).value),
              }),
            ),
          ),
          WorkdayPicker({
            selected: defDays,
            disabled: defBusy,
            onToggle: (d) => defDays.set(toggleWorkday(defDays.peek(), d)),
          }),
          Show({
            when: () => Boolean(defErr()),
            children: () => Notice({ tone: "bad", children: () => defErr()!() }),
          }),
          h(
            "div",
            { class: "actions" },
            h(
              "button",
              { type: "submit", class: "btn sm", "data-testid": "ws-default-save", disabled: defBusy },
              () => (defBusy() ? WORK_SCHEDULE_COPY.saving : WORK_SCHEDULE_COPY.save),
            ),
            Show({
              when: () => ws()?.defaultSchedule !== null,
              children: () =>
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn ghost sm",
                    "data-testid": "ws-default-reset",
                    disabled: defBusy,
                    onClick: () => void resetDefault(),
                  },
                  () => WORK_SCHEDULE_COPY.resetToSystem,
                ),
            }),
          ),
        ),

        // 2. Per-Project Custom Overrides
        h(
          "div",
          { class: "ws-projects" },
          h("h3", () => WORK_SCHEDULE_COPY.projectTitle),
          h("p", { class: "note" }, () => WORK_SCHEDULE_COPY.projectHint),
          () => {
            useLocale();
            const list = projects();
            const cur = ws();
            const openId = expandedProjectId();
            if (list.length === 0) {
              return h("p", { class: "hintline" }, WORK_SCHEDULE_COPY.noProjects);
            }
            return h(
              "ul",
              { class: "ws-proj-list" },
              list.map((proj) => {
                const ov = cur?.projectOverrides.find((o) => o.projectId === proj.id);
                const isOpen = openId === proj.id;
                return h(
                  "li",
                  { class: isOpen ? "ws-proj-item open" : "ws-proj-item", "data-project-id": proj.id },
                  h(
                    "button",
                    {
                      type: "button",
                      class: "ws-proj-row",
                      "aria-expanded": String(isOpen),
                      onClick: () => toggleProjectRow(proj.id),
                    },
                    h("span", { class: "ws-proj-name" }, proj.name),
                    ov
                      ? h("span", { class: "ws-pill custom num", dir: "ltr" }, formatRange(ov.schedule))
                      : h("span", { class: "ws-pill mute" }, WORK_SCHEDULE_COPY.followDefault),
                  ),
                  isOpen
                    ? h(
                        "form",
                        {
                          class: "ws-proj-editor",
                          novalidate: true,
                          onSubmit: (e: Event) => void saveProject(proj.id, e),
                        },
                        h(
                          "div",
                          { class: "ws-time-row" },
                          h(
                            "label",
                            { class: "ws-time-fld" },
                            h("span", () => WORK_SCHEDULE_COPY.startTime),
                            h("input", {
                              type: "time",
                              dir: "ltr",
                              "data-testid": "ws-proj-start",
                              value: projStart,
                              disabled: projBusy,
                              onInput: (e: Event) => projStart.set((e.target as HTMLInputElement).value),
                              onChange: (e: Event) => projStart.set((e.target as HTMLInputElement).value),
                            }),
                          ),
                          h(
                            "label",
                            { class: "ws-time-fld" },
                            h("span", () => WORK_SCHEDULE_COPY.endTime),
                            h("input", {
                              type: "time",
                              dir: "ltr",
                              "data-testid": "ws-proj-end",
                              value: projEnd,
                              disabled: projBusy,
                              onInput: (e: Event) => projEnd.set((e.target as HTMLInputElement).value),
                              onChange: (e: Event) => projEnd.set((e.target as HTMLInputElement).value),
                            }),
                          ),
                        ),
                        WorkdayPicker({
                          selected: projDays,
                          disabled: projBusy,
                          onToggle: (d) => projDays.set(toggleWorkday(projDays.peek(), d)),
                        }),
                        Show({
                          when: () => Boolean(projErr()),
                          children: () => Notice({ tone: "bad", children: () => projErr()!() }),
                        }),
                        h(
                          "div",
                          { class: "actions" },
                          h(
                            "button",
                            { type: "submit", class: "btn sm", "data-testid": "ws-proj-save", disabled: projBusy },
                            () => (projBusy() ? WORK_SCHEDULE_COPY.saving : WORK_SCHEDULE_COPY.save),
                          ),
                          ov
                            ? h(
                                "button",
                                {
                                  type: "button",
                                  class: "btn ghost sm",
                                  "data-testid": "ws-proj-reset",
                                  disabled: projBusy,
                                  onClick: () => void resetProject(proj.id),
                                },
                                () => WORK_SCHEDULE_COPY.resetProject,
                              )
                            : null,
                          h(
                            "button",
                            {
                              type: "button",
                              class: "btn ghost sm",
                              disabled: projBusy,
                              onClick: () => expandedProjectId.set(null),
                            },
                            () => WORK_SCHEDULE_COPY.cancel,
                          ),
                        ),
                      )
                    : null,
                );
              }),
            );
          },
        ),
      ],
    }),
  );
}
