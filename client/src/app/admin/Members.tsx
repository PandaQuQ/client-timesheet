import { useCallback, useEffect, useState } from "react";
import type { PasswordResetCodeResponse, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { localDate, stampLabel } from "../time";
import { tzIana } from "../tz";
import { Back, FieldMessage, LoadError, Loading, Notice, Tag } from "../ui";
import { CreateCodeSheet, codesHref } from "./Codes";
import { memberHref } from "./MemberHours";
import {
  demoteTitle,
  disableTitle,
  emailLabel,
  hoursOption,
  joinedLabel,
  ledgerTzEntryLine,
  M3_COPY,
  mfaResetTitle,
  promoteTitle,
  resetCodeShownTitle,
  resetCodeTitle,
  ROLE_LABEL,
  signoutTitle,
  validUntil,
} from "./m3copy";
import { Chips, ConfirmSheet, CopyButton, OnceCode, PanelSheet } from "./m3ui";

export const manageHref = (userId: string) => "#/members/" + encodeURIComponent(userId) + "/manage";
export const settingsHref = "#/settings";

/** 20a: 「两步验证已开启」「没开两步验证」「两步验证待设置」 (an admin who has not enrolled yet). */
function mfaState(u: UserSummary): string {
  if (u.mfaEnrolled) return M3_COPY.mfaOn;
  return u.role === "admin" ? M3_COPY.mfaPending : M3_COPY.mfaOff;
}

type Filter = "all" | "employee" | "admin" | "disabled";
const FILTERS = [
  ["all", M3_COPY.filterAll],
  ["employee", M3_COPY.filterEmployee],
  ["admin", M3_COPY.filterAdmin],
  ["disabled", M3_COPY.filterDisabled],
] as const;

function keep(u: UserSummary, f: Filter): boolean {
  if (f === "all") return true;
  if (f === "disabled") return u.status === "disabled";
  return u.status === "active" && u.role === f;
}

/** 20a: member list. Tapping a row opens the member's hours (24a); 「管理」 opens member management (20d). */
export function MembersPage() {
  const env = useEnv();
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    setError(null);
    env.admin
      .users()
      .then((r) => setUsers(r.items))
      .catch((e: unknown) => {
        const t = pageErrorText(e);
        if (t) setError(t);
      });
  }, [env]);
  useEffect(load, [load]);
  const shown = users?.filter((u) => keep(u, filter)) ?? [];
  return (
    <main className="shell mid">
      <div className="head row">
        <h1>{M3_COPY.membersTitle}</h1>
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          {M3_COPY.addMember}
        </button>
      </div>
      <Chips<Filter> label={M3_COPY.membersTitle} value={filter} options={FILTERS} onChange={setFilter} />
      {error ? (
        <LoadError text={error} onRetry={load} />
      ) : !users ? (
        <Loading />
      ) : (
        <div className="card">
          <ul className="list members">
            {shown.map((u) => {
              const off = u.status === "disabled";
              return (
                <li key={u.id} className={off ? "click off" : "click"} onClick={() => env.navigate(memberHref(u.id))}>
                  <div className="main">
                    <a className="t row-link" href={memberHref(u.id)} onClick={(e) => e.stopPropagation()}>
                      {u.displayName}
                      {u.id === env.me.user.id ? M3_COPY.you : ""}
                    </a>
                    <span className="s meta-line">
                      <Tag tone={u.role === "admin" ? "" : "mute"}>{ROLE_LABEL[u.role]}</Tag>
                      {off && <Tag tone="bad">{M3_COPY.disabledTag}</Tag>}
                      <span>{mfaState(u)}</span>
                      <span>{joinedLabel(localDate(u.createdAt, env.tz))}</span>
                    </span>
                  </div>
                  <div className="row-act">
                    <a className="btn ghost sm" href={manageHref(u.id)} onClick={(e) => e.stopPropagation()} aria-label={M3_COPY.manage + " " + u.displayName}>
                      {M3_COPY.manage}
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="entries">
        <a className="card entry" href={codesHref("signup")}>
          <span className="t">{M3_COPY.codesEntry}</span>
          <span className="s">{M3_COPY.codesEntryLine}</span>
        </a>
        <a className="card entry" href={settingsHref}>
          <span className="t">{M3_COPY.settingsEntry}</span>
          <span className="s">{ledgerTzEntryLine(tzIana(env.tz))}</span>
        </a>
      </div>
      {adding && <CreateCodeSheet onClose={() => setAdding(false)} />}
    </main>
  );
}

type Dialog = "disable" | "mfa" | "signout" | "promote" | "demote" | "resetCode";

/** 20d (+ 20b, 20e, 20c): one member's profile, role, sign-in and account status. */
export function MemberDetail({ userId }: { userId: string }) {
  const env = useEnv();
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [notice, setNotice] = useState<"lastAdmin" | string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await env.admin.users();
      setUsers(r.items);
      const u = r.items.find((x) => x.id === userId);
      if (u) setName(u.displayName);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, userId]);
  useEffect(() => {
    void load();
  }, [load]);

  const back = <Back href="#/members">{M3_COPY.membersTitle}</Back>;
  if (error)
    return (
      <main className="shell mid">
        {back}
        <LoadError text={error} onRetry={() => void load()} />
      </main>
    );
  if (!users)
    return (
      <main className="shell mid">
        {back}
        <Loading />
      </main>
    );
  const user = users.find((u) => u.id === userId);
  if (!user)
    return (
      <main className="shell mid">
        {back}
        <Notice tone="bad">
          <b>{M3_COPY.notFound}</b>
        </Notice>
      </main>
    );

  const self = user.id === env.me.user.id;
  const off = user.status === "disabled";
  const lastAdmin = user.role === "admin" && !off && users.filter((u) => u.role === "admin" && u.status === "active").length <= 1;
  const replace = (next: UserSummary) => setUsers((list) => list && list.map((u) => (u.id === next.id ? next : u)));

  /** Runs one action. Ending your own sessions goes straight to /login?reason=signed_out (SPEC §12.3). */
  const run = async (action: () => Promise<UserSummary | void>, endsOwnSession: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await action();
      if (endsOwnSession) {
        env.signedOut();
        return;
      }
      if (res) replace(res);
      else await load();
      setDialog(null);
    } catch (e) {
      setDialog(null);
      if (e instanceof ApiError && e.code === "last_admin") {
        setNotice("lastAdmin");
        return;
      }
      if (e instanceof ApiError && e.code === "not_found") {
        setUsers((list) => list && list.filter((u) => u.id !== userId));
        return;
      }
      const t = pageErrorText(e);
      if (t) setNotice(t);
    } finally {
      setBusy(false);
    }
  };

  const saveName = async () => {
    const next = name.trim();
    if (next.length < 1 || next.length > 60) {
      setNameError(M3_COPY.nameInvalid);
      return;
    }
    setBusy(true);
    setNameError(null);
    setNotice(null);
    try {
      const res = await env.admin.patchUser(user.id, { displayName: next });
      replace(res);
      setName(res.displayName);
    } catch (e) {
      if (e instanceof ApiError && e.code === "display_name_taken") setNameError(M3_COPY.nameTaken);
      else if (failedField(e) === "displayName") setNameError(M3_COPY.nameInvalid);
      else {
        const t = pageErrorText(e);
        if (t) setNotice(t);
      }
    } finally {
      setBusy(false);
    }
  };

  const patch = (body: Parameters<typeof env.admin.patchUser>[1], endsOwn: boolean) => void run(() => env.admin.patchUser(user.id, body), endsOwn);
  const mfaLine = user.mfaEnrolled ? M3_COPY.mfaOnLine : user.role === "admin" ? M3_COPY.mfaPendingLine : M3_COPY.mfaOffLine;
  const n = user.displayName;

  return (
    <main className="shell mid member-detail">
      {back}
      {notice && (
        <Notice tone={notice === "lastAdmin" ? "warn" : "bad"}>
          <b>{notice === "lastAdmin" ? M3_COPY.lastAdminNotice : notice}</b>{" "}
          {notice === "lastAdmin" && (
            <button type="button" className="link" onClick={() => void load().then(() => setNotice(null))}>
              {M3_COPY.refresh}
            </button>
          )}
        </Notice>
      )}
      <div className={off ? "head off" : "head"}>
        <h1>
          {n}
          {self ? M3_COPY.you : ""}
        </h1>
        <p className="meta-line">
          <Tag tone={user.role === "admin" ? "" : "mute"}>{ROLE_LABEL[user.role]}</Tag>
          {off && <Tag tone="bad">{M3_COPY.disabledTag}</Tag>}
        </p>
        <p className="lede">{emailLabel(user.email)}</p>
        <p className="lede">{joinedLabel(localDate(user.createdAt, env.tz))}</p>
        <a className="btn ghost sm" href={memberHref(user.id)}>
          {M3_COPY.viewHours}
        </a>
      </div>
      {self && (
        <Notice tone="info">
          <b>{M3_COPY.selfTitle}</b>
          <br />
          {M3_COPY.selfBody}
        </Notice>
      )}
      <div className="cols">
        <div className="stack">
          <section className="card">
            <h2>{M3_COPY.profile}</h2>
            <form
              className="sheet-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void saveName();
              }}
            >
              <div className={nameError ? "fld err" : "fld"}>
                <label htmlFor="dn">{M3_COPY.displayName}</label>
                <input id="dn" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-describedby="dn-note" aria-invalid={nameError ? true : undefined} />
                {nameError ? (
                  <FieldMessage id="dn-note">{nameError}</FieldMessage>
                ) : (
                  <div className="hint" id="dn-note">
                    {M3_COPY.displayNameHint}
                  </div>
                )}
              </div>
              <div className="actions end">
                <button type="submit" className="btn" disabled={busy || name.trim() === user.displayName}>
                  {M3_COPY.save}
                </button>
              </div>
            </form>
          </section>
          <section className="card">
            <h2>{M3_COPY.role}</h2>
            {off ? (
              <p className="hintline">{M3_COPY.disabledRole}</p>
            ) : user.role === "employee" ? (
              <ActionRow line={M3_COPY.employeeRoleLine}>
                <button type="button" className="btn" disabled={busy} onClick={() => setDialog("promote")}>
                  {M3_COPY.promote}
                </button>
              </ActionRow>
            ) : (
              <ActionRow line={M3_COPY.adminRoleLine} blocked={lastAdmin ? M3_COPY.lastAdmin : undefined}>
                <button type="button" className="btn ghost" disabled={busy || lastAdmin} onClick={() => setDialog("demote")}>
                  {M3_COPY.demote}
                </button>
              </ActionRow>
            )}
          </section>
        </div>
        <div className="stack">
          <section className="card">
            <h2>{M3_COPY.security}</h2>
            <ActionRow line={M3_COPY.signoutLine}>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => setDialog("signout")}>
                {M3_COPY.signout}
              </button>
            </ActionRow>
            <ActionRow line={mfaLine} blocked={user.mfaEnrolled ? undefined : M3_COPY.mfaNone}>
              <button type="button" className="btn ghost" disabled={busy || !user.mfaEnrolled} onClick={() => setDialog("mfa")}>
                {M3_COPY.mfaReset}
              </button>
            </ActionRow>
            {off ? (
              <p className="hintline">{M3_COPY.disabledNoReset}</p>
            ) : (
              <ActionRow line={M3_COPY.resetCodeLine}>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setDialog("resetCode")}>
                  {M3_COPY.resetCode}
                </button>
              </ActionRow>
            )}
          </section>
          <section className="card">
            <h2>{M3_COPY.status}</h2>
            {off ? (
              <ActionRow line={M3_COPY.enableLine}>
                <button type="button" className="btn" disabled={busy} onClick={() => patch({ status: "active" }, false)}>
                  {M3_COPY.enable}
                </button>
              </ActionRow>
            ) : (
              <ActionRow line={M3_COPY.disableLine} blocked={lastAdmin ? M3_COPY.lastAdmin : undefined}>
                <button type="button" className="btn ghost" disabled={busy || lastAdmin} onClick={() => setDialog("disable")}>
                  {M3_COPY.disable}
                </button>
              </ActionRow>
            )}
          </section>
        </div>
      </div>

      {dialog === "disable" && (
        <ConfirmSheet
          title={self ? M3_COPY.disableSelfTitle : disableTitle(n)}
          action={M3_COPY.disable}
          danger
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={() => patch({ status: "disabled" }, self)}
        >
          {self ? (
            <>
              <p className="strong-line">{M3_COPY.youSignOut}</p>
              <p>{M3_COPY.disableSelfBody}</p>
            </>
          ) : (
            <p>{M3_COPY.disableBody}</p>
          )}
          {user.hasOpenEntry && (
            <Notice>
              <span>{M3_COPY.openEntry}</span>{" "}
              <a href={memberHref(user.id)}>{M3_COPY.viewHours}</a>
            </Notice>
          )}
        </ConfirmSheet>
      )}
      {dialog === "mfa" && (
        <ConfirmSheet title={mfaResetTitle(n)} action={M3_COPY.mfaReset} danger busy={busy} onClose={() => setDialog(null)} onConfirm={() => void run(() => env.admin.resetMfa(user.id), self)}>
          <p>{M3_COPY.mfaResetBody}</p>
          <p>{user.role === "admin" ? M3_COPY.mfaResetAdmin : M3_COPY.mfaResetEmployee}</p>
          {self && <p className="strong-line">{M3_COPY.youSignOut}</p>}
        </ConfirmSheet>
      )}
      {dialog === "signout" && (
        <ConfirmSheet title={signoutTitle(n)} action={M3_COPY.signout} danger busy={busy} onClose={() => setDialog(null)} onConfirm={() => void run(() => env.admin.revokeSessions(user.id), self)}>
          <p>{M3_COPY.signoutBody}</p>
          {self && <p className="strong-line">{M3_COPY.youSignOut}</p>}
        </ConfirmSheet>
      )}
      {dialog === "promote" && (
        <ConfirmSheet title={promoteTitle(n)} action={M3_COPY.promote} busy={busy} onClose={() => setDialog(null)} onConfirm={() => patch({ role: "admin" }, false)}>
          {M3_COPY.promoteBody.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </ConfirmSheet>
      )}
      {dialog === "demote" && (
        <ConfirmSheet title={demoteTitle(n)} action={M3_COPY.demote} busy={busy} onClose={() => setDialog(null)} onConfirm={() => patch({ role: "employee" }, self)}>
          {self ? <p className="strong-line">{M3_COPY.youSignOut}</p> : <p>{M3_COPY.demoteBody}</p>}
        </ConfirmSheet>
      )}
      {dialog === "resetCode" && <ResetCodeSheet user={user} onClose={() => setDialog(null)} onStale={() => void load()} />}
    </main>
  );
}

function ActionRow({ line, blocked, children }: { line: string; blocked?: string; children: React.ReactNode }) {
  return (
    <div className="act-row">
      <p className="hintline">{line}</p>
      <div className="act-btn">
        {children}
        {blocked && <span className="muted small">{blocked}</span>}
      </div>
    </div>
  );
}

const RESET_HOURS = [24, 48, 72] as const;

/** 20c: choose an expiry, generate, then show the code once. */
function ResetCodeSheet({ user, onClose, onStale }: { user: UserSummary; onClose(): void; onStale(): void }) {
  const env = useEnv();
  const [hours, setHours] = useState<(typeof RESET_HOURS)[number]>(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<PasswordResetCodeResponse | null>(null);
  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      setMade(await env.admin.passwordResetCode(user.id, { expiresInHours: hours }));
    } catch (e) {
      // 422 {field:'status'}: he was disabled meanwhile; the page reloads into 20d-disabled
      if (failedField(e) === "status" || (e instanceof ApiError && e.code === "not_found")) {
        onClose();
        onStale();
        return;
      }
      setError(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (made)
    return (
      <PanelSheet title={resetCodeShownTitle(user.displayName)} onClose={onClose}>
        <OnceCode code={made.code} />
        <p>{M3_COPY.resetShownBody}</p>
        <p className="muted small">
          {M3_COPY.resetCodeKind}，{validUntil(stampLabel(made.expiresAt, env.tz), env.tz)}
        </p>
        <p className="hintline">{M3_COPY.resetShownHow}</p>
        <div className="actions end">
          <CopyButton label={M3_COPY.copyResetCode} text={made.code} copy={env.copyText} />
          <button type="button" className="btn" onClick={onClose}>
            {M3_COPY.done}
          </button>
        </div>
      </PanelSheet>
    );
  return (
    <ConfirmSheet
      title={resetCodeTitle(user.displayName)}
      action={M3_COPY.resetCode}
      busy={busy}
      onClose={onClose}
      onConfirm={() => void generate()}
      error={
        error ? (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        ) : undefined
      }
    >
      <p>{M3_COPY.resetCodeBody}</p>
      <div className="fld">
        <span className="lbl">{M3_COPY.expiry}</span>
        <Chips<(typeof RESET_HOURS)[number]> label={M3_COPY.expiry} value={hours} options={RESET_HOURS.map((h) => [h, hoursOption(h)] as const)} onChange={setHours} />
      </div>
    </ConfirmSheet>
  );
}

/** Ledger timezone as stored (used by 20a's bottom entry). */
export const ledgerIana = tzIana;
