import { computed, effect, For, h, onCleanup, Show, signal, type Child } from "signal-dom";
import type { CreateSharePageRequest, CreateSharePageResponse, IsoMinute, PatchSharePageRequest, Project, SharePageItem, SharePageStatus, UserSummary } from "@shared/contract";
import { getActiveLocale } from "../../locale";
import { ApiError } from "../../api/errors";
import { safeLinkHref } from "../../api/config";
import { serverNowMs, useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { hm, localDate, mdLabel, stampLabel, toIsoMinute, zonedToUtcMs } from "../time";
import { tzDisplayName, tzTimeLabel } from "../tz";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag, type Tone } from "../ui";
import { deleteCancel, deleteTitle, expiredLine, nowValidLine, openedLine, rangeHint, rangeLine, revokedLine, revokeTitle, SHARE_COPY as C, validUntilLine } from "../../share/copy";
import { Chips, ConfirmSheet, CopyButton, Lines, PanelSheet, Seg, Svg } from "./m3ui";
import { dedupeIds, expiresAtOk, expiryAfterDays, SHARE_DEFAULT_EXPIRY_DAYS, sharePasswordOk, titleOk, userIdsOk } from "./shareRules";
import type { LiveText } from "../errors";

/** v1.14: list separator and sentence stop follow the interface language. */
const listSep = () => (getActiveLocale() === "en-GB" || getActiveLocale() === "hi" ? ", " : "、");
const endStop = () => (getActiveLocale() === "en-GB" ? "." : getActiveLocale() === "hi" ? "।" : "。");

export const sharePagesHref = "#/share-pages";

type Filter = "all" | SharePageStatus;
const filterOptions = (): readonly (readonly [Filter, string])[] => [
  ["all", C.all],
  ["active", C.active],
  ["expired", C.expired],
  ["revoked", C.revoked],
];
const statusTag = (): Record<SharePageStatus, { text: string; tone: Tone }> => ({
  active: { text: C.active, tone: "ok" },
  expired: { text: C.expired, tone: "warn" },
  revoked: { text: C.revoked, tone: "mute" },
});

type SheetState =
  | { kind: "create" }
  | { kind: "edit"; page: SharePageItem }
  | { kind: "revoke"; page: SharePageItem }
  | { kind: "delete"; page: SharePageItem }
  | null;

function CopyIcon(): Node {
  return h(
    "svg",
    {
      width: 14,
      height: 14,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("rect", { x: 9, y: 9, width: 11, height: 11 }),
    h("path", { d: "M5 15H4V4h11v1" }),
  );
}

function ExtIcon(): Node {
  return h(
    "svg",
    {
      width: 14,
      height: 14,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.8,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("path", { d: "M14 5h5v5" }),
    h("path", { d: "M10 14L19 5" }),
    h("path", { d: "M19 13v6H5V5h6" }),
  );
}

/** 26a / 26b / 28b + v112-39a / 39b: share page list with permanent links, showPhotos toggle, create, edit and revoke. */
export function SharePagesPage(): Node {
  const env = useEnv();
  const filter = signal<Filter>("all");
  const items = signal<SharePageItem[] | null>(null);
  const cursor = signal<string | null>(null);
  const users = signal<UserSummary[]>([]);
  const projects = signal<Project[]>([]);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const sheet = signal<SheetState>(null);
  const revokeError = signal<LiveText | null>(null);
  const deleteError = signal<LiveText | null>(null);
  const busy = signal(false);

  let loadSeq = 0;
  const load = async (f: Filter = filter()) => {
    const seq = ++loadSeq;
    error.set(null);
    try {
      const [pages, us, pr] = await Promise.all([
        env.admin.sharePages(f === "all" ? undefined : f),
        env.admin.users(),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
      ]);
      if (seq !== loadSeq) return;
      items.set(pages.items);
      cursor.set(pages.nextCursor);
      users.set(us.items);
      projects.set(pr.projects);
    } catch (e) {
      if (seq !== loadSeq) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    const f = filter();
    items.set(null);
    void load(f);
  });

  const more = async () => {
    const cur = cursor();
    if (!cur) return;
    try {
      const f = filter();
      const p = await env.admin.sharePages(f === "all" ? undefined : f, cur);
      items.set([...(items() ?? []), ...p.items]);
      cursor.set(p.nextCursor);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  const listEmpty = computed(() => filter() === "all" && items() !== null && items()!.length === 0 && !error());
  const names = computed(() => new Map(users().map((u) => [u.id, u.displayName])));

  const revoke = async (p: SharePageItem) => {
    busy.set(true);
    revokeError.set(null);
    try {
      await env.admin.revokeSharePage(p.id);
      sheet.set(null);
      notice.set(() => C.revokedNotice);
      await load();
    } catch (e) {
      revokeError.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const remove = async (p: SharePageItem) => {
    busy.set(true);
    deleteError.set(null);
    try {
      await env.admin.deleteSharePage(p.id);
      sheet.set(null);
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_found") {
        sheet.set(null);
        await load();
        return;
      }
      deleteError.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const expiryText = (p: SharePageItem) => {
    const tz = env.tz;
    const tzLabel = tzTimeLabel(tz);
    if (p.status === "revoked") return revokedLine(p.revokedBy ? names().get(p.revokedBy) : undefined, stampLabel(p.revokedAt ?? p.createdAt, tz), tzLabel);
    if (p.expiresAt === null) return C.never;
    if (p.status === "expired") return expiredLine(stampLabel(p.expiresAt, tz), tzLabel);
    return validUntilLine(stampLabel(p.expiresAt, tz), tzLabel);
  };
  const openedText = (p: SharePageItem) =>
    p.lastAccessedAt ? openedLine(stampLabel(p.lastAccessedAt, env.tz)) : C.neverOpened;

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => C.backMembers }),
    Show({
      when: notice,
      children: (msg) => Notice({ tone: "info", children: h("span", null, msg) }),
    }),
    h(
      "div",
      { class: "head row" },
      h("h1", null, () => C.listTitle),
      // Empty list (26b): the only 「新建展示页」 is inside the empty card (PM 2026-12-18).
      Show({
        when: () => !listEmpty(),
        children: () =>
          h(
            "button",
            {
              type: "button",
              class: "btn sm",
              onClick: () => {
                notice.set(null);
                sheet.set({ kind: "create" });
              },
            },
            () => C.create,
          ),
      }),
    ),
    h("p", { class: "lede" }, () => C.listLine),
    Show({
      when: () => !(filter() === "all" && items()?.length === 0 && !error()),
      children: () =>
        Chips<Filter>({
          label: () => C.listTitle,
          value: filter,
          options: filterOptions,
          onChange: (v) => filter.set(v),
        }),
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
              fallback: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "div",
                    { class: "empty" },
                    h("h2", null, () => C.emptyList),
                    Show({
                      when: () => filter() === "all",
                      children: () => h("p", { class: "muted" }, () => C.emptyListLine),
                    }),
                    Show({
                      when: () => filter() === "all",
                      children: () =>
                        h(
                          "button",
                          {
                            type: "button",
                            class: "btn sm empty-cta",
                            onClick: () => {
                              notice.set(null);
                              sheet.set({ kind: "create" });
                            },
                          },
                          () => C.create,
                        ),
                    }),
                  ),
                ),
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "ul",
                    { class: "list" },
                    For({
                      each: () => items() ?? [],
                      key: (p) => `${p.id}:${p.status}:${p.title}:${p.expiresAt ?? ""}:${p.showPhotos ? 1 : 0}:${p.hasPassword ? 1 : 0}:${p.allowExport === false ? 0 : 1}:${(p.projectIds ?? []).join(",")}`,
                      children: (pSig) => {
                        const p = pSig();
                        const hasLink = p.status === "active" && typeof p.shareUrl === "string" && p.shareUrl.length > 0;
                        const isLegacy = p.status === "active" && !hasLink;
                        return h(
                          "li",
                          { class: p.status === "revoked" ? "stack-m faded" : "stack-m" },
                          h(
                            "div",
                            { class: "main" },
                            h(
                              "span",
                              { class: "t" },
                              p.title,
                              h(
                                "span",
                                { class: "tag-row" },
                                Tag({ tone: statusTag()[p.status].tone, children: () => statusTag()[p.status].text }),
                                p.hasPassword ? Tag({ tone: "warn", children: () => C.lockedTag }) : null,
                                p.showPhotos ? Tag({ tone: "mute", children: () => C.withPhotosTag }) : null,
                                p.allowExport === false ? Tag({ tone: "mute", children: () => C.exportOffTag }) : null,
                              ),
                            ),
                            h(
                              "span",
                              { class: "s meta" },
                              h("span", null, () => p.userIds.map((id) => names().get(id) ?? C.dash).join(listSep())),
                              h("span", { dir: "ltr", class: "ltr-iso" }, () => rangeLine(mdLabel(p.from), mdLabel(p.to))),
                            ),
                            h(
                              "span",
                              { class: "s meta" },
                              p.projects && p.projects.length > 0
                                ? h("span", null, () => C.projectPrefix + p.projects!.map((x) => x.name).join(listSep()))
                                : null,
                              h("span", null, () => expiryText(p)),
                              h("span", null, () => openedText(p)),
                            ),
                            isLegacy ? h("p", { class: "legacy-note" }, () => C.legacyLinkNote) : null,
                          ),
                          // v2.2: every row, including a revoked one, can be deleted.
                          h(
                                "div",
                                { class: "row-act" },
                                p.status === "revoked"
                                  ? null
                                  : [
                                hasLink
                                  ? [
                                      ShareCopyButton({ text: p.shareUrl!, variant: "ghost sm" }),
                                      h(
                                        "a",
                                        { class: "btn ghost sm", href: safeLinkHref(p.shareUrl), target: "_blank", rel: "noopener noreferrer" },
                                        ExtIcon(),
                                        () => C.openPreview,
                                      ),
                                    ]
                                  : null,
                                h(
                                  "button",
                                  { type: "button", class: "btn ghost sm", onClick: () => sheet.set({ kind: "edit", page: p }) },
                                  () => C.edit,
                                ),
                                p.status === "active"
                                  ? h(
                                      "button",
                                      {
                                        type: "button",
                                        class: "btn danger sm",
                                        onClick: () => {
                                          revokeError.set(null);
                                          sheet.set({ kind: "revoke", page: p });
                                        },
                                      },
                                      () => C.revoke,
                                    )
                                  : null,
                              ],
                                h(
                                  "button",
                                  {
                                    type: "button",
                                    // Neutral style, same as Edit, so it is not mistaken for the red Revoke button.
                                    class: "btn ghost sm",
                                    onClick: () => {
                                      deleteError.set(null);
                                      sheet.set({ kind: "delete", page: p });
                                    },
                                  },
                                  () => C.delete,
                                ),
                              ),
                        );
                      },
                    }),
                  ),
                  Show({
                    when: cursor,
                    children: () =>
                      h(
                        "div",
                        { class: "actions" },
                        h("button", { type: "button", class: "btn ghost sm", onClick: () => void more() }, () => C.loadMore),
                      ),
                  }),
                ),
            }),
        }),
    }),
    Show({
      when: () => sheet()?.kind === "create",
      children: () =>
        CreateShareSheet({
          users,
          projects,
          onClose: () => {
            sheet.set(null);
            void load();
          },
        }),
    }),
    Show({
      when: () => {
        const s = sheet();
        return s?.kind === "edit" ? s.page : null;
      },
      children: (page) =>
        EditShareSheet({
          page,
          projects,
          onClose: () => {
            sheet.set(null);
            void load();
          },
        }),
    }),
    Show({
      when: () => {
        const s = sheet();
        return s?.kind === "revoke" ? s.page : null;
      },
      children: (page) =>
        ConfirmSheet({
          title: () => revokeTitle(page.title),
          action: () => C.revoke,
          danger: true,
          busy,
          error: () => {
            const re = revokeError();
            return re ? Notice({ tone: "bad", children: h("b", null, re) }) : null;
          },
          onConfirm: () => void revoke(page),
          onClose: () => sheet.set(null),
          children: Lines({ lines: [C.revokeLine1, C.revokeLine2] }),
        }),
    }),
    Show({
      when: () => {
        const s = sheet();
        return s?.kind === "delete" ? s.page : null;
      },
      children: (page) =>
        ConfirmSheet({
          title: () => deleteTitle(page.title),
          action: () => C.delete,
          hold: true,
          cancel: () => deleteCancel(),
          danger: true,
          busy,
          error: () => {
            const de = deleteError();
            return de ? Notice({ tone: "bad", children: h("b", null, de) }) : null;
          },
          onConfirm: () => void remove(page),
          onClose: () => sheet.set(null),
          children: Lines({ lines: () => [C.deleteLine1, C.deleteLine2] }),
        }),
    }),
  );
}

function Check(props: {
  on: () => boolean;
  onToggle(): void;
  children?: Child;
  disabled?: boolean | (() => boolean);
}): Node {
  return h(
    "button",
    {
      type: "button",
      role: "checkbox",
      "aria-checked": () => (props.on() ? "true" : "false"),
      class: () => (props.on() ? "chk on" : "chk"),
      onClick: props.onToggle,
      disabled: props.disabled,
    },
    h(
      "span",
      { class: "box", "aria-hidden": "true" },
      Show({ when: props.on, children: () => Svg({ d: "M5 12.5l4.5 4.5L19 7.5", size: 14 }) }),
    ),
    props.children ?? null,
  );
}

type ExpiryChoice = 7 | 30 | 90 | "never";
const expiryOptions = (): readonly (readonly [ExpiryChoice, string])[] => [
  [7, C.days7],
  [30, C.days30],
  [90, C.days90],
  ["never", C.never],
];

/** Shown link: the contract's url (built by the server from its app origin); otherwise this app's origin + /s/<token>. */
export const shareLink = (made: CreateSharePageResponse, origin: string) => made.url || origin + "/s/" + encodeURIComponent(made.token);

function ProjectMultiSelect(props: {
  id: string;
  projects: () => Project[];
  selected: () => string[];
  onToggle(pid: string): void;
}): Node {
  return Show({
    when: () => props.projects().length > 0,
    children: () =>
      h(
        "div",
        { class: "fld" },
        h("span", { class: "lab", id: props.id }, () => C.projectsFilterLabel),
        h(
          "div",
          { class: "fchips", role: "group", "aria-labelledby": props.id },
          For({
            each: props.projects,
            key: (pr) => pr.id,
            children: (prSig) => {
              const pr = prSig();
              const on = () => props.selected().includes(pr.id);
              return h(
                "button",
                {
                  type: "button",
                  class: () => (on() ? "fchip on" : "fchip"),
                  "aria-pressed": () => (on() ? "true" : "false"),
                  onClick: () => props.onToggle(pr.id),
                },
                h(
                  "span",
                  { class: "fchip-box", "aria-hidden": "true" },
                  Show({ when: on, children: () => Svg({ d: "M5 12.5l4.5 4.5L19 7.5", size: 14 }) }),
                ),
                pr.name,
              );
            },
          }),
        ),
        h("div", { class: "hint" }, () => C.projectsFilterHint),
      ),
  });
}

/** v1.13: offer active projects, plus archived ones already selected on this share page. */
function shareFilterProjects(projects: Project[], selected: readonly string[]): Project[] {
  return projects.filter((pr) => pr.status !== "archived" || selected.includes(pr.id));
}

/** 27a-27e + v1.12 + v1.13: create a share page (with optional showPhotos toggle and project filter), then show the permanent link. */
function CreateShareSheet(props: { users: () => UserSummary[]; projects: () => Project[]; onClose(): void }): Node {
  const env = useEnv();
  const title = signal("");
  const picked = signal<string[]>([]);
  const from = signal(localDate(serverNowMs(env), env.tz));
  const to = signal(localDate(serverNowMs(env), env.tz));
  const expiry = signal<ExpiryChoice>(SHARE_DEFAULT_EXPIRY_DAYS as ExpiryChoice);
  const showPhotos = signal(false);
  const allowExport = signal(true);
  const password = signal("");
  const pickedProjects = signal<string[]>([]);
  const errs = signal<{ title?: LiveText; members?: LiveText; range?: LiveText; expiry?: LiveText; password?: LiveText }>({});
  const error = signal<LiveText | null>(null);
  const busy = signal(false);
  const made = signal<CreateSharePageResponse | null>(null);

  const submit = async () => {
    const next: { title?: LiveText; members?: LiveText; range?: LiveText; expiry?: LiveText; password?: LiveText } = {};
    const ids = dedupeIds(picked());
    if (!titleOk(title())) next.title = () => C.titleInvalid;
    if (!userIdsOk(ids)) next.members = () => C.membersInvalid;
    if (!from() || !to() || to() < from()) next.range = () => C.rangeInvalid;
    if (password().length > 0 && !sharePasswordOk(password())) next.password = () => C.passwordInvalid;
    if (Object.keys(next).length) {
      errs.set(next);
      return;
    }
    errs.set({});
    error.set(null);
    busy.set(true);
    try {
      const body: CreateSharePageRequest = {
        title: title().trim(),
        userIds: ids,
        from: from(),
        to: to(),
        showPhotos: showPhotos(),
        allowExport: allowExport(),
        ...(password().length > 0 ? { password: password() } : {}),
        ...(pickedProjects().length > 0 ? { projectIds: pickedProjects() } : {}),
      };
      // 30 days is the server default: omit it. 7 and 90 days are sent as whole-minute instants.
      const exp = expiry();
      if (exp === "never") body.expiresAt = null;
      else if (exp !== SHARE_DEFAULT_EXPIRY_DAYS) body.expiresAt = expiryAfterDays(serverNowMs(env), exp);
      made.set(await env.admin.createSharePage(body));
    } catch (e) {
      const field = failedField(e);
      if (e instanceof ApiError && e.code === "range_invalid") errs.set({ range: () => C.rangeInvalid });
      else if (field === "title") errs.set({ title: () => C.titleInvalid });
      else if (field === "userIds") errs.set({ members: () => C.membersInvalid });
      else if (field === "expiresAt") errs.set({ expiry: () => C.expiryInvalid });
      else if (field === "password") errs.set({ password: () => C.passwordInvalid });
      else error.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const onTitleInput = (e: Event) => title.set((e.target as HTMLInputElement).value);
  const onFromInput = (e: Event) => from.set((e.target as HTMLInputElement).value);
  const onToInput = (e: Event) => to.set((e.target as HTMLInputElement).value);
  const onPasswordInput = (e: Event) => password.set((e.target as HTMLInputElement).value);

  return Show({
    when: made,
    children: (m) => {
      const link = shareLink(m, env.origin);
      return PanelSheet({
        title: () => C.create,
        onClose: props.onClose,
        children: [
          Notice({
            icon: "info",
            children: [
              h("b", null, () => C.createdTitle),
              h("span", null, () => C.createdBody),
            ],
          }),
          h(
            "div",
            { class: "codebox" },
            h("span", { class: "small muted" }, () => C.linkKind),
            h("span", { class: "codeval url-code" }, link),
            h("span", { class: "cd" }, () =>
              m.expiresAt === null ? C.never : validUntilLine(stampLabel(m.expiresAt, env.tz), tzTimeLabel(env.tz)),
            ),
          ),
          h(
            "div",
            { class: "actions end" },
            ShareCopyButton({ text: link }),
            h(
              "a",
              { class: "btn ghost", href: safeLinkHref(link), target: "_blank", rel: "noopener noreferrer" },
              ExtIcon(),
              () => C.openPreview,
            ),
            h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => C.done),
          ),
        ],
      });
    },
    fallback: () =>
      Sheet({
        label: () => C.create,
        onClose: props.onClose,
        children: [
          h("div", { class: "sheet-title" }, h("h2", null, () => C.create)),
          h(
            "form",
            {
              class: "sheet-form share-form",
              novalidate: true,
              onSubmit: (e: Event) => {
                e.preventDefault();
                void submit();
              },
            },
            h(
              "div",
              { class: "share-form-body" },
              h(
                "div",
                { class: () => (errs().title ? "fld err" : "fld") },
                h("label", { for: "sp-title" }, () => C.title),
                h("input", {
                  id: "sp-title",
                  value: title,
                  onInput: onTitleInput,
                  onChange: onTitleInput,
                  "aria-invalid": () => (errs().title ? "true" : undefined),
                  "aria-describedby": "sp-title-note",
                }),
                Show({
                  when: () => errs().title ?? null,
                  children: (err) => FieldMessage({ id: "sp-title-note", children: err }),
                  fallback: () => h("div", { class: "hint", id: "sp-title-note" }, () => C.titleHint),
                }),
              ),
              h(
                "div",
                { class: () => (errs().members ? "fld err" : "fld") },
                h("span", { class: "lab" }, () => C.members),
                h(
                  "div",
                  { class: "chklist", role: "group", "aria-label": () => C.members },
                  For({
                    each: props.users,
                    key: (u) => u.id,
                    children: (uSig) => {
                      const u = uSig();
                      return Check({
                        on: () => picked().includes(u.id),
                        onToggle: () => {
                          const cur = picked();
                          picked.set(cur.includes(u.id) ? cur.filter((x) => x !== u.id) : [...cur, u.id]);
                        },
                        children: [
                          h("span", null, u.displayName),
                          u.status === "disabled" ? Tag({ tone: "warn", children: () => C.disabled }) : null,
                        ],
                      });
                    },
                  }),
                ),
                Show({
                  when: () => errs().members ?? null,
                  children: (err) => FieldMessage({ id: "sp-members-note", children: err }),
                  fallback: () => h("div", { class: "hint" }, () => C.membersHint),
                }),
              ),
              h(
                "div",
                { class: "pair" },
                h(
                  "div",
                  { class: "fld" },
                  h("label", { for: "sp-from" }, () => C.from),
                  h("input", { id: "sp-from", type: "date", value: from, onInput: onFromInput, onChange: onFromInput }),
                ),
                h(
                  "div",
                  { class: () => (errs().range ? "fld err" : "fld") },
                  h("label", { for: "sp-to" }, () => C.to),
                  h("input", {
                    id: "sp-to",
                    type: "date",
                    value: to,
                    onInput: onToInput,
                    onChange: onToInput,
                    "aria-invalid": () => (errs().range ? "true" : undefined),
                  }),
                  Show({
                    when: () => errs().range ?? null,
                    children: (err) => FieldMessage({ id: "sp-range-note", children: err }),
                  }),
                ),
              ),
              h("div", { class: "hint" }, () => rangeHintText(env.tz)),
              h(
                "div",
                { class: () => (errs().expiry ? "fld err" : "fld") },
                h("span", { class: "lab" }, () => C.expiry),
                Seg<ExpiryChoice>({
                  label: () => C.expiry,
                  value: expiry,
                  options: expiryOptions,
                  onChange: (v) => expiry.set(v),
                }),
                Show({
                  when: () => errs().expiry ?? null,
                  children: (err) => FieldMessage({ id: "sp-exp-note", children: err }),
                  fallback: () =>
                    Show({
                      when: () => expiry() !== "never",
                      children: () =>
                        h(
                          "div",
                          { class: "hint" },
                          () =>
                            validUntilLine(
                              stampLabel(expiryAfterDays(serverNowMs(env), expiry() as 7 | 30 | 90), env.tz),
                              tzTimeLabel(env.tz),
                            ) + endStop(),
                        ),
                    }),
                }),
              ),
              h(
                "div",
                { class: "fld chk-desc" },
                h("span", { class: "lab" }, () => C.photoSectionLabel),
                Check({
                  on: showPhotos,
                  onToggle: () => showPhotos.set(!showPhotos()),
                  children: h("span", null, () => C.showPhotosToggle),
                }),
                h("div", { class: "hint" }, () => C.showPhotosHint),
              ),
              h(
                "div",
                { class: "fld chk-desc" },
                h("span", { class: "lab" }, () => C.exportSectionLabel),
                Check({
                  on: allowExport,
                  onToggle: () => allowExport.set(!allowExport()),
                  children: h("span", null, () => C.allowExportToggle),
                }),
                h("div", { class: "hint" }, () => C.allowExportHint),
              ),
              h(
                "div",
                { class: () => (errs().password ? "fld err" : "fld") },
                h("label", { for: "sp-pass" }, () => C.passwordSectionLabel),
                h("input", {
                  id: "sp-pass",
                  type: "password",
                  autocomplete: "new-password",
                  maxlength: 128,
                  value: password,
                  onInput: onPasswordInput,
                  onChange: onPasswordInput,
                  "aria-invalid": () => (errs().password ? "true" : undefined),
                  "aria-describedby": "sp-pass-note",
                }),
                Show({
                  when: () => errs().password ?? null,
                  children: (err) => FieldMessage({ id: "sp-pass-note", children: err }),
                  fallback: () => h("div", { class: "hint", id: "sp-pass-note" }, () => C.passwordCreateHint),
                }),
              ),
              ProjectMultiSelect({
                id: "sp-proj",
                projects: () => shareFilterProjects(props.projects(), pickedProjects()),
                selected: pickedProjects,
                onToggle: (pid) => {
                  const cur = pickedProjects();
                  pickedProjects.set(cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]);
                },
              }),
              Show({
                when: error,
                children: (err) => Notice({ tone: "bad", children: h("b", null, err) }),
              }),
            ),
            h(
              "div",
              { class: "actions end" },
              h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => C.cancel),
              h("button", { type: "submit", class: "btn", disabled: busy }, () => C.generate),
            ),
          ),
        ],
      }),
  });
}

const rangeHintText = (tz: string) => rangeHint(tzDisplayName(tz).city);

/** Copy link button: tick + 「已复制」 for 2 s; the hidden sibling announces it, the button has no role. */
function ShareCopyButton(props: { text: string; variant?: string }): Node {
  const env = useEnv();
  const state = signal<"idle" | "done" | "failed">("idle");
  let timer: ReturnType<typeof setTimeout> | null = null;
  onCleanup(() => {
    if (timer) clearTimeout(timer);
  });

  return h(
    "span",
    { class: "copywrap" },
    h(
      "button",
      {
        type: "button",
        class: () => ["btn", props.variant, state() === "done" ? "is-copied" : ""].filter(Boolean).join(" "),
        onClick: () => {
          void env.copyText(props.text).then(
            () => {
              state.set("done");
              if (timer) clearTimeout(timer);
              timer = setTimeout(() => state.set("idle"), 2000);
            },
            () => state.set("failed"),
          );
        },
      },
      Show({
        when: () => state() === "done",
        children: () => Svg({ d: "M5 12.5l4.5 4.5L19 7.5", size: 14 }),
        fallback: () => CopyIcon(),
      }),
      () => (state() === "done" ? C.copied : C.copyLink),
    ),
    h("span", { class: "sr-only", role: "status" }, () => (state() === "done" ? C.copied : "")),
    Show({
      when: () => state() === "failed",
      children: () => h("span", { class: "small muted copyfail", role: "status" }, () => C.copyFailed),
    }),
  );
}

/** 27f + v112-39b: edit title, expiry and showPhotos, with permanent shareUrl panel. */
function EditShareSheet(props: { page: SharePageItem; projects: () => Project[]; onClose(): void }): Node {
  const env = useEnv();
  const page = props.page;
  const title = signal(page.title);
  const never = signal(page.expiresAt === null);
  const showPhotos = signal(Boolean(page.showPhotos));
  const allowExport = signal(page.allowExport !== false);
  const password = signal("");
  const clearPassword = signal(false);
  const pickedProjects = signal<string[]>(page.projectIds ?? []);
  const base = page.expiresAt ?? expiryAfterDays(serverNowMs(env), SHARE_DEFAULT_EXPIRY_DAYS);
  const date = signal(localDate(base, env.tz));
  const time = signal(hm(base, env.tz));
  const errs = signal<{ title?: LiveText; expiry?: LiveText; password?: LiveText }>({});
  const error = signal<LiveText | null>(null);
  const busy = signal(false);

  const submit = async () => {
    const next: { title?: LiveText; expiry?: LiveText; password?: LiveText } = {};
    if (!titleOk(title())) next.title = () => C.titleInvalid;
    if (!clearPassword() && password().length > 0 && !sharePasswordOk(password())) next.password = () => C.passwordInvalid;
    let expiresAt: IsoMinute | null | undefined;
    if (never()) expiresAt = null;
    else if (date() && time()) expiresAt = toIsoMinute(zonedToUtcMs(date(), time(), env.tz));
    const unchangedExpiry = never()
      ? page.expiresAt === null
      : expiresAt != null && page.expiresAt !== null && Date.parse(expiresAt) === Date.parse(page.expiresAt);
    if (!never() && !unchangedExpiry && (expiresAt == null || !expiresAtOk(expiresAt, serverNowMs(env)))) next.expiry = () => C.expiryInvalid;
    if (Object.keys(next).length) {
      errs.set(next);
      return;
    }
    errs.set({});
    error.set(null);
    busy.set(true);
    try {
      const body: PatchSharePageRequest = {};
      if (title().trim() !== page.title) body.title = title().trim();
      if (!unchangedExpiry) body.expiresAt = expiresAt;
      if (showPhotos() !== Boolean(page.showPhotos)) body.showPhotos = showPhotos();
      if (allowExport() !== (page.allowExport !== false)) body.allowExport = allowExport();
      if (clearPassword()) body.password = null;
      else if (password().length > 0) body.password = password();
      const prevPids = [...(page.projectIds ?? [])].sort().join(",");
      const nextPids = [...pickedProjects()].sort().join(",");
      if (prevPids !== nextPids) body.projectIds = pickedProjects();
      if (body.title !== undefined || body.expiresAt !== undefined || body.showPhotos !== undefined || body.projectIds !== undefined || body.allowExport !== undefined || body.password !== undefined) {
        await env.admin.patchSharePage(page.id, body);
      }
      props.onClose();
    } catch (e) {
      const field = failedField(e);
      if (field === "title") errs.set({ title: () => C.titleInvalid });
      else if (field === "expiresAt") errs.set({ expiry: () => C.expiryInvalid });
      else if (field === "password") errs.set({ password: () => C.passwordInvalid });
      else error.set(() => pageErrorText(e) ?? "");
    } finally {
      busy.set(false);
    }
  };

  const current = () =>
    page.expiresAt === null
      ? C.never
      : page.status === "expired"
        ? expiredLine(stampLabel(page.expiresAt, env.tz), tzTimeLabel(env.tz))
        : validUntilLine(stampLabel(page.expiresAt, env.tz), tzTimeLabel(env.tz));

  const onTitleInput = (e: Event) => title.set((e.target as HTMLInputElement).value);
  const onDateInput = (e: Event) => date.set((e.target as HTMLInputElement).value);
  const onTimeInput = (e: Event) => time.set((e.target as HTMLInputElement).value);
  const onPasswordInput = (e: Event) => password.set((e.target as HTMLInputElement).value);

  return Sheet({
    label: () => C.editTitle,
    onClose: props.onClose,
    dialogClassName: "share-edit-sheet",
    children: [
      h("div", { class: "sheet-title" }, h("h2", null, () => C.editTitle)),
      h(
        "form",
        {
          class: "sheet-form share-form",
          novalidate: true,
          onSubmit: (e: Event) => {
            e.preventDefault();
            void submit();
          },
        },
        h(
          "div",
          { class: "share-form-body" },
          page.shareUrl
            ? h(
                "div",
                { class: "fld" },
                h("span", { class: "lab" }, () => C.shareLinkLabel),
                h(
                  "div",
                  { class: "url-panel" },
                  h("span", { class: "url-text", "aria-label": () => C.fullLinkAria }, page.shareUrl),
                  ShareCopyButton({ text: page.shareUrl, variant: "sm" }),
                ),
              )
            : page.status === "active"
              ? h("p", { class: "legacy-note" }, () => C.legacyLinkNote)
              : null,
          h(
            "div",
            { class: () => (errs().title ? "fld err" : "fld") },
            h("label", { for: "se-title" }, () => C.title),
            h("input", {
              id: "se-title",
              value: title,
              onInput: onTitleInput,
              onChange: onTitleInput,
              "aria-invalid": () => (errs().title ? "true" : undefined),
              "aria-describedby": "se-title-note",
            }),
            Show({
              when: () => errs().title ?? null,
              children: (err) => FieldMessage({ id: "se-title-note", children: err }),
              fallback: () => h("div", { class: "hint", id: "se-title-note" }, () => C.titleHint),
            }),
          ),
          h(
            "div",
            { class: () => (errs().expiry ? "fld err" : "fld") },
            h("span", { class: "lab" }, () => C.until),
            h(
              "div",
              { class: "pair" },
              h("input", {
                id: "se-date",
                type: "date",
                "aria-label": () => C.until,
                value: date,
                disabled: never,
                onInput: onDateInput,
                onChange: onDateInput,
              }),
              h("input", {
                id: "se-time",
                type: "time",
                step: 60,
                "aria-label": () => C.until,
                value: time,
                disabled: never,
                onInput: onTimeInput,
                onChange: onTimeInput,
              }),
            ),
            h("div", { class: "hint" }, () => nowValidLine(current())),
            Show({
              when: () => errs().expiry ?? null,
              children: (err) => FieldMessage({ id: "se-exp-note", children: err }),
            }),
            Check({
              on: never,
              onToggle: () => never.set(!never()),
              children: h("span", null, () => C.never),
            }),
          ),
          h(
            "div",
            { class: "fld chk-desc" },
            h("span", { class: "lab" }, () => C.photoSectionLabel),
            Check({
              on: showPhotos,
              onToggle: () => showPhotos.set(!showPhotos()),
              children: h("span", null, () => C.showPhotosToggle),
            }),
            h("div", { class: "hint" }, () => C.showPhotosHint),
          ),
          h(
            "div",
            { class: "fld chk-desc" },
            h("span", { class: "lab" }, () => C.exportSectionLabel),
            Check({
              on: allowExport,
              onToggle: () => allowExport.set(!allowExport()),
              children: h("span", null, () => C.allowExportToggle),
            }),
            h("div", { class: "hint" }, () => C.allowExportHint),
          ),
          h(
            "div",
            { class: () => (errs().password ? "fld err" : "fld") },
            h("label", { for: "se-pass" }, () => (page.hasPassword ? C.passwordNewLabel : C.passwordSectionLabel)),
            h("input", {
              id: "se-pass",
              type: "password",
              autocomplete: "new-password",
              maxlength: 128,
              value: password,
              disabled: clearPassword,
              onInput: onPasswordInput,
              onChange: onPasswordInput,
              "aria-invalid": () => (errs().password ? "true" : undefined),
              "aria-describedby": "se-pass-note",
            }),
            Show({
              when: () => errs().password ?? null,
              children: (err) => FieldMessage({ id: "se-pass-note", children: err }),
              fallback: () =>
                h("div", { class: "hint", id: "se-pass-note" }, () =>
                  page.hasPassword ? C.passwordEditSetHint : C.passwordEditUnsetHint,
                ),
            }),
            page.hasPassword
              ? Check({
                  on: clearPassword,
                  onToggle: () => {
                    const next = !clearPassword();
                    clearPassword.set(next);
                    if (next) password.set("");
                  },
                  children: h("span", null, () => C.clearPasswordToggle),
                })
              : null,
          ),
          ProjectMultiSelect({
            id: "se-proj",
            projects: () => shareFilterProjects(props.projects(), pickedProjects()),
            selected: pickedProjects,
            onToggle: (pid) => {
              const cur = pickedProjects();
              pickedProjects.set(cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]);
            },
          }),
          h("p", { class: "muted" }, () => C.editHint),
          Show({
            when: error,
            children: (err) => Notice({ tone: "bad", children: h("b", null, err) }),
          }),
        ),
        h(
          "div",
          { class: "actions end" },
          h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => C.cancel),
          h("button", { type: "submit", class: "btn", disabled: busy }, () => C.save),
        ),
      ),
    ],
  });
}

export { CopyButton };
