import { useEffect, useState } from "react";
import type { MfaMethod } from "@shared/contract";
import { ApiError } from "../api/errors";
import { nextFromSearch } from "../api/routes";
import { Icon } from "../components/Icon";
import { COPY, useAuthCopy } from "./copy";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { EnrollSecurity } from "./EnrollSecurity";
import { AuthShell, Head, Notice, OtpField, TextField } from "./ui";
import { PasskeyCancelled } from "./webauthn";

type Step = "credentials" | "mfa" | "enroll";

function stepFromSearch(search: string): Step {
  const s = new URLSearchParams(search).get("step");
  return s === "mfa" || s === "enroll" ? s : "credentials";
}

/**
 * /login, /login?step=mfa (second step), /login?step=enroll (admin must add a second step first).
 * After success the browser goes to `next` (same-origin paths only, see safeNext) or "/".
 */
export function LoginPage({ env }: { env: AuthEnv }) {
  useAuthCopy();
  const [step, setStep] = useState<Step>(() => stepFromSearch(env.location.search));
  // Set when this page moved to the mfa step itself (04d); false when a 403 mfa_required sent the user here (04f).
  const [fromLogin, setFromLogin] = useState(false);
  const [methods, setMethods] = useState<MfaMethod[] | null>(null);
  // A reload on ?step=mfa|enroll has lost the in-memory CSRF token and the methods: GET /api/auth/session (v1.3)
  // gives both back. If it cannot answer (not 401, which redirects on its own) the page renders as before.
  const [recovering, setRecovering] = useState(() => stepFromSearch(env.location.search) !== "credentials");
  const next = nextFromSearch(env.location.search);
  const params = new URLSearchParams(env.location.search);

  useEffect(() => {
    if (!recovering) return;
    let cancelled = false;
    env.auth.session().then(
      (s) => {
        if (cancelled) return;
        if (s.state === "active") {
          env.navigate(next ?? "/");
          return;
        }
        setMethods(s.state === "mfa_pending" && s.methods.length > 0 ? s.methods : null);
        const want = s.state === "enroll_required" ? "enroll" : "mfa";
        if (want !== step) {
          env.replaceUrl("/login?step=" + want + (next ? "&next=" + encodeURIComponent(next) : ""));
          setStep(want);
        }
        setRecovering(false);
      },
      (e: unknown) => {
        // 401: the api client is already sending the browser to /login?reason=expired (wireframe 04e). Stay blank
        // meanwhile; the second-step form must not flash up for a session that is gone.
        if (cancelled || (e instanceof ApiError && e.code === "unauthenticated")) return;
        setRecovering(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // runs once, on load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goStep = (s: "mfa" | "enroll") => {
    env.replaceUrl("/login?step=" + s + (next ? "&next=" + encodeURIComponent(next) : ""));
    setStep(s);
  };
  const done = () => env.navigate(next ?? "/");

  let body;
  if (recovering) body = <p className="status-line" role="status" aria-busy="true" />;
  else if (step === "enroll") body = <EnrollSecurity env={env} stepper={false} onDone={done} />;
  else if (step === "mfa")
    body = (
      <SecondStep
        env={env}
        methods={methods}
        fromLogin={fromLogin}
        onDone={done}
        backHref={"/login" + (next ? "?next=" + encodeURIComponent(next) : "")}
      />
    );
  else
    body = (
      <Credentials
        env={env}
        expired={params.get("reason") === "expired"}
        signedOut={params.get("reason") === "signed_out"}
        resetDone={params.get("reset") === "done"}
        onState={(state, m) => {
          if (state === "active") done();
          else if (state === "mfa_pending") {
            setMethods(m);
            setFromLogin(true);
            goStep("mfa");
          } else goStep("enroll");
        }}
      />
    );
  return <AuthShell split={step === "credentials" && !recovering}>{body}</AuthShell>;
}

function Credentials({
  env,
  expired,
  signedOut,
  resetDone,
  onState,
}: {
  env: AuthEnv;
  expired: boolean;
  signedOut?: boolean;
  resetDone: boolean;
  onState(state: "active" | "mfa_pending" | "enroll_required", methods: MfaMethod[]): void;
}) {
  const c = useAuthCopy();
  const { Turnstile } = env;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countdown = useCountdown(env.now);

  const submit = async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    countdown.clear();
    try {
      const res = await env.auth.login({ email: email.trim(), password, turnstileToken: token });
      onState(res.state, res.methods);
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_credentials") setError(COPY.invalidCredentials);
      else if (e instanceof ApiError && e.code === "turnstile_failed") setError(COPY.turnstileFailed);
      else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else setError(COPY.generic);
    } finally {
      setBusy(false);
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  const ready = email.trim() !== "" && password !== "" && token !== null && !busy && !countdown.locked;
  return (
    <>
      {expired ? (
        <Head title={c.reloginTitle} lede={c.reloginLede} />
      ) : (
        <Head title={c.loginTitle} lede={c.loginLede} />
      )}
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void submit();
        }}
      >
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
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
        {!error && countdown.text === "" && resetDone && (
          <Notice tone="info">
            <b>{COPY.passwordResetDone}</b>
          </Notice>
        )}
        {!error && countdown.text === "" && !resetDone && expired && (
          <Notice tone="info">
            <b>{COPY.expired}</b>
          </Notice>
        )}
        {!error && countdown.text === "" && !resetDone && !expired && signedOut && (
          <Notice tone="info">
            <b>{COPY.signedOut}</b>
          </Notice>
        )}
        <TextField label={c.emailLabel} type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={setEmail} />
        <TextField label={c.passwordLabel} type="password" autoComplete="current-password" value={password} onChange={setPassword} />
        <Turnstile onToken={setToken} resetSignal={resetSignal} />
        <button type="submit" className="btn big block" disabled={!ready} aria-busy={busy || undefined}>
          {c.loginBtn}
        </button>
        <p className="hintline">
          {c.forgotPrefix}<a href="/redeem">{c.forgotLink}</a>{c.forgotSuffix}
        </p>
        <p className="hintline">
          {c.haveCodePrefix}<a href="/redeem">{c.haveCodeLink}</a>
        </p>
      </form>
    </>
  );
}

function SecondStep({
  env,
  methods,
  fromLogin,
  onDone,
  backHref,
}: {
  env: AuthEnv;
  methods: MfaMethod[] | null;
  fromLogin: boolean;
  onDone(): void;
  backHref: string;
}) {
  useAuthCopy();
  const [mode, setMode] = useState<"choose" | "recovery">("choose");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const countdown = useCountdown(env.now);

  // After a bare reload the methods are unknown: offer everything the browser can do.
  const has = (m: MfaMethod) => methods === null || methods.includes(m);
  const passkey = has("webauthn") && env.webauthn.supported();
  const totp = has("totp");
  const recoveryOk = has("recovery");

  const run = async (job: () => Promise<unknown>, onFail: (code: string | null) => void) => {
    setBusy(true);
    setError(null);
    setFieldError(null);
    try {
      await job();
      onDone();
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else onFail(e instanceof ApiError ? e.code : null);
    } finally {
      setBusy(false);
    }
  };

  const verifyPasskey = () =>
    run(
      async () => {
        const options = await env.auth.webauthnAuthenticateOptions();
        const credential = await env.webauthn.get(options);
        await env.auth.webauthnAuthenticateVerify(credential);
      },
      (c) => setError(c === "invalid_mfa_code" ? COPY.passkeyFailed : COPY.generic),
    );
  const verifyTotp = () =>
    run(
      () => env.auth.mfaTotp(code),
      (c) => {
        if (c === "invalid_mfa_code") setFieldError(COPY.invalidMfaCode);
        else setError(COPY.generic);
        setCode("");
      },
    );
  const verifyRecovery = () =>
    run(
      () => env.auth.mfaRecovery(recovery.trim()),
      (c) => (c === "invalid_mfa_code" ? setFieldError(COPY.invalidRecoveryCode) : setError(COPY.generic)),
    );

  const lock = countdown.locked;
  const notices = (
    <>
      {!fromLogin && (
        <Notice tone="info">
          <b>{COPY.mfaRequired}</b>
        </Notice>
      )}
      {error && (
        <Notice tone="bad">
          <b>{error}</b>
        </Notice>
      )}
      {countdown.text !== "" && (
        <Notice tone="bad">
          <b>
            {countdown.text}
            {lock && <span className="cd">{countdown.remainingLabel}</span>}
          </b>
        </Notice>
      )}
    </>
  );

  if (mode === "recovery") {
    return (
      <>
        <Head title={COPY.recoveryTitle} lede={COPY.recoveryLede} />
        <form
          className="card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (recovery.trim() !== "" && !busy && !lock) void verifyRecovery();
          }}
        >
          {notices}
          <TextField
            label={COPY.recoveryLabel}
            className="code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={recovery}
            onChange={setRecovery}
            error={fieldError}
            placeholder="XXXX-XXXX"
          />
          <button type="submit" className="btn block" disabled={recovery.trim() === "" || busy || lock}>
            {COPY.verifyBtn}
          </button>
          <p className="hintline">
            <button type="button" className="link small" onClick={() => setMode("choose")}>
              {COPY.backBtn}
            </button>
          </p>
        </form>
      </>
    );
  }

  const totpPrimary = totp && !passkey;
  return (
    <>
      <Head title={COPY.mfaTitle} lede={COPY.mfaLede} />
      <div className="card">
        {notices}
        {passkey && (
          <div className="opt primary">
            <div className="oh">
              <b>{COPY.passkeyTitle}</b>
              <span className="tag ok">{COPY.recommendedTag}</span>
            </div>
            <button type="button" className="btn block" disabled={busy || lock} onClick={() => void verifyPasskey()}>
              <Icon name="key" size={16} />
              {COPY.verifyPasskeyBtn}
            </button>
          </div>
        )}
        {totp && (
          <form
            className={totpPrimary ? "opt primary" : "opt"}
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 6 && !busy && !lock) void verifyTotp();
            }}
          >
            <div className="oh">
              <b>{COPY.totpCardTitle}</b>
            </div>
            <OtpField value={code} onChange={setCode} error={fieldError} />
            <button type="submit" className={totpPrimary ? "btn block" : "btn ghost block"} disabled={code.length !== 6 || busy || lock}>
              {COPY.verifyBtn}
            </button>
          </form>
        )}
        <p className="hintline">
          {recoveryOk && (
            <>
              <button type="button" className="link small" onClick={() => { setFieldError(null); setError(null); setMode("recovery"); }}>
                {COPY.useRecoveryBtn}
              </button>
              {COPY.useRecoveryHint}
            </>
          )}
          {fromLogin && (
            <>
              {recoveryOk ? " " : ""}
              <a href={backHref}>{COPY.backToLogin}</a>
            </>
          )}
        </p>
      </div>
    </>
  );
}
