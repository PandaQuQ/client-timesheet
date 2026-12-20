import { Show, effect, h, onCleanup, signal } from "signal-dom";
import { tzDisplayName, tzTimeLabel } from "../app/tz";
import type { RegisterResponse, Role } from "@shared/contract";
import { ApiError } from "../api/errors";
import { Icon } from "../components/Icon";
import { COPY, joinRoleLede, welcomeLede, welcomeTitle } from "./copy";
import { useLocale } from "../locale";
import { isServerTrouble } from "./errors";
import { useCountdown } from "./countdown";
import type { AuthEnv } from "./env";
import { EnrollSecurity } from "./EnrollSecurity";
import { clearSignup, loadSignup, type SignupHandoff } from "./handoff";
import { RecoveryCodes } from "./RecoveryCodes";
import { AuthShell, Head, Notice, Steps, TextField } from "./ui";
import { PasskeyCancelled } from "./webauthn";
import { authErrorText, type AuthErrorKey } from "./errors";

const LEDGER_TZ = "Europe/London";

export function RegisterPage({ env }: { env: AuthEnv }) {
  const signup = loadSignup(env.storage);
  const account = signal<RegisterResponse | null>(null);

  if (!signup) {
    env.navigate("/redeem");
    return null;
  }

  return AuthShell({
    children: () => {
      const acc = account();
      if (acc) {
        return acc.session.state === "enroll_required"
          ? EnrollSecurity({ env, stepper: true, onDone: () => env.navigate("/") })
          : FirstClock({ env, name: acc.user.displayName });
      }
      return AccountForm({
        env,
        signup,
        onCreated: (res) => {
          clearSignup(env.storage);
          account.set(res);
        },
      });
    },
  });
}

function roleLabel(role: Role): string {
  return role === "admin" ? COPY.roleAdmin : COPY.roleEmployee;
}

function TimezoneSelect({ zones, value, onChange }: { zones: string[]; value: () => string; onChange(z: string): void }) {
  const open = signal(false);
  let rootEl: HTMLDivElement | null = null;

  effect(() => {
    if (!open()) return;
    const close = (e: MouseEvent) => {
      if (rootEl && !rootEl.contains(e.target as Node)) open.set(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  });

  const pick = (z: string) => {
    onChange(z);
    open.set(false);
  };
  const move = (step: number) => {
    const i = Math.max(0, zones.indexOf(value()));
    onChange(zones[Math.min(zones.length - 1, Math.max(0, i + step))]);
  };

  return h(
    "div",
    { class: "tzsel", ref: (el) => { rootEl = el as HTMLDivElement; } },
    h(
      "button",
      {
        type: "button",
        id: "tz",
        class: "field-like tzsel-btn",
        "aria-haspopup": "listbox",
        "aria-expanded": () => String(open()),
        "aria-labelledby": "tz-label tz",
        onClick: () => open.update((o) => !o),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === "Escape") open.set(false);
          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open.peek()) open.set(true);
            else move(e.key === "ArrowDown" ? 1 : -1);
          }
        },
      },
      h(
        "span",
        { class: "tzsel-lines" },
        h("span", { class: "tzsel-city" }, () => tzDisplayName(value()).city),
        h("span", { class: "tzsel-iana" }, () => tzDisplayName(value()).iana),
      ),
      h("span", { class: "tzsel-chev" }, Icon({ name: "chev", size: 18 })),
    ),
    Show({
      when: () => open(),
      children: () =>
        h(
          "ul",
          { class: "tzsel-list origin-menu", role: "listbox", "aria-labelledby": "tz-label" },
          zones.map((z) => {
            const d = tzDisplayName(z);
            return h(
              "li",
              {
                role: "option",
                "aria-selected": () => String(z === value()),
                class: () => (z === value() ? "tzsel-opt on" : "tzsel-opt"),
                onClick: () => pick(z),
              },
              h("span", { class: "tzsel-city" }, d.city),
              h("span", { class: "tzsel-iana" }, d.iana),
            );
          }),
        ),
    }),
  );
}

function AccountForm({ env, signup, onCreated }: { env: AuthEnv; signup: SignupHandoff; onCreated(res: RegisterResponse): void }) {
  const { Turnstile } = env;
  const browserTz = env.timezone();
  const zones = browserTz && browserTz !== LEDGER_TZ ? [browserTz, LEDGER_TZ] : [LEDGER_TZ];
  const email = signal("");
  const displayName = signal(signup.presetDisplayName);
  const password = signal("");
  const password2 = signal("");
  const timezone = signal(browserTz || LEDGER_TZ);
  const token = signal<string | null>(null);
  const resetSignal = signal(0);
  const busy = signal(false);
  const errors = signal<{ email?: AuthErrorKey; displayName?: AuthErrorKey; password?: AuthErrorKey; password2?: AuthErrorKey }>({});
  const notice = signal<{ text: AuthErrorKey; relink?: boolean } | null>(null);
  const nameTaken = signal(false);
  const countdown = useCountdown(env.now);

  const submit = async () => {
    const tk = token.peek();
    if (!tk) return;
    const next: { email?: AuthErrorKey; displayName?: AuthErrorKey; password?: AuthErrorKey; password2?: AuthErrorKey } = {};
    if (password.peek().length < 12) next.password = "weakPassword";
    if (password2.peek() !== password.peek()) next.password2 = "passwordMismatch";
    notice.set(null);
    nameTaken.set(false);
    countdown.clear();
    if (next.password || next.password2) {
      const prev = errors.peek();
      errors.set({ email: prev.email, displayName: prev.displayName, ...next });
      return;
    }
    errors.set({});
    busy.set(true);
    try {
      const res = await env.auth.register({
        code: signup.code,
        email: email.peek().trim(),
        displayName: displayName.peek().trim(),
        password: password.peek(),
        timezone: timezone.peek(),
        turnstileToken: tk,
      });
      onCreated(res);
      return;
    } catch (e) {
      if (!(e instanceof ApiError)) notice.set({ text: "generic" });
      else if (e.code === "email_taken") errors.set({ email: "emailTaken" });
      else if (e.code === "display_name_taken") {
        errors.set({ displayName: "displayNameTaken" });
        nameTaken.set(true);
      } else if (e.code === "weak_password") errors.set({ password: "weakPassword" });
      else if (e.code === "validation_failed") {
        const f = (e.details as { field?: string } | undefined)?.field;
        if (f === "email") errors.set({ email: "fieldInvalid" });
        else if (f === "displayName") errors.set({ displayName: "fieldInvalid" });
        else if (f === "password") errors.set({ password: "weakPassword" });
        else notice.set({ text: "fieldInvalid" });
      } else if (e.code === "invalid_code") {
        clearSignup(env.storage);
        notice.set({ text: "invalidCode", relink: true });
      } else if (e.code === "turnstile_failed") notice.set({ text: "turnstileFailed" });
      else if (e.code === "too_many_attempts") countdown.start(e.retryAfterSeconds);
      else notice.set({ text: "generic" });
    } finally {
      busy.set(false);
      token.set(null);
      resetSignal.update((n) => n + 1);
    }
  };

  const filled = () => email().trim() !== "" && displayName().trim() !== "" && password() !== "" && password2() !== "";
  const ready = () => filled() && token() !== null && !busy() && !countdown.locked && !(notice()?.relink ?? false);
  const clear = (k: "email" | "displayName" | "password" | "password2") => errors.update((x) => ({ ...x, [k]: undefined }));

  return [
    Steps({ step: 2, label: () => COPY.stepAccountLabel }),
    Head({
      title: () => COPY.setupAccountTitle,
      lede: () =>
        joinRoleLede(roleLabel(signup.presetRole), signup.presetRole === "admin" ? COPY.setupAdminNote : COPY.setupEmployeeNote),
    }),
    h(
      "form",
      {
        class: "card",
        novalidate: true,
        onSubmit: (e: Event) => {
          e.preventDefault();
          if (ready()) void submit();
        },
      },
      Show({
        when: () => notice(),
        children: (n) =>
          Notice({
            tone: "bad",
            children: [
              h("b", () => authErrorText(n.text)),
              n.relink ? h("span", " ", h("a", { href: "/redeem" }, () => COPY.reenterCodeLink)) : null,
            ],
          }),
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
        when: () => nameTaken(),
        children: () =>
          h("div", { class: "codebox" }, h("span", { class: "muted small" }, () => COPY.codeKept), h("span", { class: "codeval" }, signup.code)),
      }),
      TextField({
        label: () => COPY.emailLabel,
        type: "email",
        autoComplete: "username",
        autoCapitalize: "none",
        spellCheck: false,
        value: email,
        onChange: (v) => {
          email.set(v);
          clear("email");
        },
        hint: () => COPY.emailLoginHint,
        error: () => authErrorText(errors().email),
      }),
      TextField({
        label: () => COPY.displayNameLabel,
        autoComplete: "nickname",
        value: displayName,
        onChange: (v) => {
          displayName.set(v);
          clear("displayName");
          nameTaken.set(false);
        },
        hint: () => COPY.displayNameHint,
        error: () => authErrorText(errors().displayName),
      }),
      TextField({
        label: () => COPY.passwordLabel,
        type: "password",
        autoComplete: "new-password",
        value: password,
        onChange: (v) => {
          password.set(v);
          clear("password");
        },
        hint: () => COPY.passwordMinHint,
        error: () => authErrorText(errors().password),
      }),
      TextField({
        label: () => COPY.passwordAgainLabel,
        type: "password",
        autoComplete: "new-password",
        value: password2,
        onChange: (v) => {
          password2.set(v);
          clear("password2");
        },
        error: () => authErrorText(errors().password2),
      }),
      h(
        "div",
        { class: "fld" },
        h("label", { id: "tz-label", for: "tz" }, () => COPY.tzLabel),
        TimezoneSelect({ zones, value: timezone, onChange: (z) => timezone.set(z) }),
        h("div", { class: "hint" }, () => COPY.tzHint),
      ),
      Turnstile({ onToken: (t) => token.set(t), resetSignal }),
      h("button", { type: "submit", class: "btn block", disabled: () => !ready() }, () => COPY.nextStepBtn),
    ),
  ];
}

/** Ledger wall clock for the first-clock card. */
export function londonClockFace(ms: number, tz: string = LEDGER_TZ): { day: string; time: string } {
  const parts = (opts: Intl.DateTimeFormatOptions) =>
    Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: tz, ...opts }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const d = parts({ month: "numeric", day: "numeric", weekday: "short" });
  const t = parts({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const l = useLocale();
  const day =
    l === "en-GB" || l === "hi"
      ? tzTimeLabel(tz) + ", " + d.month + "/" + d.day + " " + d.weekday
      : tzTimeLabel(tz) + "，" + d.month + " 月 " + d.day + " 日 " + d.weekday;
  return { day, time: t.hour + ":" + t.minute };
}

function FirstClock({ env, name }: { env: AuthEnv; name: string }) {
  const tick = signal(0);
  const busy = signal(false);
  const error = signal<AuthErrorKey | null>(null);
  const offerPasskey = signal(env.webauthn.supported());
  const added = signal(false);
  const codes = signal<string[] | null>(null);
  const passkeyError = signal<AuthErrorKey | null>(null);
  const ledgerTz = signal<string | null>(env.ledgerTimezone ? null : LEDGER_TZ);
  const ledgerTzFailed = signal(false);

  let disposed = false;
  const id = setInterval(() => tick.update((n) => n + 1), 10_000);
  onCleanup(() => {
    disposed = true;
    clearInterval(id);
  });

  env.ledgerTimezone?.()
    .then((tz) => {
      if (disposed) return;
      if (tz) ledgerTz.set(tz);
      else ledgerTzFailed.set(true);
    })
    .catch(() => { if (!disposed) ledgerTzFailed.set(true); });

  const clockIn = async () => {
    busy.set(true);
    error.set(null);
    try {
      await env.clockIn();
      env.navigate("/");
    } catch (e) {
      if (e instanceof ApiError && e.code === "already_clocked_in") env.navigate("/");
      else if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      else error.set("generic");
    } finally {
      busy.set(false);
    }
  };

  const addPasskey = async () => {
    busy.set(true);
    passkeyError.set(null);
    try {
      const options = await env.auth.webauthnRegisterOptions();
      const credential = await env.webauthn.create(options);
      const res = await env.auth.webauthnRegisterVerify(credential);
      added.set(true);
      if (res.recoveryCodes && res.recoveryCodes.length > 0) codes.set(res.recoveryCodes);
    } catch (e) {
      if (e instanceof PasskeyCancelled) return;
      if (e instanceof ApiError && (e.code === "unauthenticated" || e.code === "mfa_required")) return;
      passkeyError.set(isServerTrouble(e) ? "generic" : "passkeyAddFailed");
    } finally {
      busy.set(false);
    }
  };

  return () => {
    const cs = codes();
    if (cs) return RecoveryCodes({ codes: cs, env, onSaved: () => codes.set(null) });

    return [
      Steps({ step: 3, label: () => COPY.stepFirstClockLabel }),
      Head({
        title: () => welcomeTitle(name),
        lede: () => welcomeLede(ledgerTz() ? tzTimeLabel(ledgerTz()!) : COPY.ledgerTimeLabel),
      }),
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "clock" },
          Show({
            when: () => ledgerTz(),
            children: (tz) => {
              const face = () => {
                tick();
                return londonClockFace(env.serverNow(), tz);
              };
              return [h("div", { class: "state" }, () => face().day), h("div", { class: "time" }, () => face().time)];
            },
            fallback: () => h("div", { class: "state" }, () => COPY.ledgerTimeLabel),
          }),
          Show({
            when: () => !ledgerTz() && ledgerTzFailed(),
            children: () => Notice({ tone: "info", children: h("b", () => COPY.generic) }),
          }),
          h(
            "div",
            { class: "state" },
            h("b", () => COPY.notClockedYetBold),
            () => (useLocale() === "en-GB" || useLocale() === "hi" ? " " : ""),
            () => COPY.systemTimeText,
          ),
          Show({ when: () => error(), children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }) }),
          h("button", { type: "button", class: "btn big", disabled: () => busy(), onClick: () => void clockIn() }, () => COPY.clockInBtn),
        ),
        h(
          "div",
          { class: "tl" },
          h("div", { class: "tl-track" }),
          h("div", { class: "tl-axis" }, h("span", "0"), h("span", "6"), h("span", "12"), h("span", "18"), h("span", "24")),
        ),
        Show({
          when: () => added(),
          children: () => h("p", { class: "hintline", role: "status" }, () => COPY.passkeyAddedNotice),
        }),
        Show({
          when: () => offerPasskey() && !added(),
          children: () => [
            h("div", { class: "rule" }),
            h("div", h("h2", { class: "sub" }, () => COPY.extraProtectTitle), h("p", { class: "hintline" }, () => COPY.extraProtectHint)),
            Show({ when: () => passkeyError(), children: (err) => Notice({ tone: "bad", children: h("b", () => authErrorText(err)) }) }),
            h(
              "div",
              { class: "actions" },
              h(
                "button",
                { type: "button", class: "btn ghost sm", disabled: () => busy(), onClick: () => void addPasskey() },
                Icon({ name: "key", size: 16 }),
                () => COPY.addPasskeyBtn,
              ),
              h("button", { type: "button", class: "link small", onClick: () => offerPasskey.set(false) }, () => COPY.laterInSettingsBtn),
            ),
          ],
        }),
      ),
    ];
  };
}
