import { useEffect, useRef, useState } from "react";
import { tzDisplayName, tzTimeLabel } from "../app/tz";
import type { RegisterResponse, Role } from "@shared/contract";
import { ApiError } from "../api/errors";
import { Icon } from "../components/Icon";
import { COPY, joinRoleLede, useAuthCopy, welcomeLede, welcomeTitle } from "./copy";
import { getActiveLocale } from "../locale";
import { isServerTrouble } from "./errors";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { EnrollSecurity } from "./EnrollSecurity";
import { clearSignup, loadSignup, type SignupHandoff } from "./handoff";
import { RecoveryCodes } from "./RecoveryCodes";
import { AuthShell, Head, Notice, Steps, TextField } from "./ui";
import { PasskeyCancelled } from "./webauthn";

const LEDGER_TZ = "Europe/London";

/**
 * /register: step 2 of 3 (account), then step 3: admins add a second step (cannot be skipped), employees get the
 * first-clock screen with an optional passkey. Needs the code handed over by /redeem; without one it goes back there.
 */
export function RegisterPage({ env }: { env: AuthEnv }) {
  useAuthCopy();
  const [signup] = useState<SignupHandoff | null>(() => loadSignup(env.storage));
  const [account, setAccount] = useState<RegisterResponse | null>(null);

  useEffect(() => {
    if (!signup && !account) env.navigate("/redeem");
  }, [signup, account, env]);

  if (account) {
    return (
      <AuthShell>
        {account.session.state === "enroll_required" ? (
          <EnrollSecurity env={env} stepper onDone={() => env.navigate("/")} />
        ) : (
          <FirstClock env={env} name={account.user.displayName} />
        )}
      </AuthShell>
    );
  }
  if (!signup) return null;
  return (
    <AuthShell>
      <AccountForm env={env} signup={signup} onCreated={(res) => {
        clearSignup(env.storage);
        setAccount(res);
      }} />
    </AuthShell>
  );
}

function roleLabel(role: Role): string {
  return role === "admin" ? COPY.roleAdmin : COPY.roleEmployee;
}

/**
 * Step 2 timezone picker. A native <select> can only show one line per option, so this listbox shows every
 * option like 29a: the city name (tzDisplayName) on the main line and the current-spelling IANA name in grey below.
 */
function TimezoneSelect({ zones, value, onChange }: { zones: string[]; value: string; onChange(z: string): void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const current = tzDisplayName(value);
  const pick = (z: string) => {
    onChange(z);
    setOpen(false);
  };
  const move = (step: number) => {
    const i = Math.max(0, zones.indexOf(value));
    onChange(zones[Math.min(zones.length - 1, Math.max(0, i + step))]);
  };
  return (
    <div className="tzsel" ref={root}>
      <button
        type="button"
        id="tz"
        className="field-like tzsel-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby="tz-label tz"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) setOpen(true);
            else move(e.key === "ArrowDown" ? 1 : -1);
          }
        }}
      >
        <span className="tzsel-lines">
          <span className="tzsel-city">{current.city}</span>
          <span className="tzsel-iana">{current.iana}</span>
        </span>
        {/* Decorative chevron so the field reads as a dropdown, not a read-only value (same glyph as 29c). */}
        <span className="tzsel-chev">
          <Icon name="chev" size={18} />
        </span>
      </button>
      {open && (
        <ul className="tzsel-list" role="listbox" aria-labelledby="tz-label">
          {zones.map((z) => {
            const d = tzDisplayName(z);
            return (
              <li
                key={z}
                role="option"
                aria-selected={z === value}
                className={z === value ? "tzsel-opt on" : "tzsel-opt"}
                onClick={() => pick(z)}
              >
                <span className="tzsel-city">{d.city}</span>
                <span className="tzsel-iana">{d.iana}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AccountForm({ env, signup, onCreated }: { env: AuthEnv; signup: SignupHandoff; onCreated(res: RegisterResponse): void }) {
  const { Turnstile } = env;
  const browserTz = env.timezone();
  const zones = browserTz && browserTz !== LEDGER_TZ ? [browserTz, LEDGER_TZ] : [LEDGER_TZ];
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState(signup.presetDisplayName);
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  // B11: the default is the browser's own timezone.
  const [timezone, setTimezone] = useState(browserTz || LEDGER_TZ);
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; displayName?: string; password?: string; password2?: string }>({});
  const [notice, setNotice] = useState<{ text: string; relink?: boolean } | null>(null);
  const [nameTaken, setNameTaken] = useState(false);
  const countdown = useCountdown(env.now);

  const submit = async () => {
    if (!token) return;
    const next: typeof errors = {};
    if (password.length < 12) next.password = COPY.weakPassword;
    if (password2 !== password) next.password2 = COPY.passwordMismatch;
    setNotice(null);
    setNameTaken(false);
    countdown.clear();
    if (next.password || next.password2) {
      // keep server errors the user has not edited away yet (email taken, name taken) next to the local ones
      setErrors((prev) => ({ email: prev.email, displayName: prev.displayName, ...next }));
      return;
    }
    setErrors({});

    setBusy(true);
    try {
      const res = await env.auth.register({
        code: signup.code,
        email: email.trim(),
        displayName: displayName.trim(),
        password,
        timezone,
        turnstileToken: token,
      });
      onCreated(res);
      return;
    } catch (e) {
      if (!(e instanceof ApiError)) setNotice({ text: COPY.generic });
      else if (e.code === "email_taken") setErrors({ email: COPY.emailTaken });
      else if (e.code === "display_name_taken") {
        setErrors({ displayName: COPY.displayNameTaken });
        setNameTaken(true);
      } else if (e.code === "weak_password") setErrors({ password: COPY.weakPassword });
      else if (e.code === "validation_failed") {
        const f = (e.details as { field?: string } | undefined)?.field;
        if (f === "email") setErrors({ email: COPY.fieldInvalid });
        else if (f === "displayName") setErrors({ displayName: COPY.fieldInvalid });
        else if (f === "password") setErrors({ password: COPY.weakPassword });
        else setNotice({ text: COPY.fieldInvalid });
      } else if (e.code === "invalid_code") {
        clearSignup(env.storage);
        setNotice({ text: COPY.invalidCode, relink: true });
      } else if (e.code === "turnstile_failed") setNotice({ text: COPY.turnstileFailed });
      else if (e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else setNotice({ text: COPY.generic });
    } finally {
      setBusy(false);
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  const filled = email.trim() !== "" && displayName.trim() !== "" && password !== "" && password2 !== "";
  const ready = filled && token !== null && !busy && !countdown.locked && !(notice?.relink ?? false);
  const clear = (k: keyof typeof errors) => setErrors((x) => ({ ...x, [k]: undefined }));

  return (
    <>
      <Steps step={2} label={COPY.stepAccountLabel} />
      <Head
        title={COPY.setupAccountTitle}
        lede={joinRoleLede(
          roleLabel(signup.presetRole),
          signup.presetRole === "admin" ? COPY.setupAdminNote : COPY.setupEmployeeNote,
        )}
      />
      <form
        className="card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void submit();
        }}
      >
        {notice && (
          <Notice tone="bad">
            <b>{notice.text}</b>
            {notice.relink && (
              <span>
                {" "}
                <a href="/redeem">{COPY.reenterCodeLink}</a>
              </span>
            )}
          </Notice>
        )}
        {countdown.text !== "" && (
          <Notice tone="bad">
            <b>
              {countdown.text}
              {countdown.locked && <span className="cd">{countdown.remainingLabel}</span>}
            </b>
          </Notice>
        )}
        {nameTaken && (
          <div className="codebox">
            <span className="muted small">{COPY.codeKept}</span>
            <span className="codeval">{signup.code}</span>
          </div>
        )}
        <TextField
          label={COPY.emailLabel}
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(v) => {
            setEmail(v);
            clear("email");
          }}
          hint={COPY.emailLoginHint}
          error={errors.email}
        />
        <TextField
          label={COPY.displayNameLabel}
          autoComplete="nickname"
          value={displayName}
          onChange={(v) => {
            setDisplayName(v);
            clear("displayName");
            setNameTaken(false);
          }}
          hint={COPY.displayNameHint}
          error={errors.displayName}
        />
        <TextField
          label={COPY.passwordLabel}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(v) => {
            setPassword(v);
            clear("password");
          }}
          hint={COPY.passwordMinHint}
          error={errors.password}
        />
        <TextField
          label={COPY.passwordAgainLabel}
          type="password"
          autoComplete="new-password"
          value={password2}
          onChange={(v) => {
            setPassword2(v);
            clear("password2");
          }}
          error={errors.password2}
        />
        <div className="fld">
          <label id="tz-label" htmlFor="tz">{COPY.tzLabel}</label>
          <TimezoneSelect zones={zones} value={timezone} onChange={setTimezone} />
          <div className="hint">{COPY.tzHint}</div>
        </div>
        <Turnstile onToken={setToken} resetSignal={resetSignal} />
        <button type="submit" className="btn block" disabled={!ready}>
          {COPY.nextStepBtn}
        </button>
      </form>
    </>
  );
}

/** Ledger wall clock for the first-clock card: "伦敦时间，12 月 13 日 周日" and "09:12" (the city follows the ledger, M3). */
export function londonClockFace(ms: number, tz: string = LEDGER_TZ): { day: string; time: string } {
  const parts = (opts: Intl.DateTimeFormatOptions) =>
    Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: tz, ...opts }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const d = parts({ month: "numeric", day: "numeric", weekday: "short" });
  const t = parts({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const l = getActiveLocale();
  const day = l === "en-GB" || l === "hi" ? tzTimeLabel(tz) + ", " + d.month + "/" + d.day + " " + d.weekday : tzTimeLabel(tz) + "，" + d.month + " 月 " + d.day + " 日 " + d.weekday;
  return { day, time: t.hour + ":" + t.minute };
}

function FirstClock({ env, name }: { env: AuthEnv; name: string }) {
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offerPasskey, setOfferPasskey] = useState(env.webauthn.supported());
  const [added, setAdded] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 10_000);
    return () => clearInterval(id);
  }, []);
  void tick;
  // Until GET /api/me answers, the card shows only 「账本时间」 instead of a London clock face.
  const [ledgerTz, setLedgerTz] = useState<string | null>(env.ledgerTimezone ? null : LEDGER_TZ);
  const [ledgerTzFailed, setLedgerTzFailed] = useState(false);
  useEffect(() => {
    let live = true;
    env.ledgerTimezone?.()
      .then((tz) => {
        if (!live) return;
        if (tz) setLedgerTz(tz);
        else setLedgerTzFailed(true);
      })
      .catch(() => live && setLedgerTzFailed(true));
    return () => {
      live = false;
    };
  }, [env]);
  const face = londonClockFace(env.serverNow(), ledgerTz ?? LEDGER_TZ);

  const clockIn = async () => {
    setBusy(true);
    setError(null);
    try {
      await env.clockIn();
      env.navigate("/");
    } catch (e) {
      if (e instanceof ApiError && e.code === "already_clocked_in") env.navigate("/");
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else setError(COPY.generic);
    } finally {
      setBusy(false);
    }
  };

  const addPasskey = async () => {
    setBusy(true);
    setPasskeyError(null);
    try {
      const options = await env.auth.webauthnRegisterOptions();
      const credential = await env.webauthn.create(options);
      const res = await env.auth.webauthnRegisterVerify(credential);
      setAdded(true);
      if (res.recoveryCodes && res.recoveryCodes.length > 0) setCodes(res.recoveryCodes);
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      setPasskeyError(isServerTrouble(e) ? COPY.generic : COPY.passkeyAddFailed);
    } finally {
      setBusy(false);
    }
  };

  if (codes) return <RecoveryCodes codes={codes} env={env} onSaved={() => setCodes(null)} />;

  return (
    <>
      <Steps step={3} label={COPY.stepFirstClockLabel} />
      <Head title={welcomeTitle(name)} lede={welcomeLede(ledgerTz ? tzTimeLabel(ledgerTz) : COPY.ledgerTimeLabel)} />
      <div className="card">
        <div className="clock">
          {ledgerTz ? (
            <>
              <div className="state">{face.day}</div>
              <div className="time">{face.time}</div>
            </>
          ) : (
            <div className="state">{COPY.ledgerTimeLabel}</div>
          )}
          {!ledgerTz && ledgerTzFailed && (
            <Notice tone="info">
              <b>{COPY.generic}</b>
            </Notice>
          )}
          <div className="state">
            <b>{COPY.notClockedYetBold}</b>{getActiveLocale() === "en-GB" || getActiveLocale() === "hi" ? " " : ""}{COPY.systemTimeText}
          </div>
          {error && (
            <Notice tone="bad">
              <b>{error}</b>
            </Notice>
          )}
          <button type="button" className="btn big" disabled={busy} onClick={() => void clockIn()}>
            {COPY.clockInBtn}
          </button>
        </div>
        <div className="tl">
          <div className="tl-track" />
          <div className="tl-axis">
            <span>0</span>
            <span>6</span>
            <span>12</span>
            <span>18</span>
            <span>24</span>
          </div>
        </div>
        {added && (
          <p className="hintline" role="status">
            {COPY.passkeyAddedNotice}
          </p>
        )}
        {offerPasskey && !added && (
          <>
            <div className="rule" />
            <div>
              <h2 className="sub">{COPY.extraProtectTitle}</h2>
              <p className="hintline">{COPY.extraProtectHint}</p>
            </div>
            {passkeyError && (
              <Notice tone="bad">
                <b>{passkeyError}</b>
              </Notice>
            )}
            <div className="actions">
              <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void addPasskey()}>
                <Icon name="key" size={16} />
                {COPY.addPasskeyBtn}
              </button>
              <button type="button" className="link small" onClick={() => setOfferPasskey(false)}>
                {COPY.laterInSettingsBtn}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
