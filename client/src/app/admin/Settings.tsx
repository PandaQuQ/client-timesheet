import { useCallback, useEffect, useMemo, useState } from "react";
import { getActiveLocale } from "../../locale";
import type { AuditRow, UserSummary } from "@shared/contract";
import { useEnv, serverNowMs, serverToday } from "../env";
import { failedField, pageErrorText } from "../errors";
import { addDays, fmtHoursShort, fmtMinutes, mdLabel, rangeLabel, splitByDay, stampLabel, zonedToUtcMs } from "../time";
import { DEFAULT_TZ, matchTimezone, orderTimezones, tzDisplayName, tzOffset, tzTimeLabel } from "../tz";
import { Arrow, Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { auditTzLine } from "./copy";
import { confirmTzTitle, M3_COPY, splitByLabel, tzNowLine, tzSaved, whatIfShift , useM3Copy} from "./m3copy";
import { Check, ChevD, ConfirmSheet, Lines, SearchIcon, TzLines } from "./m3ui";

/** Audit target of the ledger timezone (PM 2026-12-13, contract v1.8). */
export const SETTINGS_AUDIT = { targetKind: "settings", targetId: "ledger_timezone" } as const;

/** 29e: old → new for a settings.ledger_timezone_changed row, names through tzDisplayName (display only). */
function tzPair(row: Pick<AuditRow, "before" | "after">): { from: string; to: string } | null {
  const from = (row.before as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  const to = (row.after as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  if (typeof from !== "string" || typeof to !== "string") return null;
  return { from, to };
}

/** 29e main line: city names via tzDisplayName (old aliases mapped, e.g. Europe/Kiev -> 基辅). */
export function tzChangeLine(row: Pick<AuditRow, "before" | "after">): string | null {
  const p = tzPair(row);
  return p && tzDisplayName(p.from).city + " → " + tzDisplayName(p.to).city;
}

/** 29e grey secondary line: current-spelling IANA names. */
export function tzChangeIanaLine(row: Pick<AuditRow, "before" | "after">): string | null {
  const p = tzPair(row);
  return p && tzDisplayName(p.from).iana + " → " + tzDisplayName(p.to).iana;
}

/** 29a-29e: ledger settings. Options only from GET /api/admin/settings/timezones; the stored value is sent as is. */
export function SettingsPage() {
    useM3Copy();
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
      // 「最近的修改」 failing must not take down the rest of the page.
      await loadAudit().catch(() => setAudit([]));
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
      {saved && (
        <Notice tone="info">
          <span>{tzSaved(tzDisplayName(saved).city, tzDisplayName(saved).iana)}</span>
        </Notice>
      )}
      <div className="head">
        <h1 className="title-tags">
          {M3_COPY.settingsTitle}
          <Tag tone="mute">{M3_COPY.adminOnlyEdit}</Tag>
        </h1>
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
  const currentName = tzDisplayName(current);
  // 29b example (示例数据), computed in the browser: yesterday 18:00 to today 02:00 on the current ledger clock
  const day = addDays(serverToday(env), -1);
  const exStart = zonedToUtcMs(day, "18:00", current);
  const exEnd = exStart + 8 * 3600000;

  return (
    <main className="shell mid">
      {head}
      {notice && (
        <Notice tone="bad">
          <b>{notice}</b>
        </Notice>
      )}
      <div className="cols wide-l">
        <div className="stack">
          <section className="card">
            <h2>{M3_COPY.tzCard}</h2>
            <div className={fieldError ? "fld err" : "fld"}>
              <span className="lab" id="tz-lab">
                {M3_COPY.tzField}
              </span>
              <button
                type="button"
                className="field-like tz-field"
                aria-haspopup="dialog"
                aria-labelledby="tz-lab tz-val"
                aria-describedby="tz-note"
                aria-invalid={fieldError ? true : undefined}
                onClick={() => setPicking(true)}
              >
                <span id="tz-val" className="l1">
                  <b>{pickedName.city}</b>
                  <span className="off">{tzOffset(picked, now)}</span>
                </span>
                <code className="iana">{pickedName.iana}</code>
                <span className="go">
                  <ChevD />
                </span>
              </button>
              {fieldError ? (
                <FieldMessage id="tz-note">{M3_COPY.tzInvalid}</FieldMessage>
              ) : (
                <div className="hint" id="tz-note">
                  {tzNowLine(stampLabel(now, picked))}
                </div>
              )}
            </div>
            {changed && (
              <div className="whatif">
                <div className="sec-head">
                  <h3>{M3_COPY.whatIf}</h3>
                  <Tag tone="mute">{M3_COPY.sample}</Tag>
                </div>
                <p className="small muted">{whatIfShift(tzTimeLabel(current), mdLabel(day) + " " + rangeLabel(new Date(exStart).toISOString(), new Date(exEnd).toISOString(), current), fmtMinutes(480))}</p>
                <div className="diff">
                  <div className="col before">
                    <span className="k">{splitByLabel(currentName.city)}</span>
                    <span className="v">{splitLines(exStart, exEnd, current)}</span>
                  </div>
                  <div className="ar">
                    <Arrow />
                  </div>
                  <div className="col after">
                    <span className="k">{splitByLabel(pickedName.city)}</span>
                    <span className="v">{splitLines(exStart, exEnd, picked)}</span>
                  </div>
                </div>
              </div>
            )}
            <div className="actions">
              <button type="button" className="btn" disabled={!changed || busy} onClick={() => setConfirming(true)}>
                {M3_COPY.save}
              </button>
            </div>
          </section>
          {audit.length > 0 && (
            <section className="card">
              <div className="sec-head">
                <h2>{M3_COPY.recent}</h2>
                <Tag tone="mute">{M3_COPY.adminOnlySee}</Tag>
              </div>
              <ul className="audit">
                {audit.map((row) => (
                  <li key={row.id}>
                    <span className="when">
                      <span>{stampLabel(row.at, env.tz)}</span>
                      <span>{users.get(row.actorUserId ?? "")?.displayName ?? ""}</span>
                    </span>
                    <span className="ch">{M3_COPY.tzChanged}</span>
                    {tzChangeLine(row) && <span className="tzchg">{tzChangeLine(row)}</span>}
                    {tzChangeIanaLine(row) && <code className="iana">{tzChangeIanaLine(row)}</code>}
                  </li>
                ))}
              </ul>
              <p className="hintline">{auditTzLine(env.tz)}</p>
            </section>
          )}
        </div>
        <div className="stack">
          <section className="card">
            <h2>{M3_COPY.effects}</h2>
            <dl className="affects">
              {M3_COPY.effectRows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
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
          <Lines lines={[M3_COPY.confirmBody]} />
        </ConfirmSheet>
      )}
    </main>
  );
}

/** "12-09 记 6h" lines for the 29b example. */
function splitLines(startMs: number, endMs: number, tz: string) {
  return splitByDay(new Date(startMs).toISOString(), new Date(endMs).toISOString(), tz).map((p, i) => (
    <span key={p.date}>
      {i > 0 && <br />}
      {mdLabel(p.date) + (getActiveLocale() === "zh-HK" ? " 記 " : getActiveLocale() === "zh-CN" ? " 记 " : " ") + fmtHoursShort(p.minutes)}
    </span>
  ));
}

/** 29f / 29g: searchable list, Europe/London first and marked 默认. */
export function TzPicker({ zones, value, now, onPick, onClose }: { zones: string[]; value: string; now: number; onPick(z: string): void; onClose(): void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => zones.filter((z) => matchTimezone(z, q)), [zones, q]);
  return (
    <Sheet label={M3_COPY.pickTitle} onClose={onClose}>
      <div className="sheet-title">
        <h2>{M3_COPY.pickTitle}</h2>
      </div>
      <label className="search">
        <SearchIcon />
        <input type="search" aria-label={M3_COPY.pickTitle} placeholder={M3_COPY.searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <ul className="tzlist">
        {shown.map((z) => {
          const d = tzDisplayName(z);
          const on = z === value;
          return (
            <li key={z}>
              <button type="button" className={on ? "tz on" : "tz"} aria-pressed={on} onClick={() => onPick(z)}>
                <TzLines city={d.city} offset={tzOffset(z, now)} iana={d.iana} isDefault={z === DEFAULT_TZ} />
                {on && (
                  <span className="tick">
                    <Check />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
