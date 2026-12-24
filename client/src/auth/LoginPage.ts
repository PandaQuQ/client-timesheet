import { Show, h, onCleanup, signal } from "signal-dom";
import type { MfaMethod } from "@shared/contract";
import { ApiError } from "../api/errors";
import { nextFromSearch } from "../api/routes";
import { Icon } from "../components/Icon";
import { COPY as AUTH_COPY, COPY } from "./copy";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { EnrollSecurity } from "./EnrollSecurity";
import { AuthShell, Head, Notice, OtpField, TextField } from "./ui";
import { ServerSwitchBar } from "../components/ServerSwitchBar";
import { PasskeyCancelled } from "./webauthn";
import { authErrorText, type AuthErrorKey } from "./errors";

type Step = "credentials" | "mfa" | "enroll";

function stepFromSearch(search: string): Step {
  const s = new URLSearchParams(search).get("step");
  return s === "mfa" || s === "enroll" ? s : "credentials";
}

export function LoginPage({ env }: { env: AuthEnv }) {
  const initialStep = stepFromSearch(env.location.search);
  const step = signal<Step>(initialStep);
  const fromLogin = signal(false);
  const methods = signal<MfaMethod[] | null>(null);
  const recovering = signal(initialStep !== "credentials");
  const next = nextFromSearch(env.location.search);
  const params = new URLSearchParams(env.location.search);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  if (recovering.peek()) {
    env.auth.session().then(
      (s) => {
        if (disposed) return;
        if (s.state === "active") {
          env.navigate(next ?? "/");
          return;
        }
        methods.set(s.state === "mfa_pending" && s.methods.length > 0 ? s.methods : null);
        const want = s.state === "enroll_required" ? "enroll" : "mfa";
        if (want !== step.peek()) {
          env.replaceUrl("/login?step=" + want + (next ? "&next=" + encodeURIComponent(next) : ""));
          step.set(want);
        }
        recovering.set(false);
      },
      (e: unknown) => {
        if (disposed || (e instanceof ApiError && e.code === "unauthenticated")) return;
        recovering.set(false);
      },
    );
  }

  const goStep = (s: "mfa" | "enroll") => {
    env.replaceUrl("/login?step=" + s + (next ? "&next=" + encodeURIComponent(next) : ""));
    step.set(s);
  };
  const done = () => env.navigate(next ?? "/");

  return AuthShell({
    split: () => step() === "credentials" && !recovering(),
    children: () => {
      if (recovering()) return h("p", { class: "status-line", role: "status", "aria-busy": "true" });
      if (step() === "enroll") return EnrollSecurity({ env, stepper: false, onDone: done });
      if (step() === "mfa") {
        return SecondStep({
          env,
          methods: methods(),
          fromLogin: fromLogin(),
          onDone: done,
          backHref: "/login" + (next ? "?next=" + encodeURIComponent(next) : ""),
        });
      }
      return [
        Credentials({
          env,
          expired: params.get("reason") === "expired",
          signedOut: params.get("reason") === "signed_out",
          resetDone: params.get("reset") === "done",
          onState: (state, m) => {
            if (state === "active") done();
            else if (state === "mfa_pending") {
              methods.set(m);
              fromLogin.set(true);
              goStep("mfa");
            } else goStep("enroll");
          },
        }),
        ServerSwitchBar({ variant: "login" }),
      ];
    },
  });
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
  const { Turnstile } = env;
  const email = signal("");
  const password = signal("");
  const token = signal<string | null>(null);
  const resetSignal = signal(0);
  const busy = signal(false);
  const error = signal<AuthErrorKey | null>(null);
  const countdown = useCountdown(env.now);

  const ready = () => email().trim() !== "" && password() !== "" && token() !== null && !busy() && !countdown.locked;

  const submit = async () => {
    const tk = token.peek();
    if (!tk) return;
    busy.set(true);
    error.set(null);
    countdown.clear();
    try {
      const res = await env.auth.login({ email: email.peek().trim(), password: password.peek(), turnstileToken: tk });
      onState(res.state, res.methods);
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_credentials") error.set("invalidCredentials");
      else if (e instanceof ApiError && e.code === "turnstile_failed") error.set("turnstileFailed");
      else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else error.set("generic");
    } finally {
      busy.set(false);
      token.set(null);
      resetSignal.update((n) => n + 1);
    }
  };

  return [
    expired
      ? Head({ title: () => AUTH_COPY.reloginTitle, lede: () => AUTH_COPY.reloginLede })
      : Head({ title: () => AUTH_COPY.loginTitle, lede: () => AUTH_COPY.loginLede }),
    h(
      "form",
      {
        class: "form",
        novalidate: true,
        onSubmit: (e: Event) => {
          e.preventDefault();
          if (ready()) void submit();
        },
      },
      Show({
        when: () => error(),
        children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }),
      }),
      Show({
        when: () => countdown.text !== "",
        children: () =>
          Notice({
            tone: "bad",
            children: h(
              "b",
              () => countdown.text,
              Show({ when: () => countdown.locked, children: () => h("span", { class: "cd" }, () => countdown.remainingLabel) }),
            ),
          }),
      }),
      Show({
        when: () => !error() && countdown.text === "" && resetDone,
        children: () => Notice({ tone: "info", children: h("b", () => COPY.passwordResetDone) }),
      }),
      Show({
        when: () => !error() && countdown.text === "" && !resetDone && expired,
        children: () => Notice({ tone: "info", children: h("b", () => COPY.expired) }),
      }),
      Show({
        when: () => !error() && countdown.text === "" && !resetDone && !expired && Boolean(signedOut),
        children: () => Notice({ tone: "info", children: h("b", () => COPY.signedOut) }),
      }),
      TextField({
        label: () => AUTH_COPY.emailLabel,
        type: "email",
        autoComplete: "username",
        autoCapitalize: "none",
        spellCheck: false,
        value: email,
        onChange: (v) => email.set(v),
      }),
      TextField({
        label: () => AUTH_COPY.passwordLabel,
        type: "password",
        autoComplete: "current-password",
        value: password,
        onChange: (v) => password.set(v),
      }),
      Turnstile({ onToken: (t) => token.set(t), resetSignal }),
      h(
        "button",
        {
          type: "submit",
          class: "btn big block",
          disabled: () => !ready(),
          "aria-busy": () => (busy() ? "true" : null),
        },
        () => AUTH_COPY.loginBtn,
      ),
      h("p", { class: "hintline" }, () => AUTH_COPY.forgotPrefix, h("a", { href: "/redeem" }, () => AUTH_COPY.forgotLink), () => AUTH_COPY.forgotSuffix),
      h("p", { class: "hintline" }, () => AUTH_COPY.haveCodePrefix, h("a", { href: "/redeem" }, () => AUTH_COPY.haveCodeLink)),
    ),
  ];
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
  const mode = signal<"choose" | "recovery">("choose");
  const code = signal("");
  const recovery = signal("");
  const busy = signal(false);
  const error = signal<AuthErrorKey | null>(null);
  const fieldError = signal<AuthErrorKey | null>(null);
  const countdown = useCountdown(env.now);

  const has = (m: MfaMethod) => methods === null || methods.includes(m);
  const webauthnEnrolled = has("webauthn");
  const passkeySupported = env.webauthn.supported();
  const passkey = webauthnEnrolled && passkeySupported;
  const totp = has("totp");
  const noPrimaryAvailable = !passkey && !totp;
  const webauthnUnsupportedOnly = webauthnEnrolled && !passkeySupported && !totp;
  const recoveryOk = has("recovery") || passkey || totp || noPrimaryAvailable;

  const run = async (job: () => Promise<unknown>, onFail: (code: string | null) => void) => {
    busy.set(true);
    error.set(null);
    fieldError.set(null);
    try {
      await job();
      onDone();
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else onFail(e instanceof ApiError ? e.code : null);
    } finally {
      busy.set(false);
    }
  };

  const verifyPasskey = () =>
    run(
      async () => {
        const options = await env.auth.webauthnAuthenticateOptions();
        const credential = await env.webauthn.get(options);
        await env.auth.webauthnAuthenticateVerify(credential);
      },
      // The Rust backend answers a failed passkey verification with mfa_invalid; both codes mean the passkey was rejected.
      (c) => error.set(c === "invalid_mfa_code" || c === "mfa_invalid" ? "passkeyFailed" : "generic"),
    );
  const verifyTotp = () =>
    run(
      () => env.auth.mfaTotp(code.peek()),
      (c) => {
        if (c === "invalid_mfa_code") fieldError.set("invalidMfaCode");
        else error.set("generic");
        code.set("");
      },
    );
  const verifyRecovery = () =>
    run(
      () => env.auth.mfaRecovery(recovery.peek().trim()),
      (c) => (c === "invalid_mfa_code" ? fieldError.set("invalidRecoveryCode") : error.set("generic")),
    );

  const renderNotices = () => [
    !fromLogin ? Notice({ tone: "info", children: h("b", () => COPY.mfaRequired) }) : null,
    Show({ when: () => error(), children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }) }),
    Show({
      when: () => countdown.text !== "",
      children: () =>
        Notice({
          tone: "bad",
          children: h(
            "b",
            () => countdown.text,
            Show({ when: () => countdown.locked, children: () => h("span", { class: "cd" }, () => countdown.remainingLabel) }),
          ),
        }),
    }),
  ];

  return () => {
    if (mode() === "recovery" || noPrimaryAvailable) {
      const forcedFallback = noPrimaryAvailable;
      return [
        Head({
          title: () => (forcedFallback ? COPY.mfaTitle : COPY.recoveryTitle),
          lede: () => (forcedFallback ? COPY.mfaLede : COPY.recoveryLede),
        }),
        h(
          "form",
          {
            class: "card",
            novalidate: true,
            onSubmit: (e: Event) => {
              e.preventDefault();
              if (recovery.peek().trim() !== "" && !busy.peek() && !countdown.locked) void verifyRecovery();
            },
          },
          renderNotices(),
          forcedFallback
            ? Notice({
                icon: "warn",
                children: h("b", () => {
                  if (webauthnUnsupportedOnly) {
                    return has("recovery") ? COPY.passkeyUnsupportedLoginNotice : COPY.passkeyOnlyNoRecoveryNotice;
                  }
                  return COPY.noMfaMethodsNotice;
                }),
              })
            : null,
          TextField({
            label: () => COPY.recoveryLabel,
            className: "code",
            autoComplete: "off",
            autoCapitalize: "characters",
            spellCheck: false,
            value: recovery,
            onChange: (v) => recovery.set(v),
            error: () => authErrorText(fieldError()),
            placeholder: "XXXX-XXXX",
          }),
          h(
            "button",
            {
              type: "submit",
              class: "btn block",
              disabled: () => recovery().trim() === "" || busy() || countdown.locked,
            },
            () => COPY.verifyBtn,
          ),
          h(
            "p",
            { class: "hintline" },
            !forcedFallback
              ? h(
                  "button",
                  {
                    type: "button",
                    class: "link small",
                    onClick: () => {
                      fieldError.set(null);
                      error.set(null);
                      mode.set("choose");
                    },
                  },
                  () => COPY.backBtn,
                )
              : null,
            fromLogin ? [!forcedFallback ? " " : "", h("a", { href: backHref }, () => COPY.backToLogin)] : null,
          ),
        ),
      ];
    }

    const totpPrimary = totp && !passkey;
    return [
      Head({ title: () => COPY.mfaTitle, lede: () => COPY.mfaLede }),
      h(
        "div",
        { class: "card" },
        renderNotices(),
        passkey
          ? h(
              "div",
              { class: "opt primary" },
              h("div", { class: "oh" }, h("b", () => COPY.passkeyTitle), h("span", { class: "tag ok" }, () => COPY.recommendedTag)),
              h(
                "button",
                {
                  type: "button",
                  class: "btn block",
                  disabled: () => busy() || countdown.locked,
                  onClick: () => void verifyPasskey(),
                },
                Icon({ name: "key", size: 16 }),
                () => COPY.verifyPasskeyBtn,
              ),
            )
          : null,
        totp
          ? h(
              "form",
              {
                class: totpPrimary ? "opt primary" : "opt",
                onSubmit: (e: Event) => {
                  e.preventDefault();
                  if (code.peek().length === 6 && !busy.peek() && !countdown.locked) void verifyTotp();
                },
              },
              h("div", { class: "oh" }, h("b", () => COPY.totpCardTitle)),
              OtpField({ value: code, onChange: (v) => code.set(v), error: () => authErrorText(fieldError()) }),
              h(
                "button",
                {
                  type: "submit",
                  class: totpPrimary ? "btn block" : "btn ghost block",
                  disabled: () => code().length !== 6 || busy() || countdown.locked,
                },
                () => COPY.verifyBtn,
              ),
            )
          : null,
        h(
          "p",
          { class: "hintline" },
          recoveryOk
            ? [
                h(
                  "button",
                  {
                    type: "button",
                    class: "link small",
                    onClick: () => {
                      fieldError.set(null);
                      error.set(null);
                      mode.set("recovery");
                    },
                  },
                  () => COPY.useRecoveryBtn,
                ),
                () => COPY.useRecoveryHint,
              ]
            : null,
          fromLogin ? [recoveryOk ? " " : "", h("a", { href: backHref }, () => COPY.backToLogin)] : null,
        ),
      ),
    ];
  };
}
