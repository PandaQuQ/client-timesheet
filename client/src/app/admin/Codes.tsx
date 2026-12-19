import { useCallback, useEffect, useState } from "react";
import type { CreateRegistrationCodeResponse, RegistrationCodeItem, RegistrationCodeStatus, Role, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { stampLabel } from "../time";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag, type Tone } from "../ui";
import { RoleTag } from "./Members";
import { M3_COPY, hoursOption, resetRowTitle, ROLE_LABEL, signupKindLine, validUntil } from "./m3copy";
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

/** 22a / 22b: registration codes and reset codes, two tabs (?kind=signup|password_reset). */
export function CodesPage({ kind }: { kind: Kind }) {
  const env = useEnv();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [items, setItems] = useState<RegistrationCodeItem[] | null>(null);
  const [users, setUsers] = useState<Map<string, UserSummary>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [rowNotice, setRowNotice] = useState<{ id: string; text: string } | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [codes, us] = await Promise.all([env.admin.codes(kind, status === "all" ? undefined : status), env.admin.users()]);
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
    void load();
  }, [load]);

  const revoke = async (c: RegistrationCodeItem) => {
    setRowNotice(null);
    try {
      await env.admin.revokeCode(c.id);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "code_not_active") setRowNotice({ id: c.id, text: M3_COPY.codeNotActive });
      else {
        const t = pageErrorText(e);
        if (t) setRowNotice({ id: c.id, text: t });
      }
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
      ) : (
        <section className="card">
          <ul className="list">
            {items.map((c) => {
              const tag = statusTag()[c.status];
              // 22a row title: the preset name; a code without one shows 「注册码」 (not in SPEC or wireframes, see PR notes)
              const title =
                c.kind === "password_reset" ? resetRowTitle(users.get(c.targetUserId ?? "")?.displayName) : (c.presetDisplayName ?? M3_COPY.tabSignup);
              return (
                <li key={c.id} className="stack-m">
                  <div className="main">
                    <span className="t">
                      {title}
                      {c.kind === "signup" && <RoleTag role={c.presetRole ?? "employee"} />}
                      <Tag tone={tag.tone}>{tag.text}</Tag>
                    </span>
                    {c.status === "active" && <span className="s">{validUntil(stampLabel(c.expiresAt, env.tz), env.tz)}</span>}
                    {c.note && <span className="s">{c.note}</span>}
                  </div>
                  {c.status === "active" && (
                    <div className="row-act">
                      <button type="button" className="btn ghost sm" onClick={() => void revoke(c)}>
                        {M3_COPY.revoke}
                      </button>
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
    </main>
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
