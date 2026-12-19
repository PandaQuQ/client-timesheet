import { useCallback, useEffect, useState, type FormEvent } from "react";
import { PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type Project, type ProjectStatus, type UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY } from "../copy";
import { M3_COPY, projectMemberCount, projectSelectedCount, useM3Copy } from "./m3copy";
import { useLocale } from "../../locale";
import { useEnv } from "../env";
import { isRedirecting, pageErrorText } from "../errors";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { Chips } from "./m3ui";

export const projectsHref = "#/projects";

function getStatusTabs(m: typeof M3_COPY): readonly (readonly [ProjectStatus, string])[] {
  return [
    ["active", m.projectActive],
    ["archived", m.projectArchived],
  ];
}

type SheetMode =
  | { kind: "create" }
  | { kind: "edit"; project: Project }
  | { kind: "members"; project: Project }
  | null;

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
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

function MemberChecklist({
  users,
  selected,
  onToggle,
}: {
  users: UserSummary[];
  selected: Set<string>;
  onToggle(id: string): void;
}) {
  return (
    <div className="fld">
      <div className="photo-head">
        <span className="lab">{M3_COPY.projectAssign}</span>
        <span className="count">{projectSelectedCount(selected.size)}</span>
      </div>
      <div className="chklist" role="group" aria-label={M3_COPY.projectAssign}>
        {users.map((u) => {
          const on = selected.has(u.id);
          return (
            <button
              key={u.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              className={on ? "chk on" : "chk"}
              onClick={() => onToggle(u.id)}
            >
              <span className="box" aria-hidden="true">
                {on && <CheckIcon />}
              </span>
              <span>{u.displayName}</span>
              <span className="role-note">{u.role === "admin" ? M3_COPY.projectAdminSelfHint : M3_COPY.projectMemberRole}</span>
            </button>
          );
        })}
      </div>
      <div className="hint">{M3_COPY.projectAssignHint}</div>
    </div>
  );
}

function ProjectFormSheet({
  mode,
  users,
  onClose,
  onSaved,
}: {
  mode: { kind: "create" } | { kind: "edit"; project: Project };
  users: UserSummary[];
  onClose(): void;
  onSaved(noticeText: string): void;
}) {
  const env = useEnv();
  const isEdit = mode.kind === "edit";
  const proj = isEdit ? mode.project : null;
  const [name, setName] = useState(proj?.name ?? "");
  const [description, setDescription] = useState(proj?.description ?? "");
  const [selected, setSelected] = useState<Set<string>>(() => new Set(proj?.memberIds ?? []));
  const [nameError, setNameError] = useState<string | null>(null);
  const [descError, setDescError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const assignees = sortAssignees(users);
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    let bad = false;
    if ([...trimmedName].length < 1 || [...trimmedName].length > PROJECT_NAME_MAX) {
      setNameError(APP_COPY.projectNameInvalid);
      bad = true;
    } else {
      setNameError(null);
    }
    if ([...trimmedDesc].length > PROJECT_DESCRIPTION_MAX) {
      setDescError(M3_COPY.projectDescTooLong);
      bad = true;
    } else {
      setDescError(null);
    }
    if (bad) return;

    setBusy(true);
    setNotice(null);
    try {
      const memberIds = [...selected];
      if (!isEdit || !proj) {
        await env.admin.createProject({
          name: trimmedName,
          description: trimmedDesc || null,
          memberIds,
        });
        onSaved(M3_COPY.projectCreatedNotice);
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
        onSaved(M3_COPY.projectUpdatedNotice);
      }
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.is("project_name_taken")) {
        setNameError(APP_COPY.projectNameTaken);
      } else {
        setNotice(pageErrorText(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const title = isEdit ? M3_COPY.projectEdit : M3_COPY.projectNew;

  return (
    <Sheet label={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="sheet-title">
        <h2>{title}</h2>
      </div>
      <form className="sheet-form share-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="share-form-body">
          <div className="fld">
            <label htmlFor="pj-name">{M3_COPY.projectNameLabel}</label>
            <input
              id="pj-name"
              type="text"
              maxLength={PROJECT_NAME_MAX}
              value={name}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "pj-name-err" : "pj-name-hint"}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError(null);
              }}
            />
            {nameError ? (
              <FieldMessage id="pj-name-err">{nameError}</FieldMessage>
            ) : (
              <div id="pj-name-hint" className="hint">
                {M3_COPY.projectNameUniqueHint}
              </div>
            )}
          </div>
          <div className="fld">
            <label htmlFor="pj-desc">{M3_COPY.projectDescLabel}</label>
            <input
              id="pj-desc"
              type="text"
              maxLength={PROJECT_DESCRIPTION_MAX}
              value={description}
              aria-invalid={descError ? true : undefined}
              aria-describedby={descError ? "pj-desc-err" : undefined}
              onChange={(e) => {
                setDescription(e.target.value);
                if (descError) setDescError(null);
              }}
            />
            {descError && <FieldMessage id="pj-desc-err">{descError}</FieldMessage>}
          </div>
          <MemberChecklist users={assignees} selected={selected} onToggle={toggle} />
          {notice && <Notice tone="bad">{notice}</Notice>}
        </div>
        <div className="actions end">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {APP_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy} aria-busy={busy || undefined}>
            {M3_COPY.projectSave}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function AssignMembersSheet({
  project,
  users,
  onClose,
  onSaved,
}: {
  project: Project;
  users: UserSummary[];
  onClose(): void;
  onSaved(noticeText: string): void;
}) {
  const env = useEnv();
  const [selected, setSelected] = useState<Set<string>>(() => new Set(project.memberIds));
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const assignees = sortAssignees(users);
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await env.admin.putProjectMembers(project.id, [...selected]);
      onSaved(M3_COPY.projectMembersSavedNotice);
    } catch (err) {
      if (isRedirecting(err)) return;
      setNotice(pageErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label={M3_COPY.projectAssign} onClose={() => { if (!busy) onClose(); }}>
      <div className="sheet-title">
        <h2>{M3_COPY.projectAssign}</h2>
      </div>
      <form className="sheet-form share-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="share-form-body">
          <p className="muted small">{project.name}</p>
          <MemberChecklist users={assignees} selected={selected} onToggle={toggle} />
          {notice && <Notice tone="bad">{notice}</Notice>}
        </div>
        <div className="actions end">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            {APP_COPY.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy} aria-busy={busy || undefined}>
            {M3_COPY.projectSave}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** v113-43a & 43b: Admin project management under 「成员」. */
export function ProjectsPage() {
  const m = useM3Copy();
  useLocale();
  const env = useEnv();
  const [tab, setTab] = useState<ProjectStatus>("active");
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetMode>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [pr, us] = await Promise.all([env.admin.projects(), env.admin.users()]);
      setProjects(pr.projects);
      setUsers(us.items);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env]);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = async (p: Project, status: ProjectStatus) => {
    setBusyId(p.id);
    setNotice(null);
    try {
      await env.admin.patchProject(p.id, { status });
      setNotice(status === "archived" ? M3_COPY.projectArchivedNotice : M3_COPY.projectRestoredNotice);
      await load();
    } catch (e) {
      if (isRedirecting(e)) return;
      const t = pageErrorText(e);
      if (t) setError(t);
    } finally {
      setBusyId(null);
    }
  };

  const shown = projects ? projects.filter((p) => p.status === tab) : [];

  return (
    <main className="shell mid">
      <Back href="#/members">{M3_COPY.membersTitle}</Back>
      {notice && (
        <Notice tone="info">
          <span>{notice}</span>
        </Notice>
      )}
      <div className="head row">
        <h1>{m.projectsTitle}</h1>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            setNotice(null);
            setSheet({ kind: "create" });
          }}
        >
          {m.projectNew}
        </button>
      </div>
      <p className="lede">{m.projectsLede}</p>
      <Chips<ProjectStatus> label={m.projectStatusLabel} value={tab} options={getStatusTabs(m)} onChange={setTab} />
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : projects === null ? (
        <Loading />
      ) : shown.length === 0 ? (
        <section className="card">
          <p className="hintline">{tab === "active" ? m.projectEmptyActive : m.projectEmptyArchived}</p>
        </section>
      ) : (
        <section className="card">
          <ul className="list">
            {shown.map((p) => {
              const isBusy = busyId === p.id;
              return (
                <li key={p.id} className={p.status === "archived" ? "stack-m faded" : "stack-m"}>
                  <div className="main">
                    <span className="t">
                      {p.name}
                      <span className="tag-row">
                        <Tag tone={p.status === "active" ? "ok" : "mute"}>{p.status === "active" ? m.projectActive : m.projectArchived}</Tag>
                      </span>
                    </span>
                    <span className="s meta">
                      <span className="num">{projectMemberCount(p.memberIds.length)}</span>
                      {p.description ? (
                        <span>{p.description}</span>
                      ) : p.status === "archived" ? (
                        <span>{m.projectArchivedNote}</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="row-act">
                    {p.status === "active" ? (
                      <>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => setSheet({ kind: "members", project: p })}>
                          {m.projectAssign}
                        </button>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => setSheet({ kind: "edit", project: p })}>
                          {m.projectEditBtn}
                        </button>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => void setStatus(p, "archived")}>
                          {m.projectArchiveBtn}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => void setStatus(p, "active")}>
                        {m.projectRestoreBtn}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {sheet && (sheet.kind === "create" || sheet.kind === "edit") && (
        <ProjectFormSheet
          mode={sheet}
          users={users}
          onClose={() => setSheet(null)}
          onSaved={(msg) => {
            setSheet(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
      {sheet && sheet.kind === "members" && (
        <AssignMembersSheet
          project={sheet.project}
          users={users}
          onClose={() => setSheet(null)}
          onSaved={(msg) => {
            setSheet(null);
            setNotice(msg);
            void load();
          }}
        />
      )}
    </main>
  );
}
