import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { ShareResponse, ShareSlice, ShareUser } from "@shared/contract";
import { dayLabel, fmtMinutes, mdLabel, rangeLabel, stampLabel } from "../app/time";
import { tzDisplayName } from "../app/tz";
import { PhotoLightbox, type LightboxItem } from "../components/PhotoLightbox";
import { useSlidingIndicator } from "../components/useSlidingIndicator";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { useLocalLocale, useLocale } from "../locale";
import { fetchShare, sharePhotoUrl, tokenFromPath, type ShareResult } from "./api";
import { generatedLine, rateLimitedMinutes, rangeLine, SHARE_COPY as C, sharePeopleRange, sharePhotoCap, sharePhotoLabel, sharePhotoViewAria, shareSplitNote, tzLine } from "./copy";

type View = { kind: "loading" } | ShareResult;
type PublicPhoto = { id: string; mime: "image/jpeg" | "image/png" | "image/webp" };

function Frame({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) {
  const [locale, chooseLocale] = useLocalLocale();
  return (
    <>
      <header className="top">
        <div className="brand">{C.brand}</div>
        <LanguageSwitcher locale={locale} onChoose={chooseLocale} />
      </header>
      <main className={narrow ? "shell narrow" : "shell share"}>{children}</main>
    </>
  );
}

function Calm({ title, line, action }: { title: string; line?: string; action?: React.ReactNode }) {
  return (
    <Frame narrow>
      <section className="card calm">
        <h1>{title}</h1>
        {line && <p className="muted">{line}</p>}
        {action}
      </section>
    </Frame>
  );
}

function ShareSkeleton() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), 200);
    return () => window.clearTimeout(t);
  }, []);
  if (!shown) return null;
  return (
    <div className="sk-wrap" role="status" aria-busy="true">
      <div className="sk sk-hero" aria-hidden="true" />
      <div className="sk-list" aria-hidden="true">
        <div className="sk-row">
          <span className="sk sk-line w-55" />
          <span className="sk sk-bar" />
        </div>
        <div className="sk-row">
          <span className="sk sk-line w-45" />
          <span className="sk sk-bar" />
        </div>
      </div>
    </div>
  );
}

const bar = (minutes: number, max: number): CSSProperties => ({ "--w": (max > 0 ? Math.round((minutes / max) * 100) : 0) + "%" } as CSSProperties);

function collectPhotos(slices: readonly ShareSlice[]): PublicPhoto[] {
  const seen = new Set<string>();
  const out: PublicPhoto[] = [];
  for (const s of slices) {
    for (const p of s.photos ?? []) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

function SharePhotoStrip({
  photos,
  token,
  onOpen,
}: {
  photos: readonly PublicPhoto[];
  token: string;
  onOpen(items: LightboxItem[], idx: number): void;
}) {
  if (photos.length === 0) return null;
  const items: LightboxItem[] = photos.map((p, idx) => ({
    id: p.id,
    src: sharePhotoUrl(token, p.id),
    label: sharePhotoLabel(idx),
  }));
  return (
    <div className="share-photos" aria-label={C.photoStripLabel}>
      {items.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          className="share-thumb"
          aria-label={sharePhotoViewAria(idx)}
          onClick={() => onOpen(items, idx)}
        >
          <img src={item.src} alt={item.label} loading="lazy" />
        </button>
      ))}
      <span className="share-photo-cap">{sharePhotoCap(photos.length)}</span>
    </div>
  );
}

function Header({ data }: { data: ShareResponse }) {
  const tz = data.page.timezone;
  const city = tzDisplayName(tz).city;
  return (
    <div className="head">
      <h1>{data.page.title}</h1>
      <p className="meta muted">
        <span>{rangeLine(mdLabel(data.page.from), mdLabel(data.page.to))}</span>
        <span>{tzLine(city)}</span>
        <span>{generatedLine(stampLabel(data.page.generatedAt, tz))}</span>
      </p>
      {data.page.projects && data.page.projects.length > 0 && (
        <p className="share-projects">
          <span className="sp-k">{C.projectTagLabel}</span>
          {data.page.projects.map((p, i) => (
            <span key={i} className="ptag">
              {p.name}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function Totals({
  data,
  token,
  onOpenPhotos,
}: {
  data: ShareResponse;
  token: string;
  onOpenPhotos(items: LightboxItem[], idx: number): void;
}) {
  const { users, totals } = data;
  if (totals.grandTotalMinutes === 0)
    return (
      <section className="card">
        <div className="empty">
          <h2>{C.emptyAll}</h2>
          <p className="muted">{C.emptyAllLine}</p>
        </div>
      </section>
    );
  const names = new Map(users.map((u) => [u.key, u.displayName]));
  const max = Math.max(...totals.perUser.map((p) => p.totalMinutes), 0);
  const range = rangeLine(mdLabel(data.page.from), mdLabel(data.page.to));
  const showPhotos = Boolean(data.page.showPhotos);

  const photosByDate = new Map<string, PublicPhoto[]>();
  const projectsByDate = new Map<string, string[]>();
  for (const d of totals.days) {
    const slices: ShareSlice[] = [];
    for (const u of users) {
      const ud = u.days.find((x) => x.date === d.date);
      if (ud) slices.push(...ud.slices);
    }
    if (showPhotos) {
      const list = collectPhotos(slices);
      if (list.length > 0) photosByDate.set(d.date, list);
    }
    const projNames: string[] = [];
    for (const s of slices) {
      if (s.projectName && !projNames.includes(s.projectName)) projNames.push(s.projectName);
    }
    if (projNames.length > 0) projectsByDate.set(d.date, projNames);
  }

  return (
    <>
      <section className="card totals">
        <h2 className="sr-only">{C.perUser}</h2>
        <div className="inv">
          <span className="lbl">{C.grandTotal}</span>
          <span className="grand num">{fmtMinutes(totals.grandTotalMinutes)}</span>
          <span className="sub">
            {sharePeopleRange(users.length, range)}
          </span>
        </div>
        <ul className="list people">
          {users.map((u) => {
            const total = totals.perUser.find((p) => p.key === u.key)?.totalMinutes ?? u.totalMinutes;
            const isLead = max > 0 && total === max;
            return (
              <li key={u.key}>
                <div className="main">
                  <span className="t">{u.displayName}</span>
                </div>
                <div className="end">
                  <span className="hours">{fmtMinutes(total)}</span>
                </div>
                <span className={isLead ? "dbar lead full" : "dbar full"} aria-hidden="true">
                  <i style={bar(total, max)} />
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card">
        <h2>{C.byDay}</h2>
        <div className="daytable" style={{ "--n": users.length } as CSSProperties}>
          <div className="dayhead" aria-hidden="true">
            <span>{C.dateCol}</span>
            {users.map((u) => (
              <span key={u.key} className="hc">
                {u.displayName}
              </span>
            ))}
            <span className="hc">{C.sum}</span>
          </div>
          <ul className="dayrows">
            {totals.days.map((d) => {
              const dayPhotos = showPhotos ? photosByDate.get(d.date) ?? [] : [];
              const dayProjects = projectsByDate.get(d.date) ?? [];
              if (dayPhotos.length > 0 || dayProjects.length > 0) {
                return (
                  <li key={d.date} className="day-block">
                    <div className={d.totalMinutes === 0 ? "dayrow zero" : "dayrow"}>
                      <span className="dd">{dayLabel(d.date)}</span>
                      <span className="ucs">
                        {users.map((u) => {
                          const m = d.byUser[u.key] ?? 0;
                          return (
                            <span key={u.key} className={m === 0 ? "uc z" : "uc"}>
                              <span className="un">{names.get(u.key)}</span> <b>{m === 0 ? C.dash : fmtMinutes(m)}</b>
                            </span>
                          );
                        })}
                      </span>
                      <span className="dt">{fmtMinutes(d.totalMinutes)}</span>
                    </div>
                    {dayProjects.length > 0 && (
                      <div className="day-proj">
                        {dayProjects.map((nm) => (
                          <span key={nm} className="ptag">
                            {nm}
                          </span>
                        ))}
                      </div>
                    )}
                    {dayPhotos.length > 0 && <SharePhotoStrip photos={dayPhotos} token={token} onOpen={onOpenPhotos} />}
                  </li>
                );
              }
              return (
                <li key={d.date} className={d.totalMinutes === 0 ? "dayrow zero" : "dayrow"}>
                  <span className="dd">{dayLabel(d.date)}</span>
                  <span className="ucs">
                    {users.map((u) => {
                      const m = d.byUser[u.key] ?? 0;
                      return (
                        <span key={u.key} className={m === 0 ? "uc z" : "uc"}>
                          <span className="un">{names.get(u.key)}</span> <b>{m === 0 ? C.dash : fmtMinutes(m)}</b>
                        </span>
                      );
                    })}
                  </span>
                  <span className="dt">{fmtMinutes(d.totalMinutes)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </>
  );
}

function sliceText(s: ShareSlice, tz: string) {
  return (
    <span>
      {rangeLabel(s.startedAt, s.endedAt, tz)}
      {s.continuesToNext && <span className="tag mute cont">{C.continuesToNext}</span>}
      {s.continuesFromPrev && <span className="tag mute cont">{C.continuesFromPrev}</span>}
    </span>
  );
}

function UserTab({
  user,
  tz,
  token,
  showPhotos,
  onOpenPhotos,
}: {
  user: ShareUser;
  tz: string;
  token: string;
  showPhotos: boolean;
  onOpenPhotos(items: LightboxItem[], idx: number): void;
}) {
  if (user.days.length === 0 || user.totalMinutes === 0)
    return (
      <section className="card">
        <div className="empty">
          <h2>{C.emptyUser}</h2>
        </div>
      </section>
    );
  const max = Math.max(...user.days.map((d) => d.minutes));
  const split = user.days.some((d) => d.slices.some((s) => s.continuesFromPrev || s.continuesToNext));
  return (
    <section className="card">
      <div className="sumline">
        <span>{C.userTotal}</span>
        <span className="big">{fmtMinutes(user.totalMinutes)}</span>
      </div>
      <ul className="list">
        {user.days.map((d) => {
          const isLead = max > 0 && d.minutes === max;
          const dayPhotos = showPhotos ? collectPhotos(d.slices) : [];
          const dayProjects = [...new Set(d.slices.map((s) => s.projectName).filter((x): x is string => Boolean(x)))];
          return (
            <li key={d.date}>
              <div className="main">
                <span className="t">{dayLabel(d.date)}</span>
                <span className="s meta">
                  {d.slices.map((s, i) => (
                    <span key={i}>{sliceText(s, tz)}</span>
                  ))}
                </span>
                {dayProjects.length > 0 && (
                  <span className="proj-badges">
                    {dayProjects.map((nm) => (
                      <span key={nm} className="ptag">
                        {nm}
                      </span>
                    ))}
                  </span>
                )}
                {dayPhotos.length > 0 && <SharePhotoStrip photos={dayPhotos} token={token} onOpen={onOpenPhotos} />}
              </div>
              <div className="end">
                <span className="hours">{fmtMinutes(d.minutes)}</span>
              </div>
              <span className={isLead ? "dbar lead full" : "dbar full"} aria-hidden="true">
                <i style={bar(d.minutes, max)} />
              </span>
            </li>
          );
        })}
      </ul>
      {split && (
        <div className="split-note">
          <span>{shareSplitNote(tzDisplayName(tz).city)}</span>
        </div>
      )}
    </section>
  );
}

function ShareTabs({ users, activeKey, onSelect }: { users: ShareUser[]; activeKey: string; onSelect(key: string): void }) {
  const ref = useRef<HTMLElement | null>(null);
  useSlidingIndicator(ref, activeKey);
  return (
    <nav ref={ref} className="ptabs utabs" aria-label={C.tabsLabel}>
      <a href="#" className={activeKey === "" ? "on" : undefined} aria-current={activeKey === "" ? "page" : undefined} onClick={() => onSelect("")}>
        {C.totalsTab}
      </a>
      {users.map((u) => (
        <a key={u.key} href={"#" + u.key} className={activeKey === u.key ? "on" : undefined} aria-current={activeKey === u.key ? "page" : undefined} onClick={() => onSelect(u.key)}>
          {u.displayName}
        </a>
      ))}
      <span className="ind" aria-hidden="true" />
    </nav>
  );
}

/** Anonymous, read-only share page at /s/<token> (screens 30-33 + v112-40a). */
export function SharePage({ pathname = window.location.pathname, f }: { pathname?: string; f?: typeof fetch }) {
  useLocale();
  const token = tokenFromPath(pathname);
  const [view, setView] = useState<View>(token ? { kind: "loading" } : { kind: "invalid" });
  const [tab, setTab] = useState<string>(() => window.location.hash.replace(/^#/, ""));
  const [lightbox, setLightbox] = useState<{ items: LightboxItem[]; index: number } | null>(null);

  const load = useCallback(() => {
    if (!token) return;
    setView({ kind: "loading" });
    void fetchShare(token, f).then(setView);
  }, [token, f]);
  useEffect(load, [load]);
  useEffect(() => {
    const cb = () => setTab(window.location.hash.replace(/^#/, ""));
    window.addEventListener("hashchange", cb);
    return () => window.removeEventListener("hashchange", cb);
  }, []);
  useEffect(() => {
    document.body.classList.add("public");
  }, []);

  if (view.kind === "loading") return <Frame><ShareSkeleton /></Frame>;
  if (view.kind === "invalid") return <Calm title={C.invalid} line={C.invalidLine} />;
  if (view.kind === "limited")
    return <Calm title={view.retryAfterSeconds ? rateLimitedMinutes(Math.ceil(view.retryAfterSeconds / 60)) : C.rateLimited} line={C.rateLimitedLine} />;
  if (view.kind === "error") return <Calm title={C.generic} />;

  const data = view.data;
  const user = data.users.find((u) => u.key === tab);
  const openPhotos = (items: LightboxItem[], index: number) => setLightbox({ items, index });

  return (
    <Frame>
      <Header data={data} />
      <ShareTabs users={data.users} activeKey={user ? user.key : ""} onSelect={setTab} />
      <div key={user ? user.key : "totals"} className="fade-in stack">
        {user ? (
          <UserTab
            user={user}
            tz={data.page.timezone}
            token={token ?? ""}
            showPhotos={Boolean(data.page.showPhotos)}
            onOpenPhotos={openPhotos}
          />
        ) : (
          <Totals data={data} token={token ?? ""} onOpenPhotos={openPhotos} />
        )}
      </div>
      {lightbox && (
        <PhotoLightbox
          items={lightbox.items}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}
    </Frame>
  );
}
