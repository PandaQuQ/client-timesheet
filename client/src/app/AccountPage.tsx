import { useEffect, useState, type FormEvent } from "react";
import {
  SESSION_TIMEOUT_MAX_HOURS,
  SESSION_TIMEOUT_MIN_HOURS,
  SESSION_TIMEOUT_PRESET_HOURS,
  USER_LOCALES,
  type PatchMePreferencesRequest,
  type SessionUser,
  type UserLocale,
  type UserPreferences,
} from "@shared/contract";
import { ApiError } from "../api/errors";
import {
  LOCALE_NAMES,
  accountBackHash,
  applyDocumentLang,
  browserLocale,
  optionLang,
  resolveLocale,
} from "../locale";
import { APP_COPY } from "./copy";
import { useEnv } from "./env";
import { isRedirecting } from "./errors";
import { Back, Notice, Sheet } from "./ui";
import { DesktopAppRow } from "./PwaInstall";

/** v1.11 copy (docs/wireframes/v111/README.md, docs/SPEC.md §12.6). */
export const V111_COPY = {
  title: "个人账号",
  back: "返回",
  email: "登录邮箱",
  roleEmployee: "员工",
  roleAdmin: "管理员",
  profile: "资料",
  displayName: "显示名",
  edit: "修改",
  preferences: "偏好设置",
  language: "界面语言",
  timeout: "登录状态超时",
  timeoutNote: "无操作超过该时长后需重新登录。新登录立即生效；已登录会话在下次操作时按新时长校验。",
  defaultSuffix: "（默认）",
  editTimeoutTitle: "修改登录状态超时",
  presets: "常用时长",
  custom: "自定义",
  unit: "单位",
  hours: "小时",
  days: "天",
  rangeHint: "可填 1 小时至 30 天的整数。",
  rangeError: "请填写 1 小时至 30 天内的整数时长。",
  cancel: "取消",
  save: "保存设置",
  timeoutSaved: "已更新登录状态超时时长。",
  localeSaved: "已切换界面语言。",
  security: "登录与安全",
  password: "密码",
  passwordNote: "修改后，其他设备都要重新登录。",
  changePassword: "修改密码",
  currentPassword: "当前密码",
  newPassword: "新密码",
  newPasswordAgain: "再输一次新密码",
  savePassword: "保存密码",
  passwordSaved: "已修改密码，其他设备已退出登录。",
  wrongPassword: "当前密码不对。",
  mfa: "两步验证",
  mfaOn: "已开两步验证",
  mfaOff: "没开两步验证",
  signOut: "退出登录",
  signOutNote: "退出这台设备。",
  signOutAll: "退出所有设备",
  signOutAllNote: "所有设备都要重新登录。",
  saveName: "保存显示名",
  nameSaved: "已修改显示名。",
} as const;

export const DEFAULT_TIMEOUT_HOURS = { admin: 12, employee: 168 } as const;

/** 「N 天」 when h is a whole number of days of at least 24 h, else 「N 小时」 (wireframe 规则). */
export function formatTimeout(h: number): string {
  return h >= 24 && h % 24 === 0 ? h / 24 + " " + V111_COPY.days : h + " " + V111_COPY.hours;
}

export function timeoutLabel(hours: number | null, role: "admin" | "employee"): string {
  if (hours === null) return formatTimeout(DEFAULT_TIMEOUT_HOURS[role]) + V111_COPY.defaultSuffix;
  return formatTimeout(hours);
}

export type Unit = "hours" | "days";

/** Parses the custom field. Returns hours, or null when invalid (not an integer, empty, out of range). */
export function parseDuration(text: string, unit: Unit): number | null {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  const h = unit === "days" ? n * 24 : n;
  if (unit === "days" && (n < 1 || n > 30)) return null;
  if (h < SESSION_TIMEOUT_MIN_HOURS || h > SESSION_TIMEOUT_MAX_HOURS) return null;
  return h;
}

/** Initial custom field for a stored value (or the role default when null). */
export function splitDuration(h: number): { text: string; unit: Unit } {
  return h >= 24 && h % 24 === 0 ? { text: String(h / 24), unit: "days" } : { text: String(h), unit: "hours" };
}

type Note = { tone: "info" | "bad"; text: string } | null;

export function AccountPage() {
  const env = useEnv();
  const me = env.me;
  const role = me.user.role;
  // Backend before v1.11 returns no preferences: show the defaults.
  const prefs: UserPreferences = me.preferences ?? { sessionTimeoutHours: null, locale: "auto" };
  const [note, setNote] = useState<Note>(null);
  const [savingLocale, setSavingLocale] = useState(false);
  const [sheet, setSheet] = useState<null | "timeout" | "name" | "password">(null);
  const [back] = useState(accountBackHash);

  // Signed in: the server locale wins; 'auto' follows the browser (contract v1.11 item 4).
  useEffect(() => {
    applyDocumentLang(resolveLocale(prefs.locale));
  }, [prefs.locale]);

  const save = async (body: PatchMePreferencesRequest) => {
    const res = await env.ts.patchPreferences(body);
    env.setPreferences(res.preferences);
    return res.preferences;
  };

  const chooseLocale = async (locale: UserLocale) => {
    if (locale === prefs.locale || savingLocale) return;
    setSavingLocale(true);
    setNote(null);
    try {
      await save({ locale });
      setNote({ tone: "info", text: V111_COPY.localeSaved });
    } catch (e) {
      if (!isRedirecting(e)) setNote({ tone: "bad", text: APP_COPY.generic });
    } finally {
      setSavingLocale(false);
    }
  };

  const browserName = LOCALE_NAMES[browserLocale()];
  return (
    <main className="shell mid account">
      {note && (
        <Notice tone={note.tone}>
          <b>{note.text}</b>
        </Notice>
      )}
      <Back href={back}>{V111_COPY.back}</Back>
      <div className="head">
        <h1>{V111_COPY.title}</h1>
        <p className="acct-meta">
          <span>{me.user.displayName}</span>
          <span>{role === "admin" ? V111_COPY.roleAdmin : V111_COPY.roleEmployee}</span>
          <span>
            {V111_COPY.email} {me.user.email}
          </span>
        </p>
      </div>
      <div className="stack">
        <section className="card" aria-labelledby="acct-profile">
          <h2 id="acct-profile">{V111_COPY.profile}</h2>
          <div className="setrow">
            <div className="txt">
              <h3>{V111_COPY.displayName}</h3>
              <p>{me.user.displayName}</p>
            </div>
            <div className="act">
              <button type="button" className="btn ghost sm" aria-haspopup="dialog" onClick={() => setSheet("name")}>
                {V111_COPY.edit}
              </button>
            </div>
          </div>
        </section>
        <section className="card" aria-labelledby="acct-prefs">
          <h2 id="acct-prefs">{V111_COPY.preferences}</h2>
          <div className="pref">
            <h3 id="lang-h">{V111_COPY.language}</h3>
            <div className="opts" role="radiogroup" aria-labelledby="lang-h">
              {USER_LOCALES.map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={prefs.locale === l}
                  lang={optionLang(l)}
                  disabled={savingLocale}
                  onClick={() => void chooseLocale(l)}
                >
                  {LOCALE_NAMES[l]}
                </button>
              ))}
            </div>
            <p className="note">
              {prefs.locale === "auto" ? "跟随浏览器语言（当前：" + browserName + "），保存后在所有设备生效。" : "保存后在所有设备生效。"}
            </p>
          </div>
          <div className="setrow">
            <div className="txt">
              <h3>{V111_COPY.timeout}</h3>
              <p className="val" data-testid="timeout-value">
                {timeoutLabel(prefs.sessionTimeoutHours, role)}
              </p>
              <p className="note">{V111_COPY.timeoutNote}</p>
            </div>
            <div className="act">
              <button type="button" className="btn ghost sm" aria-haspopup="dialog" onClick={() => setSheet("timeout")}>
                {V111_COPY.edit}
              </button>
            </div>
          </div>
          <DesktopAppRow />
        </section>
      </div>
      <div className="stack">
        <section className="card" aria-labelledby="acct-security">
          <h2 id="acct-security">{V111_COPY.security}</h2>
          <div className="setrow">
            <div className="txt">
              <h3>{V111_COPY.password}</h3>
              <p>{V111_COPY.passwordNote}</p>
            </div>
            <div className="act">
              <button type="button" className="btn ghost sm" aria-haspopup="dialog" onClick={() => setSheet("password")}>
                {V111_COPY.changePassword}
              </button>
            </div>
          </div>
          <div className="setrow">
            <div className="txt">
              <h3>{V111_COPY.mfa}</h3>
              <p>{me.mfa.enrolled ? V111_COPY.mfaOn : V111_COPY.mfaOff}</p>
            </div>
          </div>
          <SignOutRow all={false} />
          <SignOutRow all />
        </section>
      </div>
      {sheet === "timeout" && (
        <TimeoutSheet
          current={prefs.sessionTimeoutHours}
          role={role}
          onClose={() => setSheet(null)}
          onSave={async (h) => {
            await save({ sessionTimeoutHours: h });
            setSheet(null);
            setNote({ tone: "info", text: V111_COPY.timeoutSaved });
          }}
        />
      )}
      {sheet === "name" && <NameSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); setNote({ tone: "info", text: V111_COPY.nameSaved }); }} />}
      {sheet === "password" && (
        <PasswordSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); setNote({ tone: "info", text: V111_COPY.passwordSaved }); }} />
      )}
    </main>
  );
}

function SignOutRow({ all }: { all: boolean }) {
  const env = useEnv();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const label = all ? V111_COPY.signOutAll : V111_COPY.signOut;
  return (
    <div className="setrow">
      <div className="txt">
        <h3>{label}</h3>
        <p>{all ? V111_COPY.signOutAllNote : V111_COPY.signOutNote}</p>
        {err && <p className="note bad">{APP_COPY.generic}</p>}
      </div>
      <div className="act">
        <button
          type="button"
          className="btn ghost sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setErr(false);
            try {
              await env.ts.logout(all);
              env.signedOut();
            } catch (e) {
              if (!isRedirecting(e)) setErr(true);
              setBusy(false);
            }
          }}
        >
          {label}
        </button>
      </div>
    </div>
  );
}

/** 37b: single-layer sheet, presets + custom integer with 小时 / 天. */
export function TimeoutSheet({
  current,
  role,
  onClose,
  onSave,
}: {
  current: number | null;
  role: "admin" | "employee";
  onClose(): void;
  onSave(hours: number): Promise<void>;
}) {
  const base = current ?? DEFAULT_TIMEOUT_HOURS[role];
  const init = splitDuration(base);
  const [text, setText] = useState(init.text);
  const [unit, setUnit] = useState<Unit>(init.unit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hours = parseDuration(text, unit);
  const invalid = hours === null;
  // Unchanged when the chosen hours equal the value shown on open (a stored value, or the role default).
  const unchanged = hours === base;
  const canSave = !invalid && !unchanged && !busy;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSave || hours === null) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(hours);
    } catch (err) {
      if (!isRedirecting(err)) setError(APP_COPY.generic);
      setBusy(false);
    }
  };

  return (
    <Sheet label={V111_COPY.editTimeoutTitle} onClose={onClose}>
      <form className="dur-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="sheet-title">
          <h2>{V111_COPY.editTimeoutTitle}</h2>
        </div>
        <div className="dur-group">
          <span className="lab" id="pre-lab">
            {V111_COPY.presets}
          </span>
          <div className="opts" role="group" aria-labelledby="pre-lab">
            {SESSION_TIMEOUT_PRESET_HOURS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={hours === p}
                onClick={() => {
                  const s = splitDuration(p);
                  setText(s.text);
                  setUnit(s.unit);
                }}
              >
                {p === 24 ? "24 " + V111_COPY.hours : formatTimeout(p)}
              </button>
            ))}
          </div>
        </div>
        <div className="dur-group">
          <label className="lab" htmlFor="dur-n">
            {V111_COPY.custom}
          </label>
          <div className="custom">
            <input
              id="dur-n"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={text}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? "dur-err" : "dur-hint"}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="seg" role="radiogroup" aria-label={V111_COPY.unit}>
              {(["hours", "days"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  role="radio"
                  aria-checked={unit === u}
                  className={unit === u ? "on" : undefined}
                  onClick={() => setUnit(u)}
                >
                  {u === "hours" ? V111_COPY.hours : V111_COPY.days}
                </button>
              ))}
            </div>
          </div>
          {invalid ? (
            <p className="effect err" id="dur-err" role="alert">
              {V111_COPY.rangeError}
            </p>
          ) : (
            <p className="effect" id="dur-hint">
              {V111_COPY.rangeHint}
            </p>
          )}
        </div>
        <p className="effect">{V111_COPY.timeoutNote}</p>
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {V111_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={!canSave} aria-busy={busy || undefined}>
            {V111_COPY.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function NameSheet({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const env = useEnv();
  const [name, setName] = useState(env.me.user.displayName);
  const [busy, setBusy] = useState(false);
  const [fieldErr, setFieldErr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const len = [...trimmed].length;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (len < 1 || len > 60) {
      setFieldErr("显示名要 1 到 60 个字。");
      return;
    }
    setBusy(true);
    setFieldErr(null);
    setError(null);
    try {
      const u: SessionUser = await env.ts.patchMe({ displayName: trimmed });
      env.setUser(u);
      onSaved();
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.code === "display_name_taken") setFieldErr("这个名字已经有人用了，换一个吧");
      else setError(APP_COPY.generic);
      setBusy(false);
    }
  };
  return (
    <Sheet label={V111_COPY.displayName} onClose={onClose}>
      <form className="dur-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="sheet-title">
          <h2>修改显示名</h2>
        </div>
        <div className={fieldErr ? "fld err" : "fld"}>
          <label htmlFor="acct-name">{V111_COPY.displayName}</label>
          <input id="acct-name" value={name} maxLength={120} autoComplete="nickname" aria-invalid={fieldErr ? true : undefined} onChange={(e) => setName(e.target.value)} />
          {fieldErr && <p className="msg">{fieldErr}</p>}
        </div>
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {V111_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy || trimmed === env.me.user.displayName}>
            {V111_COPY.saveName}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function PasswordSheet({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const env = useEnv();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [errs, setErrs] = useState<{ cur?: string; pw?: string; again?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: typeof errs = {};
    if (pw.length < 12) next.pw = "这个密码太常见或太短，换一个，至少 12 个字符。";
    if (again !== pw) next.again = "两次输入的密码不一致。";
    setErrs(next);
    if (next.pw || next.again || cur === "") return;
    setBusy(true);
    setError(null);
    try {
      await env.ts.changePassword({ currentPassword: cur, newPassword: pw });
      onSaved();
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.code === "invalid_credentials") setErrs({ cur: V111_COPY.wrongPassword });
      else if (err instanceof ApiError && err.code === "weak_password") setErrs({ pw: "这个密码太常见或太短，换一个，至少 12 个字符。" });
      else setError(APP_COPY.generic);
      setBusy(false);
    }
  };
  const field = (id: string, label: string, value: string, set: (v: string) => void, err: string | undefined, auto: string) => (
    <div className={err ? "fld err" : "fld"}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="password" autoComplete={auto} value={value} aria-invalid={err ? true : undefined} onChange={(e) => set(e.target.value)} />
      {err && <p className="msg">{err}</p>}
    </div>
  );
  return (
    <Sheet label={V111_COPY.changePassword} onClose={onClose}>
      <form className="dur-form" noValidate onSubmit={(e) => void submit(e)}>
        <div className="sheet-title">
          <h2>{V111_COPY.changePassword}</h2>
        </div>
        {field("acct-cur", V111_COPY.currentPassword, cur, setCur, errs.cur, "current-password")}
        {field("acct-pw", V111_COPY.newPassword, pw, setPw, errs.pw, "new-password")}
        {field("acct-pw2", V111_COPY.newPasswordAgain, again, setAgain, errs.again, "new-password")}
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        )}
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {V111_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy || cur === "" || pw === ""}>
            {V111_COPY.savePassword}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
