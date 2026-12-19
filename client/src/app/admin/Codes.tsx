import { useCallback, useEffect, useState } from "react";
import type { CreateRegistrationCodeResponse, RegistrationCodeItem, RegistrationCodeStatus, Role, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { stampLabel } from "../time";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag, type Tone } from "../ui";
import { manageHref, RoleTag } from "./Members";
import {
  codeExpiredAt,
  codeExpiredUnused,
  codeRevokedAt,
  codeUsedAt,
  codeUsedDisabled,
  confirmDeleteCodeBody,
  hoursOption,
  M3_COPY,
  regeneratedResetLede,
  regeneratedSignupLede,
  resetActiveDisabled,
  resetRowTitle,
  ROLE_LABEL,
  signupKindLine,
  useM3Copy,
  validUntil,
} from "./m3copy";
import { Chips, CopyButton, OnceCode, PanelSheet, Seg } from "./m3ui";

type Kind = RegistrationCodeItem["kind"];
export const codesHref = (kind: Kind) => "#/codes?kind=" + kind;
export function codesKind(hash: string): Kind {
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  return q.get("kind") === "password_reset" ? "password_reset" : "signup";
}

/** The invite link carries the code in the fragment; /redeem reads it and clears it with replaceState (B10). */
export const inviteLink = (origin: string, code: string) => origin + "/redeem#code=" + encodeURIComponent(code);

type StatusFilter = "all" | RegistrationCodeStatus;
const statusOptions = () => [
  ["all", M3_COPY.statusAll],
  ["active", M3_COPY.statusActive],
  ["used", M3_COPY.statusUsed],
  ["expired", M3_COPY.statusExpired],
  ["revoked", M3_COPY.statusRevoked],
] as const;
const statusTag = (): Record<RegistrationCodeStatus, { text: string; tone: Tone }> => ({
  active: { text: M3_COPY.statusActive, tone: "ok" },
  used: { text: M3_COPY.statusUsed, tone: "mute" },
  expired: { text: M3_COPY.statusExpired, tone: "mute" },
  revoked: { text: M3_COPY.statusRevoked, tone: "mute" },
});

type RegeneratedResult =
  | { kind: "signup"; code: string; expiresAt: string; role: Role; name: string | null }
  | { kind: "password_reset"; code: string; expiresAt: string; name: string };

/** 22a / 22b / v1.15 45a / 45b: registration codes and reset codes, two tabs (?kind=signup|password_reset). */
export function CodesPage({ kind }: { kind: Kind }) {
  useM3Copy();
  const env = useEnv();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [items, setItems] = useState<RegistrationCodeItem[] | null>(null);
  const [users, setUsers] = useState<Map<string, UserSummary>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [rowNotice, setRowNotice] = useState<{ id: string; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [regenerated, setRegenerated] = useState<RegeneratedResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [codes, us] = await Promise.all([
        env.admin.codes(kind, status === "all" ? undefined : status),
        env.admin.users("all"),
      ]);
      setItems(codes.items);
      setUsers(new Map(us.items.map((u) => [u.id, u])));
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, kind, status]);
  useEffect(() => {
    setItems(null);
    setRowNotice(null);
    setConfirmDeleteId(null);
    void load();
  }, [load]);

  const revoke = async (c: RegistrationCodeItem) => {
    setRowNotice(null);
    setBusyId(c.id);
    try {
      await env.admin.revokeCode(c.id);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "code_not_active") setRowNotice({ id: c.id, text: M3_COPY.codeNotActive });
      else {
        const t = pageErrorText(e);
        if (t) setRowNotice({ id: c.id, text: t });
      }
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (c: RegistrationCodeItem) => {
    setRowNotice(null);
    setBusyId(c.id);
    try {
      await env.admin.deleteCode(c.id);
      setConfirmDeleteId(null);
      await load();
    } catch (e) {
      setConfirmDeleteId(null);
      if (e instanceof ApiError && e.code === "code_not_deletable") {
        setRowNotice({ id: c.id, text: M3_COPY.codeNotDeletableNotice });
        await load();
      } else if (e instanceof ApiError && e.code === "not_found") {
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) setRowNotice({ id: c.id, text: t });
      }
    } finally {
      setBusyId(null);
    }
  };

  const regenerate = async (c: RegistrationCodeItem, linkedName: string | null) => {
    setRowNotice(null);
    setBusyId(c.id);
    try {
      if (c.kind === "signup") {
        const role: Role = c.presetRole ?? "employee";
        const res = await env.admin.createCode({
          presetRole: role,
          presetDisplayName: c.presetDisplayName ?? undefined,
          expiresInHours: 72,
          note: c.note ?? undefined,
        });
        setRegenerated({ kind: "signup", code: res.code, expiresAt: res.expiresAt, role, name: c.presetDisplayName ?? linkedName });
      } else if (c.targetUserId) {
        const res = await env.admin.passwordResetCode(c.targetUserId, { expiresInHours: 24 });
        setRegenerated({ kind: "password_reset", code: res.code, expiresAt: res.expiresAt, name: linkedName ?? M3_COPY.tabReset });
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        setRowNotice({ id: c.id, text: M3_COPY.userDeletedNotice });
        await load();
      } else if (e instanceof ApiError && e.code === "display_name_taken") {
        setRowNotice({ id: c.id, text: M3_COPY.nameTaken });
      } else if (failedField(e) === "status") {
        setRowNotice({ id: c.id, text: M3_COPY.resetDisabledNotice });
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) setRowNotice({ id: c.id, text: t });
      }
    } finally {
      setBusyId(null);
    }
  };

  const enableAccount = async (codeId: string, userId: string) => {
    setRowNotice(null);
    setBusyId(codeId);
    try {
      await env.admin.patchUser(userId, { status: "active" });
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        setRowNotice({ id: codeId, text: M3_COPY.userDeletedNotice });
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) setRowNotice({ id: codeId, text: t });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="shell mid">
      <Back href="#/members">{M3_COPY.membersTitle}</Back>
      <div className="head row">
        <div className="head">
          <h1>{M3_COPY.codesTitle}</h1>
          <p className="lede">{M3_COPY.codesLede}</p>
        </div>
        <button type="button" className="btn sm" onClick={() => setCreating(true)}>
          {M3_COPY.createCode}
        </button>
      </div>
      <div className="seg" role="tablist">
        {(
          [
            ["signup", M3_COPY.tabSignup],
            ["password_reset", M3_COPY.tabReset],
          ] as const
        ).map(([k, label]) => (
          <a key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : undefined} href={codesHref(k)}>
            {label}
          </a>
        ))}
      </div>
      {kind === "password_reset" && <p className="lede">{M3_COPY.resetTabLede}</p>}
      <Chips<StatusFilter> label={M3_COPY.codesTitle} value={status} options={statusOptions()} onChange={setStatus} />
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : !items ? (
        <Loading />
      ) : items.length === 0 ? (
        <section className="card">
          <p className="muted">{M3_COPY.emptyCodes}</p>
        </section>
      ) : (
        <section className="card">
          <ul className="list">
            {items.map((c) => {
              const tag = statusTag()[c.status];
              const linkedUserId = c.kind === "password_reset" ? c.targetUserId : c.usedBy;
              const linkedUser = linkedUserId ? users.get(linkedUserId) : undefined;
              const linkedStatus =
                c.kind === "password_reset"
                  ? (c.targetUserStatus ?? linkedUser?.status ?? null)
                  : (c.usedByStatus ?? linkedUser?.status ?? null);
              const linkedName =
                c.kind === "password_reset"
                  ? (c.targetUserDisplayName ?? linkedUser?.displayName ?? null)
                  : (c.usedByDisplayName ?? linkedUser?.displayName ?? null);
              const isDisabled = linkedStatus === "disabled";
              const isDeleted = linkedStatus === "deleted";
              const title =
                c.kind === "password_reset"
                  ? resetRowTitle(linkedName ?? undefined)
                  : (c.presetDisplayName ?? linkedName ?? M3_COPY.tabSignup);

              let metaLine: string | null = null;
              if (c.kind === "signup") {
                if (c.status === "active") metaLine = validUntil(stampLabel(c.expiresAt, env.tz), env.tz);
                else if (c.status === "expired") metaLine = codeExpiredUnused(stampLabel(c.expiresAt, env.tz));
                else if (c.status === "revoked") metaLine = codeRevokedAt(stampLabel(c.revokedAt ?? c.expiresAt, env.tz));
                else if (c.status === "used") {
                  if (isDeleted) metaLine = M3_COPY.codeUsedDeletedLine;
                  else if (isDisabled) metaLine = codeUsedDisabled(stampLabel(c.usedAt ?? c.createdAt, env.tz));
                  else if (c.usedAt) metaLine = codeUsedAt(stampLabel(c.usedAt, env.tz));
                }
              } else {
                if (c.status === "active" && isDisabled) metaLine = resetActiveDisabled(stampLabel(c.expiresAt, env.tz));
                else if (c.status === "active") metaLine = validUntil(stampLabel(c.expiresAt, env.tz), env.tz);
                else if (isDeleted) metaLine = M3_COPY.resetDeletedLine;
                else if (c.status === "expired") metaLine = codeExpiredAt(stampLabel(c.expiresAt, env.tz));
                else if (c.status === "revoked") metaLine = codeRevokedAt(stampLabel(c.revokedAt ?? c.expiresAt, env.tz));
                else if (c.status === "used" && c.usedAt) metaLine = codeUsedAt(stampLabel(c.usedAt, env.tz));
              }

              // PM ruling (SPEC §12.9): DELETE is only for expired/revoked codes, NEVER active or used (even used+deleted).
              const canDelete = c.status === "expired" || c.status === "revoked";
              const canRegenerate =
                c.kind === "signup"
                  ? c.status === "expired" || c.status === "revoked" || (c.status === "used" && isDeleted)
                  : (c.status === "expired" || c.status === "revoked") && linkedStatus === "active" && Boolean(linkedUserId);
              const canEnable =
                isDisabled &&
                Boolean(linkedUserId) &&
                ((c.kind === "signup" && c.status === "used") || (c.kind === "password_reset" && c.status !== "used"));
              const canGoMembers = c.kind === "signup" && c.status === "used" && isDisabled && Boolean(linkedUserId);
              const canRevoke = c.status === "active";
              const confirmingDelete = confirmDeleteId === c.id && canDelete;
              const rowBusy = busyId === c.id;
              const hasActions = canRevoke || canRegenerate || canEnable || canGoMembers || (canDelete && !confirmingDelete);

              return (
                <li key={c.id} className="stack-m">
                  <div className="main">
                    <span className="t">
                      <span className={isDeleted ? "code-name deleted" : "code-name"}>{title}</span>
                      {c.kind === "signup" && <RoleTag role={c.presetRole ?? "employee"} />}
                      <Tag tone={tag.tone}>{tag.text}</Tag>
                      {isDisabled && <Tag tone="warn">{M3_COPY.accountDisabledTag}</Tag>}
                      {isDeleted && <Tag tone="deleted">{M3_COPY.accountDeletedTag}</Tag>}
                    </span>
                    {metaLine && <span className="s">{metaLine}</span>}
                    {c.note && <span className="s">{c.note}</span>}
                  </div>
                  {hasActions && (
                    <div className="row-act">
                      {canGoMembers && linkedUserId && (
                        <a className="btn ghost sm" href={manageHref(linkedUserId)}>
                          {M3_COPY.goMembers}
                        </a>
                      )}
                      {canEnable && linkedUserId && (
                        <button type="button" className="btn ghost sm" disabled={rowBusy} onClick={() => void enableAccount(c.id, linkedUserId)}>
                          {M3_COPY.enableAccount}
                        </button>
                      )}
                      {canRegenerate && (
                        <button type="button" className="btn ghost sm" disabled={rowBusy} onClick={() => void regenerate(c, linkedName)}>
                          {M3_COPY.regenerate}
                        </button>
                      )}
                      {canRevoke && (
                        <button type="button" className="btn ghost sm" disabled={rowBusy} onClick={() => void revoke(c)}>
                          {M3_COPY.revoke}
                        </button>
                      )}
                      {canDelete && !confirmingDelete && (
                        <button type="button" className="btn ghost danger sm" disabled={rowBusy} onClick={() => { setRowNotice(null); setConfirmDeleteId(c.id); }}>
                          {M3_COPY.deleteCode}
                        </button>
                      )}
                    </div>
                  )}
                  {confirmingDelete && (
                    <div className="inline-confirm" role="region" aria-label={M3_COPY.confirmDeleteRegion}>
                      <p>{confirmDeleteCodeBody(c.kind, c.status as "expired" | "revoked")}</p>
                      <div className="confirm-btns">
                        <button type="button" className="btn ghost sm" disabled={rowBusy} onClick={() => setConfirmDeleteId(null)}>
                          {M3_COPY.cancel}
                        </button>
                        <button type="button" className="btn danger sm" disabled={rowBusy} onClick={() => void confirmDelete(c)}>
                          {M3_COPY.confirmDeleteBtn}
                        </button>
                      </div>
                    </div>
                  )}
                  {rowNotice?.id === c.id && (
                    <div className="full">
                      <Notice>
                        <span>{rowNotice.text}</span>
                      </Notice>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {creating && (
        <CreateCodeSheet
          onClose={() => {
            setCreating(false);
            void load();
          }}
        />
      )}
      {regenerated && (
        <RegeneratedCodeSheet
          result={regenerated}
          onClose={() => {
            setRegenerated(null);
            void load();
          }}
        />
      )}
    </main>
  );
}

/** v1.15 46b: one-time sheet after regenerating a signup or reset code. */
function RegeneratedCodeSheet({ result, onClose }: { result: RegeneratedResult; onClose(): void }) {
  useM3Copy();
  const env = useEnv();
  const title = result.kind === "signup" ? M3_COPY.regeneratedSignupTitle : M3_COPY.regeneratedResetTitle;
  const lede =
    result.kind === "signup"
      ? regeneratedSignupLede(result.name, result.role)
      : regeneratedResetLede(result.name);
  const boxK = result.kind === "signup" ? M3_COPY.regeneratedSignupBoxK : M3_COPY.regeneratedResetBoxK;

  return (
    <PanelSheet title={title} onClose={onClose}>
      <div className="sheet-form">
        <p className="sheet-lede">{lede}</p>
        <div className="once-box">
          <span className="once-k">{boxK}</span>
          <code className="once-val">{result.code}</code>
          <span className="once-k">{validUntil(stampLabel(result.expiresAt, env.tz), env.tz)}</span>
          <div className="once-btns">
            {result.kind === "signup" ? (
              <>
                <CopyButton label={M3_COPY.copyInvite} text={inviteLink(env.origin, result.code)} copy={env.copyText} primary />
                <CopyButton label={M3_COPY.copyCode} text={result.code} copy={env.copyText} />
              </>
            ) : (
              <CopyButton label={M3_COPY.copyResetCode} text={result.code} copy={env.copyText} primary />
            )}
          </div>
        </div>
        <p className="sheet-note">{M3_COPY.regeneratedOnceNote}</p>
        <div className="sheet-foot">
          <button type="button" className="btn" onClick={onClose}>
            {M3_COPY.savedClose}
          </button>
        </div>
      </div>
    </PanelSheet>
  );
}

const expiryOptions = () => [
  [24, hoursOption(24)],
  [48, hoursOption(48)],
  [72, hoursOption(72)],
  [720, M3_COPY.days30],
] as const;

/** 21a (form), 21c (name taken) and 21b (shown once). Opened from 20a 「添加成员」 and 22a 「生成注册码」. */
export function CreateCodeSheet({ onClose }: { onClose(): void }) {
  useM3Copy();
  const env = useEnv();
  const [role, setRole] = useState<Role>("employee");
  const [name, setName] = useState("");
  const [hours, setHours] = useState<number>(72);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<(CreateRegistrationCodeResponse & { role: Role }) | null>(null);

  const submit = async () => {
    setBusy(true);
    setNameError(null);
    setError(null);
    try {
      const res = await env.admin.createCode({
        presetRole: role,
        presetDisplayName: name.trim() || undefined,
        expiresInHours: hours,
        note: note.trim() || undefined,
      });
      setMade({ ...res, role });
    } catch (e) {
      if (e instanceof ApiError && e.code === "display_name_taken") setNameError(M3_COPY.nameTaken);
      else if (failedField(e) === "presetDisplayName") setNameError(M3_COPY.nameInvalid);
      else setError(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (made)
    return (
      <PanelSheet title={M3_COPY.createTitle} onClose={onClose}>
        <OnceCode body={M3_COPY.codeShownBody} kind={signupKindLine(made.role)} code={made.code} until={validUntil(stampLabel(made.expiresAt, env.tz), env.tz)} />
        <div className="actions end">
          <CopyButton label={M3_COPY.copyCode} text={made.code} copy={env.copyText} primary />
          <CopyButton label={M3_COPY.copyInvite} text={inviteLink(env.origin, made.code)} copy={env.copyText} />
          <button type="button" className="btn ghost" onClick={onClose}>
            {M3_COPY.done}
          </button>
        </div>
      </PanelSheet>
    );

  return (
    <Sheet label={M3_COPY.createTitle} onClose={onClose}>
      <form
        className="sheet-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="sheet-title">
          <h2>{M3_COPY.createTitle}</h2>
        </div>
        <p className="muted">{M3_COPY.createHow}</p>
        <div className="fld">
          <span className="lab">{M3_COPY.presetRole}</span>
          <Seg<Role>
            label={M3_COPY.presetRole}
            value={role}
            options={[
              ["employee", ROLE_LABEL.employee],
              ["admin", ROLE_LABEL.admin],
            ]}
            onChange={setRole}
          />
          <div className="hint">{M3_COPY.adminNeedsMfa}</div>
        </div>
        <div className={nameError ? "fld err" : "fld"}>
          <label htmlFor="cc-name">{M3_COPY.presetName}</label>
          <input id="cc-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-describedby="cc-name-note" aria-invalid={nameError ? true : undefined} />
          {nameError ? (
            <FieldMessage id="cc-name-note">{nameError}</FieldMessage>
          ) : (
            <div className="hint" id="cc-name-note">
              {M3_COPY.presetNameHint}
            </div>
          )}
        </div>
        <div className="fld">
          <span className="lab">{M3_COPY.expiry}</span>
          <Seg<number> label={M3_COPY.expiry} value={hours} options={expiryOptions()} onChange={setHours} />
        </div>
        <div className="fld">
          <label htmlFor="cc-note">{M3_COPY.note}</label>
          <textarea id="cc-note" rows={2} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {M3_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {M3_COPY.createCode}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
