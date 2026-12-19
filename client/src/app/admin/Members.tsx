import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { PasswordResetCodeResponse, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { localDate, stampLabel } from "../time";
import { tzDisplayName } from "../tz";
import { Back, FieldMessage, LoadError, Loading, Notice, Tag } from "../ui";
import { CreateCodeSheet, codesHref } from "./Codes";
import { projectsHref } from "./Projects";
import { sharePagesHref } from "./SharePages";
import { SHARE_COPY } from "../../share/copy";
import { memberHref } from "./MemberHours";
import {
  deletedOnLine,
  deleteUserTitle,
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
  useM3Copy,
} from "./m3copy";
import { PROJECTS_ENTRY_SUB } from "./copy";
import { useLocale } from "../../locale";
import { ChevR, Chips, ConfirmSheet, CopyButton, Lines, OnceCode, PanelSheet, Seg } from "./m3ui";

export const manageHref = (userId: string) => "#/members/" + encodeURIComponent(userId) + "/manage";
export const settingsHref = "#/settings";

/** 20a: 「两步验证已开启」「没开两步验证」「两步验证待设置」 (an admin who has not enrolled yet). */
function mfaState(u: UserSummary): string {
  if (u.mfaEnrolled) return M3_COPY.mfaOn;
  return u.role === "admin" ? M3_COPY.mfaPending : M3_COPY.mfaOff;
}

export function RoleTag({ role }: { role: UserSummary["role"] }) {
  return <Tag tone={role === "admin" ? "" : "mute"}>{ROLE_LABEL[role]}</Tag>;
}

type Filter = "all" | "employee" | "admin" | "disabled" | "deleted";
const filterOptions = () => [
  ["all", M3_COPY.filterAll],
  ["employee", M3_COPY.filterEmployee],
  ["admin", M3_COPY.filterAdmin],
  ["disabled", M3_COPY.filterDisabled],
  ["deleted", M3_COPY.filterDeleted],
] as const;

function keep(u: UserSummary, f: Filter): boolean {
  if (f === "deleted") return u.status === "deleted";
  if (u.status === "deleted") return false;
  if (f === "all") return true;
  if (f === "disabled") return u.status === "disabled";
  return u.status === "active" && u.role === f;
}

/** 20a / v1.15 46a: member list with active, disabled, and deleted filters and linked actions. */
export function MembersPage() {
  useM3Copy();
  const locale = useLocale();
  const env = useEnv();
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserSummary | null>(null);

  const wantDeleted = filter === "deleted";
  const load = useCallback(() => {
    setError(null);
    env.admin
      .users(wantDeleted ? "deleted" : undefined)
      .then((r) => setUsers(r.items))
      .catch((e: unknown) => {
        const t = pageErrorText(e);
        if (t) setError(t);
      });
  }, [env, wantDeleted]);
  useEffect(() => {
    setUsers(null);
    setNotice(null);
    load();
  }, [load]);

  const reEnable = async (u: UserSummary) => {
    setBusyId(u.id);
    setNotice(null);
    try {
      await env.admin.patchUser(u.id, { status: "active" });
      load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        setNotice(M3_COPY.userDeletedNotice);
        load();
      } else {
        const t = pageErrorText(e);
        if (t) setNotice(t);
      }
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (u: UserSummary) => {
    setBusyId(u.id);
    setNotice(null);
    try {
      await env.admin.deleteUser(u.id);
      setDeleteTarget(null);
      load();
    } catch (e) {
      setDeleteTarget(null);
      if (e instanceof ApiError && e.code === "cannot_delete_self") setNotice(M3_COPY.cannotDeleteSelfNotice);
      else if (e instanceof ApiError && e.code === "last_admin") setNotice(M3_COPY.lastAdminNotice);
      else if (e instanceof ApiError && e.code === "user_deleted") {
        setNotice(M3_COPY.userDeletedNotice);
        load();
      } else {
        const t = pageErrorText(e);
        if (t) setNotice(t);
      }
    } finally {
      setBusyId(null);
    }
  };

  const shown = users?.filter((u) => keep(u, filter)) ?? [];
  return (
    <main className="shell mid">
      <div className="head row">
        <h1>{M3_COPY.membersTitle}</h1>
        <button type="button" className="btn sm" onClick={() => setAdding(true)}>
          {M3_COPY.addMember}
        </button>
      </div>
      <div className="member-filters"><Chips<Filter> label={M3_COPY.membersTitle} value={filter} options={filterOptions()} onChange={setFilter} /></div>
      {notice && (
        <Notice tone="warn" icon="warn">
          <b>{notice}</b>
        </Notice>
      )}
      {error ? (
        <LoadError text={error} onRetry={load} />
      ) : !users ? (
        <Loading />
      ) : shown.length === 0 && filter === "deleted" ? (
        <section className="card">
          <p className="muted">{M3_COPY.emptyDeletedMembers}</p>
        </section>
      ) : (
        <section className="card">
          <ul className="list">
            {shown.map((u) => {
              const off = u.status === "disabled";
              const deleted = u.status === "deleted";
              const self = u.id === env.me.user.id;
              const rowBusy = busyId === u.id;
              if (deleted) {
                return (
                  <li key={u.id} className="is-deleted stack-m">
                    <div className="main">
                      <span className="t">
                        <span className="code-name deleted">{u.displayName}</span>
                        <RoleTag role={u.role} />
                        <Tag tone="deleted">{M3_COPY.deletedTag}</Tag>
                      </span>
                      <span className="s meta">
                        <span>{M3_COPY.deletedMemberLine}</span>
                        {u.deletedAt && <span>{deletedOnLine(localDate(u.deletedAt, env.tz))}</span>}
                      </span>
                    </div>
                    <div className="row-act">
                      <a className="btn ghost sm" href={memberHref(u.id)}>
                        {M3_COPY.viewHoursFull}
                      </a>
                    </div>
                  </li>
                );
              }
              return (
                <li key={u.id} className={off ? "click faded stack-m" : "click"} onClick={() => env.navigate(memberHref(u.id))}>
                  <div className="main">
                    <span className="t">
                      <a className="row-link" href={memberHref(u.id)} onClick={(e) => e.stopPropagation()}>
                        {u.displayName}
                      </a>
                      {self && <span className="you">{M3_COPY.you}</span>}
                      <RoleTag role={u.role} />
                      {off && <Tag tone="warn">{M3_COPY.disabledTag}</Tag>}
                    </span>
                    <span className="s meta">
                      <span>{mfaState(u)}</span>
                      <span>{joinedLabel(localDate(u.createdAt, env.tz))}</span>
                    </span>
                  </div>
                  {off ? (
                    <div className="row-act" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="btn ghost sm" disabled={rowBusy} onClick={() => void reEnable(u)}>
                        {M3_COPY.reEnable}
                      </button>
                      {!self && (
                        <button type="button" className="btn ghost danger sm" disabled={rowBusy} onClick={() => setDeleteTarget(u)}>
                          {M3_COPY.deleteAccount}
                        </button>
                      )}
                      <a className="btn ghost sm" href={manageHref(u.id)} aria-label={M3_COPY.manage + " " + u.displayName}>
                        {M3_COPY.manage}
                      </a>
                    </div>
                  ) : (
                    <div className="end">
                      <a className="btn ghost sm" href={manageHref(u.id)} onClick={(e) => e.stopPropagation()} aria-label={M3_COPY.manage + " " + u.displayName}>
                        {M3_COPY.manage}
                      </a>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="card entries">
        <ul className="list">
          <li>
            <a className="row-link" href={codesHref("signup")}>
              <span className="main">
                <span className="t">{M3_COPY.codesEntry}</span>
                <span className="s">{M3_COPY.codesEntryLine}</span>
              </span>
              <span className="go">
                <ChevR />
              </span>
            </a>
          </li>
          <li>
            <a className="row-link" href={settingsHref}>
              <span className="main">
                <span className="t">{M3_COPY.settingsEntry}</span>
                <span className="s">{ledgerTzEntryLine(tzDisplayName(env.tz).city)}</span>
              </span>
              <span className="go">
                <ChevR />
              </span>
            </a>
          </li>
          <li>
            <a className="row-link" href={projectsHref}>
              <span className="main">
                <span className="t">{M3_COPY.projectsTitle}</span>
                <span className="s">{PROJECTS_ENTRY_SUB[locale]}</span>
              </span>
              <span className="go">
                <ChevR />
              </span>
            </a>
          </li>
          <li>
            <a className="row-link" href={sharePagesHref}>
              <span className="main">
                <span className="t">{SHARE_COPY.entry}</span>
                <span className="s">{SHARE_COPY.entryLine}</span>
              </span>
              <span className="go">
                <ChevR />
              </span>
            </a>
          </li>
        </ul>
      </section>
      {adding && <CreateCodeSheet onClose={() => setAdding(false)} />}
      {deleteTarget && (
        <ConfirmSheet
          title={deleteUserTitle(deleteTarget.displayName)}
          action={M3_COPY.deleteAccount}
          danger
          busy={busyId === deleteTarget.id}
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDelete(deleteTarget)}
        >
          <Lines lines={[M3_COPY.deleteAccountBody]} />
          {deleteTarget.hasOpenEntry && (
            <Notice icon="warn">
              <b>{M3_COPY.openEntry}</b>
              <a href={memberHref(deleteTarget.id)}>{M3_COPY.viewHours}</a>
            </Notice>
          )}
        </ConfirmSheet>
      )}
    </main>
  );
}

type Dialog = "disable" | "delete" | "mfa" | "signout" | "promote" | "demote" | "resetCode";

function SetRow({ title, line, muted, children }: { title: string; line: string; muted?: boolean; children?: ReactNode }) {
  return (
    <div className="setrow">
      <div className="txt">
        <h3>{title}</h3>
        <p className={muted ? "muted" : undefined}>{line}</p>
      </div>
      {children && <div className="act">{children}</div>}
    </div>
  );
}

/** 20d (+ 20b, 20e, 20c, v1.15 soft-delete): one member's profile, role, sign-in and account status. */
export function MemberDetail({ userId }: { userId: string }) {
  useM3Copy();
  const env = useEnv();
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await env.admin.users("all");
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

  // v1.15: read-only view for soft-deleted accounts
  if (user.status === "deleted") {
    return (
      <main className="shell mid is-disabled">
        {back}
        <div className="head">
          <h1 className="title-tags">
            <span className="code-name deleted">{user.displayName}</span>
            <RoleTag role={user.role} />
            <Tag tone="deleted">{M3_COPY.deletedTag}</Tag>
          </h1>
          <p className="meta muted">
            <span>{emailLabel(user.email)}</span>
            <span>{joinedLabel(localDate(user.createdAt, env.tz))}</span>
            {user.deletedAt && <span>{deletedOnLine(localDate(user.deletedAt, env.tz))}</span>}
          </p>
        </div>
        <Notice tone="info">
          <span>{M3_COPY.deletedMemberDetailLine}</span>
        </Notice>
        <div className="actions">
          <a className="btn ghost sm" href={memberHref(user.id)}>
            {M3_COPY.viewHoursFull}
          </a>
        </div>
      </main>
    );
  }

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
        setNotice(M3_COPY.lastAdminNotice);
        return;
      }
      if (e instanceof ApiError && e.code === "cannot_delete_self") {
        setNotice(M3_COPY.cannotDeleteSelfNotice);
        return;
      }
      if (e instanceof ApiError && e.code === "user_deleted") {
        setNotice(M3_COPY.userDeletedNotice);
        await load();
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
      else if (e instanceof ApiError && e.code === "user_deleted") {
        setNotice(M3_COPY.userDeletedNotice);
        await load();
      } else if (failedField(e) === "displayName") setNameError(M3_COPY.nameInvalid);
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
  const lastAdminNotice = notice === M3_COPY.lastAdminNotice;

  return (
    <main className={off ? "shell mid is-disabled" : "shell mid"}>
      {back}
      {notice && (
        <Notice tone={lastAdminNotice ? "warn" : "bad"} icon="warn">
          <b>{notice}</b>
          {lastAdminNotice && (
            <button type="button" className="link" onClick={() => void load().then(() => setNotice(null))}>
              {M3_COPY.refresh}
            </button>
          )}
        </Notice>
      )}
      {self && !notice && (
        <Notice tone="info">
          <b>{M3_COPY.selfTitle}</b>
          <span>{M3_COPY.selfBody}</span>
        </Notice>
      )}
      <div className="head">
        <h1 className="title-tags">
          {n}
          {self && <span className="you">{M3_COPY.you}</span>}
          <RoleTag role={user.role} />
          {off && <Tag tone="warn">{M3_COPY.disabledTag}</Tag>}
        </h1>
        <p className="meta muted">
          <span>{emailLabel(user.email)}</span>
          <span>{joinedLabel(localDate(user.createdAt, env.tz))}</span>
        </p>
        <p>
          <a className="link" href={memberHref(user.id)}>
            {M3_COPY.viewHours}
          </a>
        </p>
      </div>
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
              <div className="actions">
                <button type="submit" className="btn sm" disabled={busy || (name.trim() === user.displayName && !nameError)}>
                  {M3_COPY.save}
                </button>
              </div>
            </form>
          </section>
          <section className="card">
            <h2>{M3_COPY.role}</h2>
            {off ? (
              <p className="muted">{M3_COPY.disabledRole}</p>
            ) : user.role === "employee" ? (
              <>
                <p>{M3_COPY.employeeRoleLine}</p>
                <div className="actions">
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setDialog("promote")}>
                    {M3_COPY.promote}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>{M3_COPY.adminRoleLine}</p>
                <div className="actions">
                  <button type="button" className="btn ghost sm" disabled={busy || lastAdmin} onClick={() => setDialog("demote")}>
                    {M3_COPY.demote}
                  </button>
                  {lastAdmin && <span className="aside">{M3_COPY.lastAdmin}</span>}
                </div>
              </>
            )}
          </section>
        </div>
        <div className="stack">
          <section className="card">
            <h2>{M3_COPY.security}</h2>
            <SetRow title={M3_COPY.mfaRowTitle} line={mfaLine}>
              <button type="button" className="btn danger sm" disabled={busy || !user.mfaEnrolled} onClick={() => setDialog("mfa")}>
                {M3_COPY.mfaReset}
              </button>
              {!user.mfaEnrolled && <span className="aside">{M3_COPY.mfaNone}</span>}
            </SetRow>
            {/* WF 20d-disabled: a disabled member has no sessions, so no 强制下线 */}
            {!off && (
              <SetRow title={M3_COPY.signoutRowTitle} line={M3_COPY.signoutLine}>
                <button type="button" className="btn danger sm" disabled={busy} onClick={() => setDialog("signout")}>
                  {M3_COPY.signout}
                </button>
              </SetRow>
            )}
            {/* B8: no reset code entry on your own account */}
            {self ? null : off ? (
              <SetRow title={M3_COPY.resetRowTitle} line={M3_COPY.disabledNoReset} muted />
            ) : (
              <SetRow title={M3_COPY.resetRowTitle} line={M3_COPY.resetCodeLine}>
                <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setDialog("resetCode")}>
                  {M3_COPY.resetCode}
                </button>
              </SetRow>
            )}
          </section>
          <section className="card">
            <h2>{M3_COPY.status}</h2>
            {off ? (
              <>
                <p>{M3_COPY.enableLine}</p>
                <div className="actions">
                  <button type="button" className="btn sm" disabled={busy} onClick={() => patch({ status: "active" }, false)}>
                    {M3_COPY.enable}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>{M3_COPY.disableLine}</p>
                <div className="actions">
                  <button type="button" className="btn danger sm" disabled={busy || lastAdmin} onClick={() => setDialog("disable")}>
                    {M3_COPY.disable}
                  </button>
                  {lastAdmin && <span className="aside">{M3_COPY.lastAdmin}</span>}
                </div>
              </>
            )}
            {!self && (
              <SetRow title={M3_COPY.deleteAccount} line={M3_COPY.deleteAccountLine}>
                <button type="button" className="btn danger sm" disabled={busy || lastAdmin} onClick={() => setDialog("delete")}>
                  {M3_COPY.deleteAccount}
                </button>
                {lastAdmin && <span className="aside">{M3_COPY.lastAdmin}</span>}
              </SetRow>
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
          <Lines lines={self ? [M3_COPY.youSignOut, M3_COPY.disableSelfBody] : [M3_COPY.disableBody]} />
          {user.hasOpenEntry && (
            <Notice icon="warn">
              <b>{M3_COPY.openEntry}</b>
              <a href={memberHref(user.id)}>{M3_COPY.viewHours}</a>
            </Notice>
          )}
        </ConfirmSheet>
      )}
      {dialog === "delete" && (
        <ConfirmSheet
          title={deleteUserTitle(n)}
          action={M3_COPY.deleteAccount}
          danger
          busy={busy}
          onClose={() => setDialog(null)}
          onConfirm={() => void run(() => env.admin.deleteUser(user.id), false)}
        >
          <Lines lines={[M3_COPY.deleteAccountBody]} />
          {user.hasOpenEntry && (
            <Notice icon="warn">
              <b>{M3_COPY.openEntry}</b>
              <a href={memberHref(user.id)}>{M3_COPY.viewHours}</a>
            </Notice>
          )}
        </ConfirmSheet>
      )}
      {dialog === "mfa" && (
        <ConfirmSheet title={mfaResetTitle(n)} action={M3_COPY.mfaReset} danger busy={busy} onClose={() => setDialog(null)} onConfirm={() => void run(() => env.admin.resetMfa(user.id), self)}>
          <Lines lines={[M3_COPY.mfaResetBody, user.role === "admin" ? M3_COPY.mfaResetAdmin : M3_COPY.mfaResetEmployee, ...(self ? [M3_COPY.youSignOut] : [])]} />
        </ConfirmSheet>
      )}
      {dialog === "signout" && (
        <ConfirmSheet title={signoutTitle(n)} action={M3_COPY.signout} danger busy={busy} onClose={() => setDialog(null)} onConfirm={() => void run(() => env.admin.revokeSessions(user.id), self)}>
          <Lines lines={[M3_COPY.signoutBody, ...(self ? [M3_COPY.youSignOut] : [])]} />
        </ConfirmSheet>
      )}
      {dialog === "promote" && (
        <ConfirmSheet title={promoteTitle(n)} action={M3_COPY.promote} busy={busy} onClose={() => setDialog(null)} onConfirm={() => patch({ role: "admin" }, false)}>
          <Lines lines={M3_COPY.promoteBody} />
        </ConfirmSheet>
      )}
      {dialog === "demote" && (
        <ConfirmSheet title={self ? M3_COPY.demoteSelfTitle : demoteTitle(n)} action={M3_COPY.demote} busy={busy} onClose={() => setDialog(null)} onConfirm={() => patch({ role: "employee" }, self)}>
          <Lines lines={[self ? M3_COPY.demoteSelfBody : M3_COPY.demoteBody]} />
        </ConfirmSheet>
      )}
      {dialog === "resetCode" && <ResetCodeSheet user={user} onClose={() => setDialog(null)} onStale={() => void load()} />}
    </main>
  );
}

const RESET_HOURS = [24, 48, 72] as const;

/** 20c: choose an expiry, generate, then show the code once. */
function ResetCodeSheet({ user, onClose, onStale }: { user: UserSummary; onClose(): void; onStale(): void }) {
  useM3Copy();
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
      // 422 {field:'status'} or 409 user_deleted: disabled/deleted meanwhile; reload into updated state
      if (failedField(e) === "status" || (e instanceof ApiError && (e.code === "not_found" || e.code === "user_deleted"))) {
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
        <OnceCode body={M3_COPY.resetShownBody} kind={M3_COPY.resetCodeKind} code={made.code} until={validUntil(stampLabel(made.expiresAt, env.tz), env.tz)} />
        <p className="muted">{M3_COPY.resetShownHow}</p>
        <div className="actions end">
          <CopyButton label={M3_COPY.copyResetCode} text={made.code} copy={env.copyText} primary />
          <button type="button" className="btn ghost" onClick={onClose}>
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
      <p className="muted">{M3_COPY.resetCodeBody}</p>
      <div className="fld">
        <span className="lab">{M3_COPY.expiry}</span>
        <Seg<(typeof RESET_HOURS)[number]> label={M3_COPY.expiry} value={hours} options={RESET_HOURS.map((h) => [h, hoursOption(h)] as const)} onChange={setHours} />
      </div>
    </ConfirmSheet>
  );
}
