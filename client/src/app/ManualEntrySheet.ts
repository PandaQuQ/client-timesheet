import { Show, h, signal } from "signal-dom";
import { MANUAL_ENTRY_LOOKBACK_DAYS, MANUAL_ENTRY_MAX_MINUTES, type MyProjectsResponse, type TimeEntry } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, totalPrefix } from "./copy";
import { useLocale } from "../locale";
import { serverNowMs, useEnv } from "./env";
import { failedField, isRedirecting, pageErrorText, v112TimeErrorText } from "./errors";
import { PhotoUploader, type PendingPhoto } from "./PhotoProofs";
import { fmtMinutes, hm, localDate, toIsoMinute, zonedToUtcMs } from "./time";
import { FieldMessage, Notice, Sheet , WorkTypeSeg } from "./ui";
import type { LiveText } from "./errors";

export type EntrySheetMode = "manual" | "customClock";

const LOOKBACK_MS = MANUAL_ENTRY_LOOKBACK_DAYS * 86_400_000;
const MAX_DURATION_MS = MANUAL_ENTRY_MAX_MINUTES * 60_000;

function parseDateTime(date: string, time: string, tz: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return NaN;
  return zonedToUtcMs(date, time, tz);
}

export function ManualEntrySheet({
  initialMode,
  openEntry,
  projects = [],
  selectedProjectId = null,
  onClose,
  onSaved,
}: {
  initialMode: EntrySheetMode;
  openEntry: TimeEntry | null;
  projects?: MyProjectsResponse["projects"];
  selectedProjectId?: string | null;
  onClose(): void;
  onSaved(): void;
}) {
  const env = useEnv();
  const tz = env.tz;
  const nowInit = serverNowMs(env);
  const defaultDate = localDate(nowInit, tz);
  const defaultEndTime = hm(nowInit, tz);
  const defaultStartMs = nowInit - 60 * 60_000;
  const defaultStartDate = localDate(defaultStartMs, tz);
  const defaultStartTime = hm(defaultStartMs, tz);

  const mode = signal<EntrySheetMode>(initialMode);
  const projectId = signal<string>(selectedProjectId ?? projects[0]?.id ?? "");
  const isOvertime = signal(false);
  const startDate = signal(defaultStartDate);
  const startTime = signal(defaultStartTime);
  const endDate = signal(defaultDate);
  const endTime = signal(defaultEndTime);
  const note = signal("");
  const photos = signal<PendingPhoto[]>([]);
  const fieldErrors = signal<{ start?: LiveText; end?: LiveText }>({});
  const notice = signal<LiveText | null>(null);
  const busy = signal(false);
  const countdown = useCountdown(env.now);

  const isCustomClockOut = () => mode() === "customClock" && openEntry !== null;
  const isCustomClockIn = () => mode() === "customClock" && openEntry === null;
  const title = () => (mode() === "manual" ? APP_COPY.manualSheetTitle : APP_COPY.customClockTitle);

  const startMs = () =>
    isCustomClockOut() && openEntry ? Date.parse(openEntry.startedAt) : parseDateTime(startDate(), startTime(), tz);
  const endMs = () => (isCustomClockIn() ? NaN : parseDateTime(endDate(), endTime(), tz));
  const durationMinutes = () => {
    const s = startMs();
    const e = endMs();
    return Number.isFinite(s) && Number.isFinite(e) && e > s ? Math.round((e - s) / 60_000) : null;
  };
  const uploading = () => photos().some((p) => p.status === "uploading");

  const switchMode = (next: EntrySheetMode) => {
    mode.set(next);
    fieldErrors.set({});
    notice.set(null);
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    if (busy.peek() || uploading() || countdown.locked) return;
    const m = mode.peek();
    const sMs = startMs();
    const eMs = endMs();
    const nowMinute = Math.floor(serverNowMs(env) / 60_000) * 60_000;
    const minMs = nowMinute - LOOKBACK_MS;
    const nextErr: { start?: LiveText; end?: LiveText } = {};

    if (m === "manual") {
      if (!Number.isFinite(sMs)) nextErr.start = () => APP_COPY.fieldInvalid;
      else if (sMs > nowMinute) nextErr.start = () => APP_COPY.futureTime;
      else if (sMs < minMs) nextErr.start = () => APP_COPY.beforeLookback;

      if (!Number.isFinite(eMs)) nextErr.end = () => APP_COPY.fieldInvalid;
      else if (eMs > nowMinute) nextErr.end = () => APP_COPY.futureTime;
      else if (eMs < minMs) nextErr.end = () => APP_COPY.beforeLookback;
      else if (Number.isFinite(sMs) && eMs <= sMs) nextErr.end = () => APP_COPY.endBeforeStartV112;
      else if (Number.isFinite(sMs) && eMs - sMs > MAX_DURATION_MS) nextErr.end = () => APP_COPY.entryTooLong;
    } else if (openEntry === null) {
      if (!Number.isFinite(sMs)) nextErr.start = () => APP_COPY.fieldInvalid;
      else if (sMs > nowMinute) nextErr.start = () => APP_COPY.futureTime;
      else if (sMs < minMs) nextErr.start = () => APP_COPY.beforeLookback;
    } else {
      if (!Number.isFinite(eMs)) nextErr.end = () => APP_COPY.fieldInvalid;
      else if (eMs > nowMinute) nextErr.end = () => APP_COPY.futureTime;
      else if (eMs < minMs) nextErr.end = () => APP_COPY.beforeLookback;
      else if (eMs <= sMs) nextErr.end = () => APP_COPY.endBeforeStartV112;
      else if (eMs - sMs > MAX_DURATION_MS) nextErr.end = () => APP_COPY.entryTooLong;
    }

    fieldErrors.set(nextErr);
    notice.set(null);
    if (Object.keys(nextErr).length > 0) return;

    busy.set(true);
    try {
      const readyPhotoIds = photos
        .peek()
        .filter((p): p is PendingPhoto & { fileId: string } => p.status === "ready" && typeof p.fileId === "string")
        .map((p) => p.fileId);
      const trimmedNote = note.peek().trim();
      const photoPart = readyPhotoIds.length > 0 ? { photoIds: readyPhotoIds } : {};
      const notePart = trimmedNote ? { note: trimmedNote } : {};
      const pid = projectId.peek();

      if (m === "manual") {
        if (!pid) {
          notice.set(() => APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.manualEntry({
          startedAt: toIsoMinute(sMs),
          endedAt: toIsoMinute(eMs),
          projectId: pid,
          isOvertime: isOvertime.peek(),
          ...notePart,
          ...photoPart,
        });
      } else if (openEntry === null) {
        if (!pid) {
          notice.set(() => APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.clockIn({
          at: toIsoMinute(sMs),
          projectId: pid,
          ...notePart,
          ...photoPart,
        });
      } else {
        await env.clock.clockOut({
          at: toIsoMinute(eMs),
          ...notePart,
          ...photoPart,
        });
      }
      onSaved();
    } catch (e) {
      if (isRedirecting(e)) return;
      if (e instanceof ApiError && e.is("too_many_attempts")) {
        countdown.start(e.retryAfterSeconds);
      } else if (e instanceof ApiError && e.is("entry_overlap")) {
        notice.set(() => APP_COPY.entryOverlap);
      } else if (e instanceof ApiError && e.is("entry_too_short")) {
        fieldErrors.set({ end: () => APP_COPY.endBeforeStartV112 });
      } else if (e instanceof ApiError && e.is("validation_failed")) {
        const f = failedField(e);
        if (f === "startedAt" || (f === "at" && isCustomClockIn())) {
          fieldErrors.set({ start: () => v112TimeErrorText(e) });
        } else if (f === "endedAt" || (f === "at" && isCustomClockOut())) {
          fieldErrors.set({ end: () => v112TimeErrorText(e) });
        } else if (f === "photoIds") {
          notice.set(() => APP_COPY.photoTooMany);
        } else {
          notice.set(() => v112TimeErrorText(e));
        }
      } else {
        notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busy.set(false);
    }
  };

  return Sheet({
    label: title,
    onClose: () => {
      if (!busy.peek()) onClose();
    },
    children: [
      h("div", { class: "sheet-title" }, h("h2", title)),
      h(
        "form",
        { class: "sheet-form", novalidate: true, onSubmit: (e: Event) => void submit(e) },
        h(
          "div",
          { class: "sbody" },
          h(
            "div",
            { class: "seg", role: "tablist", "aria-label": () => APP_COPY.manualSheetTitle },
            h(
              "button",
              {
                type: "button",
                role: "tab",
                "aria-selected": () => String(mode() === "customClock"),
                class: () => (mode() === "customClock" ? "on" : ""),
                onClick: () => switchMode("customClock"),
              },
              () => (openEntry ? APP_COPY.modeCustomClockOut : APP_COPY.modeCustomClockIn),
            ),
            h(
              "button",
              {
                type: "button",
                role: "tab",
                "aria-selected": () => String(mode() === "manual"),
                class: () => (mode() === "manual" ? "on" : ""),
                onClick: () => switchMode("manual"),
              },
              () => APP_COPY.modeManualRange,
            ),
          ),
          Show({
            when: () => !isCustomClockOut(),
            children: () =>
              h(
                "div",
                { class: () => (fieldErrors().start ? "fld err" : "fld") },
                h(
                  "div",
                  { class: "pair" },
                  h(
                    "div",
                    { class: "fld" },
                    h("label", { for: "m-sd" }, () => APP_COPY.startDate),
                    h("input", {
                      id: "m-sd",
                      type: "date",
                      value: startDate,
                      "aria-invalid": () => (fieldErrors().start ? "true" : null),
                      onInput: (e: Event) => startDate.set((e.target as HTMLInputElement).value),
                      onChange: (e: Event) => startDate.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "fld" },
                    h("label", { for: "m-st" }, () => APP_COPY.startTime),
                    h("input", {
                      id: "m-st",
                      type: "time",
                      step: "60",
                      value: startTime,
                      "aria-invalid": () => (fieldErrors().start ? "true" : null),
                      onInput: (e: Event) => startTime.set((e.target as HTMLInputElement).value),
                      onChange: (e: Event) => startTime.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                ),
                Show({
                  when: () => fieldErrors().start,
                  keyed: true,
                  children: (err) => FieldMessage({ id: "m-start-err", children: err }),
                }),
              ),
          }),
          Show({
            when: () => isCustomClockOut() && openEntry,
            children: (oe) =>
              h("p", { class: "hint" }, () => {
                const l = useLocale();
                const dt = localDate(oe.startedAt, tz) + " " + hm(oe.startedAt, tz);
                if (l === "en-GB") return "Current shift started " + dt + ".";
                if (l === "hi") return "वर्तमान शिफ़्ट " + dt + " को शुरू हुई।";
                if (l === "ur") return "موجودہ شفٹ " + dt + " پر شروع ہوئی۔";
                if (l === "zh-HK") return "目前班次由 " + dt + " 開始。";
                return "当前班次从 " + dt + " 开始。";
              }),
          }),
          Show({
            when: () => !isCustomClockIn(),
            children: () =>
              h(
                "div",
                { class: () => (fieldErrors().end ? "fld err" : "fld") },
                h(
                  "div",
                  { class: "pair" },
                  h(
                    "div",
                    { class: "fld" },
                    h("label", { for: "m-ed" }, () => APP_COPY.endDate),
                    h("input", {
                      id: "m-ed",
                      type: "date",
                      value: endDate,
                      "aria-invalid": () => (fieldErrors().end ? "true" : null),
                      onInput: (e: Event) => endDate.set((e.target as HTMLInputElement).value),
                      onChange: (e: Event) => endDate.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "fld" },
                    h("label", { for: "m-et" }, () => APP_COPY.endTime),
                    h("input", {
                      id: "m-et",
                      type: "time",
                      step: "60",
                      value: endTime,
                      "aria-invalid": () => (fieldErrors().end ? "true" : null),
                      onInput: (e: Event) => endTime.set((e.target as HTMLInputElement).value),
                      onChange: (e: Event) => endTime.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                ),
                Show({
                  when: () => fieldErrors().end,
                  keyed: true,
                  children: (err) => FieldMessage({ id: "m-end-err", children: err }),
                }),
              ),
          }),
          Show({
            when: () => !isCustomClockIn(),
            children: () =>
              h(
                "div",
                { class: "dur-summary" },
                h("span", { class: "lbl" }, () => APP_COPY.estimatedDuration),
                h("span", { class: "val" }, () => {
                  const d = durationMinutes();
                  return d !== null ? totalPrefix(fmtMinutes(d), useLocale()) : "—";
                }),
              ),
          }),
          h("p", { class: "hint" }, () => APP_COPY.manualRuleHint),
          Show({
            when: () => isCustomClockOut() && openEntry,
            children: (oe) =>
              h(
                "div",
                { class: "fld" },
                h("span", { class: "lab" }, () => APP_COPY.projectRowLabel),
                h("div", { class: "proj-badges" }, h("span", { class: oe.projectName ? "ptag" : "ptag none" }, () => oe.projectName ?? APP_COPY.noProjectRecord)),
              ),
            fallback: () =>
              h(
                "div",
                { class: "fld" },
                h("span", { class: "lab", id: "m-proj-lab" }, () => APP_COPY.projectRowLabel),
                projects.length === 0
                  ? h("p", { class: "hint" }, () => APP_COPY.noAssignedProjects)
                  : projects.length === 1
                    ? h("div", { class: "proj-badges" }, h("span", { class: "ptag" }, projects[0].name))
                    : h(
                        "div",
                        { class: "fchips", role: "group", "aria-labelledby": "m-proj-lab" },
                        projects.map((p) =>
                          h(
                            "button",
                            {
                              type: "button",
                              class: () => (p.id === projectId() ? "fchip on" : "fchip"),
                              "aria-pressed": () => String(p.id === projectId()),
                              onClick: () => projectId.set(p.id),
                            },
                            p.name,
                          ),
                        ),
                      ),
              ),
          }),
          Show({
            when: () => !isCustomClockOut(),
            children: () =>
              h(
                "div",
                { class: "fld" },
                h("span", { class: "lab" }, () => APP_COPY.workType),
                WorkTypeSeg({
                  value: isOvertime,
                  onChange: (v) => isOvertime.set(v),
                  disabled: busy,
                }),
              ),
          }),
          h(
            "div",
            { class: "fld" },
            h("label", { for: "m-note" }, () => APP_COPY.noteOptionalLabel),
            h("input", {
              id: "m-note",
              type: "text",
              maxlength: "500",
              value: note,
              placeholder: () => APP_COPY.notePlaceholder,
              onInput: (e: Event) => note.set((e.target as HTMLInputElement).value),
              onChange: (e: Event) => note.set((e.target as HTMLInputElement).value),
            }),
          ),
          PhotoUploader({
            photos,
            onChange: (fn) => photos.update(fn),
            uploadFile: env.ts.uploadFile,
            existingPhotos: () => (isCustomClockOut() && openEntry ? openEntry.photos ?? [] : []),
            disabled: busy,
            showHint: false,
            inputId: "m-photo-input",
          }),
          Show({
            when: () => countdown.locked,
            children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
          }),
          Show({ when: () => notice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
        ),
        h(
          "div",
          { class: "actions end" },
          h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: onClose }, () => APP_COPY.cancel),
          h(
            "button",
            {
              type: "submit",
              class: "btn",
              disabled: () => busy() || uploading() || countdown.locked || (!isCustomClockOut() && !projectId()),
              "aria-busy": () => (busy() ? "true" : null),
            },
            () => APP_COPY.saveRecord,
          ),
        ),
      ),
    ],
  });
}
