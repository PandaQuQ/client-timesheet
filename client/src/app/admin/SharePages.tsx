import { getActiveLocale } from "../../locale";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CreateSharePageRequest, CreateSharePageResponse, IsoMinute, PatchSharePageRequest, Project, SharePageItem, SharePageStatus, UserSummary } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { serverNowMs, useEnv } from "../env";
import { failedField, pageErrorText } from "../errors";
import { hm, localDate, mdLabel, stampLabel, toIsoMinute, zonedToUtcMs } from "../time";
import { tzDisplayName, tzTimeLabel } from "../tz";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag, type Tone } from "../ui";
import { expiredLine, openedLine, rangeLine, revokedLine, revokeTitle, SHARE_COPY as C, validUntilLine , useShareCopy, rangeHint, nowValidLine} from "../../share/copy";
import { Chips, ConfirmSheet, CopyButton, Lines, PanelSheet, Seg, Svg } from "./m3ui";
import { dedupeIds, expiresAtOk, expiryAfterDays, SHARE_DEFAULT_EXPIRY_DAYS, titleOk, userIdsOk } from "./shareRules";

/** v1.14: list separator and sentence stop follow the interface language. */
const listSep = () => (getActiveLocale() === "en-GB" || getActiveLocale() === "hi" ? ", " : "、");
const endStop = () => (getActiveLocale() === "en-GB" ? "." : getActiveLocale() === "hi" ? "।" : "。");

export const sharePagesHref = "#/share-pages";

type Filter = "all" | SharePageStatus;
const filterOptions = () => [
  ["all", C.all],
  ["active", C.active],
  ["expired", C.expired],
  ["revoked", C.revoked],
] as const;
const statusTag = (): Record<SharePageStatus, { text: string; tone: Tone }> => ({
  active: { text: C.active, tone: "ok" },
  expired: { text: C.expired, tone: "warn" },
  revoked: { text: C.revoked, tone: "mute" },
});

type SheetState =
  | { kind: "create" }
  | { kind: "edit"; page: SharePageItem }
  | { kind: "revoke"; page: SharePageItem }
  | null;

function CopyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" />
      <path d="M5 15H4V4h11v1" />
    </svg>
  );
}

function ExtIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 5h5v5" />
      <path d="M10 14L19 5" />
      <path d="M19 13v6H5V5h6" />
    </svg>
  );
}

/** 26a / 26b / 28b + v112-39a / 39b: share page list with permanent links, showPhotos toggle, create, edit and revoke. */
export function SharePagesPage() {
  useShareCopy();
  const env = useEnv();
  const [filter, setFilter] = useState<Filter>("all");
  const [items, setItems] = useState<SharePageItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [pages, us, pr] = await Promise.all([
        env.admin.sharePages(filter === "all" ? undefined : filter),
        env.admin.users(),
        env.admin.projects().catch(() => ({ projects: [] as Project[] })),
      ]);
      setItems(pages.items);
      setCursor(pages.nextCursor);
      setUsers(us.items);
      setProjects(pr.projects);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  }, [env, filter]);
  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  const more = async () => {
    if (!cursor) return;
    try {
      const p = await env.admin.sharePages(filter === "all" ? undefined : filter, cursor);
      setItems((cur) => [...(cur ?? []), ...p.items]);
      setCursor(p.nextCursor);
    } catch (e) {
      const t = pageErrorText(e);
      if (t) setError(t);
    }
  };

  const listEmpty = filter === "all" && items !== null && items.length === 0 && !error;
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  const tz = env.tz;
  const tzLabel = tzTimeLabel(tz);

  const revoke = async (p: SharePageItem) => {
    setBusy(true);
    setRevokeError(null);
    try {
      await env.admin.revokeSharePage(p.id);
      setSheet(null);
      setNotice(C.revokedNotice);
      await load();
    } catch (e) {
      setRevokeError(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const expiryText = (p: SharePageItem) => {
    if (p.status === "revoked") return revokedLine(p.revokedBy ? names.get(p.revokedBy) : undefined, stampLabel(p.revokedAt ?? p.createdAt, tz), tzLabel);
    if (p.expiresAt === null) return C.never;
    if (p.status === "expired") return expiredLine(stampLabel(p.expiresAt, tz), tzLabel);
    return validUntilLine(stampLabel(p.expiresAt, tz), tzLabel);
  };
  const openedText = (p: SharePageItem) =>
    p.lastAccessedAt ? openedLine(stampLabel(p.lastAccessedAt, tz)) : C.neverOpened;

  return (
    <main className="shell mid">
      <Back href="#/members">{C.backMembers}</Back>
      {notice && (
        <Notice tone="info">
          <span>{notice}</span>
        </Notice>
      )}
      <div className="head row">
        <h1>{C.listTitle}</h1>
        {/* Empty list (26b): the only 「新建展示页」 is inside the empty card (PM 2026-12-18). */}
        {!listEmpty && (
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setNotice(null);
              setSheet({ kind: "create" });
            }}
          >
            {C.create}
          </button>
        )}
      </div>
      <p className="lede">{C.listLine}</p>
      {!(filter === "all" && items?.length === 0 && !error) && <Chips<Filter> label={C.listTitle} value={filter} options={filterOptions()} onChange={setFilter} />}
      {error ? (
        <LoadError text={error} onRetry={() => void load()} />
      ) : items === null ? (
        <Loading />
      ) : items.length === 0 ? (
        <section className="card">
          <div className="empty">
            <h2>{C.emptyList}</h2>
            {filter === "all" && <p className="muted">{C.emptyListLine}</p>}
            {filter === "all" && (
              <button
                type="button"
                className="btn sm empty-cta"
                onClick={() => {
                  setNotice(null);
                  setSheet({ kind: "create" });
                }}
              >
                {C.create}
              </button>
            )}
          </div>
        </section>
      ) : (
        <section className="card">
          <ul className="list">
            {items.map((p) => {
              const tag = statusTag()[p.status];
              const hasLink = p.status === "active" && typeof p.shareUrl === "string" && p.shareUrl.length > 0;
              const isLegacy = p.status === "active" && !hasLink;
              return (
                <li key={p.id} className={p.status === "revoked" ? "stack-m faded" : "stack-m"}>
                  <div className="main">
                    <span className="t">
                      {p.title}
                      <span className="tag-row">
                        <Tag tone={tag.tone}>{tag.text}</Tag>
                        {p.showPhotos && <Tag tone="mute">{C.withPhotosTag}</Tag>}
                      </span>
                    </span>
                    <span className="s meta">
                      <span>{p.userIds.map((id) => names.get(id) ?? C.dash).join(listSep())}</span>
                      <span>{rangeLine(mdLabel(p.from), mdLabel(p.to))}</span>
                    </span>
                    <span className="s meta">
                      {p.projects && p.projects.length > 0 && <span>{C.projectPrefix + p.projects.map((x) => x.name).join(listSep())}</span>}
                      <span>{expiryText(p)}</span>
                      <span>{openedText(p)}</span>
                    </span>
                    {isLegacy && <p className="legacy-note">{C.legacyLinkNote}</p>}
                  </div>
                  {/* A revoked page cannot be brought back (v1.9: PATCH leaves it revoked), so it has no actions. */}
                  {p.status !== "revoked" && (
                    <div className="row-act">
                      {hasLink && (
                        <>
                          <ShareCopyButton text={p.shareUrl!} variant="ghost sm" />
                          <a className="btn ghost sm" href={p.shareUrl!} target="_blank" rel="noopener noreferrer">
                            <ExtIcon />
                            {C.openPreview}
                          </a>
                        </>
                      )}
                      <button type="button" className="btn ghost sm" onClick={() => setSheet({ kind: "edit", page: p })}>
                        {C.edit}
                      </button>
                      {p.status === "active" && (
                        <button
                          type="button"
                          className="btn danger sm"
                          onClick={() => {
                            setRevokeError(null);
                            setSheet({ kind: "revoke", page: p });
                          }}
                        >
                          {C.revoke}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {cursor && (
            <div className="actions">
              <button type="button" className="btn ghost sm" onClick={() => void more()}>
                {C.loadMore}
              </button>
            </div>
          )}
        </section>
      )}
      {sheet?.kind === "create" && (
        <CreateShareSheet
          users={users}
          projects={projects}
          onClose={() => {
            setSheet(null);
            void load();
          }}
        />
      )}
      {sheet?.kind === "edit" && (
        <EditShareSheet
          page={sheet.page}
          projects={projects}
          onClose={() => {
            setSheet(null);
            void load();
          }}
        />
      )}
      {sheet?.kind === "revoke" && (
        <ConfirmSheet
          title={revokeTitle(sheet.page.title)}
          action={C.revoke}
          danger
          busy={busy}
          error={
            revokeError ? (
              <Notice tone="bad">
                <b>{revokeError}</b>
              </Notice>
            ) : undefined
          }
          onConfirm={() => void revoke(sheet.page)}
          onClose={() => setSheet(null)}
        >
          <Lines lines={[C.revokeLine1, C.revokeLine2]} />
        </ConfirmSheet>
      )}
    </main>
  );
}

function Check({ on, onToggle, children, disabled }: { on: boolean; onToggle(): void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className={on ? "chk on" : "chk"} onClick={onToggle} disabled={disabled}>
      <span className="box" aria-hidden="true">
        {on && <Svg d="M5 12.5l4.5 4.5L19 7.5" size={14} />}
      </span>
      {children}
    </button>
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


function ProjectMultiSelect({
  id,
  projects,
  selected,
  onToggle,
}: {
  id: string;
  projects: Project[];
  selected: string[];
  onToggle(pid: string): void;
}) {
  if (projects.length === 0) return null;
  return (
    <div className="fld">
      <span className="lab" id={id}>
        {C.projectsFilterLabel}
      </span>
      <div className="fchips" role="group" aria-labelledby={id}>
        {projects.map((pr) => {
          const on = selected.includes(pr.id);
          return (
            <button
              key={pr.id}
              type="button"
              className={on ? "fchip on" : "fchip"}
              aria-pressed={on}
              onClick={() => onToggle(pr.id)}
            >
              <span className="fchip-box" aria-hidden="true">
                {on && <Svg d="M5 12.5l4.5 4.5L19 7.5" size={14} />}
              </span>
              {pr.name}
            </button>
          );
        })}
      </div>
      <div className="hint">{C.projectsFilterHint}</div>
    </div>
  );
}

/** v1.13: offer active projects, plus archived ones already selected on this share page. */
function shareFilterProjects(projects: Project[], selected: readonly string[]): Project[] {
  return projects.filter((pr) => pr.status !== "archived" || selected.includes(pr.id));
}

/** 27a-27e + v1.12 + v1.13: create a share page (with optional showPhotos toggle and project filter), then show the permanent link. */
function CreateShareSheet({ users, projects, onClose }: { users: UserSummary[]; projects: Project[]; onClose(): void }) {
  const env = useEnv();
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [from, setFrom] = useState(() => localDate(serverNowMs(env), env.tz));
  const [to, setTo] = useState(() => localDate(serverNowMs(env), env.tz));
  const [expiry, setExpiry] = useState<ExpiryChoice>(SHARE_DEFAULT_EXPIRY_DAYS as ExpiryChoice);
  const [showPhotos, setShowPhotos] = useState(false);
  const [pickedProjects, setPickedProjects] = useState<string[]>([]);
  const [errs, setErrs] = useState<{ title?: string; members?: string; range?: string; expiry?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<CreateSharePageResponse | null>(null);

  const submit = async () => {
    const next: typeof errs = {};
    const ids = dedupeIds(picked);
    if (!titleOk(title)) next.title = C.titleInvalid;
    if (!userIdsOk(ids)) next.members = C.membersInvalid;
    if (!from || !to || to < from) next.range = C.rangeInvalid;
    if (Object.keys(next).length) {
      setErrs(next);
      return;
    }
    setErrs({});
    setError(null);
    setBusy(true);
    try {
      const body: CreateSharePageRequest = {
        title: title.trim(),
        userIds: ids,
        from,
        to,
        showPhotos,
        ...(pickedProjects.length > 0 ? { projectIds: pickedProjects } : {}),
      };
      // 30 days is the server default: omit it. 7 and 90 days are sent as whole-minute instants.
      if (expiry === "never") body.expiresAt = null;
      else if (expiry !== SHARE_DEFAULT_EXPIRY_DAYS) body.expiresAt = expiryAfterDays(serverNowMs(env), expiry);
      setMade(await env.admin.createSharePage(body));
    } catch (e) {
      const field = failedField(e);
      if (e instanceof ApiError && e.code === "range_invalid") setErrs({ range: C.rangeInvalid });
      else if (field === "title") setErrs({ title: C.titleInvalid });
      else if (field === "userIds") setErrs({ members: C.membersInvalid });
      else if (field === "expiresAt") setErrs({ expiry: C.expiryInvalid });
      else setError(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    const link = shareLink(made, env.origin);
    return (
      <PanelSheet title={C.create} onClose={onClose}>
        <Notice icon="info">
          <b>{C.createdTitle}</b>
          <span>{C.createdBody}</span>
        </Notice>
        <div className="codebox">
          <span className="small muted">{C.linkKind}</span>
          <span className="codeval url-code">{link}</span>
          <span className="cd">{made.expiresAt === null ? C.never : validUntilLine(stampLabel(made.expiresAt, env.tz), tzTimeLabel(env.tz))}</span>
        </div>
        <div className="actions end">
          <ShareCopyButton text={link} />
          <a className="btn ghost" href={link} target="_blank" rel="noopener noreferrer">
            <ExtIcon />
            {C.openPreview}
          </a>
          <button type="button" className="btn ghost" onClick={onClose}>
            {C.done}
          </button>
        </div>
      </PanelSheet>
    );
  }

  return (
    <Sheet label={C.create} onClose={onClose}>
      <div className="sheet-title">
        <h2>{C.create}</h2>
      </div>
      <form
        className="sheet-form share-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="share-form-body">
          <div className={errs.title ? "fld err" : "fld"}>
            <label htmlFor="sp-title">{C.title}</label>
            <input id="sp-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={errs.title ? true : undefined} aria-describedby="sp-title-note" />
            {errs.title ? <FieldMessage id="sp-title-note">{errs.title}</FieldMessage> : <div className="hint" id="sp-title-note">{C.titleHint}</div>}
          </div>
          <div className={errs.members ? "fld err" : "fld"}>
            <span className="lab">{C.members}</span>
            <div className="chklist" role="group" aria-label={C.members}>
              {users.map((u) => (
                <Check key={u.id} on={picked.includes(u.id)} onToggle={() => setPicked((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))}>
                  <span>{u.displayName}</span>
                  {u.status === "disabled" && <Tag tone="warn">{C.disabled}</Tag>}
                </Check>
              ))}
            </div>
            {errs.members ? <FieldMessage id="sp-members-note">{errs.members}</FieldMessage> : <div className="hint">{C.membersHint}</div>}
          </div>
          <div className="pair">
            <div className="fld">
              <label htmlFor="sp-from">{C.from}</label>
              <input id="sp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className={errs.range ? "fld err" : "fld"}>
              <label htmlFor="sp-to">{C.to}</label>
              <input id="sp-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-invalid={errs.range ? true : undefined} />
              {errs.range && <FieldMessage id="sp-range-note">{errs.range}</FieldMessage>}
            </div>
          </div>
          <div className="hint">{rangeHintText(env.tz)}</div>
          <div className={errs.expiry ? "fld err" : "fld"}>
            <span className="lab">{C.expiry}</span>
            <Seg<ExpiryChoice> label={C.expiry} value={expiry} options={expiryOptions()} onChange={setExpiry} />
            {errs.expiry ? (
              <FieldMessage id="sp-exp-note">{errs.expiry}</FieldMessage>
            ) : (
              expiry !== "never" && (
                <div className="hint">{validUntilLine(stampLabel(expiryAfterDays(serverNowMs(env), expiry), env.tz), tzTimeLabel(env.tz))}{endStop()}</div>
              )
            )}
          </div>
          <div className="fld chk-desc">
            <span className="lab">{C.photoSectionLabel}</span>
            <Check on={showPhotos} onToggle={() => setShowPhotos((v) => !v)}>
              <span>{C.showPhotosToggle}</span>
            </Check>
            <div className="hint">{C.showPhotosHint}</div>
          </div>
          <ProjectMultiSelect
            id="sp-proj"
            projects={shareFilterProjects(projects, pickedProjects)}
            selected={pickedProjects}
            onToggle={(pid) => setPickedProjects((cur) => (cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]))}
          />
          {error && (
            <Notice tone="bad">
              <b>{error}</b>
            </Notice>
          )}
        </div>
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {C.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {C.generate}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

const rangeHintText = (tz: string) => rangeHint(tzDisplayName(tz).city);

/** Copy link button: tick + 「已复制」 for 2 s; the hidden sibling announces it, the button has no role. */
function ShareCopyButton({ text, variant }: { text: string; variant?: string }) {
  const env = useEnv();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const cls = ["btn", variant, state === "done" ? "is-copied" : ""].filter(Boolean).join(" ");
  return (
    <span className="copywrap">
      <button
        type="button"
        className={cls}
        onClick={() => {
          void env.copyText(text).then(
            () => {
              setState("done");
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => setState("idle"), 2000);
            },
            () => setState("failed"),
          );
        }}
      >
        {state === "done" ? <Svg d="M5 12.5l4.5 4.5L19 7.5" size={14} /> : <CopyIcon />}
        {state === "done" ? C.copied : C.copyLink}
      </button>
      <span className="sr-only" role="status">
        {state === "done" ? C.copied : ""}
      </span>
      {state === "failed" && (
        <span className="small muted copyfail" role="status">
          {C.copyFailed}
        </span>
      )}
    </span>
  );
}

/** 27f + v112-39b: edit title, expiry and showPhotos, with permanent shareUrl panel. */
function EditShareSheet({ page, projects, onClose }: { page: SharePageItem; projects: Project[]; onClose(): void }) {
  const env = useEnv();
  const [title, setTitle] = useState(page.title);
  const [never, setNever] = useState(page.expiresAt === null);
  const [showPhotos, setShowPhotos] = useState(Boolean(page.showPhotos));
  const [pickedProjects, setPickedProjects] = useState<string[]>(() => page.projectIds ?? []);
  const base = page.expiresAt ?? expiryAfterDays(serverNowMs(env), SHARE_DEFAULT_EXPIRY_DAYS);
  const [date, setDate] = useState(() => localDate(base, env.tz));
  const [time, setTime] = useState(() => hm(base, env.tz));
  const [errs, setErrs] = useState<{ title?: string; expiry?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const next: typeof errs = {};
    if (!titleOk(title)) next.title = C.titleInvalid;
    let expiresAt: IsoMinute | null | undefined;
    if (never) expiresAt = null;
    else if (date && time) expiresAt = toIsoMinute(zonedToUtcMs(date, time, env.tz));
    const unchangedExpiry = never ? page.expiresAt === null : expiresAt != null && page.expiresAt !== null && Date.parse(expiresAt) === Date.parse(page.expiresAt);
    if (!never && !unchangedExpiry && (expiresAt == null || !expiresAtOk(expiresAt, serverNowMs(env)))) next.expiry = C.expiryInvalid;
    if (Object.keys(next).length) {
      setErrs(next);
      return;
    }
    setErrs({});
    setError(null);
    setBusy(true);
    try {
      const body: PatchSharePageRequest = {};
      if (title.trim() !== page.title) body.title = title.trim();
      if (!unchangedExpiry) body.expiresAt = expiresAt;
      if (showPhotos !== Boolean(page.showPhotos)) body.showPhotos = showPhotos;
      const prevPids = [...(page.projectIds ?? [])].sort().join(",");
      const nextPids = [...pickedProjects].sort().join(",");
      if (prevPids !== nextPids) body.projectIds = pickedProjects;
      if (body.title !== undefined || body.expiresAt !== undefined || body.showPhotos !== undefined || body.projectIds !== undefined) {
        await env.admin.patchSharePage(page.id, body);
      }
      onClose();
    } catch (e) {
      const field = failedField(e);
      if (field === "title") setErrs({ title: C.titleInvalid });
      else if (field === "expiresAt") setErrs({ expiry: C.expiryInvalid });
      else setError(pageErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const current =
    page.expiresAt === null
      ? C.never
      : page.status === "expired"
        ? expiredLine(stampLabel(page.expiresAt, env.tz), tzTimeLabel(env.tz))
        : validUntilLine(stampLabel(page.expiresAt, env.tz), tzTimeLabel(env.tz));

  return (
    <Sheet label={C.editTitle} onClose={onClose} dialogClassName="share-edit-sheet">
      <div className="sheet-title">
        <h2>{C.editTitle}</h2>
      </div>
      <form
        className="sheet-form share-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="share-form-body">
          {page.shareUrl ? (
            <div className="fld">
              <span className="lab">{C.shareLinkLabel}</span>
              <div className="url-panel">
                <span className="url-text" aria-label={C.fullLinkAria}>
                  {page.shareUrl}
                </span>
                <ShareCopyButton text={page.shareUrl} variant="sm" />
              </div>
            </div>
          ) : page.status === "active" ? (
            <p className="legacy-note">{C.legacyLinkNote}</p>
          ) : null}
          <div className={errs.title ? "fld err" : "fld"}>
            <label htmlFor="se-title">{C.title}</label>
            <input id="se-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={errs.title ? true : undefined} />
            {errs.title && <FieldMessage id="se-title-note">{errs.title}</FieldMessage>}
          </div>
          <div className={errs.expiry ? "fld err" : "fld"}>
            <span className="lab">{C.until}</span>
            <div className="pair">
              <input id="se-date" type="date" aria-label={C.until} value={date} disabled={never} onChange={(e) => setDate(e.target.value)} />
              <input id="se-time" type="time" step={60} aria-label={C.until} value={time} disabled={never} onChange={(e) => setTime(e.target.value)} />
            </div>
            <div className="hint">{nowValidLine(current)}</div>
            {errs.expiry && <FieldMessage id="se-exp-note">{errs.expiry}</FieldMessage>}
            <Check on={never} onToggle={() => setNever((n) => !n)}>
              <span>{C.never}</span>
            </Check>
          </div>
          <div className="fld chk-desc">
            <span className="lab">{C.photoSectionLabel}</span>
            <Check on={showPhotos} onToggle={() => setShowPhotos((v) => !v)}>
              <span>{C.showPhotosToggle}</span>
            </Check>
            <div className="hint">{C.showPhotosHint}</div>
          </div>
          <ProjectMultiSelect
            id="se-proj"
            projects={shareFilterProjects(projects, pickedProjects)}
            selected={pickedProjects}
            onToggle={(pid) => setPickedProjects((cur) => (cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]))}
          />
          <p className="muted">{C.editHint}</p>
          {error && (
            <Notice tone="bad">
              <b>{error}</b>
            </Notice>
          )}
        </div>
        <div className="actions end">
          <button type="button" className="btn ghost" onClick={onClose}>
            {C.cancel}
          </button>
          <button type="submit" className="btn" disabled={busy}>
            {C.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

export { CopyButton };
