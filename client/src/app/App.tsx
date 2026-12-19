import { useCallback, useEffect, useMemo, useState } from "react";
import type { MeResponse, SessionUser, UserPreferences } from "@shared/contract";
import type { ApiClient } from "../api/client";
import { createAdminApi } from "../api/admin";
import { createClockApi } from "../api/clock";
import type { ServerClock } from "../api/server-clock";
import { createTimesheetApi } from "../api/timesheet";
import { EditEntry } from "./admin/EditEntry";
import { CodesPage, codesKind } from "./admin/Codes";
import { MemberHours } from "./admin/MemberHours";
import { MemberDetail, MembersPage } from "./admin/Members";
import { SettingsPage } from "./admin/Settings";
import { ProjectsPage } from "./admin/Projects";
import { SharePagesPage } from "./admin/SharePages";
import { pendingCount, usePendingCount } from "./admin/pending";
import { ReviewPage } from "./admin/ReviewPage";
import { AccountPage } from "./AccountPage";
import { ClockPage } from "./ClockPage";
import { APP_COPY, accountAriaLabel, useAppCopy } from "./copy";
import { EnvProvider, type AppEnv } from "./env";
import { pageErrorText } from "./errors";
import { RecordDetail, RecordsPage } from "./RecordsPage";
import { ReimbursementDetail, ReimbursementNew, ReimbursementsPage } from "./Reimbursements";
import { DEFAULT_LEDGER_TZ } from "./time";
import { LoadError, Loading } from "./ui";
import { InstallGuide } from "./PwaInstall";
import { initPwa } from "./pwaInstall";
import { applyDocumentLang, noteHash, resolveLocale, useLocale } from "../locale";
import { useGlobalMotion } from "./motion";

export type Route =
  | { name: "clock" }
  | { name: "records" }
  | { name: "record"; id: string }
  | { name: "reimbursements" }
  | { name: "reimbursementNew" }
  | { name: "reimbursement"; id: string }
  | { name: "review" }
  | { name: "members" }
  | { name: "member"; userId: string }
  | { name: "memberEntry"; userId: string; entryId: string }
  | { name: "memberManage"; userId: string }
  | { name: "codes"; kind: "signup" | "password_reset" }
  | { name: "settings" }
  | { name: "projects" }
  | { name: "sharePages" }
  | { name: "account" };

/**
 * Client routes live in the hash: the server only serves the app HTML at "/" (server/security-headers.ts
 * entryForPath), so a path such as /records would be a 404 on reload.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "account") return { name: "account" };
  if (parts[0] === "records") return parts[1] ? { name: "record", id: parts[1] } : { name: "records" };
  if (parts[0] === "reimbursements") {
    if (parts[1] === "new") return { name: "reimbursementNew" };
    return parts[1] ? { name: "reimbursement", id: parts[1] } : { name: "reimbursements" };
  }
  if (parts[0] === "review") return { name: "review" };
  if (parts[0] === "codes") return { name: "codes", kind: codesKind(hash) };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "projects") return { name: "projects" };
  if (parts[0] === "share-pages") return { name: "sharePages" };
  if (parts[0] === "members") {
    if (parts[1] && parts[2] === "entries" && parts[3]) return { name: "memberEntry", userId: parts[1], entryId: parts[3] };
    if (parts[1] && parts[2] === "manage") return { name: "memberManage", userId: parts[1] };
    return parts[1] ? { name: "member", userId: parts[1] } : { name: "members" };
  }
  return { name: "clock" };
}

const ADMIN_ROUTES = new Set<Route["name"]>(["review", "members", "member", "memberEntry", "memberManage", "codes", "settings", "projects", "sharePages"]);

function getEmployeeNav(c: typeof APP_COPY) {
  return [
    { href: "#/", label: c.navToday, match: ["clock"] },
    { href: "#/records", label: c.navRecords, match: ["records", "record"] },
    { href: "#/reimbursements", label: c.navExpenses, match: ["reimbursements", "reimbursementNew", "reimbursement"] },
  ];
}
function getAdminNav(c: typeof APP_COPY) {
  return [
    { href: "#/", label: c.navClock, match: ["clock", "records", "record", "reimbursements", "reimbursementNew", "reimbursement"] },
    { href: "#/members", label: c.navMembers, match: ["members", "member", "memberEntry", "memberManage", "codes", "settings", "projects", "sharePages"] },
    { href: "#/review", label: c.navApprovals, match: ["review"], badge: true },
  ];
}

export function Shell({ env, route }: { env: AppEnv; route: Route }) {
  const c = useAppCopy();
  const activeLocale = useLocale();
  const isAdmin = env.me.user.role === "admin";
  const nav: { href: string; label: string; match: string[]; badge?: boolean }[] = isAdmin ? getAdminNav(c) : getEmployeeNav(c);
  const pending = usePendingCount();
  useEffect(() => {
    if (!isAdmin) return;
    env.admin
      .pendingChangeRequests()
      .then((r) => pendingCount.set(r.items.length))
      .catch(() => pendingCount.set(null));
  }, [env, isAdmin]);
  const adminRoute = ADMIN_ROUTES.has(route.name);
  let page;
  if (!isAdmin && adminRoute) page = <ClockPage />;
  else if (isAdmin && route.name === "review") page = <ReviewPage />;
  else if (isAdmin && route.name === "members") page = <MembersPage />;
  else if (isAdmin && route.name === "member") page = <MemberHours userId={route.userId} />;
  else if (isAdmin && route.name === "memberManage") page = <MemberDetail key={route.userId} userId={route.userId} />;
  else if (isAdmin && route.name === "codes") page = <CodesPage kind={route.kind} />;
  else if (isAdmin && route.name === "settings") page = <SettingsPage />;
  else if (isAdmin && route.name === "projects") page = <ProjectsPage />;
  else if (isAdmin && route.name === "sharePages") page = <SharePagesPage />;
  else if (isAdmin && route.name === "memberEntry") page = <EditEntry userId={route.userId} entryId={route.entryId} />;
  else if (route.name === "account") page = <AccountPage />;
  else if (route.name === "records") page = <RecordsPage />;
  else if (route.name === "record")
    page = isAdmin ? <EditEntry userId={env.me.user.id} entryId={route.id} backHref="#/records" backLabel={APP_COPY.myRecords} /> : <RecordDetail id={route.id} />;
  else if (route.name === "reimbursements") page = <ReimbursementsPage />;
  else if (route.name === "reimbursementNew") page = <ReimbursementNew />;
  else if (route.name === "reimbursement") page = <ReimbursementDetail id={route.id} />;
  else page = <ClockPage />;
  return (
    <EnvProvider env={env}>
      <header className="top">
        <div className="brand">
          {c.brand}<small>{c.brandSub}</small>
        </div>
        {nav.length > 1 && (
          <nav className="nav" aria-label={c.mainNavLabel}>
            {nav.map((n) => {
              const on = n.match.includes(route.name);
              return (
                <a key={n.href} href={n.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
                  {n.label}
                  {n.badge && pending ? <span className="n">{pending}</span> : null}
                </a>
              );
            })}
          </nav>
        )}
        <div className="who">
          <a
            className={route.name === "account" ? "nm on" : "nm"}
            href="#/account"
            aria-current={route.name === "account" ? "page" : undefined}
            aria-label={accountAriaLabel(env.me.user.displayName, activeLocale)}
          >
            {env.me.user.displayName}
          </a>
        </div>
      </header>
      <div key={route.name} className="route-view">
        {page}
      </div>
      <InstallGuide />
    </EnvProvider>
  );
}

export interface AppDeps {
  api: ApiClient;
  serverClock: ServerClock;
  now?: () => number;
  hash(): string;
  onHashChange(cb: () => void): () => void;
  navigate(hash: string): void;
  /** Full-page navigation (location.assign), used to leave the app for /login. */
  assign?(url: string): void;
  copyText?(text: string): Promise<void>;
  origin?: string;
}

/** Loads GET /api/me (role, ledger timezone, CSRF token), then renders the hash route. */
export function App({ deps }: { deps: AppDeps }) {
  useEffect(() => initPwa(), []);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState(deps.hash());
  useEffect(() => deps.onHashChange(() => setHash(deps.hash())), [deps]);
  useEffect(() => {
    noteHash(hash, parseRoute(hash).name === "account");
  }, [hash]);

  const load = useCallback(() => {
    setError(null);
    createTimesheetApi(deps.api)
      .me()
      .then(setMe)
      .catch((e: unknown) => {
        const t = pageErrorText(e);
        if (t) setError(t);
      });
  }, [deps]);
  useEffect(load, [load]);

  const env = useMemo<AppEnv | null>(
    () =>
      me && {
        ts: createTimesheetApi(deps.api),
        clock: createClockApi(deps.api),
        admin: createAdminApi(deps.api),
        serverClock: deps.serverClock,
        now: deps.now ?? (() => Date.now()),
        me,
        tz: me.ledgerTimezone || DEFAULT_LEDGER_TZ,
        navigate: deps.navigate,
        setLedgerTimezone: (ledgerTimezone: string) => setMe((m) => (m ? { ...m, ledgerTimezone } : m)),
        setPreferences: (preferences: UserPreferences) => setMe((m) => (m ? { ...m, preferences } : m)),
        setUser: (user: SessionUser) => setMe((m) => (m ? { ...m, user: { ...m.user, ...user } } : m)),
        signedOut: () => (deps.assign ?? ((u: string) => window.location.assign(u)))("/login?reason=signed_out"),
        copyText: deps.copyText ?? ((t: string) => navigator.clipboard.writeText(t)),
        origin: deps.origin ?? window.location.origin,
      },
    [me, deps],
  );

  const c = useAppCopy();
  const route = parseRoute(hash);
  useGlobalMotion();
  // Signed in: server locale wins; 'auto' (or a backend without v1.11 preferences) follows the browser.
  const signedInLocale = me?.preferences?.locale;
  useEffect(() => {
    if (me) applyDocumentLang(resolveLocale(signedInLocale ?? "auto"));
  }, [me, signedInLocale]);
  // form pages (15a, and the admin edit form 25a/25b) show no bottom nav
  const formPage = route.name === "reimbursementNew" || route.name === "memberEntry" || (me?.user.role === "admin" && route.name === "record") || route.name === "settings";
  const hasNav = !!me && !formPage;
  useEffect(() => {
    document.body.classList.toggle("has-nav", hasNav);
    document.body.classList.toggle("form-page", formPage);
  }, [hasNav, formPage]);

  if (!env)
    return (
      <>
        <header className="top">
          <div className="brand">
            {c.brand}<small>{c.brandSub}</small>
          </div>
        </header>
        <main className="shell">{error ? <LoadError text={error} onRetry={load} /> : <Loading />}</main>
      </>
    );
  return <Shell env={env} route={route} />;
}

export { APP_COPY };
