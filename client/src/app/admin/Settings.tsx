import { useCallback, useEffect, useMemo, useState } from "react";
import type { AuditRow, UserSummary } from "@shared/contract";
import { useEnv, serverNowMs, serverToday } from "../env";
import { failedField, pageErrorText } from "../errors";
import { addDays, fmtHoursShort, mdLabel, splitByDay, stampLabel, zonedToUtcMs } from "../time";
import { DEFAULT_TZ, matchTimezone, orderTimezones, tzDisplayName, tzOffset } from "../tz";
import { Back, Diff, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { auditTzLine } from "./copy";
import { confirmTzTitle, M3_COPY, tzNowLine, tzSaved } from "./m3copy";
import { ConfirmSheet, TzLabel } from "./m3ui";

/** Audit target of the ledger timezone (PM 2026-12-13, contract v1.8). */
export const SETTINGS_AUDIT = { targetKind: "settings", targetId: "ledger_timezone" } as const;

/** 「Europe/London → Asia/Shanghai」 for a settings.ledger_timezone_changed row, names through tzDisplayName (display only). */
export function tzChangeLine(row: Pick<AuditRow, "before" | "after">): string | null {
  const from = (row.before as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  const to = (row.after as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  if (typeof from !== "string" || typeof to !== "string") return null;
  return tzDisplayName(from).iana + " → " + tzDisplayName(to).iana;
}

/** "12-09 记 6h，12-10 记 2h" for the 29b example. */
function splitText(startMs: number, endMs: number, tz: string): string {
  return splitByDay(new Date(startMs).toISOString(), new Date(endMs).toISOString(), tz)
    .map((p) => mdLabel(p.date) + " 记 " + fmtHoursShort(p.minutes))
    .join("，");
}

/** 29a-29e: ledger settings. Options only from GET /api/admin/settings/timezones; the stored value is sent as is. */
export function SettingsPage() {
  const env = useEnv();
  const [zones, setZones] = useState<string[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [users, setUsers] = useState<Map<string, UserSummary>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadAudit = useCallback(async () => {
    const log = await env.admin.auditLog({ ...SETTINGS_AUDIT, limit: 20 });
    setAudit(log.items.filter((r) => r.action === "settings.ledger_timezone_changed"));
  }, [env]);
  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, tz, us] = await Promise.all([env.admin.settings(), env.admin.timezones(), env.admin.users()]);
      setCurrent(s.ledgerTimezone);
      setPicked(s.ledgerTimezone);
      setZones(orderTimezones(tz.timezones));
      setUsers(new Map(us.items.map((u) => [u.id, u])));
      await loadAudit();
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, loadAudit]);
  useEffect(() => {
    void load();
  }, [load]);

  const now = serverNowMs(env);
  const save = async () => {
    if (!picked) return;
    setBusy(true);
    setFieldError(false);
    setNotice(null);
    try {
      const res = await env.admin.patchSettings({ ledgerTimezone: picked });
      setCurrent(res.ledgerTimezone);
      setPicked(res.ledgerTimezone);
      env.setLedgerTimezone(res.ledgerTimezone);
      setSaved(res.ledgerTimezone);
      setConfirming(false);
      await loadAudit().catch(() => undefined);
    } catch (e) {
      setConfirming(false);
      if (failedField(e) === "ledgerTimezone") setFieldError(true);
      else {
        const t = pageErrorText(e);
        if (t) setNotice(t);
      }
    } finally {
      setBusy(false);
    }
  };

  const head = (
    <>
      <Back href="#/members">{M3_COPY.membersTitle}</Back>
      <div className="head">
        <h1>{M3_COPY.settingsTitle}</h1>
        <p className="lede">{M3_COPY.settingsLede}</p>
      </div>
    </>
  );
  if (error)
    return (
      <main className="shell mid">
        {head}
        <LoadError text={error} onRetry={() => void load()} />
      </main>
    );
  if (!zones || !current || !picked)
    return (
      <main className="shell mid">
        {head}
        <Loading />
      </main>
    );

  const changed = picked !== current;
  const pickedName = tzDisplayName(picked);
  const savedName = saved ? tzDisplayName(saved) : null;
  // 29b example (示例数据): yesterday 18:00 to today 02:00 on the current ledger clock, split by each zone
  const day = addDays(serverToday(env), -1);
  const exStart = zonedToUtcMs(day, "18:00", current);
  const exEnd = exStart + 8 * 3600000;

  return (
    <main className="shell mid settings">
      {head}
      {savedName && (
        <Notice tone="info">
          <b>{tzSaved(savedName.city, savedName.iana)}</b>
        </Notice>
      )}
      {notice && (
        <Notice tone="bad">
          <b>{notice}</b>
        </Notice>
      )}
      <div className="cols">
        <div className="stack">
          <section className="card">
            <div className="sec-head">
              <h2>{M3_COPY.tzCard}</h2>
              <Tag tone="mute">{M3_COPY.adminOnlyEdit}</Tag>
            </div>
            <div className={fieldError ? "fld err" : "fld"}>
              <label htmlFor="tz-pick">{M3_COPY.tzField}</label>
              <button
                id="tz-pick"
                type="button"
                className="tz-field"
                aria-haspopup="dialog"
                aria-describedby="tz-note"
                aria-invalid={fieldError ? true : undefined}
                onClick={() => setPicking(true)}
              >
                <TzLabel city={pickedName.city} offset={tzOffset(picked, now)} iana={pickedName.iana} isDefault={picked === DEFAULT_TZ} />
              </button>
              {fieldError ? (
                <FieldMessage id="tz-note">{M3_COPY.tzInvalid}</FieldMessage>
              ) : (
                <div className="hint" id="tz-note">
                  {tzNowLine(stampLabel(now, picked))}
                </div>
              )}
            </div>
            <div className="actions end">
              <button type="button" className="btn" disabled={!changed || busy} onClick={() => setConfirming(true)}>
                {M3_COPY.save}
              </button>
            </div>
          </section>
          {changed && (
            <section className="card">
              <div className="sec-head">
                <h2>{M3_COPY.whatIf}</h2>
                <Tag tone="mute">{M3_COPY.sample}</Tag>
              </div>
              <Diff beforeLabel={tzDisplayName(current).city} before={splitText(exStart, exEnd, current)} afterLabel={pickedName.city} after={splitText(exStart, exEnd, picked)} />
            </section>
          )}
          <section className="card">
            <div className="sec-head">
              <h2>{M3_COPY.recent}</h2>
              <span className="muted small">{M3_COPY.adminOnlySee}</span>
            </div>
            {audit.length > 0 && (
              <ol className="audit">
                {audit.map((row) => (
                  <li key={row.id}>
                    <div className="when">
                      <span>{stampLabel(row.at, env.tz)}</span>
                      <span>{users.get(row.actorUserId ?? "")?.displayName ?? ""}</span>
                    </div>
                    <div className="ch">
                      <b>{M3_COPY.tzChanged}</b>
                    </div>
                    {tzChangeLine(row) && <div className="nt iana-line">{tzChangeLine(row)}</div>}
                  </li>
                ))}
              </ol>
            )}
            <p className="hintline">{auditTzLine(env.tz)}</p>
          </section>
        </div>
        <section className="card">
          <h2>{M3_COPY.effects}</h2>
          <dl className="effects">
            {M3_COPY.effectRows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      {picking && (
        <TzPicker
          zones={zones}
          value={picked}
          now={now}
          onClose={() => setPicking(false)}
          onPick={(z) => {
            setPicked(z);
            setFieldError(false);
            setSaved(null);
            setPicking(false);
          }}
        />
      )}
      {confirming && (
        <ConfirmSheet title={confirmTzTitle(pickedName.city)} sub={pickedName.iana} action={M3_COPY.confirmChange} busy={busy} onClose={() => setConfirming(false)} onConfirm={() => void save()}>
          <p>{M3_COPY.confirmBody}</p>
        </ConfirmSheet>
      )}
    </main>
  );
}

/** 29f / 29g: searchable list, Europe/London first and marked 默认. */
export function TzPicker({ zones, value, now, onPick, onClose }: { zones: string[]; value: string; now: number; onPick(z: string): void; onClose(): void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => zones.filter((z) => matchTimezone(z, q)), [zones, q]);
  return (
    <Sheet label={M3_COPY.pickTitle} onClose={onClose}>
      <div className="sheet-form tz-picker">
        <div className="sheet-head">
          <h2>{M3_COPY.pickTitle}</h2>
        </div>
        <input type="search" className="tz-search" aria-label={M3_COPY.pickTitle} placeholder={M3_COPY.searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="list tz-list">
          {shown.map((z) => {
            const d = tzDisplayName(z);
            return (
              <li key={z} className={z === value ? "on" : undefined}>
                <button type="button" className="row-link" aria-pressed={z === value} onClick={() => onPick(z)}>
                  <TzLabel city={d.city} offset={tzOffset(z, now)} iana={d.iana} isDefault={z === DEFAULT_TZ} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
