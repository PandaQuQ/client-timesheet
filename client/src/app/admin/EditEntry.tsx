import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AuditRow, Project, TimeEntry, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useCountdown } from "../../auth/countdown";
import { Fld } from "../ChangeRequestSheet";
import { APP_COPY, overlapText } from "../copy";
import { PhotoGalleryCard } from "../PhotoProofs";
import { serverNowMs, useEnv } from "../env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "../errors";
import { addDays, dayLabel, fmtMinutes, hm, localDate, rangeLabel, stampLabel, toIsoMinute, zonedToUtcMs } from "../time";
import { Back, Diff, LoadError, Loading, Notice } from "../ui";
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
  useAdminCopy,
} from "./copy";
import { memberHref } from "./MemberHours";
import { memberEntryHref, nameOf } from "./ReviewPage";

/** Fields the change log shows; durationMinutes and status are derived and appear only when they really changed (v1.5). */
function getTimeKeys(): [keyof TimeEntry, string][] {
  return [
    ["startedAt", ADMIN_COPY.start],
    ["endedAt", ADMIN_COPY.end],
    ["note", ADMIN_COPY.note],
    ["durationMinutes", ADMIN_COPY.duration],
    ["status", ADMIN_COPY.status],
  ];
}
import { auditActionLabel, isRecordTimelineAction } from "./auditActions";


function show(key: string, v: unknown, tz: string): string {
  if (v == null || v === "") return "—";
  if ((key === "startedAt" || key === "endedAt") && typeof v === "string") return hm(v, tz);
  if (key === "durationMinutes" && typeof v === "number") return fmtMinutes(v);
  if (key === "status" && typeof v === "string") return entryStatusLabel(v);
  return String(v);
}

/** One row of the admin-only change log (25a): who, when, what changed, the note. */
function AuditItem({ row, users, tz }: { row: AuditRow; users: Map<string, UserSummary>; tz: string }) {
  const actor = row.actorKind === "user" ? nameOf(users, row.actorUserId) + (users.get(row.actorUserId ?? "")?.role === "admin" ? auditAdminSuffix(ADMIN_COPY.adminRole) : "") : row.actorKind === "cli" ? auditActorCli() : auditActorSystem();
  const before = row.before ?? {};
  const after = row.after ?? {};
  const label = auditActionLabel(row.action, row.meta);
  const changes = row.before
    ? getTimeKeys().filter(([k]) => k in after && before[k] !== after[k]).map(([k, l]) => ({ k, l, from: show(k, before[k], tz), to: show(k, after[k], tz) }))
    : [];
  // A row without "before" is a creation-type event: show the record's range under the heading.
  const created = !row.before && typeof after.startedAt === "string" ? rangeLabel(after.startedAt, typeof after.endedAt === "string" ? after.endedAt : null, tz) : null;
  const meta = row.meta ?? {};
  const note = typeof meta.reason === "string" ? meta.reason : null;
  return (
    <li>
      <div className="when">
        <span>{stampLabel(row.at, tz)}</span>
        <span>{actor}</span>
      </div>
      {label && (
        <div className="ch act">
          <span>{label}</span>
        </div>
      )}
      {created && (
        <div className="ch">
          <span>{auditSubmitted(created)}</span>
        </div>
      )}
      {changes.map((c) => (
        <div className="ch" key={c.k}>
          <span>{c.l}</span>
          <s>{c.from}</s>
          <span>{c.to}</span>
        </div>
      ))}
      {note && <div className="nt">{auditNote(note)}</div>}
    </li>
  );
}

/**
 * 25a / 25b: the admin edits one entry directly (PATCH /api/admin/time-entries/:id, expectedVersion), with a required
 * note and the admin-only change log beside it. Only changed fields are sent; 保存修改 stays disabled until a value
 * differs. entry_overlap sits under 下班 (SPEC §12.2), a void entry gives 「这条已经作废，不能再改。」 plus 刷新.
 */
export function EditEntry({ userId, entryId, backHref, backLabel }: { userId: string; entryId: string; backHref?: string; backLabel?: string }) {
  useAdminCopy();
  const env = useEnv();
  const tz = env.tz;
  const [entry, setEntry] = useState<TimeEntry | null>(null);
  const [users, setUsers] = useState<Map<string, UserSummary>>(new Map());
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ start?: React.ReactNode; end?: React.ReactNode; reason?: string }>({});
  const [notice, setNotice] = useState<{ tone: "warn" | "bad" | "info"; text: string; refresh?: boolean } | null>(null);
  const [voided, setVoided] = useState(false);
  const [busy, setBusy] = useState(false);
  const countdown = useCountdown(env.now);

  const load = useCallback(async () => {
    setLoadError(null);
    setNotice(null);
    setErrors({});
    try {
      const [e, us, log, pr] = await Promise.all([
        env.ts.getEntry(entryId),
        env.admin.users(),
        env.admin.auditLog({ targetKind: "time_entry", targetId: entryId, limit: 50 }),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
      ]);
      setEntry(e);
      setProjects(pr.projects);
      setVoided(e.status === "void");
      setStart(hm(e.startedAt, tz));
      setEnd(e.endedAt ? hm(e.endedAt, tz) : "");
      setProjectId(e.projectId ?? "");
      setReason("");
      setUsers(new Map(us.items.map((u) => [u.id, u])));
      setAudit(log.items.filter((r) => isRecordTimelineAction(r.action)));
    } catch (err) {
      const t = pageErrorText(err);
      if (t) setLoadError(t);
    }
  }, [env, entryId, tz]);
  useEffect(() => {
    void load();
  }, [load]);

  const returnHref = backHref ?? memberHref(userId);
  const back = <Back href={returnHref}>{backLabel ?? ADMIN_COPY.backToHours}</Back>;
  if (loadError)
    return (
      <main className="shell">
        {back}
        <LoadError text={loadError} onRetry={() => void load()} />
      </main>
    );
  if (!entry)
    return (
      <main className="shell">
        {back}
        <Loading />
      </main>
    );

  const startDate = localDate(entry.startedAt, tz);
  const startMs = /^\d\d:\d\d$/.test(start) ? zonedToUtcMs(startDate, start, tz) : NaN;
  const endSameDay = /^\d\d:\d\d$/.test(end) ? zonedToUtcMs(startDate, end, tz) : NaN;
  const endMs = endSameDay > startMs ? endSameDay : /^\d\d:\d\d$/.test(end) ? zonedToUtcMs(addDays(startDate, 1), end, tz) : NaN;
  const nextDay = Number.isFinite(endMs) && localDate(endMs, tz) !== startDate;
  const diff: { startedAt?: string; endedAt?: string; projectId?: string | null } = {};
  if (Number.isFinite(startMs) && toIsoMinute(startMs) !== entry.startedAt) diff.startedAt = toIsoMinute(startMs);
  if (Number.isFinite(endMs) && toIsoMinute(endMs) !== entry.endedAt) diff.endedAt = toIsoMinute(endMs);
  const nextProjectId = projectId || null;
  if (nextProjectId !== (entry.projectId ?? null)) diff.projectId = nextProjectId;
  const changed = Object.keys(diff).length > 0;
  const afterMinutes = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.round((endMs - startMs) / 60000) : null;
  const who = nameOf(users, entry.userId);
  const conflictHref = (id: string) => (backHref === "#/records" ? "#/records/" + encodeURIComponent(id) : memberEntryHref(userId, id));
  const openConflict = (id: string) => env.navigate(conflictHref(id));

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    const next: typeof errors = {};
    const nowMinute = Math.floor(serverNowMs(env) / 60000) * 60000;
    if (!reason.trim()) next.reason = ADMIN_COPY.reasonRequired;
    if (!Number.isFinite(startMs)) next.start = APP_COPY.fieldInvalid;
    else if (startMs > nowMinute) next.start = APP_COPY.notInFuture;
    if (!Number.isFinite(endMs)) next.end = APP_COPY.fieldInvalid;
    else if (endMs > nowMinute) next.end = APP_COPY.notInFuture;
    setErrors(next);
    setNotice(null);
    if (Object.keys(next).length || !changed) return;
    setBusy(true);
    try {
      const updated = await env.admin.patchEntry(entry.id, { ...diff, reason: reason.trim(), expectedVersion: entry.version });
      setEntry(updated);
      setProjectId(updated.projectId ?? "");
      setReason("");
      const log = await env.admin.auditLog({ targetKind: "time_entry", targetId: entry.id, limit: 50 });
      setAudit(log.items.filter((r) => isRecordTimelineAction(r.action)));
      setNotice({ tone: "info", text: ADMIN_COPY.saved });
    } catch (err) {
      if (isRedirecting(err)) return;
      const conflict = overlapOf(err);
      const field = failedField(err);
      if (conflict) {
        setErrors({
          end: (
            <>
              {overlapText(conflict, tz)}
              <a
                href={conflictHref(conflict.id)}
                onClick={(e) => {
                  e.preventDefault();
                  openConflict(conflict.id);
                }}
              >
                {APP_COPY.viewConflict}
              </a>
            </>
          ),
        });
      } else if (field === "status") {
        setVoided(true);
      } else if (field === "startedAt" || field === "endedAt") {
        const text = timeErrorText(err);
        setErrors(field === "startedAt" ? { start: text } : { end: text });
      } else if (field === "reason") {
        setErrors({ reason: ADMIN_COPY.reasonRequired });
      } else if (field === "body") {
        setNotice({ tone: "warn", text: ADMIN_COPY.noChange });
      } else if (err instanceof ApiError && err.is("version_conflict")) {
        setNotice({ tone: "warn", text: ADMIN_COPY.versionConflict, refresh: true });
      } else if (err instanceof ApiError && err.is("too_many_attempts")) {
        countdown.start(err.retryAfterSeconds);
      } else {
        setNotice({ tone: "bad", text: pageErrorText(err) ?? APP_COPY.generic });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="shell">
      {back}
      <div className="head">
        <h1>{dayLabel(startDate)}</h1>
        <p className="lede">
          {editEntryLede(who, rangeLabel(entry.startedAt, entry.endedAt, tz), entry.durationMinutes != null ? fmtMinutes(entry.durationMinutes) : null)}
        </p>
      </div>
      <div className="cols">
        <div className="card">
          <h2>{ADMIN_COPY.editTitle}</h2>
          {voided ? (
            <Notice>
              <b>{ADMIN_COPY.voided}</b>
              <button type="button" className="link" onClick={() => void load()}>
                {ADMIN_COPY.refresh}
              </button>
            </Notice>
          ) : entry.status === "open" && users.get(entry.userId)?.status !== "disabled" ? (
            <p className="hintline">{APP_COPY.openRecord}</p>
          ) : (
            <form className="sheet-form" onSubmit={(e) => void save(e)} noValidate>
              <div className="pair">
                <Fld label={ADMIN_COPY.start} error={errors.start}>
                  {(id, d) => <input id={id} type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-describedby={d} aria-invalid={errors.start ? true : undefined} />}
                </Fld>
                <Fld label={ADMIN_COPY.end} error={errors.end} hint={nextDay ? APP_COPY.nextDayHint : undefined}>
                  {(id, d) => <input id={id} type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-describedby={d} aria-invalid={errors.end ? true : undefined} />}
                </Fld>
              </div>
              <Fld label={APP_COPY.projectRowLabel}>
                {(id) => (
                  <select id={id} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">{APP_COPY.noProjectRecord}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.status === "archived" ? archivedSuffix() : ""}
                      </option>
                    ))}
                  </select>
                )}
              </Fld>
              <Fld label={ADMIN_COPY.reasonLabel} error={errors.reason} hint={ADMIN_COPY.reasonHint}>
                {(id, d) => <textarea id={id} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-describedby={d} />}
              </Fld>
              <Diff beforeLabel={APP_COPY.beforeDuration} before={fmtMinutes(entry.durationMinutes ?? 0)} afterLabel={APP_COPY.afterDuration} after={afterMinutes !== null && afterMinutes > 0 ? fmtMinutes(afterMinutes) : "—"} />
              {notice && (
                <Notice tone={notice.tone}>
                  {notice.text}
                  {notice.refresh && (
                    <button type="button" className="link" onClick={() => void load()}>
                      {ADMIN_COPY.refresh}
                    </button>
                  )}
                </Notice>
              )}
              {countdown.locked && (
                <Notice tone="bad">
                  {countdown.text}
                  <span className="cd">{countdown.remainingLabel}</span>
                </Notice>
              )}
              <div className="actions end">
                <a className="btn ghost" href={returnHref}>
                  {APP_COPY.cancel}
                </a>
                <button type="submit" className="btn" disabled={busy || !changed || countdown.locked}>
                  {ADMIN_COPY.save}
                </button>
              </div>
            </form>
          )}
        </div>
        <div className="stack">
        {entry.photos && entry.photos.length > 0 && <PhotoGalleryCard photos={entry.photos} showPrivacyHint={false} />}
        <div className="card">
          <div className="sec-head">
            <h2>{ADMIN_COPY.auditTitle}</h2>
            <span className="muted small">{ADMIN_COPY.auditAdminOnly}</span>
          </div>
          {audit.length === 0 ? (
            <p className="hintline">{ADMIN_COPY.auditEmpty}</p>
          ) : (
            <ol className="audit">
              {audit.map((row) => (
                <AuditItem key={row.id} row={row} users={users} tz={tz} />
              ))}
            </ol>
          )}
          <p className="hintline">{auditTzLine(tz)}</p>
        </div>
        </div>
      </div>
    </main>
  );
}
