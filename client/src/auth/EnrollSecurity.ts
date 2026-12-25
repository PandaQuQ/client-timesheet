import { Show, h, onCleanup, signal } from "signal-dom";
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
import { authErrorText, type AuthErrorKey } from "./errors";

type View = "choose" | "totp" | "codes";

/** JBSWY3DPEHPK3PXP -> "JBSW Y3DP EHPK 3PXP" (the same secret, easier to read and copy). */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

export function EnrollSecurity({
  env,
  stepper,
  onDone,
}: {
  env: AuthEnv;
  stepper: boolean;
  onDone(): void;
}) {
  const view = signal<View>("choose");
  const codes = signal<string[] | null>(null);
  const busy = signal(false);
  const error = signal<AuthErrorKey | null>(null);
  const countdown = useCountdown(env.now);
  const passkeyOk = env.webauthn.supported();

  const finish = (recovery: string[] | null) => {
    if (recovery && recovery.length > 0) {
      codes.set(recovery);
      view.set("codes");
    } else onDone();
  };

  const fail = (err: unknown, passkey: boolean) => {
    if (err instanceof PasskeyCancelled) return;
    if (err instanceof ApiError && (err.code === "unauthenticated" || err.code === "mfa_required")) return;
    if (err instanceof ApiError && err.code === "too_many_attempts") {
      countdown.start(err.retryAfterSeconds);
      return;
    }
    error.set(passkey && !isServerTrouble(err) ? "passkeyAddFailed" : "generic");
  };

  const addPasskey = async () => {
    busy.set(true);
    error.set(null);
    try {
      const options = await env.auth.webauthnRegisterOptions();
      const credential = await env.webauthn.create(options);
      const res = await env.auth.webauthnRegisterVerify(credential);
      finish(res.recoveryCodes);
    } catch (e) {
      fail(e, true);
    } finally {
      busy.set(false);
    }
  };

  return () => {
    const v = view();
    const cs = codes();
    if (v === "codes" && cs) {
      return [
        stepper ? Steps({ step: 3, label: () => COPY.stepProtectLabel }) : null,
        RecoveryCodes({
          codes: cs,
          env,
          onSaved: () => {
            codes.set(null);
            onDone();
          },
        }),
      ];
    }

    if (v === "totp") {
      return [
        stepper ? Steps({ step: 3, label: () => COPY.stepProtectLabel }) : null,
        TotpSetup({
          env,
          stepper,
          onSwitch: () => {
            error.set(null);
            view.set("choose");
          },
          onConfirmed: finish,
        }),
      ];
    }

    return [
      stepper ? Steps({ step: 3, label: () => COPY.stepProtectLabel }) : null,
      Head({
        title: () => (stepper ? COPY.protectAdminTitle : COPY.enableMfaFirstTitle),
        lede: () => (stepper ? COPY.protectAdminLede : COPY.enableMfaFirstLede),
      }),
      h(
        "div",
        { class: "card" },
        !stepper ? Notice({ icon: "info", children: h("b", () => COPY.enrollRequired) }) : null,
        Show({
          when: () => error(),
          children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }),
        }),
        Show({
          when: () => countdown.locked,
          children: () =>
            Notice({
              tone: "bad",
              children: h("b", () => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)),
            }),
        }),
        passkeyOk
          ? h(
              "div",
              { class: "opt primary" },
              h("div", { class: "oh" }, h("b", () => COPY.passkeyTitle), h("span", { class: "tag ok" }, () => COPY.recommendedTag)),
              h("p", { class: "hintline" }, () => COPY.passkeyDesc),
              h(
                "button",
                {
                  type: "button",
                  class: "btn block",
                  disabled: () => busy() || countdown.locked,
                  onClick: () => void addPasskey(),
                },
                Icon({ name: "key", size: 16 }),
                () => COPY.addPasskeyBtn,
              ),
            )
          : null,
        h(
          "div",
          { class: passkeyOk ? "opt" : "opt primary" },
          h("div", { class: "oh" }, h("b", () => COPY.totpTitle)),
          h("p", { class: "hintline" }, () => (stepper ? COPY.totpDescStepper : COPY.totpDescSimple)),
          h(
            "button",
            {
              type: "button",
              class: passkeyOk ? "btn ghost block" : "btn block",
              disabled: () => busy(),
              onClick: () => {
                error.set(null);
                view.set("totp");
              },
            },
            () => (passkeyOk ? COPY.switchToTotpBtn : COPY.useTotpBtn),
          ),
        ),
        stepper
          ? h("p", { class: "hintline" }, Icon({ name: "lock", size: 14 }), " ", () => COPY.cannotSkipHint)
          : null,
      ),
    ];
  };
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
  const enroll = signal<TotpEnrollResponse | null>(null);
  const loadFailed = signal(false);
  const code = signal("");
  const busy = signal(false);
  const error = signal<AuthErrorKey | null>(null);
  const countdown = useCountdown(env.now);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  env.auth.totpEnroll().then(
    (r) => {
      if (!disposed) {
        const otpauthUri = r.otpauthUri || (r as { otpauthUrl?: string }).otpauthUrl || "";
        enroll.set({ secret: r.secret, otpauthUri });
      }
    },
    (e: unknown) => {
      if (disposed) return;
      if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      loadFailed.set(true);
    },
  );

  const submit = async () => {
    busy.set(true);
    error.set(null);
    try {
      const res = await env.auth.totpConfirm(code());
      onConfirmed(res.recoveryCodes);
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_mfa_code") error.set("invalidMfaCode");
      else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else error.set("generic");
      code.set("");
    } finally {
      busy.set(false);
    }
  };

  return [
    Head({
      title: () => (stepper ? COPY.protectAdminTitle : COPY.enableMfaFirstTitle),
      lede: () => (stepper ? COPY.protectAdminLede : COPY.enableMfaFirstLede),
    }),
    h(
      "div",
      { class: "card" },
      h(
        "form",
        {
          class: "opt primary",
          onSubmit: (e: Event) => {
            e.preventDefault();
            if (code().length === 6 && !busy() && !countdown.locked) void submit();
          },
        },
        h(
          "div",
          { class: "oh" },
          h("b", () => COPY.totpTitle),
          h("button", { type: "button", class: "link small", onClick: onSwitch }, () => COPY.switchToPasskeyBtn),
        ),
        h(
          "ol",
          { class: "hintline", style: { margin: "0", paddingLeft: "20px", display: "grid", gap: "4px" } },
          h("li", () => COPY.totpStep1),
          h("li", () => COPY.totpStep2),
        ),
        Show({
          when: () => loadFailed(),
          children: () => Notice({ tone: "bad", children: h("b", () => COPY.generic) }),
        }),
        Show({
          when: () => enroll(),
          children: (en) =>
            h(
              "div",
              { class: "actions" },
              QrCode({ value: en.otpauthUri, label: () => COPY.qrAlt }),
              h("div", { class: "fld" }, h("span", { class: "lab" }, () => COPY.manualSecretLabel), h("span", { class: "secret" }, groupSecret(en.secret))),
            ),
        }),
        Show({
          when: () => error(),
          children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }),
        }),
        Show({
          when: () => countdown.locked,
          children: () =>
            Notice({
              tone: "bad",
              children: h("b", () => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)),
            }),
        }),
        h(
          "div",
          { class: "fld" },
          h("span", { class: "lab" }, () => COPY.otpLabel),
          OtpField({ value: code, onChange: (v) => code.set(v) }),
        ),
        h(
          "button",
          {
            type: "submit",
            class: "btn block",
            disabled: () => !enroll() || code().length !== 6 || busy() || countdown.locked,
          },
          () => COPY.verifyAndEnableBtn,
        ),
      ),
      stepper
        ? h("p", { class: "hintline" }, Icon({ name: "lock", size: 14 }), " ", () => COPY.cannotSkipHint)
        : null,
    ),
  ];
}
