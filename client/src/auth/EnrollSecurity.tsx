import { useEffect, useRef, useState } from "react";
import type { TotpEnrollResponse } from "@shared/contract";
import { ApiError } from "../api/errors";
import { Icon } from "../components/Icon";
import { COPY } from "./copy";
import { isServerTrouble } from "./errors";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { QrCode } from "./qr";
import { RecoveryCodes } from "./RecoveryCodes";
import { Head, Notice, OtpField, Steps } from "./ui";
import { PasskeyCancelled } from "./webauthn";

type View = "choose" | "totp" | "codes";

/**
 * Admin second-step setup: passkey first, authenticator app second, then the recovery codes (shown once, after the
 * FIRST second-step method whichever it is). Used by /register as step 3 of 3 (stepper) and by /login?step=enroll
 * after a 403 mfa_required/enroll_required (no stepper). Cannot be skipped: there is no way out except finishing.
 */
export function EnrollSecurity({
  env,
  stepper,
  onDone,
}: {
  env: AuthEnv;
  stepper: boolean;
  onDone(): void;
}) {
  const [view, setView] = useState<View>("choose");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countdown = useCountdown(env.now);
  const passkeyOk = env.webauthn.supported();

  const finish = (recovery: string[] | null) => {
    if (recovery && recovery.length > 0) {
      setCodes(recovery);
      setView("codes");
    } else onDone();
  };

  const fail = (err: unknown, passkey: boolean) => {
    if (err instanceof PasskeyCancelled) return;
    if (err instanceof ApiError && (err.code === "unauthenticated" || err.code === "mfa_required")) return; // already redirecting
    if (err instanceof ApiError && err.code === "too_many_attempts") {
      countdown.start(err.retryAfterSeconds);
      return;
    }
    setError(passkey && !isServerTrouble(err) ? COPY.passkeyAddFailed : COPY.generic);
  };

  const addPasskey = async () => {
    setBusy(true);
    setError(null);
    try {
      const options = await env.auth.webauthnRegisterOptions();
      const credential = await env.webauthn.create(options);
      const res = await env.auth.webauthnRegisterVerify(credential);
      finish(res.recoveryCodes);
    } catch (e) {
      fail(e, true);
    } finally {
      setBusy(false);
    }
  };

  if (view === "codes" && codes) {
    return (
      <>
        {stepper && <Steps step={3} label="保护账号" />}
        <RecoveryCodes
          codes={codes}
          env={env}
          onSaved={() => {
            setCodes(null);
            onDone();
          }}
        />
      </>
    );
  }

  if (view === "totp") {
    return (
      <>
        {stepper && <Steps step={3} label="保护账号" />}
        <TotpSetup
          env={env}
          stepper={stepper}
          onSwitch={() => {
            setError(null);
            setView("choose");
          }}
          onConfirmed={finish}
        />
      </>
    );
  }

  return (
    <>
      {stepper && <Steps step={3} label="保护账号" />}
      <Head
        title={stepper ? "保护管理员账号" : "先开二步验证"}
        lede={stepper ? "管理员账号必须开二步验证。选一种，开好才能进后台。" : "管理员账号要先开二步验证，才能继续。"}
      />
      <div className="card">
        {!stepper && (
          <Notice icon="info">
            <b>{COPY.enrollRequired}</b>
          </Notice>
        )}
        {error && (
          <Notice tone="bad">
            <b>{error}</b>
          </Notice>
        )}
        {countdown.locked && (
          <Notice tone="bad">
            <b>
              {countdown.text}
              <span className="cd">{countdown.remainingLabel}</span>
            </b>
          </Notice>
        )}
        {passkeyOk && (
          <div className="opt primary">
            <div className="oh">
              <b>通行密钥</b>
              <span className="tag ok">推荐</span>
            </div>
            <p className="hintline">密码之后，用指纹、面容或设备锁屏验证一次，不用输验证码，也不怕钓鱼。</p>
            <button type="button" className="btn block" disabled={busy || countdown.locked} onClick={() => void addPasskey()}>
              <Icon name="key" size={16} />
              添加通行密钥
            </button>
          </div>
        )}
        <div className={passkeyOk ? "opt" : "opt primary"}>
          <div className="oh">
            <b>验证器 App（TOTP）</b>
          </div>
          <p className="hintline">{stepper ? "用验证器生成 6 位数字码。设备不支持通行密钥时用这个。" : "用验证器生成 6 位数字码。"}</p>
          <button
            type="button"
            className={passkeyOk ? "btn ghost block" : "btn block"}
            disabled={busy}
            onClick={() => {
              setError(null);
              setView("totp");
            }}
          >
            {passkeyOk ? "改用验证器 App" : "用验证器 App"}
          </button>
        </div>
        {stepper && (
          <p className="hintline">
            <Icon name="lock" size={14} /> 这一步不能跳过。
          </p>
        )}
      </div>
    </>
  );
}

function TotpSetup({
  env,
  stepper,
  onSwitch,
  onConfirmed,
}: {
  env: AuthEnv;
  stepper: boolean;
  onSwitch(): void;
  onConfirmed(recoveryCodes: string[] | null): void;
}) {
  const [enroll, setEnroll] = useState<TotpEnrollResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const countdown = useCountdown(env.now);
  // One enrol call per mount, even when React runs the effect twice in dev: each call would mint a new secret.
  const started = useRef<Promise<TotpEnrollResponse> | null>(null);

  useEffect(() => {
    let cancelled = false;
    started.current ??= env.auth.totpEnroll();
    started.current.then(
      (r) => !cancelled && setEnroll(r),
      (e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
        setLoadFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [env.auth]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await env.auth.totpConfirm(code);
      onConfirmed(res.recoveryCodes);
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_mfa_code") setError(COPY.invalidMfaCode);
      else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else setError(COPY.generic);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Head
        title={stepper ? "保护管理员账号" : "先开二步验证"}
        lede={stepper ? "管理员账号必须开二步验证。选一种，开好才能进后台。" : "管理员账号要先开二步验证，才能继续。"}
      />
      <div className="card">
        <form
          className="opt primary"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === 6 && !busy && !countdown.locked) void submit();
          }}
        >
          <div className="oh">
            <b>验证器 App（TOTP）</b>
            <button type="button" className="link small" onClick={onSwitch}>
              改用通行密钥
            </button>
          </div>
          <ol className="hintline" style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>
            <li>用验证器 App 扫下面的码。</li>
            <li>输入 App 里显示的 6 位数字。</li>
          </ol>
          {loadFailed && (
            <Notice tone="bad">
              <b>{COPY.generic}</b>
            </Notice>
          )}
          {enroll && (
            <div className="actions">
              <QrCode value={enroll.otpauthUri} label="验证器 App 二维码" />
              <div className="fld">
                <span className="lab">扫不了？手动输入密钥</span>
                <span className="secret">{groupSecret(enroll.secret)}</span>
              </div>
            </div>
          )}
          {error && (
            <Notice tone="bad">
              <b>{error}</b>
            </Notice>
          )}
          {countdown.locked && (
            <Notice tone="bad">
              <b>
                {countdown.text}
                <span className="cd">{countdown.remainingLabel}</span>
              </b>
            </Notice>
          )}
          <div className="fld">
            <span className="lab">6 位验证码</span>
            <OtpField value={code} onChange={setCode} />
          </div>
          <button type="submit" className="btn block" disabled={!enroll || code.length !== 6 || busy || countdown.locked}>
            验证并开启
          </button>
        </form>
        {stepper && (
          <p className="hintline">
            <Icon name="lock" size={14} /> 这一步不能跳过。
          </p>
        )}
      </div>
    </>
  );
}

/** JBSWY3DPEHPK3PXP -> "JBSW Y3DP EHPK 3PXP" (the same secret, easier to read and copy). */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}
