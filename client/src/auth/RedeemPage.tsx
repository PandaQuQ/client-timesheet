import { useState } from "react";
import { ApiError } from "../api/errors";
import { COPY, useAuthCopy } from "./copy";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { readInviteCode, saveSignup } from "./handoff";
import { AuthShell, Head, Notice, Steps, TextField } from "./ui";

/**
 * /redeem: one box for signup codes and password reset codes. POST /api/auth/register/check says which one it is:
 * signup goes on to /register (code handed over in sessionStorage); password_reset opens the new password fields
 * in place and finishes with POST /api/auth/password/reset, then back to /login.
 */
export function RedeemPage({ env }: { env: AuthEnv }) {
  const c = useAuthCopy();
  const { Turnstile } = env;
  const [invite] = useState(() => readInviteCode(env.location, env.replaceUrl));
  const [code, setCode] = useState(invite ?? "");
  const [reset, setReset] = useState(false);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pw2Error, setPw2Error] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "bad"; text: string } | null>(null);
  const countdown = useCountdown(env.now);

  const clearErrors = () => {
    setCodeError(null);
    setPwError(null);
    setPw2Error(null);
    setNotice(null);
    countdown.clear();
  };

  const handleFailure = (e: unknown, where: "code" | "notice") => {
    if (e instanceof ApiError && e.code === "invalid_code") {
      if (where === "code") setCodeError(COPY.invalidCode);
      else setNotice({ tone: "bad", text: COPY.invalidCode });
    } else if (e instanceof ApiError && e.code === "turnstile_failed") setNotice({ tone: "bad", text: COPY.turnstileFailed });
    else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
    else if (e instanceof ApiError && e.code === "weak_password") setPwError(COPY.weakPassword);
    else setNotice({ tone: "bad", text: COPY.generic });
  };

  const check = async () => {
    if (!token) return;
    setBusy(true);
    clearErrors();
    try {
      const res = await env.auth.checkCode(code.trim(), token);
      if (res.kind === "signup") {
        saveSignup(env.storage, {
          code: code.trim(),
          presetRole: res.presetRole,
          presetDisplayName: res.presetDisplayName ?? "",
        });
        env.navigate("/register");
        return;
      }
      setReset(true);
      setNotice({ tone: "info", text: COPY.resetCodeNotice });
    } catch (e) {
      handleFailure(e, "code");
    } finally {
      setBusy(false);
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  const submitReset = async () => {
    if (!token) return;
    clearErrors();
    let bad = false;
    if (pw.length < 12) {
      setPwError(COPY.weakPassword);
      bad = true;
    }
    if (pw2 !== pw) {
      setPw2Error(COPY.passwordMismatch);
      bad = true;
    }
    if (bad) return;
    setBusy(true);
    try {
      await env.auth.resetPassword({ code: code.trim(), newPassword: pw, turnstileToken: token });
      env.navigate("/login?reset=done");
      return;
    } catch (e) {
      handleFailure(e, "notice");
    } finally {
      setBusy(false);
      setToken(null);
      setResetSignal((n) => n + 1);
    }
  };

  const locked = countdown.locked;
  const canSubmit = code.trim() !== "" && token !== null && !busy && !locked && (!reset || (pw !== "" && pw2 !== ""));
  const limitInField = !reset && countdown.text !== "";
  const codeErr = limitInField ? countdown.text : codeError;

  return (
    <AuthShell>
      {reset ? (
        <Head title={c.redeemTitle} lede={c.redeemLedeShort} />
      ) : (
        <>
          <Steps step={1} label={c.stepCodeLabel} />
          <Head title={c.redeemTitle} lede={c.redeemLedeFull} />
        </>
      )}
      <form
        className="card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          void (reset ? submitReset() : check());
        }}
      >
        {notice && (
          <Notice tone={notice.tone}>
            <b>{notice.text}</b>
          </Notice>
        )}
        {reset && countdown.text !== "" && (
          <Notice tone="bad">
            <b>
              {countdown.text}
              {locked && <span className="cd">{countdown.remainingLabel}</span>}
            </b>
          </Notice>
        )}
        {!reset && invite !== null && !codeErr && code === invite && (
          <Notice tone="info">
            <b>{COPY.inviteLink}</b>
          </Notice>
        )}
        <TextField
          label={c.codeLabel}
          className="code"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={reset ? undefined : "xxxxx-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx"}
          value={code}
          onChange={(v) => {
            setCode(v);
            if (codeError) setCodeError(null);
          }}
          error={codeErr}
          errorExtra={limitInField && locked ? <span className="cd">{countdown.remainingLabel}</span> : undefined}
        />
        {reset && (
          <>
            <TextField
              label={c.newPasswordLabel}
              type="password"
              autoComplete="new-password"
              value={pw}
              onChange={setPw}
              hint={c.passwordMinHint}
              error={pwError}
            />
            <TextField
              label={c.newPasswordAgainLabel}
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={setPw2}
              error={pw2Error}
            />
          </>
        )}
        <Turnstile onToken={setToken} resetSignal={resetSignal} />
        <button type="submit" className="btn block" disabled={!canSubmit}>
          {reset ? c.resetPasswordBtn : c.nextStepBtn}
        </button>
        <p className="hintline">
          {reset ? (
            <a href="/login">{c.backToLogin}</a>
          ) : (
            <>
              {c.alreadyRegisteredPrefix}<a href="/login">{c.goLoginLink}</a>
            </>
          )}
        </p>
      </form>
    </AuthShell>
  );
}
