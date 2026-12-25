import { Show, h, onCleanup, signal } from "signal-dom";
import type { MeResponse, WebauthnCredentialItem } from "@shared/contract";
import { ApiError } from "../api/errors";
import { QrCode } from "../auth/qr";
import { PasskeyCancelled, browserWebauthn } from "../auth/webauthn";
import { useLocale } from "../locale";
import { HoldButton } from "./admin/m3ui";
import { useEnv } from "./env";
import { isRedirecting, type LiveText } from "./errors";
import { MFA_COPY, formatPasskeyCount, formatRecoveryRemaining } from "./mfaCopy";
import { Notice } from "./ui";

type ActivePanel =
  | null
  | { kind: "totp-enroll"; rebind: boolean; secret: string; otpauthUri: string }
  | { kind: "totp-disable" }
  | { kind: "passkey-add" }
  | { kind: "recovery-regen" };

export function MfaManageSection({
  onNotice,
}: {
  onNotice(n: { tone: "info" | "bad"; text: LiveText }): void;
}) {
  const env = useEnv();
  const webauthn = env.webauthn ?? browserWebauthn;
  const passkeySupported = webauthn.supported();

  const mfa = signal<MeResponse["mfa"]>(env.me.mfa);
  const passkeys = signal<WebauthnCredentialItem[]>([]);
  const passkeysLoaded = signal(false);
  const expandedWhenOff = signal(false);
  const panel = signal<ActivePanel>(null);
  const busy = signal(false);
  const panelErr = signal<LiveText | null>(null);

  // TOTP enroll / disable state
  const totpCode = signal("");
  const secretCopyState = signal<"copied" | "failed" | null>(null);
  const disablePassword = signal("");

  // Passkey add state
  const passkeyName = signal("");

  // Recovery regenerate state
  const regenPassword = signal("");
  const regenMethod = signal<"totp" | "webauthn">("totp");
  const regenTotpCode = signal("");

  // One-time recovery codes display (from initial enrollment or regeneration)
  const freshCodes = signal<string[] | null>(null);
  const codesSaved = signal(false);
  const codesCopyState = signal<"copied" | "failed" | null>(null);

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const extractPasskeys = (res: unknown): WebauthnCredentialItem[] => {
    const r = res as { items?: unknown; credentials?: unknown } | null | undefined;
    if (Array.isArray(r?.items)) return r.items as WebauthnCredentialItem[];
    if (Array.isArray(r?.credentials)) return r.credentials as WebauthnCredentialItem[];
    return [];
  };

  const loadPasskeys = async () => {
    try {
      const res = await env.ts.listPasskeys();
      if (!disposed) {
        passkeys.set(extractPasskeys(res));
        passkeysLoaded.set(true);
      }
    } catch (err) {
      if (!disposed && !isRedirecting(err)) {
        passkeysLoaded.set(true);
      }
    }
  };

  const refreshMfa = async () => {
    try {
      const [meRes, pkRes] = await Promise.all([env.ts.me(), env.ts.listPasskeys()]);
      if (!disposed) {
        env.me.mfa = meRes.mfa;
        mfa.set(meRes.mfa);
        passkeys.set(extractPasskeys(pkRes));
        passkeysLoaded.set(true);
      }
    } catch (err) {
      if (!disposed && !isRedirecting(err)) {
        await loadPasskeys();
      }
    }
  };

  void loadPasskeys();

  const hasTotp = () => mfa().methods.includes("totp");
  const hasPasskey = () => passkeys().length > 0 || mfa().methods.includes("webauthn");
  const passkeyCount = () => (passkeysLoaded() ? passkeys().length : mfa().methods.includes("webauthn") ? 1 : 0);
  const recoveryRemaining = (): number | null => {
    const raw = (mfa() as MeResponse["mfa"] & { recoveryCodesRemaining?: unknown }).recoveryCodesRemaining;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  };

  const summaryText = (): string => {
    const loc = useLocale();
    const parts: string[] = [];
    if (hasTotp()) parts.push(MFA_COPY.summaryTotp);
    const pkCount = passkeyCount();
    if (pkCount > 0) parts.push(formatPasskeyCount(pkCount, loc));
    else if (!hasTotp()) parts.push(MFA_COPY.summaryPasskeyZero);
    const rem = recoveryRemaining();
    if (rem !== null) parts.push(formatRecoveryRemaining(rem, loc));
    return parts.join(MFA_COPY.summarySep);
  };

  const showFreshCodes = (codes: string[]) => {
    freshCodes.set(codes);
    codesSaved.set(false);
    codesCopyState.set(null);
  };

  const mapError = (err: unknown): LiveText => {
    if (err instanceof ApiError) {
      if (err.code === "invalid_credentials") return () => MFA_COPY.errWrongPassword;
      if (err.code === "invalid_mfa_code") return () => MFA_COPY.errInvalidCode;
      if (err.code === "mfa_last_method") return () => MFA_COPY.errLastMethod;
    }
    return () => MFA_COPY.errGeneric;
  };

  const startTotpEnroll = async (rebind: boolean) => {
    if (busy.peek()) return;
    busy.set(true);
    panelErr.set(null);
    secretCopyState.set(null);
    totpCode.set("");
    try {
      const res = await env.ts.totpEnroll();
      if (disposed) return;
      const otpauthUri = res.otpauthUri || (res as { otpauthUrl?: string }).otpauthUrl || "";
      panel.set({ kind: "totp-enroll", rebind, secret: res.secret, otpauthUri });
    } catch (err) {
      if (!isRedirecting(err)) panelErr.set(mapError(err));
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const confirmTotp = async (rebind: boolean) => {
    const code = totpCode.peek().replace(/\D/g, "");
    if (busy.peek() || code.length !== 6) return;
    busy.set(true);
    panelErr.set(null);
    try {
      const res = await env.ts.totpConfirm(code);
      if (disposed) return;
      panel.set(null);
      totpCode.set("");
      if (res.recoveryCodes && res.recoveryCodes.length > 0) {
        showFreshCodes(res.recoveryCodes);
      }
      await refreshMfa();
      onNotice({ tone: "info", text: () => (rebind ? MFA_COPY.totpReboundNotice : MFA_COPY.totpBoundNotice) });
    } catch (err) {
      if (!isRedirecting(err)) panelErr.set(mapError(err));
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const confirmDisableTotp = async () => {
    const pw = disablePassword.peek();
    if (busy.peek() || !pw) return;
    busy.set(true);
    panelErr.set(null);
    try {
      await env.ts.totpRemove(pw);
      if (disposed) return;
      panel.set(null);
      disablePassword.set("");
      await refreshMfa();
      onNotice({ tone: "info", text: () => MFA_COPY.totpDisabledNotice });
    } catch (err) {
      if (!isRedirecting(err)) panelErr.set(mapError(err));
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const submitAddPasskey = async () => {
    if (busy.peek() || !passkeySupported) return;
    busy.set(true);
    panelErr.set(null);
    try {
      const options = await env.ts.webauthnRegisterOptions();
      const credential = await webauthn.create(options);
      const trimmed = passkeyName.peek().trim();
      const res = await env.ts.webauthnRegisterVerify(credential, trimmed || null);
      if (disposed) return;
      panel.set(null);
      passkeyName.set("");
      if (res.recoveryCodes && res.recoveryCodes.length > 0) {
        showFreshCodes(res.recoveryCodes);
      }
      await refreshMfa();
      onNotice({ tone: "info", text: () => MFA_COPY.passkeyAddedNotice });
    } catch (err) {
      if (err instanceof PasskeyCancelled) return;
      if (!isRedirecting(err)) {
        const isAlreadyRegistered =
          typeof err === "object" && err !== null && (err as { name?: unknown }).name === "InvalidStateError";
        panelErr.set(
          err instanceof ApiError
            ? mapError(err)
            : isAlreadyRegistered
              ? () => MFA_COPY.passkeyAlreadyRegistered
              : () => MFA_COPY.passkeyAddFailed,
        );
      }
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const confirmDeletePasskey = async (id: string) => {
    if (busy.peek()) return;
    busy.set(true);
    panelErr.set(null);
    try {
      await env.ts.deletePasskey(id);
      if (disposed) return;
      await refreshMfa();
      onNotice({ tone: "info", text: () => MFA_COPY.passkeyDeletedNotice });
    } catch (err) {
      if (!isRedirecting(err)) panelErr.set(mapError(err));
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const openRegenPanel = () => {
    panelErr.set(null);
    regenPassword.set("");
    regenTotpCode.set("");
    if (hasTotp()) regenMethod.set("totp");
    else if (hasPasskey() && passkeySupported) regenMethod.set("webauthn");
    else regenMethod.set("totp");
    panel.set({ kind: "recovery-regen" });
  };

  const submitRegenerate = async () => {
    const pw = regenPassword.peek();
    if (busy.peek() || !pw) return;
    busy.set(true);
    panelErr.set(null);
    try {
      let res;
      if (regenMethod.peek() === "webauthn") {
        const options = await env.ts.webauthnAuthenticateOptions();
        const assertion = await webauthn.get(options);
        res = await env.ts.regenerateRecoveryCodes({ currentPassword: pw, webauthnResponse: assertion });
      } else {
        const code = regenTotpCode.peek().replace(/\D/g, "");
        if (code.length !== 6) {
          busy.set(false);
          return;
        }
        res = await env.ts.regenerateRecoveryCodes({ currentPassword: pw, totpCode: code });
      }
      if (disposed) return;
      panel.set(null);
      regenPassword.set("");
      regenTotpCode.set("");
      showFreshCodes(res.recoveryCodes);
      await refreshMfa();
      onNotice({ tone: "info", text: () => MFA_COPY.recoveryRegeneratedNotice });
    } catch (err) {
      if (err instanceof PasskeyCancelled) return;
      if (!isRedirecting(err)) panelErr.set(mapError(err));
    } finally {
      if (!disposed) busy.set(false);
    }
  };

  const showSections = () => mfa().enrolled || expandedWhenOff();

  return h(
    "div",
    { class: "setrow mfa-manage", "data-testid": "mfa-manage" },
    // 1. Status header
    h(
      "div",
      { class: "mfa-head" },
      h(
        "div",
        { class: "txt" },
        h("h3", () => MFA_COPY.title),
        h(
          "p",
          { class: "mfa-status-line" },
          Show({ when: () => mfa().enrolled, children: () => h("span", { class: "mfa-dot", "aria-hidden": "true" }) }),
          () => (mfa().enrolled ? MFA_COPY.statusOn : MFA_COPY.statusOff),
        ),
        Show({
          when: () => mfa().enrolled,
          children: () => h("p", { class: "note" }, summaryText),
        }),
      ),
      Show({
        when: () => !mfa().enrolled && !expandedWhenOff(),
        children: () =>
          h(
            "div",
            { class: "act" },
            h(
              "button",
              {
                type: "button",
                class: "btn ghost sm",
                onClick: () => expandedWhenOff.set(true),
              },
              () => MFA_COPY.enableBtn,
            ),
          ),
      }),
    ),

    // Shared inline error
    Show({
      when: () => panelErr() !== null,
      children: () => Notice({ tone: "bad", children: h("b", () => panelErr()?.() ?? "") }),
    }),

    // One-time recovery codes display
    Show({
      when: () => freshCodes() !== null,
      children: () =>
        h(
          "div",
          { class: "mfa-panel mfa-codes-box", "data-testid": "mfa-fresh-codes" },
          Notice({ tone: "info", children: h("b", () => MFA_COPY.recoveryBanner) }),
          h("ul", { class: "mfa-rcodes" }, () => (freshCodes() ?? []).map((c) => h("li", c))),
          h(
            "div",
            { class: "mfa-btn-row" },
            h(
              "button",
              {
                type: "button",
                class: "btn ghost sm",
                onClick: () => {
                  const list = freshCodes.peek() ?? [];
                  env.copyText(list.join("\n")).then(
                    () => codesCopyState.set("copied"),
                    () => codesCopyState.set("failed"),
                  );
                },
              },
              () => (codesCopyState() === "copied" ? MFA_COPY.copied : MFA_COPY.copyAllCodes),
            ),
          ),
          Show({
            when: () => codesCopyState() === "failed",
            children: () => h("p", { class: "note bad" }, () => MFA_COPY.copyFailed),
          }),
          h(
            "label",
            { class: "mfa-check" },
            h("input", {
              type: "checkbox",
              checked: codesSaved,
              onChange: (e: Event) => codesSaved.set((e.target as HTMLInputElement).checked),
            }),
            h("span", () => MFA_COPY.savedConfirmCheck),
          ),
          h(
            "div",
            { class: "mfa-btn-row" },
            h(
              "button",
              {
                type: "button",
                class: "btn sm",
                disabled: () => !codesSaved(),
                onClick: () => {
                  freshCodes.set(null);
                  codesSaved.set(false);
                },
              },
              () => MFA_COPY.closeCodes,
            ),
          ),
        ),
    }),

    // Detailed sections (Authenticator, Passkeys, Recovery codes)
    Show({
      when: showSections,
      children: () =>
        h(
          "div",
          { class: "mfa-sections" },

          // 2. Authenticator (TOTP) sub-row
          h(
            "div",
            { class: "mfa-sub" },
            h(
              "div",
              { class: "mfa-sub-head" },
              h(
                "div",
                { class: "txt" },
                h("strong", () => MFA_COPY.totpTitle),
                h("span", { class: "note" }, () => (hasTotp() ? MFA_COPY.totpBound : MFA_COPY.totpUnbound)),
              ),
              h(
                "div",
                { class: "mfa-btn-row" },
                () =>
                  hasTotp()
                    ? [
                        h(
                          "button",
                          {
                            type: "button",
                            class: "btn ghost sm",
                            disabled: busy,
                            onClick: () => void startTotpEnroll(true),
                          },
                          () => MFA_COPY.rebindTotp,
                        ),
                        h(
                          "button",
                          {
                            type: "button",
                            class: "btn ghost sm",
                            disabled: busy,
                            onClick: () => {
                              panelErr.set(null);
                              disablePassword.set("");
                              panel.set({ kind: "totp-disable" });
                            },
                          },
                          () => MFA_COPY.disableTotp,
                        ),
                      ]
                    : h(
                        "button",
                        {
                          type: "button",
                          class: "btn ghost sm",
                          disabled: busy,
                          onClick: () => void startTotpEnroll(false),
                        },
                        () => MFA_COPY.setupTotp,
                      ),
              ),
            ),

            // Inline TOTP enroll/rebind panel
            Show({
              when: () => panel()?.kind === "totp-enroll",
              children: () => {
                const p = panel() as Extract<ActivePanel, { kind: "totp-enroll" }>;
                return h(
                  "form",
                  {
                    class: "mfa-panel",
                    novalidate: true,
                    onSubmit: (e: Event) => {
                      e.preventDefault();
                      void confirmTotp(p.rebind);
                    },
                  },
                  h("p", { class: "note" }, () => MFA_COPY.totpScanHint),
                  h("div", { class: "mfa-qr" }, QrCode({ value: p.otpauthUri, label: () => MFA_COPY.totpQrLabel })),
                  h(
                    "div",
                    { class: "mfa-secret-row" },
                    h("span", { class: "note" }, () => MFA_COPY.totpSecretLabel),
                    h("code", { class: "mfa-secret" }, p.secret),
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn ghost sm",
                        onClick: () => {
                          env.copyText(p.secret).then(
                            () => secretCopyState.set("copied"),
                            () => secretCopyState.set("failed"),
                          );
                        },
                      },
                      () => (secretCopyState() === "copied" ? MFA_COPY.copied : MFA_COPY.copySecret),
                    ),
                  ),
                  h(
                    "label",
                    { class: "mfa-field" },
                    h("span", () => MFA_COPY.totpCodeLabel),
                    h("input", {
                      type: "text",
                      inputmode: "numeric",
                      autocomplete: "one-time-code",
                      maxlength: 6,
                      placeholder: () => MFA_COPY.totpCodePlaceholder,
                      value: totpCode,
                      onInput: (e: Event) => totpCode.set((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 6)),
                    }),
                  ),
                  h(
                    "div",
                    { class: "mfa-btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn ghost sm",
                        onClick: () => {
                          panel.set(null);
                          panelErr.set(null);
                        },
                      },
                      () => MFA_COPY.cancel,
                    ),
                    h(
                      "button",
                      {
                        type: "submit",
                        class: "btn sm",
                        disabled: () => busy() || totpCode().length !== 6,
                      },
                      () => MFA_COPY.confirmBind,
                    ),
                  ),
                );
              },
            }),

            // Inline TOTP disable panel (password + HoldButton)
            Show({
              when: () => panel()?.kind === "totp-disable",
              children: () => {
                const blockedLast = () => mfa().required && passkeyCount() === 0;
                return h(
                  "div",
                  { class: "mfa-panel" },
                  Show({
                    when: blockedLast,
                    children: () => Notice({ tone: "bad", children: h("b", () => MFA_COPY.errLastMethod) }),
                    fallback: () => h("p", { class: "note" }, () => MFA_COPY.disableTotpHint),
                  }),
                  h(
                    "label",
                    { class: "mfa-field" },
                    h("span", () => MFA_COPY.currentPassword),
                    h("input", {
                      type: "password",
                      autocomplete: "current-password",
                      value: disablePassword,
                      onInput: (e: Event) => disablePassword.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "mfa-btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn ghost sm",
                        onClick: () => {
                          panel.set(null);
                          panelErr.set(null);
                        },
                      },
                      () => MFA_COPY.cancel,
                    ),
                    HoldButton({
                      label: () => MFA_COPY.holdToDisableTotp,
                      danger: true,
                      disabled: () => busy() || blockedLast() || disablePassword().length === 0,
                      onConfirm: () => void confirmDisableTotp(),
                    }),
                  ),
                );
              },
            }),
          ),

          // 3. Passkey list sub-row
          h(
            "div",
            { class: "mfa-sub" },
            h(
              "div",
              { class: "mfa-sub-head" },
              h(
                "div",
                { class: "txt" },
                h("strong", () => MFA_COPY.passkeyTitle),
                Show({
                  when: () => !passkeySupported,
                  children: () => h("span", { class: "note" }, () => MFA_COPY.passkeyUnsupported),
                }),
              ),
              h(
                "div",
                { class: "mfa-btn-row" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn ghost sm",
                    disabled: () => busy() || !passkeySupported,
                    onClick: () => {
                      panelErr.set(null);
                      passkeyName.set("");
                      panel.set({ kind: "passkey-add" });
                    },
                  },
                  () => MFA_COPY.addPasskey,
                ),
              ),
            ),

            Show({
              when: () => panel()?.kind === "passkey-add",
              children: () =>
                h(
                  "form",
                  {
                    class: "mfa-panel",
                    novalidate: true,
                    onSubmit: (e: Event) => {
                      e.preventDefault();
                      void submitAddPasskey();
                    },
                  },
                  h(
                    "label",
                    { class: "mfa-field" },
                    h("input", {
                      type: "text",
                      maxlength: 60,
                      placeholder: () => MFA_COPY.passkeyNamePlaceholder,
                      value: passkeyName,
                      onInput: (e: Event) => passkeyName.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "mfa-btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn ghost sm",
                        onClick: () => {
                          panel.set(null);
                          panelErr.set(null);
                        },
                      },
                      () => MFA_COPY.cancel,
                    ),
                    h(
                      "button",
                      {
                        type: "submit",
                        class: "btn sm",
                        disabled: busy,
                      },
                      () => MFA_COPY.addPasskey,
                    ),
                  ),
                ),
            }),

            () => {
              const items = passkeys();
              if (items.length === 0) {
                return h("p", { class: "note" }, () => MFA_COPY.passkeyEmpty);
              }
              const onlyKeyAndRequired = mfa().required && !hasTotp() && items.length <= 1;
              return h(
                "ul",
                { class: "mfa-passkeys" },
                items.map((item) =>
                  h(
                    "li",
                    { class: "mfa-pk-row" },
                    h(
                      "div",
                      { class: "txt" },
                      h("span", { class: "mfa-pk-name" }, item.name || MFA_COPY.passkeyDefaultName),
                      h("span", { class: "note mfa-pk-date" }, item.createdAt.slice(0, 10)),
                    ),
                    HoldButton({
                      label: () => MFA_COPY.holdToDeletePasskey,
                      danger: true,
                      disabled: () => busy() || onlyKeyAndRequired,
                      onConfirm: () => void confirmDeletePasskey(item.id),
                    }),
                  ),
                ),
              );
            },
          ),

          // 4. Recovery codes sub-row (only when enrolled)
          Show({
            when: () => mfa().enrolled,
            children: () =>
              h(
                "div",
                { class: "mfa-sub" },
                h(
                  "div",
                  { class: "mfa-sub-head" },
                  h(
                    "div",
                    { class: "txt" },
                    h("strong", () => MFA_COPY.recoveryTitle),
                    Show({
                      when: () => recoveryRemaining() !== null,
                      children: () =>
                        h(
                          "span",
                          { class: () => ((recoveryRemaining() ?? 0) <= 2 ? "note mfa-warn-text" : "note") },
                          () => formatRecoveryRemaining(recoveryRemaining() ?? 0, useLocale()),
                        ),
                    }),
                    h("span", { class: "note" }, () => MFA_COPY.recoveryDesc),
                  ),
                  h(
                    "div",
                    { class: "mfa-btn-row" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn ghost sm",
                        disabled: () => busy() || (!hasTotp() && !(hasPasskey() && passkeySupported)),
                        onClick: openRegenPanel,
                      },
                      () => MFA_COPY.regenerateRecovery,
                    ),
                  ),
                ),

                Show({
                  when: () => panel()?.kind === "recovery-regen",
                  children: () => {
                    const canTotp = hasTotp();
                    const canPk = hasPasskey() && passkeySupported;
                    return h(
                      "form",
                      {
                        class: "mfa-panel",
                        novalidate: true,
                        onSubmit: (e: Event) => {
                          e.preventDefault();
                          void submitRegenerate();
                        },
                      },
                      h("p", { class: "note" }, () => MFA_COPY.recoveryVerifyHint),
                      h(
                        "label",
                        { class: "mfa-field" },
                        h("span", () => MFA_COPY.currentPassword),
                        h("input", {
                          type: "password",
                          autocomplete: "current-password",
                          value: regenPassword,
                          onInput: (e: Event) => regenPassword.set((e.target as HTMLInputElement).value),
                        }),
                      ),
                      Show({
                        when: () => canTotp && canPk,
                        children: () =>
                          h(
                            "div",
                            { class: "seg", role: "radiogroup" },
                            h(
                              "button",
                              {
                                type: "button",
                                role: "radio",
                                "aria-checked": () => String(regenMethod() === "totp"),
                                class: () => (regenMethod() === "totp" ? "on" : ""),
                                onClick: () => regenMethod.set("totp"),
                              },
                              () => MFA_COPY.verifyWithTotp,
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                role: "radio",
                                "aria-checked": () => String(regenMethod() === "webauthn"),
                                class: () => (regenMethod() === "webauthn" ? "on" : ""),
                                onClick: () => regenMethod.set("webauthn"),
                              },
                              () => MFA_COPY.verifyWithPasskey,
                            ),
                          ),
                      }),
                      Show({
                        when: () => regenMethod() === "totp",
                        children: () =>
                          h(
                            "label",
                            { class: "mfa-field" },
                            h("span", () => MFA_COPY.totpCodeLabel),
                            h("input", {
                              type: "text",
                              inputmode: "numeric",
                              autocomplete: "one-time-code",
                              maxlength: 6,
                              placeholder: () => MFA_COPY.totpCodePlaceholder,
                              value: regenTotpCode,
                              onInput: (e: Event) =>
                                regenTotpCode.set((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 6)),
                            }),
                          ),
                      }),
                      h(
                        "div",
                        { class: "mfa-btn-row" },
                        h(
                          "button",
                          {
                            type: "button",
                            class: "btn ghost sm",
                            onClick: () => {
                              panel.set(null);
                              panelErr.set(null);
                            },
                          },
                          () => MFA_COPY.cancel,
                        ),
                        h(
                          "button",
                          {
                            type: "submit",
                            class: "btn sm",
                            disabled: () =>
                              busy() ||
                              regenPassword().length === 0 ||
                              (regenMethod() === "totp" && regenTotpCode().length !== 6),
                          },
                          () => MFA_COPY.confirmRegenerate,
                        ),
                      ),
                    );
                  },
                }),
              ),
          }),
        ),
    }),
  );
}
