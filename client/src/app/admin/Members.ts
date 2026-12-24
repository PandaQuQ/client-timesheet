import { computed, effect, For, h, Show, signal, type Child } from "signal-dom";
import type { PasswordResetCodeResponse, Position } from "@shared/contract";
import { positionLabel, type UserSummaryWithPosition } from "../positions";
import { ApiError } from "../../api/errors";
import { useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { localDate, stampLabel } from "../time";
import { tzDisplayName } from "../tz";
import { Back, FieldMessage, LoadError, Loading, Notice, Tag } from "../ui";
import { CreateCodeSheet, codesHref } from "./Codes";
import { positionsHref } from "./Positions";
import { projectsHref } from "./Projects";
import { sharePagesHref } from "./SharePages";
import { SHARE_COPY } from "../../share/copy";
import { memberHref } from "./MemberHours";
import { settlementsHref } from "../SettlementsPage";
import { APP_COPY } from "../copy";
import {
  deletedOnLine,
  deleteUserTitle,
  demoteTitle,
  disableTitle,
  emailLabel,
  hoursOption,
  joinedLabel,
  ledgerTzEntryLine,
  M3_COPY,
  mfaResetTitle,
  promoteTitle,
  resetCodeShownTitle,
  resetCodeTitle,
  ROLE_LABEL,
  signoutTitle,
  validUntil,
} from "./m3copy";
import { POSITIONS_ENTRY_SUB, PROJECTS_ENTRY_SUB } from "./copy";
import { useLocale } from "../../locale";
import { ChevR, Chips, ConfirmSheet, CopyButton, Lines, OnceCode, PanelSheet, Seg } from "./m3ui";
import type { LiveText } from "../errors";

/** Stable thunk so the notice can be recognised (and translated) later. */
const lastAdminNotice: LiveText = () => M3_COPY.lastAdminNotice;

export const manageHref = (userId: string) => "#/members/" + encodeURIComponent(userId) + "/manage";
export const settingsHref = "#/settings";

/** 20a: 「两步验证已开启」「没开两步验证」「两步验证待设置」 (an admin who has not enrolled yet). */
function mfaState(u: UserSummaryWithPosition): string {
  if (u.mfaEnrolled) return M3_COPY.mfaOn;
  return u.role === "admin" ? M3_COPY.mfaPending : M3_COPY.mfaOff;
}

export function RoleTag(props: { role: UserSummaryWithPosition["role"] }): Node {
  return Tag({ tone: props.role === "admin" ? "" : "mute", children: () => ROLE_LABEL[props.role] });
}

type Filter = "all" | "employee" | "admin" | "disabled" | "deleted";
const filterOptions = (): readonly (readonly [Filter, string])[] => [
  ["all", M3_COPY.filterAll],
  ["employee", M3_COPY.filterEmployee],
  ["admin", M3_COPY.filterAdmin],
  ["disabled", M3_COPY.filterDisabled],
  ["deleted", M3_COPY.filterDeleted],
];

function keep(u: UserSummaryWithPosition, f: Filter): boolean {
  if (f === "deleted") return u.status === "deleted";
  if (u.status === "deleted") return false;
  if (f === "all") return true;
  if (f === "disabled") return u.status === "disabled";
  return u.status === "active" && u.role === f;
}

/** 20a / v1.15 46a: member list with active, disabled, and deleted filters and linked actions. */
export function MembersPage(): Node {
  const env = useEnv();
  const users = signal<UserSummaryWithPosition[] | null>(null);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const filter = signal<Filter>("all");
  const adding = signal(false);
  const busyId = signal<string | null>(null);
  const deleteTarget = signal<UserSummaryWithPosition | null>(null);

  const wantDeleted = computed(() => filter() === "deleted");
  let loadSeq = 0;
  const load = (deleted = wantDeleted()) => {
    const seq = ++loadSeq;
    error.set(null);
    env.admin
      .users(deleted ? "deleted" : undefined)
      .then((r) => {
        if (seq === loadSeq) users.set(r.items);
      })
      .catch((e: unknown) => {
        if (seq !== loadSeq) return;
        const t = pageErrorText(e);
        if (t) error.set(() => pageErrorText(e) ?? "");
      });
  };

  effect(() => {
    const deleted = wantDeleted();
    users.set(null);
    notice.set(null);
    load(deleted);
  });

  const reEnable = async (u: UserSummaryWithPosition) => {
    busyId.set(u.id);
    notice.set(null);
    try {
      await env.admin.patchUser(u.id, { status: "active" });
      load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "user_deleted") {
        notice.set(() => M3_COPY.userDeletedNotice);
        load();
      } else {
        const t = pageErrorText(e);
        if (t) notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busyId.set(null);
    }
  };

  const confirmDelete = async (u: UserSummaryWithPosition) => {
    busyId.set(u.id);
    notice.set(null);
    try {
      await env.admin.deleteUser(u.id);
      deleteTarget.set(null);
      load();
    } catch (e) {
      deleteTarget.set(null);
      if (e instanceof ApiError && e.code === "cannot_delete_self") notice.set(() => M3_COPY.cannotDeleteSelfNotice);
      else if (e instanceof ApiError && e.code === "last_admin") notice.set(lastAdminNotice);
      else if (e instanceof ApiError && e.code === "user_deleted") {
        notice.set(() => M3_COPY.userDeletedNotice);
        load();
      } else {
        const t = pageErrorText(e);
        if (t) notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busyId.set(null);
    }
  };

  const shown = computed(() => users()?.filter((u) => keep(u, filter())) ?? []);

  return h(
    "main",
    { class: "shell mid" },
    h(
      "div",
      { class: "head row" },
      h("h1", null, () => M3_COPY.membersTitle),
      h("button", { type: "button", class: "btn sm", onClick: () => adding.set(true) }, () => M3_COPY.addMember),
    ),
    h(
      "div",
      { class: "member-filters" },
      Chips<Filter>({
        label: () => M3_COPY.membersTitle,
        value: filter,
        options: filterOptions,
        onChange: (v) => filter.set(v),
      }),
    ),
    Show({
      when: notice,
      children: (msg) => Notice({ tone: "warn", icon: "warn", children: h("b", null, msg) }),
    }),
    Show({
      when: error,
      children: (err) => LoadError({ text: err, onRetry: () => load() }),
      fallback: () =>
        Show({
          when: () => users() !== null,
          fallback: () => Loading(),
          children: () =>
            Show({
              when: () => !(shown().length === 0 && filter() === "deleted"),
              fallback: () => h("section", { class: "card" }, h("p", { class: "muted" }, () => M3_COPY.emptyDeletedMembers)),
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "ul",
                    { class: "list" },
                    For({
                      each: shown,
                      key: (u) => `${u.id}:${u.status}:${u.role}:${u.displayName}:${u.mfaEnrolled}:${u.positionId ?? ""}`,
                      children: (uSig) => {
                        const u = uSig();
                        const off = u.status === "disabled";
                        const deleted = u.status === "deleted";
                        const self = u.id === env.me.user.id;
                        const rowBusy = () => busyId() === u.id;
                        if (deleted) {
                          return h(
                            "li",
                            { class: "is-deleted stack-m" },
                            h(
                              "div",
                              { class: "main" },
                              h(
                                "span",
                                { class: "t" },
                                h("span", { class: "code-name deleted" }, u.displayName),
                                RoleTag({ role: u.role }),
                                Tag({ tone: "deleted", children: () => M3_COPY.deletedTag }),
                              ),
                              h(
                                "span",
                                { class: "s meta" },
                                h("span", null, () => M3_COPY.deletedMemberLine),
                                u.deletedAt ? h("span", null, () => deletedOnLine(localDate(u.deletedAt!, env.tz))) : null,
                              ),
                            ),
                            h(
                              "div",
                              { class: "row-act" },
                              h("a", { class: "btn ghost sm", href: memberHref(u.id) }, () => M3_COPY.viewHoursFull),
                            ),
                          );
                        }
                        return h(
                          "li",
                          {
                            class: off ? "click faded stack-m" : "click",
                            onClick: () => env.navigate(memberHref(u.id)),
                          },
                          h(
                            "div",
                            { class: "main" },
                            h(
                              "span",
                              { class: "t" },
                              h(
                                "a",
                                {
                                  class: "row-link",
                                  href: memberHref(u.id),
                                  onClick: (e: Event) => e.stopPropagation(),
                                },
                                u.displayName,
                              ),
                              self ? h("span", { class: "you" }, () => M3_COPY.you) : null,
                              RoleTag({ role: u.role }),
                              u.position ? Tag({ tone: "mute", children: () => positionLabel(u.position, useLocale()) }) : null,
                              off ? Tag({ tone: "warn", children: () => M3_COPY.disabledTag }) : null,
                            ),
                            h(
                              "span",
                              { class: "s meta" },
                              h("span", null, () => mfaState(u)),
                              h("span", null, () => joinedLabel(localDate(u.createdAt, env.tz))),
                            ),
                          ),
                          off
                            ? h(
                                "div",
                                { class: "row-act", onClick: (e: Event) => e.stopPropagation() },
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    class: "btn ghost sm",
                                    disabled: rowBusy,
                                    onClick: () => void reEnable(u),
                                  },
                                  () => M3_COPY.reEnable,
                                ),
                                !self
                                  ? h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn ghost danger sm",
                                        disabled: rowBusy,
                                        onClick: () => deleteTarget.set(u),
                                      },
                                      () => M3_COPY.deleteAccount,
                                    )
                                  : null,
                                h(
                                  "a",
                                  {
                                    class: "btn ghost sm",
                                    href: manageHref(u.id),
                                    "aria-label": () => M3_COPY.manage + " " + u.displayName,
                                  },
                                  () => M3_COPY.manage,
                                ),
                              )
                            : h(
                                "div",
                                { class: "end" },
                                h(
                                  "a",
                                  {
                                    class: "btn ghost sm",
                                    href: manageHref(u.id),
                                    onClick: (e: Event) => e.stopPropagation(),
                                    "aria-label": () => M3_COPY.manage + " " + u.displayName,
                                  },
                                  () => M3_COPY.manage,
                                ),
                              ),
                        );
                      },
                    }),
                  ),
                ),
            }),
        }),
    }),
    h(
      "section",
      { class: "card entries" },
      h(
        "ul",
        { class: "list" },
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: codesHref("signup") },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => M3_COPY.codesEntry),
              h("span", { class: "s" }, () => M3_COPY.codesEntryLine),
            ),
            h("span", { class: "go" }, ChevR()),
          ),
        ),
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: settingsHref },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => M3_COPY.settingsEntry),
              h("span", { class: "s" }, () => ledgerTzEntryLine(tzDisplayName(env.tz).city)),
            ),
            h("span", { class: "go" }, ChevR()),
          ),
        ),
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: settlementsHref() },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => { useLocale(); return APP_COPY.settlementsNavBtn; }),
            ),
            ChevR(),
          ),
        ),
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: projectsHref },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => M3_COPY.projectsTitle),
              h("span", { class: "s" }, () => PROJECTS_ENTRY_SUB[useLocale()]),
            ),
            h("span", { class: "go" }, ChevR()),
          ),
        ),
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: positionsHref },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => M3_COPY.positionsTitle),
              h("span", { class: "s" }, () => POSITIONS_ENTRY_SUB[useLocale()]),
            ),
            h("span", { class: "go" }, ChevR()),
          ),
        ),
        h(
          "li",
          null,
          h(
            "a",
            { class: "row-link", href: sharePagesHref },
            h(
              "span",
              { class: "main" },
              h("span", { class: "t" }, () => SHARE_COPY.entry),
              h("span", { class: "s" }, () => SHARE_COPY.entryLine),
            ),
            h("span", { class: "go" }, ChevR()),
          ),
        ),
      ),
    ),
    Show({
      when: adding,
      children: () => CreateCodeSheet({ onClose: () => adding.set(false) }),
    }),
    Show({
      when: deleteTarget,
      children: (dt) =>
        ConfirmSheet({
          title: () => deleteUserTitle(dt.displayName),
          action: () => M3_COPY.deleteAccount,
          hold: true,
          danger: true,
          busy: () => busyId() === dt.id,
          onClose: () => deleteTarget.set(null),
          onConfirm: () => void confirmDelete(dt),
          children: [
            Lines({ lines: () => [M3_COPY.deleteAccountBody] }),
            dt.hasOpenEntry
              ? Notice({
                  icon: "warn",
                  children: [
                    h("b", null, () => M3_COPY.openEntry),
                    h("a", { href: memberHref(dt.id) }, () => M3_COPY.viewHours),
                  ],
                })
              : null,
          ],
        }),
    }),
  );
}

type Dialog = "disable" | "delete" | "mfa" | "signout" | "promote" | "demote" | "resetCode";

function SetRow(props: {
  title: string | (() => string);
  line: string | (() => string);
  muted?: boolean;
  children?: Child;
}): Node {
  return h(
    "div",
    { class: "setrow" },
    h(
      "div",
      { class: "txt" },
      h("h3", null, props.title),
      h("p", { class: props.muted ? "muted" : undefined }, props.line),
    ),
    props.children ? h("div", { class: "act" }, props.children) : null,
  );
}

/** 20d (+ 20b, 20e, 20c, v1.15 soft-delete): one member's profile, role, sign-in and account status. */
export function MemberDetail(props: { userId: string }): Node {
  const env = useEnv();
  const users = signal<UserSummaryWithPosition[] | null>(null);
  const positions = signal<Position[]>([]);
  const error = signal<LiveText | null>(null);
  const name = signal("");
  const nameError = signal<LiveText | null>(null);
  const selectedPositionId = signal<string>("");
  const positionError = signal<LiveText | null>(null);
  const positionSaved = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const dialog = signal<Dialog | null>(null);
  const busy = signal(false);

  const load = async () => {
    error.set(null);
    try {
      const [r, posRes] = await Promise.all([
        env.admin.users("all"),
        env.admin.positions({ includeArchived: true }).catch(() => ({ positions: [] as Position[] })),
      ]);
      users.set(r.items);
      positions.set(posRes.positions);
      const u = r.items.find((x) => x.id === props.userId);
      if (u) {
        name.set(u.displayName);
        selectedPositionId.set(u.positionId ?? "");
      }
    } catch (e) {
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    void load();
  });

  const userSig = computed(() => users()?.find((u) => u.id === props.userId) ?? null);
  const replace = (next: UserSummaryWithPosition) => {
    const list = users();
    if (list) users.set(list.map((u) => (u.id === next.id ? next : u)));
  };

  /** Runs one action. Ending your own sessions goes straight to /login?reason=signed_out (SPEC §12.3). */
  const run = async (action: () => Promise<UserSummaryWithPosition | void>, endsOwnSession: boolean) => {
    busy.set(true);
    notice.set(null);
    try {
      const res = await action();
      if (endsOwnSession) {
        env.signedOut();
        return;
      }
      if (res) replace(res);
      else await load();
      dialog.set(null);
    } catch (e) {
      dialog.set(null);
      if (e instanceof ApiError && e.code === "last_admin") {
        notice.set(lastAdminNotice);
        return;
      }
      if (e instanceof ApiError && e.code === "cannot_delete_self") {
        notice.set(() => M3_COPY.cannotDeleteSelfNotice);
        return;
      }
      if (e instanceof ApiError && e.code === "user_deleted") {
        notice.set(() => M3_COPY.userDeletedNotice);
        await load();
        return;
      }
      if (e instanceof ApiError && e.code === "not_found") {
        const list = users();
        if (list) users.set(list.filter((u) => u.id !== props.userId));
        return;
      }
      const t = pageErrorText(e);
      if (t) notice.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const savePosition = async (user: UserSummaryWithPosition) => {
    busy.set(true);
    positionError.set(null);
    positionSaved.set(null);
    notice.set(null);
    const nextPosId = selectedPositionId() || null;
    try {
      const res = await env.admin.patchUser(user.id, { positionId: nextPosId });
      replace(res);
      selectedPositionId.set(res.positionId ?? "");
      positionSaved.set(() => M3_COPY.positionSavedNotice);
      if (res.id === env.me.user.id) {
        env.setUser({ ...env.me.user, positionId: res.positionId ?? null, position: res.position ?? null } as typeof env.me.user);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "position_archived") {
        positionError.set(() => M3_COPY.positionArchivedAssignError);
      } else if (e instanceof ApiError && e.code === "user_deleted") {
        notice.set(() => M3_COPY.userDeletedNotice);
        await load();
      } else {
        const t = pageErrorText(e);
        if (t) positionError.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busy.set(false);
    }
  };

  const saveName = async (user: UserSummaryWithPosition) => {
    const next = name().trim();
    if (next.length < 1 || next.length > 60) {
      nameError.set(() => M3_COPY.nameInvalid);
      return;
    }
    busy.set(true);
    nameError.set(null);
    notice.set(null);
    try {
      const res = await env.admin.patchUser(user.id, { displayName: next });
      replace(res);
      name.set(res.displayName);
    } catch (e) {
      if (e instanceof ApiError && e.code === "display_name_taken") nameError.set(() => M3_COPY.nameTaken);
      else if (e instanceof ApiError && e.code === "user_deleted") {
        notice.set(() => M3_COPY.userDeletedNotice);
        await load();
      } else if (failedField(e) === "displayName") nameError.set(() => M3_COPY.nameInvalid);
      else {
        const t = pageErrorText(e);
        if (t) notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busy.set(false);
    }
  };

  const backNode = () => Back({ href: "#/members", children: () => M3_COPY.membersTitle });
  const onNameInput = (e: Event) => name.set((e.target as HTMLInputElement).value);

  return Show({
    when: error,
    children: (err) => h("main", { class: "shell mid" }, backNode(), LoadError({ text: err, onRetry: () => void load() })),
    fallback: () =>
      Show({
        when: () => users() !== null,
        fallback: () => h("main", { class: "shell mid" }, backNode(), Loading()),
        children: () =>
          Show({
            when: userSig,
            keyed: true,
            fallback: () =>
              h("main", { class: "shell mid" }, backNode(), Notice({ tone: "bad", children: h("b", null, () => M3_COPY.notFound) })),
            children: (user) => {
              // v1.15: read-only view for soft-deleted accounts
              if (user.status === "deleted") {
                return h(
                  "main",
                  { class: "shell mid is-disabled" },
                  backNode(),
                  h(
                    "div",
                    { class: "head" },
                    h(
                      "h1",
                      { class: "title-tags" },
                      h("span", { class: "code-name deleted" }, user.displayName),
                      RoleTag({ role: user.role }),
                      Tag({ tone: "deleted", children: () => M3_COPY.deletedTag }),
                    ),
                    h(
                      "p",
                      { class: "meta muted" },
                      h("span", null, () => emailLabel(user.email)),
                      h("span", null, () => joinedLabel(localDate(user.createdAt, env.tz))),
                      user.deletedAt ? h("span", null, () => deletedOnLine(localDate(user.deletedAt!, env.tz))) : null,
                    ),
                  ),
                  Notice({ tone: "info", children: h("span", null, () => M3_COPY.deletedMemberDetailLine) }),
                  h(
                    "div",
                    { class: "actions" },
                    h("a", { class: "btn ghost sm", href: memberHref(user.id) }, () => M3_COPY.viewHoursFull),
                  ),
                );
              }

              const self = user.id === env.me.user.id;
              const off = user.status === "disabled";
              const lastAdmin = () =>
                user.role === "admin" &&
                !off &&
                (users()?.filter((u) => u.role === "admin" && u.status === "active").length ?? 0) <= 1;
              const patch = (body: Parameters<typeof env.admin.patchUser>[1], endsOwn: boolean) =>
                void run(() => env.admin.patchUser(user.id, body), endsOwn);
              const mfaLine = () =>
                user.mfaEnrolled ? M3_COPY.mfaOnLine : user.role === "admin" ? M3_COPY.mfaPendingLine : M3_COPY.mfaOffLine;
              const n = user.displayName;
              const isLastAdminNotice = () => notice() === lastAdminNotice;

              return h(
                "main",
                { class: off ? "shell mid is-disabled" : "shell mid" },
                backNode(),
                Show({
                  when: notice,
                  children: (msg) =>
                    Notice({
                      tone: isLastAdminNotice() ? "warn" : "bad",
                      icon: "warn",
                      children: [
                        h("b", null, msg),
                        isLastAdminNotice()
                          ? h(
                              "button",
                              {
                                type: "button",
                                class: "link",
                                onClick: () => void load().then(() => notice.set(null)),
                              },
                              () => M3_COPY.refresh,
                            )
                          : null,
                      ],
                    }),
                }),
                Show({
                  when: () => self && !notice(),
                  children: () =>
                    Notice({
                      tone: "info",
                      children: [
                        h("b", null, () => M3_COPY.selfTitle),
                        h("span", null, () => M3_COPY.selfBody),
                      ],
                    }),
                }),
                h(
                  "div",
                  { class: "head" },
                  h(
                    "h1",
                    { class: "title-tags" },
                    n,
                    self ? h("span", { class: "you" }, () => M3_COPY.you) : null,
                    RoleTag({ role: user.role }),
                    user.position ? Tag({ tone: "mute", children: () => positionLabel(user.position, useLocale()) }) : null,
                    off ? Tag({ tone: "warn", children: () => M3_COPY.disabledTag }) : null,
                  ),
                  h(
                    "p",
                    { class: "meta muted" },
                    h("span", null, () => emailLabel(user.email)),
                    h("span", null, () => joinedLabel(localDate(user.createdAt, env.tz))),
                  ),
                  h(
                    "p",
                    null,
                    h("a", { class: "link", href: memberHref(user.id) }, () => M3_COPY.viewHours),
                  ),
                ),
                h(
                  "div",
                  { class: "cols" },
                  h(
                    "div",
                    { class: "stack" },
                    h(
                      "section",
                      { class: "card" },
                      h("h2", null, () => M3_COPY.profile),
                      h(
                        "form",
                        {
                          class: "sheet-form",
                          novalidate: true,
                          onSubmit: (e: Event) => {
                            e.preventDefault();
                            void saveName(user);
                          },
                        },
                        h(
                          "div",
                          { class: () => (nameError() ? "fld err" : "fld") },
                          h("label", { for: "dn" }, () => M3_COPY.displayName),
                          h("input", {
                            id: "dn",
                            value: name,
                            maxlength: 80,
                            onInput: onNameInput,
                            onChange: onNameInput,
                            "aria-describedby": "dn-note",
                            "aria-invalid": () => (nameError() ? "true" : undefined),
                          }),
                          Show({
                            when: nameError,
                            children: (err) => FieldMessage({ id: "dn-note", children: err }),
                            fallback: () => h("div", { class: "hint", id: "dn-note" }, () => M3_COPY.displayNameHint),
                          }),
                        ),
                        h(
                          "div",
                          { class: "actions" },
                          h(
                            "button",
                            {
                              type: "submit",
                              class: "btn sm",
                              disabled: () => busy() || (name().trim() === user.displayName && !nameError()),
                            },
                            () => M3_COPY.save,
                          ),
                        ),
                      ),
                      h(
                        "form",
                        {
                          class: "sheet-form",
                          style: "margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line);",
                          novalidate: true,
                          onSubmit: (e: Event) => {
                            e.preventDefault();
                            void savePosition(user);
                          },
                        },
                        h(
                          "div",
                          { class: () => (positionError() ? "fld err" : "fld") },
                          h("label", { for: "member-pos" }, () => M3_COPY.positionFieldLabel),
                          h(
                            "select",
                            {
                              id: "member-pos",
                              value: selectedPositionId,
                              onChange: (e: Event) => {
                                selectedPositionId.set((e.target as HTMLSelectElement).value);
                                positionError.set(null);
                                positionSaved.set(null);
                              },
                              "aria-describedby": "member-pos-note",
                              "aria-invalid": () => (positionError() ? "true" : undefined),
                            },
                            () => {
                              const loc = useLocale();
                              const curId = selectedPositionId();
                              const list = positions().filter((p) => p.archivedAt === null || p.id === curId);
                              return [
                                h("option", { value: "", selected: curId === "" }, M3_COPY.positionNone),
                                ...list.map((p) =>
                                  h(
                                    "option",
                                    { value: p.id, selected: p.id === curId },
                                    positionLabel(p, loc) + (p.archivedAt ? " (" + M3_COPY.positionArchived + ")" : ""),
                                  ),
                                ),
                              ];
                            },
                          ),
                          Show({
                            when: positionError,
                            children: (err) => FieldMessage({ id: "member-pos-note", children: err }),
                            fallback: () =>
                              Show({
                                when: positionSaved,
                                children: (msg) => h("div", { class: "hint", id: "member-pos-note" }, msg),
                                fallback: () => h("div", { class: "hint", id: "member-pos-note" }, () => M3_COPY.positionHint),
                              }),
                          }),
                        ),
                        h(
                          "div",
                          { class: "actions" },
                          h(
                            "button",
                            {
                              type: "submit",
                              class: "btn sm",
                              disabled: () => busy() || (selectedPositionId() === (user.positionId ?? "") && !positionError()),
                            },
                            () => M3_COPY.positionSaveBtn,
                          ),
                        ),
                      ),
                    ),
                    h(
                      "section",
                      { class: "card" },
                      h("h2", null, () => M3_COPY.role),
                      off
                        ? h("p", { class: "muted" }, () => M3_COPY.disabledRole)
                        : user.role === "employee"
                          ? [
                              h("p", null, () => M3_COPY.employeeRoleLine),
                              h(
                                "div",
                                { class: "actions" },
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    class: "btn ghost sm",
                                    disabled: busy,
                                    onClick: () => dialog.set("promote"),
                                  },
                                  () => M3_COPY.promote,
                                ),
                              ),
                            ]
                          : [
                              h("p", null, () => M3_COPY.adminRoleLine),
                              h(
                                "div",
                                { class: "actions" },
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    class: "btn ghost sm",
                                    disabled: () => busy() || lastAdmin(),
                                    onClick: () => dialog.set("demote"),
                                  },
                                  () => M3_COPY.demote,
                                ),
                                Show({
                                  when: lastAdmin,
                                  children: () => h("span", { class: "aside" }, () => M3_COPY.lastAdmin),
                                }),
                              ),
                            ],
                    ),
                  ),
                  h(
                    "div",
                    { class: "stack" },
                    h(
                      "section",
                      { class: "card" },
                      h("h2", null, () => M3_COPY.security),
                      SetRow({
                        title: () => M3_COPY.mfaRowTitle,
                        line: mfaLine,
                        children: [
                          h(
                            "button",
                            {
                              type: "button",
                              class: "btn danger sm",
                              disabled: () => busy() || !user.mfaEnrolled,
                              onClick: () => dialog.set("mfa"),
                            },
                            () => M3_COPY.mfaReset,
                          ),
                          !user.mfaEnrolled ? h("span", { class: "aside" }, () => M3_COPY.mfaNone) : null,
                        ],
                      }),
                      // WF 20d-disabled: a disabled member has no sessions, so no 强制下线
                      !off
                        ? SetRow({
                            title: () => M3_COPY.signoutRowTitle,
                            line: () => M3_COPY.signoutLine,
                            children: h(
                              "button",
                              {
                                type: "button",
                                class: "btn danger sm",
                                disabled: busy,
                                onClick: () => dialog.set("signout"),
                              },
                              () => M3_COPY.signout,
                            ),
                          })
                        : null,
                      // B8: no reset code entry on your own account
                      self
                        ? null
                        : off
                          ? SetRow({
                              title: () => M3_COPY.resetRowTitle,
                              line: () => M3_COPY.disabledNoReset,
                              muted: true,
                            })
                          : SetRow({
                              title: () => M3_COPY.resetRowTitle,
                              line: () => M3_COPY.resetCodeLine,
                              children: h(
                                "button",
                                {
                                  type: "button",
                                  class: "btn ghost sm",
                                  disabled: busy,
                                  onClick: () => dialog.set("resetCode"),
                                },
                                () => M3_COPY.resetCode,
                              ),
                            }),
                    ),
                    h(
                      "section",
                      { class: "card" },
                      h("h2", null, () => M3_COPY.status),
                      off
                        ? [
                            h("p", null, () => M3_COPY.enableLine),
                            h(
                              "div",
                              { class: "actions" },
                              h(
                                "button",
                                {
                                  type: "button",
                                  class: "btn sm",
                                  disabled: busy,
                                  onClick: () => patch({ status: "active" }, false),
                                },
                                () => M3_COPY.enable,
                              ),
                            ),
                          ]
                        : [
                            h("p", null, () => M3_COPY.disableLine),
                            h(
                              "div",
                              { class: "actions" },
                              h(
                                "button",
                                {
                                  type: "button",
                                  class: "btn danger sm",
                                  disabled: () => busy() || lastAdmin(),
                                  onClick: () => dialog.set("disable"),
                                },
                                () => M3_COPY.disable,
                              ),
                              Show({
                                when: lastAdmin,
                                children: () => h("span", { class: "aside" }, () => M3_COPY.lastAdmin),
                              }),
                            ),
                          ],
                      !self
                        ? SetRow({
                            title: () => M3_COPY.deleteAccount,
                            line: () => M3_COPY.deleteAccountLine,
                            children: [
                              h(
                                "button",
                                {
                                  type: "button",
                                  class: "btn danger sm",
                                  disabled: () => busy() || lastAdmin(),
                                  onClick: () => dialog.set("delete"),
                                },
                                () => M3_COPY.deleteAccount,
                              ),
                              Show({
                                when: lastAdmin,
                                children: () => h("span", { class: "aside" }, () => M3_COPY.lastAdmin),
                              }),
                            ],
                          })
                        : null,
                    ),
                  ),
                ),
                Show({
                  when: () => dialog() === "disable",
                  children: () =>
                    ConfirmSheet({
                      title: () => (self ? M3_COPY.disableSelfTitle : disableTitle(n)),
                      action: () => M3_COPY.disable,
                      danger: true,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => patch({ status: "disabled" }, self),
                      children: [
                        Lines({ lines: () => (self ? [M3_COPY.youSignOut, M3_COPY.disableSelfBody] : [M3_COPY.disableBody]) }),
                        user.hasOpenEntry
                          ? Notice({
                              icon: "warn",
                              children: [
                                h("b", null, () => M3_COPY.openEntry),
                                h("a", { href: memberHref(user.id) }, () => M3_COPY.viewHours),
                              ],
                            })
                          : null,
                      ],
                    }),
                }),
                Show({
                  when: () => dialog() === "delete",
                  children: () =>
                    ConfirmSheet({
                      title: () => deleteUserTitle(n),
                      action: () => M3_COPY.deleteAccount,
                      hold: true,
                      danger: true,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => void run(() => env.admin.deleteUser(user.id), false),
                      children: [
                        Lines({ lines: () => [M3_COPY.deleteAccountBody] }),
                        user.hasOpenEntry
                          ? Notice({
                              icon: "warn",
                              children: [
                                h("b", null, () => M3_COPY.openEntry),
                                h("a", { href: memberHref(user.id) }, () => M3_COPY.viewHours),
                              ],
                            })
                          : null,
                      ],
                    }),
                }),
                Show({
                  when: () => dialog() === "mfa",
                  children: () =>
                    ConfirmSheet({
                      title: () => mfaResetTitle(n),
                      action: () => M3_COPY.mfaReset,
                      danger: true,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => void run(() => env.admin.resetMfa(user.id), self),
                      children: Lines({
                        lines: () => [
                          M3_COPY.mfaResetBody,
                          user.role === "admin" ? M3_COPY.mfaResetAdmin : M3_COPY.mfaResetEmployee,
                          ...(self ? [M3_COPY.youSignOut] : []),
                        ],
                      }),
                    }),
                }),
                Show({
                  when: () => dialog() === "signout",
                  children: () =>
                    ConfirmSheet({
                      title: () => signoutTitle(n),
                      action: () => M3_COPY.signout,
                      danger: true,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => void run(() => env.admin.revokeSessions(user.id), self),
                      children: Lines({
                        lines: () => [M3_COPY.signoutBody, ...(self ? [M3_COPY.youSignOut] : [])],
                      }),
                    }),
                }),
                Show({
                  when: () => dialog() === "promote",
                  children: () =>
                    ConfirmSheet({
                      title: () => promoteTitle(n),
                      action: () => M3_COPY.promote,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => patch({ role: "admin" }, false),
                      children: Lines({ lines: () => M3_COPY.promoteBody }),
                    }),
                }),
                Show({
                  when: () => dialog() === "demote",
                  children: () =>
                    ConfirmSheet({
                      title: () => (self ? M3_COPY.demoteSelfTitle : demoteTitle(n)),
                      action: () => M3_COPY.demote,
                      busy,
                      onClose: () => dialog.set(null),
                      onConfirm: () => patch({ role: "employee" }, self),
                      children: Lines({ lines: () => [self ? M3_COPY.demoteSelfBody : M3_COPY.demoteBody] }),
                    }),
                }),
                Show({
                  when: () => dialog() === "resetCode",
                  children: () =>
                    ResetCodeSheet({
                      user,
                      onClose: () => dialog.set(null),
                      onStale: () => void load(),
                    }),
                }),
              );
            },
          }),
      }),
  });
}

const RESET_HOURS = [24, 48, 72] as const;

/** 20c: choose an expiry, generate, then show the code once. */
function ResetCodeSheet(props: { user: UserSummaryWithPosition; onClose(): void; onStale(): void }): Node {
  const env = useEnv();
  const hours = signal<(typeof RESET_HOURS)[number]>(24);
  const busy = signal(false);
  const error = signal<LiveText | null>(null);
  const made = signal<PasswordResetCodeResponse | null>(null);

  const generate = async () => {
    busy.set(true);
    error.set(null);
    try {
      made.set(await env.admin.passwordResetCode(props.user.id, { expiresInHours: hours() }));
    } catch (e) {
      // 422 {field:'status'} or 409 user_deleted: disabled/deleted meanwhile; reload into updated state
      if (failedField(e) === "status" || (e instanceof ApiError && (e.code === "not_found" || e.code === "user_deleted"))) {
        props.onClose();
        props.onStale();
        return;
      }
      error.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  return Show({
    when: made,
    children: (m) =>
      PanelSheet({
        title: () => resetCodeShownTitle(props.user.displayName),
        onClose: props.onClose,
        children: [
          OnceCode({
            body: () => M3_COPY.resetShownBody,
            kind: () => M3_COPY.resetCodeKind,
            code: m.code,
            until: () => validUntil(stampLabel(m.expiresAt, env.tz), env.tz),
          }),
          h("p", { class: "muted" }, () => M3_COPY.resetShownHow),
          h(
            "div",
            { class: "actions end" },
            CopyButton({ label: () => M3_COPY.copyResetCode, text: m.code, copy: env.copyText, primary: true }),
            h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => M3_COPY.done),
          ),
        ],
      }),
    fallback: () =>
      ConfirmSheet({
        title: () => resetCodeTitle(props.user.displayName),
        action: () => M3_COPY.resetCode,
        busy,
        onClose: props.onClose,
        onConfirm: () => void generate(),
        error: () => {
          const e = error();
          return e ? Notice({ tone: "bad", children: h("b", null, e) }) : null;
        },
        children: [
          h("p", { class: "muted" }, () => M3_COPY.resetCodeBody),
          h(
            "div",
            { class: "fld" },
            h("span", { class: "lab" }, () => M3_COPY.expiry),
            Seg<(typeof RESET_HOURS)[number]>({
              label: () => M3_COPY.expiry,
              value: hours,
              options: () => RESET_HOURS.map((hr) => [hr, hoursOption(hr)] as const),
              onChange: (v) => hours.set(v),
            }),
          ),
        ],
      }),
  });
}
