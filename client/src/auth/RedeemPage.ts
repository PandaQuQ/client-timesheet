import { Show, h, signal } from "signal-dom";
import { ApiError } from "../api/errors";
import { COPY as AUTH_COPY, COPY } from "./copy";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { readInviteCode, saveSignup } from "./handoff";
import { AuthShell, Head, Notice, Steps, TextField } from "./ui";
import { authErrorText, type AuthErrorKey } from "./errors";

export function RedeemPage({ env }: { env: AuthEnv }) {
  const { Turnstile } = env;
  const invite = readInviteCode(env.location, env.replaceUrl);
  const code = signal(invite ?? "");
  const reset = signal(false);
  const pw = signal("");
  const pw2 = signal("");
  const token = signal<string | null>(null);
  const resetSignal = signal(0);
  const busy = signal(false);
  const codeError = signal<AuthErrorKey | null>(null);
  const pwError = signal<AuthErrorKey | null>(null);
  const pw2Error = signal<AuthErrorKey | null>(null);
  const notice = signal<{ tone: "info" | "bad"; text: AuthErrorKey } | null>(null);
  const countdown = useCountdown(env.now);

  const clearErrors = () => {
    codeError.set(null);
    pwError.set(null);
    pw2Error.set(null);
    notice.set(null);
    countdown.clear();
  };

  const handleFailure = (e: unknown, where: "code" | "notice") => {
    if (e instanceof ApiError && e.code === "invalid_code") {
      if (where === "code") codeError.set("invalidCode");
      else notice.set({ tone: "bad", text: "invalidCode" });
    } else if (e instanceof ApiError && e.code === "turnstile_failed") notice.set({ tone: "bad", text: "turnstileFailed" });
    else if (e instanceof ApiError && e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
    else if (e instanceof ApiError && e.code === "weak_password") pwError.set("weakPassword");
    else notice.set({ tone: "bad", text: "generic" });
  };

  const check = async () => {
    const tk = token.peek();
    if (!tk) return;
    busy.set(true);
    clearErrors();
    try {
      const res = await env.auth.checkCode(code.peek().trim(), tk);
      if (res.kind === "signup") {
        saveSignup(env.storage, {
          code: code.peek().trim(),
          presetRole: res.presetRole,
          presetDisplayName: res.presetDisplayName ?? "",
        });
        env.navigate("/register");
        return;
      }
      reset.set(true);
      notice.set({ tone: "info", text: "resetCodeNotice" });
    } catch (e) {
      handleFailure(e, "code");
    } finally {
      busy.set(false);
      token.set(null);
      resetSignal.update((n) => n + 1);
    }
  };

  const submitReset = async () => {
    const tk = token.peek();
    if (!tk) return;
    clearErrors();
    let bad = false;
    if (pw.peek().length < 12) {
      pwError.set("weakPassword");
      bad = true;
    }
    if (pw2.peek() !== pw.peek()) {
      pw2Error.set("passwordMismatch");
      bad = true;
    }
    if (bad) return;
    busy.set(true);
    try {
      await env.auth.resetPassword({ code: code.peek().trim(), newPassword: pw.peek(), turnstileToken: tk });
      env.navigate("/login?reset=done");
      return;
    } catch (e) {
      handleFailure(e, "notice");
    } finally {
      busy.set(false);
      token.set(null);
      resetSignal.update((n) => n + 1);
    }
  };

  const canSubmit = () =>
    code().trim() !== "" && token() !== null && !busy() && !countdown.locked && (!reset() || (pw() !== "" && pw2() !== ""));
  const limitInField = () => !reset() && countdown.text !== "";
  const codeErr = () => (limitInField() ? countdown.text : authErrorText(codeError()));

  return AuthShell({
    children: [
      Show({
        when: () => reset(),
        children: () => Head({ title: () => AUTH_COPY.redeemTitle, lede: () => AUTH_COPY.redeemLedeShort }),
        fallback: () => [
          Steps({ step: 1, label: () => AUTH_COPY.stepCodeLabel }),
          Head({ title: () => AUTH_COPY.redeemTitle, lede: () => AUTH_COPY.redeemLedeFull }),
        ],
      }),
      h(
        "form",
        {
          class: "card",
          novalidate: true,
          onSubmit: (e: Event) => {
            e.preventDefault();
            if (!canSubmit()) return;
            void (reset.peek() ? submitReset() : check());
          },
        },
        Show({
          when: () => notice(),
          children: (n) => Notice({ tone: n.tone, children: h("b", () => authErrorText(n.text)) }),
        }),
        Show({
          when: () => reset() && countdown.text !== "",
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
          when: () => !reset() && invite !== null && !codeErr() && code() === invite,
          children: () => Notice({ tone: "info", children: h("b", () => COPY.inviteLink) }),
        }),
        TextField({
          label: () => AUTH_COPY.codeLabel,
          className: "code",
          autoComplete: "off",
          autoCapitalize: "none",
          spellCheck: false,
          placeholder: () => (reset() ? undefined : "xxxxx-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx"),
          value: code,
          onChange: (v) => {
            code.set(v);
            if (codeError.peek()) codeError.set(null);
          },
          error: codeErr,
          errorExtra: () =>
            limitInField() && countdown.locked ? h("span", { class: "cd" }, () => countdown.remainingLabel) : null,
        }),
        Show({
          when: () => reset(),
          children: () => [
            TextField({
              label: () => AUTH_COPY.newPasswordLabel,
              type: "password",
              autoComplete: "new-password",
              value: pw,
              onChange: (v) => pw.set(v),
              hint: () => AUTH_COPY.passwordMinHint,
              error: () => authErrorText(pwError()),
            }),
            TextField({
              label: () => AUTH_COPY.newPasswordAgainLabel,
              type: "password",
              autoComplete: "new-password",
              value: pw2,
              onChange: (v) => pw2.set(v),
              error: () => authErrorText(pw2Error()),
            }),
          ],
        }),
        Turnstile({ onToken: (t) => token.set(t), resetSignal }),
        h(
          "button",
          { type: "submit", class: "btn block", disabled: () => !canSubmit() },
          () => (reset() ? AUTH_COPY.resetPasswordBtn : AUTH_COPY.nextStepBtn),
        ),
        h(
          "p",
          { class: "hintline" },
          Show({
            when: () => reset(),
            children: () => h("a", { href: "/login" }, () => AUTH_COPY.backToLogin),
            fallback: () => [() => AUTH_COPY.alreadyRegisteredPrefix, h("a", { href: "/login" }, () => AUTH_COPY.goLoginLink)],
          }),
        ),
      ),
    ],
  });
}
