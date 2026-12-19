import { computed, effect, For, h, Show, signal } from "signal-dom";
import { PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type Project, type ProjectStatus, type UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY } from "../copy";
import { M3_COPY, projectMemberCount, projectSelectedCount } from "./m3copy";
import { useEnv } from "../env";
import { isRedirecting, pageErrorText } from "../errors";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { Chips } from "./m3ui";
import type { LiveText } from "../errors";

export const projectsHref = "#/projects";

function getStatusTabs(): readonly (readonly [ProjectStatus, string])[] {
  return [
    ["active", M3_COPY.projectActive],
    ["archived", M3_COPY.projectArchived],
  ];
}

type SheetMode =
  | { kind: "create" }
  | { kind: "edit"; project: Project }
  | { kind: "members"; project: Project }
  | null;

function CheckIcon(): Node {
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
    h("path", { d: "M5 12.5l4.5 4.5L19 7.5" }),
  );
}

function sortAssignees(users: UserSummary[]): UserSummary[] {
  return users
    .filter((u) => u.status === "active")
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
}

function MemberChecklist(props: {
  users: () => UserSummary[];
  selected: () => Set<string>;
  onToggle(id: string): void;
}): Node {
  return h(
    "div",
    { class: "fld" },
    h(
      "div",
      { class: "photo-head" },
      h("span", { class: "lab" }, () => M3_COPY.projectAssign),
      h("span", { class: "count" }, () => projectSelectedCount(props.selected().size)),
    ),
    h(
      "div",
      { class: "chklist", role: "group", "aria-label": () => M3_COPY.projectAssign },
      For({
        each: props.users,
        key: (u) => u.id,
        children: (uSig) => {
          const u = uSig();
          const on = () => props.selected().has(u.id);
          return h(
            "button",
            {
              type: "button",
              role: "checkbox",
              "aria-checked": () => (on() ? "true" : "false"),
              class: () => (on() ? "chk on" : "chk"),
              onClick: () => props.onToggle(u.id),
            },
            h("span", { class: "box", "aria-hidden": "true" }, Show({ when: on, children: () => CheckIcon() })),
            h("span", null, u.displayName),
            h("span", { class: "role-note" }, () => (u.role === "admin" ? M3_COPY.projectAdminSelfHint : M3_COPY.projectMemberRole)),
          );
        },
      }),
    ),
    h("div", { class: "hint" }, () => M3_COPY.projectAssignHint),
  );
}

function ProjectFormSheet(props: {
  mode: { kind: "create" } | { kind: "edit"; project: Project };
  users: UserSummary[];
  onClose(): void;
  onSaved(noticeText: LiveText): void;
}): Node {
  const env = useEnv();
  const proj = props.mode.kind === "edit" ? props.mode.project : null;
  const isEdit = proj !== null;
  const name = signal(proj?.name ?? "");
  const description = signal(proj?.description ?? "");
  const selected = signal<Set<string>>(new Set(proj?.memberIds ?? []));
  const nameError = signal<LiveText | null>(null);
  const descError = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const busy = signal(false);

  const assignees = sortAssignees(props.users);
  const toggle = (id: string) => {
    const next = new Set(selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected.set(next);
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    if (busy()) return;
    const trimmedName = name().trim();
    const trimmedDesc = description().trim();
    let bad = false;
    if ([...trimmedName].length < 1 || [...trimmedName].length > PROJECT_NAME_MAX) {
      nameError.set(() => APP_COPY.projectNameInvalid);
      bad = true;
    } else {
      nameError.set(null);
    }
    if ([...trimmedDesc].length > PROJECT_DESCRIPTION_MAX) {
      descError.set(() => M3_COPY.projectDescTooLong);
      bad = true;
    } else {
      descError.set(null);
    }
    if (bad) return;

    busy.set(true);
    notice.set(null);
    try {
      const memberIds = [...selected()];
      if (!isEdit || !proj) {
        await env.admin.createProject({
          name: trimmedName,
          description: trimmedDesc || null,
          memberIds,
        });
        props.onSaved(() => M3_COPY.projectCreatedNotice);
      } else {
        const nextDesc = trimmedDesc || null;
        const metaChanged = trimmedName !== proj.name || nextDesc !== (proj.description ?? null);
        const prevSorted = [...proj.memberIds].sort().join(",");
        const nextSorted = [...memberIds].sort().join(",");
        const membersChanged = prevSorted !== nextSorted;
        if (metaChanged) {
          await env.admin.patchProject(proj.id, { name: trimmedName, description: nextDesc });
        }
        if (membersChanged) {
          await env.admin.putProjectMembers(proj.id, memberIds);
        }
        props.onSaved(() => M3_COPY.projectUpdatedNotice);
      }
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.is("project_name_taken")) {
        nameError.set(() => APP_COPY.projectNameTaken);
      } else {
        notice.set(() => pageErrorText(err) ?? "");
      }
    } finally {
      busy.set(false);
    }
  };

  const title = () => (isEdit ? M3_COPY.projectEdit : M3_COPY.projectNew);
  const onNameInput = (e: Event) => {
    name.set((e.target as HTMLInputElement).value);
    if (nameError()) nameError.set(null);
  };
  const onDescInput = (e: Event) => {
    description.set((e.target as HTMLInputElement).value);
    if (descError()) descError.set(null);
  };

  return Sheet({
    label: title,
    onClose: () => {
      if (!busy()) props.onClose();
    },
    children: [
      h("div", { class: "sheet-title" }, h("h2", null, title)),
      h(
        "form",
        { class: "sheet-form share-form", onSubmit: (e: Event) => void submit(e), novalidate: true },
        h(
          "div",
          { class: "share-form-body" },
          h(
            "div",
            { class: "fld" },
            h("label", { for: "pj-name" }, () => M3_COPY.projectNameLabel),
            h("input", {
              id: "pj-name",
              type: "text",
              maxlength: PROJECT_NAME_MAX,
              value: name,
              "aria-invalid": () => (nameError() ? "true" : undefined),
              "aria-describedby": () => (nameError() ? "pj-name-err" : "pj-name-hint"),
              onInput: onNameInput,
              onChange: onNameInput,
            }),
            Show({
              when: nameError,
              children: (err) => FieldMessage({ id: "pj-name-err", children: err }),
              fallback: () => h("div", { id: "pj-name-hint", class: "hint" }, () => M3_COPY.projectNameUniqueHint),
            }),
          ),
          h(
            "div",
            { class: "fld" },
            h("label", { for: "pj-desc" }, () => M3_COPY.projectDescLabel),
            h("input", {
              id: "pj-desc",
              type: "text",
              maxlength: PROJECT_DESCRIPTION_MAX,
              value: description,
              "aria-invalid": () => (descError() ? "true" : undefined),
              "aria-describedby": () => (descError() ? "pj-desc-err" : undefined),
              onInput: onDescInput,
              onChange: onDescInput,
            }),
            Show({
              when: descError,
              children: (err) => FieldMessage({ id: "pj-desc-err", children: err }),
            }),
          ),
          MemberChecklist({ users: () => assignees, selected, onToggle: toggle }),
          Show({
            when: notice,
            children: (msg) => Notice({ tone: "bad", children: msg }),
          }),
        ),
        h(
          "div",
          { class: "actions end" },
          h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: props.onClose }, () => APP_COPY.cancel),
          h("button", { type: "submit", class: "btn", disabled: busy, "aria-busy": () => (busy() ? "true" : undefined) }, () => M3_COPY.projectSave),
        ),
      ),
    ],
  });
}

function AssignMembersSheet(props: {
  project: Project;
  users: UserSummary[];
  onClose(): void;
  onSaved(noticeText: LiveText): void;
}): Node {
  const env = useEnv();
  const selected = signal<Set<string>>(new Set(props.project.memberIds));
  const notice = signal<LiveText | null>(null);
  const busy = signal(false);

  const assignees = sortAssignees(props.users);
  const toggle = (id: string) => {
    const next = new Set(selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected.set(next);
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    if (busy()) return;
    busy.set(true);
    notice.set(null);
    try {
      await env.admin.putProjectMembers(props.project.id, [...selected()]);
      props.onSaved(() => M3_COPY.projectMembersSavedNotice);
    } catch (err) {
      if (isRedirecting(err)) return;
      notice.set(() => pageErrorText(err) ?? "");
    } finally {
      busy.set(false);
    }
  };

  return Sheet({
    label: () => M3_COPY.projectAssign,
    onClose: () => {
      if (!busy()) props.onClose();
    },
    children: [
      h("div", { class: "sheet-title" }, h("h2", null, () => M3_COPY.projectAssign)),
      h(
        "form",
        { class: "sheet-form share-form", onSubmit: (e: Event) => void submit(e), novalidate: true },
        h(
          "div",
          { class: "share-form-body" },
          h("p", { class: "muted small" }, props.project.name),
          MemberChecklist({ users: () => assignees, selected, onToggle: toggle }),
          Show({
            when: notice,
            children: (msg) => Notice({ tone: "bad", children: msg }),
          }),
        ),
        h(
          "div",
          { class: "actions end" },
          h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: props.onClose }, () => APP_COPY.cancel),
          h("button", { type: "submit", class: "btn", disabled: busy, "aria-busy": () => (busy() ? "true" : undefined) }, () => M3_COPY.projectSave),
        ),
      ),
    ],
  });
}

/** v113-43a & 43b: Admin project management under 「成员」. */
export function ProjectsPage(): Node {
  const env = useEnv();
  const tab = signal<ProjectStatus>("active");
  const projects = signal<Project[] | null>(null);
  const users = signal<UserSummary[]>([]);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const sheet = signal<SheetMode>(null);
  const busyId = signal<string | null>(null);

  const load = async () => {
    error.set(null);
    try {
      const [pr, us] = await Promise.all([env.admin.projects(), env.admin.users()]);
      projects.set(pr.projects);
      users.set(us.items);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    void load();
  });

  const setStatus = async (p: Project, status: ProjectStatus) => {
    busyId.set(p.id);
    notice.set(null);
    try {
      await env.admin.patchProject(p.id, { status });
      notice.set(() => (status === "archived" ? M3_COPY.projectArchivedNotice : M3_COPY.projectRestoredNotice));
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    } finally {
      busyId.set(null);
    }
  };

  const shown = computed(() => {
    const list = projects();
    return list ? list.filter((p) => p.status === tab()) : [];
  });

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => M3_COPY.membersTitle }),
    Show({
      when: notice,
      children: (msg) => Notice({ tone: "info", children: h("span", null, msg) }),
    }),
    h(
      "div",
      { class: "head row" },
      h("h1", null, () => M3_COPY.projectsTitle),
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
        () => M3_COPY.projectNew,
      ),
    ),
    h("p", { class: "lede" }, () => M3_COPY.projectsLede),
    Chips<ProjectStatus>({
      label: () => M3_COPY.projectStatusLabel,
      value: tab,
      options: getStatusTabs,
      onChange: (v) => tab.set(v),
    }),
    Show({
      when: error,
      children: (err) => LoadError({ text: err, onRetry: () => void load() }),
      fallback: () =>
        Show({
          when: () => projects() !== null,
          fallback: () => Loading(),
          children: () =>
            Show({
              when: () => shown().length > 0,
              fallback: () =>
                h(
                  "section",
                  { class: "card" },
                  h("p", { class: "hintline" }, () => (tab() === "active" ? M3_COPY.projectEmptyActive : M3_COPY.projectEmptyArchived)),
                ),
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "ul",
                    { class: "list" },
                    For({
                      each: shown,
                      key: (p) => p.id,
                      children: (pSig) => {
                        const p = pSig();
                        const isBusy = () => busyId() === p.id;
                        return h(
                          "li",
                          { class: p.status === "archived" ? "stack-m faded" : "stack-m" },
                          h(
                            "div",
                            { class: "main" },
                            h(
                              "span",
                              { class: "t" },
                              p.name,
                              h(
                                "span",
                                { class: "tag-row" },
                                Tag({
                                  tone: p.status === "active" ? "ok" : "mute",
                                  children: () => (p.status === "active" ? M3_COPY.projectActive : M3_COPY.projectArchived),
                                }),
                              ),
                            ),
                            h(
                              "span",
                              { class: "s meta" },
                              h("span", { class: "num" }, () => projectMemberCount(p.memberIds.length)),
                              p.description
                                ? h("span", null, p.description)
                                : p.status === "archived"
                                  ? h("span", null, () => M3_COPY.projectArchivedNote)
                                  : null,
                            ),
                          ),
                          h(
                            "div",
                            { class: "row-act" },
                            p.status === "active"
                              ? [
                                  h(
                                    "button",
                                    { type: "button", class: "btn ghost sm", disabled: isBusy, onClick: () => sheet.set({ kind: "members", project: p }) },
                                    () => M3_COPY.projectAssign,
                                  ),
                                  h(
                                    "button",
                                    { type: "button", class: "btn ghost sm", disabled: isBusy, onClick: () => sheet.set({ kind: "edit", project: p }) },
                                    () => M3_COPY.projectEditBtn,
                                  ),
                                  h(
                                    "button",
                                    { type: "button", class: "btn ghost sm", disabled: isBusy, onClick: () => void setStatus(p, "archived") },
                                    () => M3_COPY.projectArchiveBtn,
                                  ),
                                ]
                              : h(
                                  "button",
                                  { type: "button", class: "btn ghost sm", disabled: isBusy, onClick: () => void setStatus(p, "active") },
                                  () => M3_COPY.projectRestoreBtn,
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
    Show({
      when: () => {
        const s = sheet();
        return s && (s.kind === "create" || s.kind === "edit") ? s : null;
      },
      children: (s) =>
        ProjectFormSheet({
          mode: s,
          users: users(),
          onClose: () => sheet.set(null),
          onSaved: (msg) => {
            sheet.set(null);
            notice.set(msg);
            void load();
          },
        }),
    }),
    Show({
      when: () => {
        const s = sheet();
        return s && s.kind === "members" ? s : null;
      },
      children: (s) =>
        AssignMembersSheet({
          project: s.project,
          users: users(),
          onClose: () => sheet.set(null),
          onSaved: (msg) => {
            sheet.set(null);
            notice.set(msg);
            void load();
          },
        }),
    }),
  );
}
