/**
 * Shared two-row date + time control for editing an existing time entry: admin 「改工时」 (EditEntry) and
 * employee 「申请修改」 (EntryChangeSheet). Each row (clock-in, clock-out) pairs a date input (~60%) with a time
 * input (~40%), so overnight and multi-day entries keep their real start and end dates.
 */
import { h, type Child, type Signal } from "signal-dom";
import { APP_COPY } from "./copy";
import { FieldMessage } from "./ui";
import { zonedToUtcMs } from "./time";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

/** UTC ms of a (YYYY-MM-DD, HH:MM) pair read as wall-clock time in tz; NaN when either part is missing or malformed. */
export function dateTimeToUtcMs(date: string, time: string, tz: string): number {
  if (!DATE_RE.test(date) || !TIME_RE.test(time)) return NaN;
  const ms = zonedToUtcMs(date, time.slice(0, 5), tz);
  return Number.isFinite(ms) ? ms : NaN;
}

let seq = 0;

function Row({
  label,
  dateLabel,
  timeLabel,
  date,
  time,
  error,
  hint,
  invalid,
  onEdit,
}: {
  label: string | (() => string);
  dateLabel: () => string;
  timeLabel: () => string;
  date: Signal<string>;
  time: Signal<string>;
  error?: () => Child;
  hint?: () => string | undefined;
  invalid?: () => boolean;
  onEdit?: () => void;
}) {
  const id = "app-dt-" + ++seq;
  const noteId = id + "-note";
  const isInvalid = () => (invalid ? invalid() : !!error?.());
  const bind = (s: Signal<string>) => (ev: Event) => {
    s.set((ev.target as HTMLInputElement).value);
    onEdit?.();
  };
  return h(
    "div",
    { class: () => (isInvalid() ? "fld err dt-row" : "fld dt-row") },
    h("span", { class: "dt-label", id: id + "-label" }, label),
    h(
      "div",
      { class: "dt-pair" },
      h("input", {
        id: id + "-date",
        type: "date",
        value: date,
        "aria-label": dateLabel,
        onInput: bind(date),
        onChange: bind(date),
        "aria-describedby": noteId,
        "aria-invalid": () => (isInvalid() ? "true" : null),
      }),
      h("input", {
        id: id + "-time",
        type: "time",
        step: "60",
        value: time,
        "aria-label": timeLabel,
        onInput: bind(time),
        onChange: bind(time),
        "aria-describedby": noteId,
        "aria-invalid": () => (isInvalid() ? "true" : null),
      }),
    ),
    () => {
      const err = error?.();
      if (err) return FieldMessage({ id: noteId, children: err });
      return h("div", { class: "hint", id: noteId }, hint?.() ?? "");
    },
  );
}

export function DateTimeRangeFields(p: {
  startLabel: string | (() => string);
  endLabel: string | (() => string);
  startDate: Signal<string>;
  startTime: Signal<string>;
  endDate: Signal<string>;
  endTime: Signal<string>;
  startError?: () => Child;
  endError?: () => Child;
  /** Called whenever any of the four inputs changes, so stale server/submit errors can be cleared. */
  onEdit?: () => void;
}) {
  return h(
    "div",
    { class: "dt-rows" },
    Row({
      label: p.startLabel,
      dateLabel: () => APP_COPY.startDate,
      timeLabel: () => (typeof p.startLabel === "function" ? p.startLabel() : p.startLabel),
      date: p.startDate,
      time: p.startTime,
      error: p.startError,
      onEdit: p.onEdit,
    }),
    Row({
      label: p.endLabel,
      dateLabel: () => APP_COPY.endDate,
      timeLabel: () => (typeof p.endLabel === "function" ? p.endLabel() : p.endLabel),
      date: p.endDate,
      time: p.endTime,
      error: p.endError,
      onEdit: p.onEdit,
    }),
  );
}
