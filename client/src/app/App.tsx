import { useCallback, useEffect, useMemo, useState } from "react";
import type { MeResponse } from "@shared/contract";
import type { ApiClient } from "../api/client";
import { createClockApi } from "../api/clock";
import type { ServerClock } from "../api/server-clock";
import { createTimesheetApi } from "../api/timesheet";
import { ClockPage } from "./ClockPage";
import { APP_COPY } from "./copy";
import { EnvProvider, type AppEnv } from "./env";
import { pageErrorText } from "./errors";
import { RecordDetail, RecordsPage } from "./RecordsPage";
import { ReimbursementDetail, ReimbursementNew, ReimbursementsPage } from "./Reimbursements";
import { DEFAULT_LEDGER_TZ } from "./time";
import { LoadError, Loading } from "./ui";

export type Route =
  | { name: "clock" }
  | { name: "records" }
  | { name: "record"; id: string }
  | { name: "reimbursements" }
  | { name: "reimbursementNew" }
  | { name: "reimbursement"; id: string };

/**
 * Client routes live in the hash: the server only serves the app HTML at "/" (server/security-headers.ts
 * entryForPath), so a path such as /records would be a 404 on reload.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "records") return parts[1] ? { name: "record", id: parts[1] } : { name: "records" };
  if (parts[0] === "reimbursements") {
    if (parts[1] === "new") return { name: "reimbursementNew" };
    return parts[1] ? { name: "reimbursement", id: parts[1] } : { name: "reimbursements" };
  }
  return { name: "clock" };
}

const EMPLOYEE_NAV = [
  { href: "#/", label: "今天", match: ["clock"] },
  { href: "#/records", label: "记录", match: ["records", "record"] },
  { href: "#/reimbursements", label: "报销", match: ["reimbursements", "reimbursementNew", "reimbursement"] },
];
/** Admin: 打卡 (10e). Members, codes, approvals and share pages arrive with their own screens. */
const ADMIN_NAV = [{ href: "#/", label: "打卡", match: ["clock"] }];

export function Shell({ env, route }: { env: AppEnv; route: Route }) {
  const isAdmin = env.me.user.role === "admin";
  const nav = isAdmin ? ADMIN_NAV : EMPLOYEE_NAV;
  const employeeOnly = route.name !== "clock";
  let page;
  if (isAdmin && employeeOnly) page = <ClockPage />;
  else if (route.name === "records") page = <RecordsPage />;
  else if (route.name === "record") page = <RecordDetail id={route.id} />;
  else if (route.name === "reimbursements") page = <ReimbursementsPage />;
  else if (route.name === "reimbursementNew") page = <ReimbursementNew />;
  else if (route.name === "reimbursement") page = <ReimbursementDetail id={route.id} />;
  else page = <ClockPage />;
  return (
    <EnvProvider env={env}>
      <header className="top">
        <div className="brand">
          工时账本<small>团队版</small>
        </div>
        {nav.length > 1 && (
          <nav className="nav" aria-label="主导航">
            {nav.map((n) => {
              const on = n.match.includes(route.name);
              return (
                <a key={n.href} href={n.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
                  {n.label}
                </a>
              );
            })}
          </nav>
        )}
        <div className="who">
          <span className="nm">{env.me.user.displayName}</span>
        </div>
      </header>
      {page}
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
}

/** Loads GET /api/me (role, ledger timezone, CSRF token), then renders the hash route. */
export function App({ deps }: { deps: AppDeps }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState(deps.hash());
  useEffect(() => deps.onHashChange(() => setHash(deps.hash())), [deps]);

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
        serverClock: deps.serverClock,
        now: deps.now ?? (() => Date.now()),
        me,
        tz: me.ledgerTimezone || DEFAULT_LEDGER_TZ,
        navigate: deps.navigate,
      },
    [me, deps],
  );

  const route = parseRoute(hash);
  const formPage = route.name === "reimbursementNew";
  const hasNav = !!me && me.user.role !== "admin" && !formPage;
  useEffect(() => {
    document.body.classList.toggle("has-nav", hasNav);
    document.body.classList.toggle("form-page", formPage);
  }, [hasNav, formPage]);

  if (!env)
    return (
      <>
        <header className="top">
          <div className="brand">
            工时账本<small>团队版</small>
          </div>
        </header>
        <main className="shell">{error ? <LoadError text={error} onRetry={load} /> : <Loading />}</main>
      </>
    );
  return <Shell env={env} route={route} />;
}

export { APP_COPY };
