import { useState, type FormEvent } from "react";
import { MANUAL_ENTRY_LOOKBACK_DAYS, MANUAL_ENTRY_MAX_MINUTES, type MyProjectsResponse, type TimeEntry } from "@shared/contract";
import { ApiError } from "../api/errors";
import { useCountdown } from "../auth/countdown";
import { APP_COPY, totalPrefix, useAppCopy } from "./copy";
import { useLocale } from "../locale";
import { serverNowMs, useEnv } from "./env";
import { failedField, isRedirecting, pageErrorText, v112TimeErrorText } from "./errors";
import { PhotoUploader, type PendingPhoto } from "./PhotoProofs";
import { fmtMinutes, hm, localDate, toIsoMinute, zonedToUtcMs } from "./time";
import { FieldMessage, Notice, Sheet } from "./ui";

export type EntrySheetMode = "manual" | "customClock";

const LOOKBACK_MS = MANUAL_ENTRY_LOOKBACK_DAYS * 86_400_000;
const MAX_DURATION_MS = MANUAL_ENTRY_MAX_MINUTES * 60_000;

function parseDateTime(date: string, time: string, tz: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return NaN;
  return zonedToUtcMs(date, time, tz);
}

/**
 * Single-layer sheet for v1.12 custom clock-in/clock-out time & manual entry (v112-38b).
 * Mobile: bottom drawer with grab handle (body.sheet-open hides bottom nav). Desktop: centered 0px dialog.
 */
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
  const activeLocale = useLocale();
  useAppCopy();
  const env = useEnv();
  const tz = env.tz;
  const nowInit = serverNowMs(env);
  const defaultDate = localDate(nowInit, tz);
  const defaultEndTime = hm(nowInit, tz);
  const defaultStartMs = nowInit - 60 * 60_000;
  const defaultStartDate = localDate(defaultStartMs, tz);
  const defaultStartTime = hm(defaultStartMs, tz);

  const [mode, setMode] = useState<EntrySheetMode>(initialMode);
  const [projectId, setProjectId] = useState<string>(() => selectedProjectId ?? projects[0]?.id ?? "");
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [startTime, setStartTime] = useState(defaultStartTime);
  const [endDate, setEndDate] = useState(defaultDate);
  const [endTime, setEndTime] = useState(defaultEndTime);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [fieldErrors, setFieldErrors] = useState<{ start?: string; end?: string }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(env.now);

  const isCustomClockOut = mode === "customClock" && openEntry !== null;
  const isCustomClockIn = mode === "customClock" && openEntry === null;
  const title = mode === "manual" ? APP_COPY.manualSheetTitle : APP_COPY.customClockTitle;

  const startMs = isCustomClockOut
    ? Date.parse(openEntry.startedAt)
    : parseDateTime(startDate, startTime, tz);
  const endMs = isCustomClockIn ? NaN : parseDateTime(endDate, endTime, tz);
  const durationMinutes =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
      ? Math.round((endMs - startMs) / 60_000)
      : null;

  const readyPhotoIds = photos
    .filter((p): p is PendingPhoto & { fileId: string } => p.status === "ready" && typeof p.fileId === "string")
    .map((p) => p.fileId);
  const uploading = photos.some((p) => p.status === "uploading");

  const switchMode = (next: EntrySheetMode) => {
    setMode(next);
    setFieldErrors({});
    setNotice(null);
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || uploading || countdown.locked) return;
    const nowMinute = Math.floor(serverNowMs(env) / 60_000) * 60_000;
    const minMs = nowMinute - LOOKBACK_MS;
    const nextErr: { start?: string; end?: string } = {};

    if (mode === "manual") {
      if (!Number.isFinite(startMs)) nextErr.start = APP_COPY.fieldInvalid;
      else if (startMs > nowMinute) nextErr.start = APP_COPY.futureTime;
      else if (startMs < minMs) nextErr.start = APP_COPY.beforeLookback;

      if (!Number.isFinite(endMs)) nextErr.end = APP_COPY.fieldInvalid;
      else if (endMs > nowMinute) nextErr.end = APP_COPY.futureTime;
      else if (endMs < minMs) nextErr.end = APP_COPY.beforeLookback;
      else if (Number.isFinite(startMs) && endMs <= startMs) nextErr.end = APP_COPY.endBeforeStartV112;
      else if (Number.isFinite(startMs) && endMs - startMs > MAX_DURATION_MS) nextErr.end = APP_COPY.entryTooLong;
    } else if (isCustomClockIn) {
      if (!Number.isFinite(startMs)) nextErr.start = APP_COPY.fieldInvalid;
      else if (startMs > nowMinute) nextErr.start = APP_COPY.futureTime;
      else if (startMs < minMs) nextErr.start = APP_COPY.beforeLookback;
    } else if (isCustomClockOut) {
      if (!Number.isFinite(endMs)) nextErr.end = APP_COPY.fieldInvalid;
      else if (endMs > nowMinute) nextErr.end = APP_COPY.futureTime;
      else if (endMs < minMs) nextErr.end = APP_COPY.beforeLookback;
      else if (endMs <= startMs) nextErr.end = APP_COPY.endBeforeStartV112;
      else if (endMs - startMs > MAX_DURATION_MS) nextErr.end = APP_COPY.entryTooLong;
    }

    setFieldErrors(nextErr);
    setNotice(null);
    if (Object.keys(nextErr).length > 0) return;

    setBusy(true);
    try {
      const trimmedNote = note.trim();
      const photoPart = readyPhotoIds.length > 0 ? { photoIds: readyPhotoIds } : {};
      const notePart = trimmedNote ? { note: trimmedNote } : {};
      if (mode === "manual") {
        if (!projectId) {
          setNotice(APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.manualEntry({
          startedAt: toIsoMinute(startMs),
          endedAt: toIsoMinute(endMs),
          projectId,
          ...notePart,
          ...photoPart,
        });
      } else if (isCustomClockIn) {
        if (!projectId) {
          setNotice(APP_COPY.noAssignedProjects);
          return;
        }
        await env.clock.clockIn({
          at: toIsoMinute(startMs),
          projectId,
          ...notePart,
          ...photoPart,
        });
      } else {
        await env.clock.clockOut({
          at: toIsoMinute(endMs),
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
        setNotice(APP_COPY.entryOverlap);
      } else if (e instanceof ApiError && e.is("entry_too_short")) {
        setFieldErrors({ end: APP_COPY.endBeforeStartV112 });
      } else if (e instanceof ApiError && e.is("validation_failed")) {
        const f = failedField(e);
        const text = v112TimeErrorText(e);
        if (f === "startedAt" || (f === "at" && isCustomClockIn)) {
          setFieldErrors({ start: text });
        } else if (f === "endedAt" || (f === "at" && isCustomClockOut)) {
          setFieldErrors({ end: text });
        } else if (f === "photoIds") {
          setNotice(APP_COPY.photoTooMany);
        } else {
          setNotice(text);
        }
      } else {
        setNotice(pageErrorText(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      label={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="sheet-title">
        <h2>{title}</h2>
      </div>
      <form className="sheet-form share-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="share-form-body">
          <div className="mode-seg" role="tablist" aria-label={APP_COPY.entryModeLabel}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "customClock"}
              onClick={() => switchMode("customClock")}
            >
              {openEntry ? APP_COPY.modeCustomClockOut : APP_COPY.modeCustomClockIn}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "manual"}
              onClick={() => switchMode("manual")}
            >
              {APP_COPY.modeManualRange}
            </button>
          </div>

          {!isCustomClockOut && (
            <div className={fieldErrors.start ? "fld err" : "fld"}>
              <div className="pair">
                <div className="fld">
                  <label htmlFor="m-sd">{APP_COPY.startDate}</label>
                  <input
                    id="m-sd"
                    type="date"
                    value={startDate}
                    aria-invalid={fieldErrors.start ? true : undefined}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div className="fld">
                  <label htmlFor="m-st">{APP_COPY.startTime}</label>
                  <input
                    id="m-st"
                    type="time"
                    step={60}
                    value={startTime}
                    aria-invalid={fieldErrors.start ? true : undefined}
                    onChange={(e) => setStartTime(e.target.value)}
                  />
                </div>
              </div>
              {fieldErrors.start && <FieldMessage id="m-start-err">{fieldErrors.start}</FieldMessage>}
            </div>
          )}

          {isCustomClockOut && (
            <p className="hint">
              {activeLocale === "en-GB" ? "Current shift started " + localDate(openEntry.startedAt, tz) + " " + hm(openEntry.startedAt, tz) + "." : activeLocale === "hi" ? "वर्तमान शिफ़्ट " + localDate(openEntry.startedAt, tz) + " " + hm(openEntry.startedAt, tz) + " को शुरू हुई।" : activeLocale === "zh-HK" ? "目前班次由 " + localDate(openEntry.startedAt, tz) + " " + hm(openEntry.startedAt, tz) + " 開始。" : "当前班次从 " + localDate(openEntry.startedAt, tz) + " " + hm(openEntry.startedAt, tz) + " 开始。"}
            </p>
          )}

          {!isCustomClockIn && (
            <div className={fieldErrors.end ? "fld err" : "fld"}>
              <div className="pair">
                <div className="fld">
                  <label htmlFor="m-ed">{APP_COPY.endDate}</label>
                  <input
                    id="m-ed"
                    type="date"
                    value={endDate}
                    aria-invalid={fieldErrors.end ? true : undefined}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
                <div className="fld">
                  <label htmlFor="m-et">{APP_COPY.endTime}</label>
                  <input
                    id="m-et"
                    type="time"
                    step={60}
                    value={endTime}
                    aria-invalid={fieldErrors.end ? true : undefined}
                    onChange={(e) => setEndTime(e.target.value)}
                  />
                </div>
              </div>
              {fieldErrors.end && <FieldMessage id="m-end-err">{fieldErrors.end}</FieldMessage>}
            </div>
          )}

          {!isCustomClockIn && (
            <div className="dur-summary">
              <span className="lbl">{APP_COPY.estimatedDuration}</span>
              <span className="val">{durationMinutes !== null ? totalPrefix(fmtMinutes(durationMinutes), activeLocale) : "—"}</span>
            </div>
          )}

          <p className="hint">{APP_COPY.manualRuleHint}</p>

          {isCustomClockOut ? (
            <div className="fld">
              <span className="lab">{APP_COPY.projectRowLabel}</span>
              <div className="proj-badges">
                <span className={openEntry.projectName ? "ptag" : "ptag none"}>
                  {openEntry.projectName ?? APP_COPY.noProjectRecord}
                </span>
              </div>
            </div>
          ) : (
            <div className="fld">
              <span className="lab" id="m-proj-lab">{APP_COPY.projectRowLabel}</span>
              {projects.length === 0 ? (
                <p className="hint">{APP_COPY.noAssignedProjects}</p>
              ) : projects.length === 1 ? (
                <div className="proj-badges">
                  <span className="ptag">{projects[0].name}</span>
                </div>
              ) : (
                <div className="fchips" role="group" aria-labelledby="m-proj-lab">
                  {projects.map((p) => {
                    const on = p.id === projectId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={on ? "fchip on" : "fchip"}
                        aria-pressed={on}
                        onClick={() => setProjectId(p.id)}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="fld">
            <label htmlFor="m-note">{APP_COPY.noteOptionalLabel}</label>
            <input
              id="m-note"
              type="text"
              maxLength={500}
              value={note}
              placeholder={APP_COPY.notePlaceholder}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <PhotoUploader
            photos={photos}
            onChange={setPhotos}
            uploadFile={env.ts.uploadFile}
            existingPhotos={isCustomClockOut ? openEntry.photos ?? [] : []}
            disabled={busy}
            showHint={false}
            inputId="m-photo-input"
          />

          {countdown.locked && (
            <Notice tone="bad">
              {countdown.text}
              <span className="cd">{countdown.remainingLabel}</span>
            </Notice>
          )}
          {notice && <Notice tone="bad">{notice}</Notice>}
        </div>

        <div className="actions end">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {APP_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy || uploading || countdown.locked || (!isCustomClockOut && !projectId)} aria-busy={busy || undefined}>
            {APP_COPY.saveRecord}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
