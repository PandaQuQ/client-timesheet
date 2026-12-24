import { Show, batch, h, onCleanup, signal, type Child } from "signal-dom";
import type { AuditRow, EntryRevision, Project, TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useCountdown } from "../../auth/countdown";
import { Fld } from "../ChangeRequestSheet";
import { APP_COPY, overlapText } from "../copy";
import { PhotoGalleryCard } from "../PhotoProofs";
import { createAttachmentPicker, RevisionHistoryCard } from "../AttachmentField";
import { serverNowMs, useEnv } from "../env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "../errors";
import { dayLabel, fmtMinutes, hm, localDate, rangeLabel, stampLabel, toIsoMinute } from "../time";
import { DateTimeRangeFields, dateTimeToUtcMs } from "../DateTimeRangeFields";
import { HoldButton } from "./m3ui";
import { Back, Diff, LoadError, Loading, Notice, WorkTypeSeg, workTypeLabel } from "../ui";
import { useLocale } from "../../locale";
import {
  ADMIN_COPY,
  archivedSuffix,
  auditActorCli,
  auditActorSystem,
  auditAdminSuffix,
  auditNote,
  auditSubmitted,
  auditTzLine,
  editEntryLede,
  entryStatusLabel,
} from "./copy";
import { memberHref } from "./MemberHours";
import { memberEntryHref, nameOf } from "./ReviewPage";
import { auditActionLabel, isRecordTimelineAction } from "./auditActions";
import type { LiveText } from "../errors";
import type { WorkScheduleResponse } from "../../api/timesheet";
import { OvertimeSplitPanel } from "../OvertimeSplitPanel";
import { WORK_SCHEDULE_COPY } from "../workScheduleCopy";

function getTimeKeys(): [keyof TimeEntry, string][] {
  return [
    ["startedAt", ADMIN_COPY.start],
    ["endedAt", ADMIN_COPY.end],
    ["note", ADMIN_COPY.note],
    ["durationMinutes", ADMIN_COPY.duration],
    ["isOvertime", APP_COPY.workType],
    ["status", ADMIN_COPY.status],
  ];
}

function show(key: string, v: unknown, tz: string): string {
  if (v == null || v === "") return "—";
  if ((key === "startedAt" || key === "endedAt") && typeof v === "string") return hm(v, tz);
  if (key === "durationMinutes" && typeof v === "number") return fmtMinutes(v);
  if (key === "isOvertime" && typeof v === "boolean") return workTypeLabel(v);
  if (key === "status" && typeof v === "string") return entryStatusLabel(v);
  return String(v);
}

function auditStamp(row: AuditRow, tz: string): string {
  const raw = row.at ?? (row as unknown as { createdAt?: unknown }).createdAt;
  if (typeof raw !== "string" || !Number.isFinite(Date.parse(raw))) return "—";
  return stampLabel(raw, tz);
}

function AuditItem({ row, users, tz }: { row: AuditRow; users: Map<string, UserSummary>; tz: string }) {
  const actor =
    row.actorKind === "user"
      ? nameOf(users, row.actorUserId) + (users.get(row.actorUserId ?? "")?.role === "admin" ? auditAdminSuffix(ADMIN_COPY.adminRole) : "")
      : row.actorKind === "cli"
        ? auditActorCli()
        : auditActorSystem();
  const before = row.before ?? {};
  const after = row.after ?? {};
  const label = auditActionLabel(row.action, row.meta);
  const changes = row.before
    ? getTimeKeys()
        .filter(([k]) => k in after && before[k] !== after[k])
        .map(([k, l]) => ({ k, l, from: show(k, before[k], tz), to: show(k, after[k], tz) }))
    : [];
  const created =
    !row.before && typeof after.startedAt === "string"
      ? rangeLabel(after.startedAt, typeof after.endedAt === "string" ? after.endedAt : null, tz)
      : null;
  const meta = row.meta ?? {};
  const note = typeof meta.reason === "string" ? meta.reason : null;

  return h(
    "li",
    h("div", { class: "when" }, h("span", auditStamp(row, tz)), h("span", actor)),
    label ? h("div", { class: "ch act" }, h("span", label)) : null,
    created ? h("div", { class: "ch" }, h("span", auditSubmitted(created))) : null,
    changes.map((c) => h("div", { class: "ch" }, h("span", c.l), h("s", c.from), h("span", c.to))),
    note ? h("div", { class: "nt" }, auditNote(note)) : null,
  );
}

export function EditEntry({
  userId,
  entryId,
  backHref,
  backLabel,
}: {
  userId: string;
  entryId: string;
  backHref?: string;
  backLabel?: string | (() => string);
}) {
  const env = useEnv();
  const entry = signal<TimeEntry | null>(null);
  const users = signal<Map<string, UserSummary>>(new Map());
  const audit = signal<AuditRow[]>([]);
  const revisions = signal<EntryRevision[]>([]);
  const attachments = createAttachmentPicker(env);
  const loadError = signal<LiveText | null>(null);
  const projects = signal<Project[]>([]);
  const workSchedule = signal<WorkScheduleResponse | null>(null);
  const startDate = signal("");
  const start = signal("");
  const endDate = signal("");
  const end = signal("");
  const projectId = signal("");
  const isOvertime = signal(false);
  const reason = signal("");
  const errors = signal<{ start?: Child; end?: Child; reason?: LiveText }>({});
  const notice = signal<{ tone: "warn" | "bad" | "info"; text: LiveText; refresh?: boolean } | null>(null);
  const voided = signal(false);
  const busy = signal(false);
  const countdown = useCountdown(env.now);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = async () => {
    batch(() => {
      if (loadError.peek()) {
        entry.set(null);
        audit.set([]);
      }
      loadError.set(null);
      notice.set(null);
      errors.set({});
    });
    try {
      const tz = env.tz;
      const [e, us, log, pr, revRes, ws] = await Promise.all([
        env.ts.getEntry(entryId),
        env.admin.users(),
        env.admin.auditLog({ targetKind: "time_entry", targetId: entryId, limit: 50 }),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
        env.ts.entryRevisions(entryId).catch(() => ({ items: [] as EntryRevision[] })),
        env.ts.workSchedule().catch(() => null),
      ]);
      if (disposed) return;
      batch(() => {
        entry.set(e);
        projects.set(pr.projects);
        voided.set(e.status === "void");
        startDate.set(localDate(e.startedAt, tz));
        start.set(hm(e.startedAt, tz));
        endDate.set(localDate(e.endedAt ?? e.startedAt, tz));
        end.set(e.endedAt ? hm(e.endedAt, tz) : "");
        projectId.set(e.projectId ?? "");
        isOvertime.set(Boolean(e.isOvertime));
        reason.set("");
        users.set(new Map(us.items.map((u) => [u.id, u])));
        audit.set(log.items.filter((r) => isRecordTimelineAction(r.action)));
        revisions.set(revRes.items);
        workSchedule.set(ws);
      });
    } catch (err) {
      if (disposed) return;
      const t = pageErrorText(err);
      if (t) loadError.set(() => pageErrorText(err) ?? "");
    }
  };
  void load();

  const deleteBusy = signal(false);
  const deleteNotice = signal<(() => string) | null>(null);
  const deleteEntry = async () => {
    const e = entry.peek();
    if (!e || e.settled || deleteBusy.peek()) return;
    deleteBusy.set(true);
    deleteNotice.set(null);
    try {
      const r = reason.peek().trim() || ADMIN_COPY.defaultDeleteReason;
      await env.admin.voidEntry(e.id, r);
      env.navigate(returnHref);
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && (err.is("not_found") || err.is("validation_failed"))) {
        await load();
      } else {
        deleteNotice.set(() => pageErrorText(err) ?? "");
      }
    } finally {
      deleteBusy.set(false);
    }
  };

  const returnHref = backHref ?? memberHref(userId);
  const handleSplitDone = async () => {
    await load();
    if (disposed) return;
    const updated = entry.peek();
    if (loadError.peek() || !updated || updated.status === "void") {
      env.navigate(returnHref);
      return;
    }
    notice.set({ tone: "info", text: () => WORK_SCHEDULE_COPY.splitDone });
  };
  const resolvedBackLabel = () => (typeof backLabel === "function" ? backLabel() : backLabel ?? ADMIN_COPY.backToHours);
  const conflictHref = (id: string) => (backHref === "#/records" ? "#/records/" + encodeURIComponent(id) : memberEntryHref(userId, id));
  const openConflict = (id: string) => env.navigate(conflictHref(id));

  return h("main", { class: "shell" }, Back({ href: returnHref, children: resolvedBackLabel }), () => {
    useLocale();
    if (loadError()) return LoadError({ text: loadError()!, onRetry: () => void load() });
    const e = entry();
    if (!e) return Loading({});

    const tz = env.tz;
    const startDay = localDate(e.startedAt, tz);
    const calc = () => {
      const startMs = dateTimeToUtcMs(startDate(), start(), tz);
      const endMs = dateTimeToUtcMs(endDate(), end(), tz);
      const rangeInvalid = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs;
      const diff: { startedAt?: string; endedAt?: string; projectId?: string | null; isOvertime?: boolean } = {};
      if (Number.isFinite(startMs) && toIsoMinute(startMs) !== e.startedAt) diff.startedAt = toIsoMinute(startMs);
      if (Number.isFinite(endMs) && toIsoMinute(endMs) !== e.endedAt) diff.endedAt = toIsoMinute(endMs);
      const nextProjectId = projectId() || null;
      if (nextProjectId !== (e.projectId ?? null)) diff.projectId = nextProjectId;
      if (isOvertime() !== Boolean(e.isOvertime)) diff.isOvertime = isOvertime();
      const changed = Object.keys(diff).length > 0 || attachments.readySlots().length > 0;
      const afterMinutes = Number.isFinite(startMs) && Number.isFinite(endMs) && !rangeInvalid ? Math.round((endMs - startMs) / 60000) : null;
      return { startMs, endMs, rangeInvalid, diff, changed, afterMinutes };
    };
    const endError = () => (calc().rangeInvalid ? APP_COPY.endBeforeStart : errors().end);

    const who = nameOf(users(), e.userId);

    const isSettled = Boolean(e.settled);
    const save = async (ev: Event) => {
      ev.preventDefault();
      if (isSettled) return;
      const { startMs, endMs, diff, changed, rangeInvalid } = calc();
      const next: { start?: Child; end?: Child; reason?: LiveText } = {};
      const nowMinute = Math.floor(serverNowMs(env) / 60000) * 60000;
      if (!reason.peek().trim()) next.reason = () => ADMIN_COPY.reasonRequired;
      if (!Number.isFinite(startMs)) next.start = () => APP_COPY.fieldInvalid;
      else if (startMs > nowMinute) next.start = () => APP_COPY.notInFuture;
      if (!Number.isFinite(endMs)) next.end = () => APP_COPY.fieldInvalid;
      else if (rangeInvalid) next.end = () => APP_COPY.endBeforeStart;
      else if (endMs > nowMinute) next.end = () => APP_COPY.notInFuture;
      errors.set(next);
      notice.set(null);
      if (Object.keys(next).length || !changed) return;
      busy.set(true);
      try {
        const attIds = attachments.readyIds();
        const updated = await env.admin.patchEntry(e.id, {
          ...diff,
          reason: reason.peek().trim(),
          expectedVersion: e.version,
          ...(attIds.length > 0 ? { attachmentFileIds: attIds } : {}),
        });
        entry.set(updated);
        projectId.set(updated.projectId ?? "");
        isOvertime.set(Boolean(updated.isOvertime));
        reason.set("");
        attachments.clear();
        const [log, revRes] = await Promise.all([
          env.admin.auditLog({ targetKind: "time_entry", targetId: e.id, limit: 50 }),
          env.ts.entryRevisions(e.id).catch(() => ({ items: [] as EntryRevision[] })),
        ]);
        audit.set(log.items.filter((r) => isRecordTimelineAction(r.action)));
        revisions.set(revRes.items);
        notice.set({ tone: "info", text: () => ADMIN_COPY.saved });
      } catch (err) {
        if (isRedirecting(err)) return;
        const conflict = overlapOf(err);
        const field = failedField(err);
        if (conflict) {
          errors.set({
            end: [
              () => overlapText(conflict, tz, useLocale()),
              h(
                "a",
                {
                  href: conflictHref(conflict.id),
                  onClick: (ev2: Event) => {
                    ev2.preventDefault();
                    openConflict(conflict.id);
                  },
                },
                APP_COPY.viewConflict,
              ),
            ],
          });
        } else if (field === "status") {
          voided.set(true);
        } else if (field === "startedAt" || field === "endedAt") {
          errors.set(field === "startedAt" ? { start: () => timeErrorText(err) } : { end: () => timeErrorText(err) });
        } else if (field === "reason") {
          errors.set({ reason: () => ADMIN_COPY.reasonRequired });
        } else if (field === "body") {
          notice.set({ tone: "warn", text: () => ADMIN_COPY.noChange });
        } else if (err instanceof ApiError && err.is("version_conflict")) {
          notice.set({ tone: "warn", text: () => ADMIN_COPY.versionConflict, refresh: true });
        } else if (err instanceof ApiError && err.is("too_many_attempts")) {
          countdown.start(err.retryAfterSeconds);
        } else {
          notice.set({ tone: "bad", text: () => pageErrorText(err) ?? APP_COPY.generic });
        }
      } finally {
        busy.set(false);
      }
    };

    return [
      h(
        "div",
        { class: "head" },
        h("h1", h("bdi", { dir: "ltr", class: "ltr-iso" }, dayLabel(startDay))),
        h("p", { class: "lede" }, editEntryLede(who, rangeLabel(e.startedAt, e.endedAt, tz), e.durationMinutes != null ? fmtMinutes(e.durationMinutes) : null)),
      ),
      h(
        "div",
        { class: "cols" },
        h(
          "div",
          { class: "card" },
          h("h2", ADMIN_COPY.editTitle),
          () => {
            if (voided()) {
              return Notice({
                children: [h("b", ADMIN_COPY.voided), h("button", { type: "button", class: "link", onClick: () => void load() }, ADMIN_COPY.refresh)],
              });
            }
            if (e.status === "open" && users().get(e.userId)?.status !== "disabled") {
              return h("p", { class: "hintline" }, APP_COPY.openRecord);
            }
            const isOwnEntry = e.userId === env.me.user.id;
            return [
              OvertimeSplitPanel({
                entry: e,
                workSchedule: isOwnEntry ? workSchedule() : null,
                skipClientScheduleCheck: !isOwnEntry,
                onSplitDone: () => void handleSplitDone(),
              }),
              h(
              "form",
              { class: "sheet-form", onSubmit: (ev: Event) => void save(ev), novalidate: true },
              DateTimeRangeFields({
                startLabel: () => ADMIN_COPY.start,
                endLabel: () => ADMIN_COPY.end,
                startDate,
                startTime: start,
                endDate,
                endTime: end,
                startError: () => errors().start,
                endError,
                onEdit: () => errors.set({}),
              }),
              Fld({
                label: () => APP_COPY.projectRowLabel,
                children: (id) =>
                  h(
                    "select",
                    {
                      id,
                      value: projectId,
                      onChange: (ev: Event) => projectId.set((ev.target as HTMLSelectElement).value),
                    },
                    h("option", { value: "", selected: projectId() === "" }, () => APP_COPY.noProjectRecord),
                    () =>
                      projects().map((p) =>
                        h("option", { value: p.id, selected: p.id === projectId() }, p.name + (p.status === "archived" ? archivedSuffix() : "")),
                      ),
                  ),
              }),
              h(
                "div",
                { class: "fld" },
                h("span", { class: "lab" }, () => APP_COPY.workType),
                WorkTypeSeg({
                  value: isOvertime,
                  onChange: (v) => {
                    isOvertime.set(v);
                    errors.set({});
                  },
                  disabled: busy,
                }),
              ),
              Fld({
                label: () => ADMIN_COPY.reasonLabel,
                error: () => errors().reason,
                hint: () => ADMIN_COPY.reasonHint,
                children: (id, d) =>
                  h("textarea", {
                    id,
                    value: reason,
                    maxlength: "500",
                    onInput: (ev: Event) => reason.set((ev.target as HTMLTextAreaElement).value),
                    onChange: (ev: Event) => reason.set((ev.target as HTMLTextAreaElement).value),
                    "aria-describedby": d,
                  }),
              }),
              attachments.render(),
              () => {
                const am = calc().afterMinutes;
                return Diff({
                  beforeLabel: APP_COPY.beforeDuration,
                  before: fmtMinutes(e.durationMinutes ?? 0),
                  afterLabel: APP_COPY.afterDuration,
                  after: am !== null && am > 0 ? fmtMinutes(am) : "—",
                });
              },
              Show({
                when: () => notice(),
                children: (n) =>
                  Notice({
                    tone: n.tone,
                    children: [
                      n.text,
                      n.refresh ? h("button", { type: "button", class: "link", onClick: () => void load() }, ADMIN_COPY.refresh) : null,
                    ],
                  }),
              }),
              Show({
                when: () => countdown.locked,
                children: () =>
                  Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
              }),
              isSettled ? Notice({ tone: "info", children: h("span", () => APP_COPY.recordSettledAdminHint) }) : null,
              h(
                "div",
                { class: "actions end" },
                h("a", { class: "btn ghost", href: returnHref }, () => APP_COPY.cancel),
                h("button", { type: "submit", class: "btn", disabled: () => isSettled || busy() || attachments.uploading() || deleteBusy() || !calc().changed || calc().rangeInvalid || countdown.locked }, () => ADMIN_COPY.save),
              ),
            ),
            ];
          },
          () => {
            if (voided() || isSettled) return null;
            const projArchived = Boolean(e.projectId && projects().find((p) => p.id === e.projectId)?.status === "archived");
            if (projArchived) return null;
            return h(
              "div",
              { class: "danger-zone" },
              h(
                "div",
                { class: "danger-zone-head" },
                h("div", {}, h("p", { class: "danger-zone-title" }, () => ADMIN_COPY.deleteEntryTitle), h("p", { class: "danger-zone-hint" }, () => ADMIN_COPY.deleteEntryHint)),
                HoldButton({
                  label: () => ADMIN_COPY.holdToDeleteEntry,
                  danger: true,
                  disabled: () => busy() || deleteBusy() || countdown.locked,
                  onConfirm: () => void deleteEntry(),
                }),
              ),
              Show({ when: () => deleteNotice(), children: (msg) => Notice({ tone: "bad", children: msg }) }),
            );
          },
        ),
        h(
          "div",
          { class: "stack" },
          e.photos && e.photos.length > 0 ? PhotoGalleryCard({ photos: e.photos, showPrivacyHint: false }) : null,
          RevisionHistoryCard({ revisions: revisions(), tz }),
          h(
            "div",
            { class: "card" },
            h("div", { class: "sec-head" }, h("h2", () => ADMIN_COPY.auditTitle), h("span", { class: "muted small" }, () => ADMIN_COPY.auditAdminOnly)),
            () => {
              useLocale();
              const list = audit();
              if (list.length === 0) return h("p", { class: "hintline" }, ADMIN_COPY.auditEmpty);
              return h("ol", { class: "audit" }, list.map((row) => AuditItem({ row, users: users(), tz })));
            },
            h("p", { class: "hintline" }, () => auditTzLine(tz)),
          ),
        ),
      ),
    ];
  });
}
