import { effect, For, h, Show, signal } from "signal-dom";
import type { CreateRegistrationCodeResponse, Position, RegistrationCodeStatus, Role } from "@shared/contract";
import { useLocale } from "../../locale";
import { positionLabel, type RegistrationCodeItemV21, type UserSummaryWithPosition } from "../positions";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { stampLabel } from "../time";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag, type Tone } from "../ui";
import { manageHref, RoleTag } from "./Members";
import {
  codeExpiredAt,
  codeExpiredUnused,
  codeRevokedAt,
  codeUsedAt,
  codeUsedDisabled,
  confirmDeleteCodeBody,
  hoursOption,
  M3_COPY,
  regeneratedResetLede,
  regeneratedSignupLede,
  resetActiveDisabled,
  resetRowTitle,
  ROLE_LABEL,
  signupKindLine,
  validUntil,
} from "./m3copy";
import { Chips, CopyButton, OnceCode, PanelSheet, Seg } from "./m3ui";
import type { LiveText } from "../errors";

type Kind = RegistrationCodeItemV21["kind"];
export const codesHref = (kind: Kind) => "#/codes?kind=" + kind;
export function codesKind(hash: string): Kind {
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  return q.get("kind") === "password_reset" ? "password_reset" : "signup";
}

/** The invite link carries the code in the fragment; /redeem reads it and clears it with replaceState (B10). */
export const inviteLink = (origin: string, code: string) => origin + "/redeem#code=" + encodeURIComponent(code);

type StatusFilter = "all" | RegistrationCodeStatus;
const statusOptions = (): readonly (readonly [StatusFilter, string])[] => [
  ["all", M3_COPY.statusAll],
  ["active", M3_COPY.statusActive],
  ["used", M3_COPY.statusUsed],
  ["expired", M3_COPY.statusExpired],
  ["revoked", M3_COPY.statusRevoked],
];
const statusTag = (): Record<RegistrationCodeStatus, { text: string; tone: Tone }> => ({
  active: { text: M3_COPY.statusActive, tone: "ok" },
  used: { text: M3_COPY.statusUsed, tone: "mute" },
  expired: { text: M3_COPY.statusExpired, tone: "mute" },
  revoked: { text: M3_COPY.statusRevoked, tone: "mute" },
});

type RegeneratedResult =
  | { kind: "signup"; code: string; expiresAt: string; role: Role; name: string | null }
  | { kind: "password_reset"; code: string; expiresAt: string; name: string };

/** 22a / 22b / v1.15 45a / 45b: registration codes and reset codes, two tabs (?kind=signup|password_reset). */
export function CodesPage(props: { kind: Kind }): Node {
  const env = useEnv();
  const status = signal<StatusFilter>("all");
  const items = signal<RegistrationCodeItemV21[] | null>(null);
  const users = signal<Map<string, UserSummaryWithPosition>>(new Map());
  const error = signal<LiveText | null>(null);
  const rowNotice = signal<{ id: string; text: LiveText } | null>(null);
  const confirmDeleteId = signal<string | null>(null);
  const busyId = signal<string | null>(null);
  const creating = signal(false);
  const regenerated = signal<RegeneratedResult | null>(null);

  let loadSeq = 0;
  const load = async (st: StatusFilter = status()) => {
    const seq = ++loadSeq;
    error.set(null);
    try {
      const [codes, us] = await Promise.all([
        env.admin.codes(props.kind, st === "all" ? undefined : st),
        env.admin.users("all"),
      ]);
      if (seq !== loadSeq) return;
      items.set(codes.items);
      users.set(new Map(us.items.map((u) => [u.id, u])));
    } catch (e) {
      if (seq !== loadSeq) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    const st = status();
    items.set(null);
    rowNotice.set(null);
    confirmDeleteId.set(null);
    void load(st);
  });

  const revoke = async (c: RegistrationCodeItemV21) => {
    rowNotice.set(null);
    busyId.set(c.id);
    try {
      await env.admin.revokeCode(c.id);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "code_not_active") rowNotice.set({ id: c.id, text: () => M3_COPY.codeNotActive });
      else {
        const t = pageErrorText(e);
        if (t) rowNotice.set({ id: c.id, text: () => pageErrorText(e) ?? "" });
      }
    } finally {
      busyId.set(null);
    }
  };

  const confirmDelete = async (c: RegistrationCodeItemV21) => {
    rowNotice.set(null);
    busyId.set(c.id);
    try {
      await env.admin.deleteCode(c.id);
      confirmDeleteId.set(null);
      await load();
    } catch (e) {
      confirmDeleteId.set(null);
      if (e instanceof ApiError && e.code === "code_not_deletable") {
        rowNotice.set({ id: c.id, text: () => M3_COPY.codeNotDeletableNotice });
        await load();
      } else if (e instanceof ApiError && e.code === "not_found") {
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) rowNotice.set({ id: c.id, text: () => pageErrorText(e) ?? "" });
      }
    } finally {
      busyId.set(null);
    }
  };

  const regenerate = async (c: RegistrationCodeItemV21, linkedName: string | null) => {
    rowNotice.set(null);
    busyId.set(c.id);
    try {
      if (c.kind === "signup") {
        const role: Role = c.presetRole ?? "employee";
        const res = await env.admin.createCode({
          presetRole: role,
          presetDisplayName: c.presetDisplayName ?? undefined,
          ...(c.presetPositionId ? { presetPositionId: c.presetPositionId } : {}),
          expiresInHours: 72,
          note: c.note ?? undefined,
        });
        regenerated.set({ kind: "signup", code: res.code, expiresAt: res.expiresAt, role, name: c.presetDisplayName ?? linkedName });
      } else if (c.targetUserId) {
        const res = await env.admin.passwordResetCode(c.targetUserId, { expiresInHours: 24 });
        regenerated.set({ kind: "password_reset", code: res.code, expiresAt: res.expiresAt, name: linkedName ?? M3_COPY.tabReset });
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        rowNotice.set({ id: c.id, text: () => M3_COPY.userDeletedNotice });
        await load();
      } else if (e instanceof ApiError && e.code === "display_name_taken") {
        rowNotice.set({ id: c.id, text: () => M3_COPY.nameTaken });
      } else if (failedField(e) === "status") {
        rowNotice.set({ id: c.id, text: () => M3_COPY.resetDisabledNotice });
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) rowNotice.set({ id: c.id, text: () => pageErrorText(e) ?? "" });
      }
    } finally {
      busyId.set(null);
    }
  };

  const enableAccount = async (codeId: string, userId: string) => {
    rowNotice.set(null);
    busyId.set(codeId);
    try {
      await env.admin.patchUser(userId, { status: "active" });
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        rowNotice.set({ id: codeId, text: () => M3_COPY.userDeletedNotice });
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) rowNotice.set({ id: codeId, text: () => pageErrorText(e) ?? "" });
      }
    } finally {
      busyId.set(null);
    }
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => M3_COPY.membersTitle }),
    h(
      "div",
      { class: "head row" },
      h(
        "div",
        { class: "head" },
        h("h1", null, () => M3_COPY.codesTitle),
        h("p", { class: "lede" }, () => M3_COPY.codesLede),
      ),
      h("button", { type: "button", class: "btn sm", onClick: () => creating.set(true) }, () => M3_COPY.createCode),
    ),
    h(
      "div",
      { class: "seg", role: "tablist" },
      (["signup", "password_reset"] as const).map((k) =>
        h(
          "a",
          {
            role: "tab",
            "aria-selected": props.kind === k ? "true" : "false",
            class: props.kind === k ? "on" : undefined,
            href: codesHref(k),
          },
          () => (k === "signup" ? M3_COPY.tabSignup : M3_COPY.tabReset),
        ),
      ),
    ),
    props.kind === "password_reset" ? h("p", { class: "lede" }, () => M3_COPY.resetTabLede) : null,
    Chips<StatusFilter>({
      label: () => M3_COPY.codesTitle,
      value: status,
      options: statusOptions,
      onChange: (v) => status.set(v),
    }),
    Show({
      when: error,
      children: (err) => LoadError({ text: err, onRetry: () => void load() }),
      fallback: () =>
        Show({
          when: () => items() !== null,
          fallback: () => Loading(),
          children: () =>
            Show({
              when: () => (items()?.length ?? 0) > 0,
              fallback: () => h("section", { class: "card" }, h("p", { class: "muted" }, () => M3_COPY.emptyCodes)),
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "ul",
                    { class: "list" },
                    For({
                      each: () => items() ?? [],
                      key: (c) => `${c.id}:${c.status}:${c.usedByStatus ?? ""}:${c.targetUserStatus ?? ""}`,
                      children: (cSig) => {
                        const c = cSig();
                        const linkedUserId = c.kind === "password_reset" ? c.targetUserId : c.usedBy;
                        const linkedUser = () => (linkedUserId ? users().get(linkedUserId) : undefined);
                        const linkedStatus = () =>
                          c.kind === "password_reset"
                            ? (c.targetUserStatus ?? linkedUser()?.status ?? null)
                            : (c.usedByStatus ?? linkedUser()?.status ?? null);
                        const linkedName = () =>
                          c.kind === "password_reset"
                            ? (c.targetUserDisplayName ?? linkedUser()?.displayName ?? null)
                            : (c.usedByDisplayName ?? linkedUser()?.displayName ?? null);
                        const isDisabled = () => linkedStatus() === "disabled";
                        const isDeleted = () => linkedStatus() === "deleted";
                        const title = () =>
                          c.kind === "password_reset"
                            ? resetRowTitle(linkedName() ?? undefined)
                            : (c.presetDisplayName ?? linkedName() ?? M3_COPY.tabSignup);

                        const metaLine = (): string | null => {
                          if (c.kind === "signup") {
                            if (c.status === "active") return validUntil(stampLabel(c.expiresAt, env.tz), env.tz);
                            if (c.status === "expired") return codeExpiredUnused(stampLabel(c.expiresAt, env.tz));
                            if (c.status === "revoked") return codeRevokedAt(stampLabel(c.revokedAt ?? c.expiresAt, env.tz));
                            if (c.status === "used") {
                              if (isDeleted()) return M3_COPY.codeUsedDeletedLine;
                              if (isDisabled()) return codeUsedDisabled(stampLabel(c.usedAt ?? c.createdAt, env.tz));
                              if (c.usedAt) return codeUsedAt(stampLabel(c.usedAt, env.tz));
                            }
                            return null;
                          }
                          if (c.status === "active" && isDisabled()) return resetActiveDisabled(stampLabel(c.expiresAt, env.tz));
                          if (c.status === "active") return validUntil(stampLabel(c.expiresAt, env.tz), env.tz);
                          if (isDeleted()) return M3_COPY.resetDeletedLine;
                          if (c.status === "expired") return codeExpiredAt(stampLabel(c.expiresAt, env.tz));
                          if (c.status === "revoked") return codeRevokedAt(stampLabel(c.revokedAt ?? c.expiresAt, env.tz));
                          if (c.status === "used" && c.usedAt) return codeUsedAt(stampLabel(c.usedAt, env.tz));
                          return null;
                        };

                        // PM ruling (SPEC §12.9): DELETE is only for expired/revoked codes, NEVER active or used (even used+deleted).
                        const canDelete = c.status === "expired" || c.status === "revoked";
                        const canRegenerate = () =>
                          c.kind === "signup"
                            ? c.status === "expired" || c.status === "revoked" || (c.status === "used" && isDeleted())
                            : (c.status === "expired" || c.status === "revoked") && linkedStatus() === "active" && Boolean(linkedUserId);
                        const canEnable = () =>
                          isDisabled() &&
                          Boolean(linkedUserId) &&
                          ((c.kind === "signup" && c.status === "used") || (c.kind === "password_reset" && c.status !== "used"));
                        const canGoMembers = () => c.kind === "signup" && c.status === "used" && isDisabled() && Boolean(linkedUserId);
                        const canRevoke = c.status === "active";
                        const confirmingDelete = () => confirmDeleteId() === c.id && canDelete;
                        const rowBusy = () => busyId() === c.id;
                        const hasActions = () =>
                          canRevoke || canRegenerate() || canEnable() || canGoMembers() || (canDelete && !confirmingDelete());

                        return h(
                          "li",
                          { class: "stack-m" },
                          h(
                            "div",
                            { class: "main" },
                            h(
                              "span",
                              { class: "t" },
                              h("span", { class: () => (isDeleted() ? "code-name deleted" : "code-name") }, title),
                              c.kind === "signup" ? RoleTag({ role: c.presetRole ?? "employee" }) : null,
                              c.kind === "signup" && c.presetPosition ? Tag({ tone: "mute", children: () => positionLabel(c.presetPosition, useLocale()) }) : null,
                              Tag({ tone: statusTag()[c.status].tone, children: () => statusTag()[c.status].text }),
                              Show({ when: isDisabled, children: () => Tag({ tone: "warn", children: () => M3_COPY.accountDisabledTag }) }),
                              Show({ when: isDeleted, children: () => Tag({ tone: "deleted", children: () => M3_COPY.accountDeletedTag }) }),
                            ),
                            Show({
                              when: () => metaLine() !== null,
                              children: () => h("span", { class: "s" }, () => metaLine() ?? ""),
                            }),
                            c.note ? h("span", { class: "s" }, c.note) : null,
                          ),
                          Show({
                            when: hasActions,
                            children: () =>
                              h(
                                "div",
                                { class: "row-act" },
                                Show({
                                  when: () => canGoMembers() && Boolean(linkedUserId),
                                  children: () =>
                                    h("a", { class: "btn ghost sm", href: manageHref(linkedUserId!) }, () => M3_COPY.goMembers),
                                }),
                                Show({
                                  when: () => canEnable() && Boolean(linkedUserId),
                                  children: () =>
                                    h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn ghost sm",
                                        disabled: rowBusy,
                                        onClick: () => void enableAccount(c.id, linkedUserId!),
                                      },
                                      () => M3_COPY.enableAccount,
                                    ),
                                }),
                                Show({
                                  when: canRegenerate,
                                  children: () =>
                                    h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn ghost sm",
                                        disabled: rowBusy,
                                        onClick: () => void regenerate(c, linkedName()),
                                      },
                                      () => M3_COPY.regenerate,
                                    ),
                                }),
                                canRevoke
                                  ? h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn ghost sm",
                                        disabled: rowBusy,
                                        onClick: () => void revoke(c),
                                      },
                                      () => M3_COPY.revoke,
                                    )
                                  : null,
                                Show({
                                  when: () => canDelete && !confirmingDelete(),
                                  children: () =>
                                    h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn ghost danger sm",
                                        disabled: rowBusy,
                                        onClick: () => {
                                          rowNotice.set(null);
                                          confirmDeleteId.set(c.id);
                                        },
                                      },
                                      () => M3_COPY.deleteCode,
                                    ),
                                }),
                              ),
                          }),
                          Show({
                            when: confirmingDelete,
                            children: () =>
                              h(
                                "div",
                                { class: "inline-confirm", role: "region", "aria-label": () => M3_COPY.confirmDeleteRegion },
                                h("p", null, () => confirmDeleteCodeBody(c.kind, c.status as "expired" | "revoked")),
                                h(
                                  "div",
                                  { class: "confirm-btns" },
                                  h(
                                    "button",
                                    { type: "button", class: "btn ghost sm", disabled: rowBusy, onClick: () => confirmDeleteId.set(null) },
                                    () => M3_COPY.cancel,
                                  ),
                                  h(
                                    "button",
                                    { type: "button", class: "btn danger sm", disabled: rowBusy, onClick: () => void confirmDelete(c) },
                                    () => M3_COPY.confirmDeleteBtn,
                                  ),
                                ),
                              ),
                          }),
                          Show({
                            when: () => {
                              const rn = rowNotice();
                              return rn && rn.id === c.id ? rn.text : null;
                            },
                            children: (text) => h("div", { class: "full" }, Notice({ children: h("span", null, text) })),
                          }),
                        );
                      },
                    }),
                  ),
                ),
            }),
        }),
    }),
    Show({
      when: creating,
      children: () =>
        CreateCodeSheet({
          onClose: () => {
            creating.set(false);
            void load();
          },
        }),
    }),
    Show({
      when: regenerated,
      children: (res) =>
        RegeneratedCodeSheet({
          result: res,
          onClose: () => {
            regenerated.set(null);
            void load();
          },
        }),
    }),
  );
}

/** v1.15 46b: one-time sheet after regenerating a signup or reset code. */
function RegeneratedCodeSheet(props: { result: RegeneratedResult; onClose(): void }): Node {
  const env = useEnv();
  const r = props.result;
  const title = () => (r.kind === "signup" ? M3_COPY.regeneratedSignupTitle : M3_COPY.regeneratedResetTitle);
  const lede = () =>
    r.kind === "signup" ? regeneratedSignupLede(r.name, r.role) : regeneratedResetLede(r.name);
  const boxK = () => (r.kind === "signup" ? M3_COPY.regeneratedSignupBoxK : M3_COPY.regeneratedResetBoxK);

  return PanelSheet({
    title,
    onClose: props.onClose,
    children: h(
      "div",
      { class: "sheet-form" },
      h("p", { class: "sheet-lede" }, lede),
      h(
        "div",
        { class: "once-box" },
        h("span", { class: "once-k" }, boxK),
        h("code", { class: "once-val" }, r.code),
        h("span", { class: "once-k" }, () => validUntil(stampLabel(r.expiresAt, env.tz), env.tz)),
        h(
          "div",
          { class: "once-btns" },
          r.kind === "signup"
            ? [
                CopyButton({ label: () => M3_COPY.copyInvite, text: inviteLink(env.origin, r.code), copy: env.copyText, primary: true }),
                CopyButton({ label: () => M3_COPY.copyCode, text: r.code, copy: env.copyText }),
              ]
            : CopyButton({ label: () => M3_COPY.copyResetCode, text: r.code, copy: env.copyText, primary: true }),
        ),
      ),
      h("p", { class: "sheet-note" }, () => M3_COPY.regeneratedOnceNote),
      h(
        "div",
        { class: "sheet-foot" },
        h("button", { type: "button", class: "btn", onClick: props.onClose }, () => M3_COPY.savedClose),
      ),
    ),
  });
}

const expiryOptions = (): readonly (readonly [number, string])[] => [
  [24, hoursOption(24)],
  [48, hoursOption(48)],
  [72, hoursOption(72)],
  [720, M3_COPY.days30],
];

/** 21a (form), 21c (name taken) and 21b (shown once). Opened from 20a 「添加成员」 and 22a 「生成注册码」. */
export function CreateCodeSheet(props: { onClose(): void }): Node {
  const env = useEnv();
  const role = signal<Role>("employee");
  const name = signal("");
  const presetPositionId = signal<string>("");
  const positions = signal<Position[]>([]);
  const hours = signal<number>(72);
  const note = signal("");
  const busy = signal(false);
  const nameError = signal<LiveText | null>(null);
  const error = signal<LiveText | null>(null);
  const made = signal<(CreateRegistrationCodeResponse & { role: Role }) | null>(null);

  effect(() => {
    void env.admin
      .positions({ includeArchived: false })
      .then((res) => positions.set(res.positions.filter((p) => p.archivedAt === null)))
      .catch(() => positions.set([]));
  });

  const submit = async () => {
    busy.set(true);
    nameError.set(null);
    error.set(null);
    try {
      const res = await env.admin.createCode({
        presetRole: role(),
        presetDisplayName: name().trim() || undefined,
        ...(presetPositionId() ? { presetPositionId: presetPositionId() } : {}),
        expiresInHours: hours(),
        note: note().trim() || undefined,
      });
      made.set({ ...res, role: role() });
    } catch (e) {
      if (e instanceof ApiError && e.code === "display_name_taken") nameError.set(() => M3_COPY.nameTaken);
      else if (e instanceof ApiError && e.code === "position_archived") error.set(() => M3_COPY.positionArchivedAssignError);
      else if (failedField(e) === "presetDisplayName") nameError.set(() => M3_COPY.nameInvalid);
      else error.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const onNameInput = (e: Event) => name.set((e.target as HTMLInputElement).value);
  const onNoteInput = (e: Event) => note.set((e.target as HTMLTextAreaElement).value);

  return Show({
    when: made,
    children: (m) =>
      PanelSheet({
        title: () => M3_COPY.createTitle,
        onClose: props.onClose,
        children: [
          OnceCode({
            body: () => M3_COPY.codeShownBody,
            kind: () => signupKindLine(m.role),
            code: m.code,
            until: () => validUntil(stampLabel(m.expiresAt, env.tz), env.tz),
          }),
          h(
            "div",
            { class: "actions end" },
            CopyButton({ label: () => M3_COPY.copyCode, text: m.code, copy: env.copyText, primary: true }),
            CopyButton({ label: () => M3_COPY.copyInvite, text: inviteLink(env.origin, m.code), copy: env.copyText }),
            h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => M3_COPY.done),
          ),
        ],
      }),
    fallback: () =>
      Sheet({
        label: () => M3_COPY.createTitle,
        onClose: props.onClose,
        children: h(
          "form",
          {
            class: "sheet-form",
            novalidate: true,
            onSubmit: (e: Event) => {
              e.preventDefault();
              void submit();
            },
          },
          h("div", { class: "sheet-title" }, h("h2", null, () => M3_COPY.createTitle)),
          h("p", { class: "muted" }, () => M3_COPY.createHow),
          h(
            "div",
            { class: "fld" },
            h("span", { class: "lab" }, () => M3_COPY.presetRole),
            Seg<Role>({
              label: () => M3_COPY.presetRole,
              value: role,
              options: () => [
                ["employee", ROLE_LABEL.employee],
                ["admin", ROLE_LABEL.admin],
              ],
              onChange: (v) => role.set(v),
            }),
            h("div", { class: "hint" }, () => M3_COPY.adminNeedsMfa),
          ),
          h(
            "div",
            { class: () => (nameError() ? "fld err" : "fld") },
            h("label", { for: "cc-name" }, () => M3_COPY.presetName),
            h("input", {
              id: "cc-name",
              value: name,
              maxlength: 60,
              onInput: onNameInput,
              onChange: onNameInput,
              "aria-describedby": "cc-name-note",
              "aria-invalid": () => (nameError() ? "true" : undefined),
            }),
            Show({
              when: nameError,
              children: (err) => FieldMessage({ id: "cc-name-note", children: err }),
              fallback: () => h("div", { class: "hint", id: "cc-name-note" }, () => M3_COPY.presetNameHint),
            }),
          ),
          h(
            "div",
            { class: "fld" },
            h("label", { for: "cc-pos" }, () => M3_COPY.presetPosition),
            h(
              "select",
              {
                id: "cc-pos",
                value: presetPositionId,
                onChange: (e: Event) => presetPositionId.set((e.target as HTMLSelectElement).value),
                "aria-describedby": "cc-pos-note",
              },
              () => {
                const loc = useLocale();
                return [
                  h("option", { value: "", selected: presetPositionId() === "" }, M3_COPY.positionNone),
                  ...positions().map((p) =>
                    h("option", { value: p.id, selected: presetPositionId() === p.id }, positionLabel(p, loc)),
                  ),
                ];
              },
            ),
            h("div", { class: "hint", id: "cc-pos-note" }, () => M3_COPY.presetPositionHint),
          ),
          h(
            "div",
            { class: "fld" },
            h("span", { class: "lab" }, () => M3_COPY.expiry),
            Seg<number>({
              label: () => M3_COPY.expiry,
              value: hours,
              options: expiryOptions,
              onChange: (v) => hours.set(v),
            }),
          ),
          h(
            "div",
            { class: "fld" },
            h("label", { for: "cc-note" }, () => M3_COPY.note),
            h("textarea", {
              id: "cc-note",
              rows: 2,
              value: note,
              maxlength: 200,
              onInput: onNoteInput,
              onChange: onNoteInput,
            }),
          ),
          Show({
            when: error,
            children: (err) => Notice({ tone: "bad", children: h("b", null, err) }),
          }),
          h(
            "div",
            { class: "actions end" },
            h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => M3_COPY.cancel),
            h("button", { type: "submit", class: "btn", disabled: busy }, () => M3_COPY.createCode),
          ),
        ),
      }),
  });
}
