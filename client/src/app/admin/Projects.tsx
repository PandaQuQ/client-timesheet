import { useCallback, useEffect, useState, type FormEvent } from "react";
import { PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type Project, type ProjectStatus, type UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { APP_COPY } from "../copy";
import { useEnv } from "../env";
import { isRedirecting, pageErrorText } from "../errors";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { Chips } from "./m3ui";

export const projectsHref = "#/projects";

const STATUS_TABS = [
  ["active", "启用中"],
  ["archived", "已归档"],
] as const;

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
        <span className="lab">指派成员</span>
        <span className="count">已选 {selected.size} 人</span>
      </div>
      <div className="chklist" role="group" aria-label="指派成员">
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
              <span className="role-note">{u.role === "admin" ? "管理员，可指派给自己" : "成员"}</span>
            </button>
          );
        })}
      </div>
      <div className="hint">成员打卡和筛选工时时，仅可见被指派的启用项目。</div>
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
      setDescError("项目说明最多 300 个字符。");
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
        onSaved("已新建项目。");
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
        onSaved("已保存项目修改。");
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

  const title = isEdit ? "编辑项目" : "新建项目";

  return (
    <Sheet label={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="sheet-title">
        <h2>{title}</h2>
      </div>
      <form className="sheet-form share-form" onSubmit={(e) => void submit(e)} noValidate>
        <div className="share-form-body">
          <div className="fld">
            <label htmlFor="pj-name">项目名称</label>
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
                项目名称在全部项目中唯一，已归档的项目也算。
              </div>
            )}
          </div>
          <div className="fld">
            <label htmlFor="pj-desc">项目说明（可选）</label>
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
            保存项目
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
      onSaved("已更新项目成员。");
    } catch (err) {
      if (isRedirecting(err)) return;
      setNotice(pageErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet label="指派成员" onClose={() => { if (!busy) onClose(); }}>
      <div className="sheet-title">
        <h2>指派成员</h2>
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
            保存项目
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** v113-43a & 43b: Admin project management under 「成员」. */
export function ProjectsPage() {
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
      setNotice(status === "archived" ? "已归档项目，历史工时仍保留。" : "已恢复项目。");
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
      <Back href="#/members">成员</Back>
      {notice && (
        <Notice tone="info">
          <span>{notice}</span>
        </Notice>
      )}
      <div className="head row">
        <h1>项目管理</h1>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            setNotice(null);
            setSheet({ kind: "create" });
          }}
        >
          新建项目
        </button>
      </div>
      <p className="lede">新建项目并指派成员。项目不删除，只归档，可以随时恢复。</p>
      <Chips<ProjectStatus> label="项目状态" value={tab} options={STATUS_TABS} onChange={setTab} />
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : projects === null ? (
        <Loading />
      ) : shown.length === 0 ? (
        <section className="card">
          <p className="hintline">{tab === "active" ? "还没有启用中的项目。" : "没有已归档的项目。"}</p>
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
                        <Tag tone={p.status === "active" ? "ok" : "mute"}>{p.status === "active" ? "启用中" : "已归档"}</Tag>
                      </span>
                    </span>
                    <span className="s meta">
                      <span className="num">{p.memberIds.length} 名成员</span>
                      {p.description ? (
                        <span>{p.description}</span>
                      ) : p.status === "archived" ? (
                        <span>历史工时保留，不能再用于打卡</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="row-act">
                    {p.status === "active" ? (
                      <>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => setSheet({ kind: "members", project: p })}>
                          指派成员
                        </button>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => setSheet({ kind: "edit", project: p })}>
                          编辑
                        </button>
                        <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => void setStatus(p, "archived")}>
                          归档
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn ghost sm" disabled={isBusy} onClick={() => void setStatus(p, "active")}>
                        恢复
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
