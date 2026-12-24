import { Show, batch, h, signal } from "signal-dom";
import type { TimeEntry } from "@shared/contract";
import { ApiError } from "../api/errors";
import type {
  SplitOvertimeResponse,
  SplitOvertimeSegmentKind,
  WorkScheduleResponse,
} from "../api/timesheet";
import { useLocale } from "../locale";
import { useEnv } from "./env";
import { isRedirecting, pageErrorText, type LiveText } from "./errors";
import { fmtMinutes, rangeLabel } from "./time";
import { Notice, Tag } from "./ui";
import { canOfferOvertimeSplit } from "./workSchedule";
import { WORK_SCHEDULE_COPY } from "./workScheduleCopy";

function kindLabel(kind: SplitOvertimeSegmentKind): string {
  switch (kind) {
    case "early_overtime":
      return WORK_SCHEDULE_COPY.kindEarlyOvertime;
    case "regular":
      return WORK_SCHEDULE_COPY.kindRegular;
    case "late_overtime":
      return WORK_SCHEDULE_COPY.kindLateOvertime;
    case "non_workday_overtime":
      return WORK_SCHEDULE_COPY.kindNonWorkdayOvertime;
  }
}

/**
 * Reusable inline "一键分割加班" trigger + preview + confirmation panel.
 * Used on ClockPage (today's closed segments) and RecordsPage (EntryDetail).
 */
export function OvertimeSplitPanel({
  entry,
  workSchedule,
  skipClientScheduleCheck = false,
  onSplitDone,
  onRequestChange,
}: {
  entry: TimeEntry;
  workSchedule: WorkScheduleResponse | null;
  skipClientScheduleCheck?: boolean;
  onSplitDone: () => void;
  onRequestChange?: () => void;
}) {
  const env = useEnv();
  const tz = env.tz;

  const eligible = skipClientScheduleCheck
    ? entry.status === "closed" &&
      Boolean(entry.endedAt) &&
      !entry.settled &&
      !entry.isOvertime &&
      entry.latestChangeRequest?.status !== "pending"
    : canOfferOvertimeSplit(entry, workSchedule, tz);
  if (!eligible) {
    return null;
  }

  const preview = signal<SplitOvertimeResponse | null>(null);
  const loading = signal(false);
  const executing = signal(false);
  const error = signal<LiveText | null>(null);
  const needsChangeRequest = signal(false);

  const isAdmin = env.me.user.role === "admin";
  const canDirectSplit = () => isAdmin || Boolean(entry.canDirectEdit);

  const openPreview = async () => {
    if (loading.peek()) return;
    batch(() => {
      loading.set(true);
      error.set(null);
      needsChangeRequest.set(false);
    });
    try {
      const res = await env.ts.splitOvertime(entry.id, {
        dryRun: true,
        expectedVersion: entry.version,
      });
      batch(() => {
        preview.set(res);
        loading.set(false);
      });
    } catch (e) {
      if (isRedirecting(e)) return;
      batch(() => {
        error.set(() => pageErrorText(e) ?? "");
        loading.set(false);
      });
    }
  };

  const executeSplit = async () => {
    if (executing.peek()) return;
    batch(() => {
      executing.set(true);
      error.set(null);
    });
    try {
      await env.ts.splitOvertime(entry.id, {
        dryRun: false,
        expectedVersion: entry.version,
      });
      batch(() => {
        preview.set(null);
        executing.set(false);
      });
      onSplitDone();
    } catch (e) {
      if (isRedirecting(e)) return;
      if (e instanceof ApiError && e.is("direct_edit_not_allowed")) {
        batch(() => {
          needsChangeRequest.set(true);
          executing.set(false);
        });
        return;
      }
      batch(() => {
        error.set(() => pageErrorText(e) ?? "");
        executing.set(false);
      });
    }
  };

  const cancel = () => {
    batch(() => {
      preview.set(null);
      error.set(null);
      needsChangeRequest.set(false);
    });
  };

  return h(
    "div",
    { class: "ws-split-wrap", "data-testid": "overtime-split-panel" },
    Show({
      when: () => !preview(),
      children: () =>
        h(
          "button",
          {
            type: "button",
            class: "btn ghost sm ws-split-btn",
            "data-testid": "overtime-split-trigger",
            disabled: loading,
            onClick: () => void openPreview(),
          },
          () => (loading() ? WORK_SCHEDULE_COPY.splitting : WORK_SCHEDULE_COPY.splitBtn),
        ),
    }),
    Show({
      when: () => Boolean(error()),
      children: () => Notice({ tone: "bad", children: () => error()!() }),
    }),
    Show({
      when: () => preview(),
      children: (pv) =>
        h(
          "div",
          { class: "ws-split-preview", "data-testid": "overtime-split-preview" },
          h("p", { class: "ws-split-title" }, () => WORK_SCHEDULE_COPY.splitPreviewTitle),
          h("ul", { class: "ws-split-list" }, () => {
            useLocale();
            return pv.segments.map((seg) =>
              h(
                "li",
                { class: "ws-split-seg" },
                h(
                  "span",
                  { class: "ws-split-range num", dir: "ltr" },
                  rangeLabel(seg.startedAt, seg.endedAt, tz),
                ),
                h("span", { class: "ws-split-kind" }, kindLabel(seg.kind)),
                h("span", { class: "ws-split-dur num" }, fmtMinutes(seg.durationMinutes)),
                Tag({
                  tone: seg.isOvertime ? "warn" : "ok",
                  children: seg.isOvertime ? WORK_SCHEDULE_COPY.tagOvertime : WORK_SCHEDULE_COPY.tagRegular,
                }),
              ),
            );
          }),
          h("p", { class: "note" }, () => WORK_SCHEDULE_COPY.splitMetaNote),
          Show({
            when: () => !canDirectSplit() || needsChangeRequest(),
            children: () => Notice({ tone: "info", children: () => WORK_SCHEDULE_COPY.splitPastDayHint }),
          }),
          h(
            "div",
            { class: "actions" },
            Show({
              when: () => canDirectSplit() && !needsChangeRequest(),
              children: () =>
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn sm",
                    "data-testid": "overtime-split-confirm",
                    disabled: executing,
                    onClick: () => void executeSplit(),
                  },
                  () => (executing() ? WORK_SCHEDULE_COPY.splitExecuting : WORK_SCHEDULE_COPY.splitExecute),
                ),
              fallback: () =>
                onRequestChange
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "btn sm",
                        "data-testid": "overtime-split-request-change",
                        onClick: () => {
                          cancel();
                          onRequestChange();
                        },
                      },
                      () => WORK_SCHEDULE_COPY.splitRequestChange,
                    )
                  : null,
            }),
            h(
              "button",
              {
                type: "button",
                class: "btn ghost sm",
                "data-testid": "overtime-split-cancel",
                disabled: executing,
                onClick: cancel,
              },
              () => WORK_SCHEDULE_COPY.cancel,
            ),
          ),
        ),
    }),
  );
}
