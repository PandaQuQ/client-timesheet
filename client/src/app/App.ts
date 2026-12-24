import { Show, effect, h, onCleanup, signal, untrack } from "signal-dom";
import type { MeResponse, SessionUser, UserPreferences } from "@shared/contract";
import type { ApiClient } from "../api/client";
import { parseAppDownloadUrl } from "../api/config";
import { createAdminApi } from "../api/admin";
import { createClockApi } from "../api/clock";
import type { ServerClock } from "../api/server-clock";
import { createTimesheetApi } from "../api/timesheet";
import { EditEntry } from "./admin/EditEntry";
import { CodesPage, codesKind } from "./admin/Codes";
import { MemberHours } from "./admin/MemberHours";
import { MemberDetail, MembersPage } from "./admin/Members";
import { SettingsPage } from "./admin/Settings";
import { PositionsPage } from "./admin/Positions";
import { ProjectsPage } from "./admin/Projects";
import { SharePagesPage } from "./admin/SharePages";
import { pendingCount, usePendingCount } from "./admin/pending";
import { ReviewPage } from "./admin/ReviewPage";
import { AccountPage } from "./AccountPage";
import { GuidePage } from "./GuidePage";
import { SettlementsPage } from "./SettlementsPage";
import { SettlementDetailPage } from "./SettlementDetailPage";
import { ClockPage } from "./ClockPage";
import { APP_COPY, accountAriaLabel } from "./copy";
import { provideEnv, type AppEnv } from "./env";
import { pageErrorText } from "./errors";
import { RecordDetail, RecordsPage } from "./RecordsPage";
import { ReimbursementDetail, ReimbursementNew, ReimbursementsPage } from "./Reimbursements";
import { DEFAULT_LEDGER_TZ } from "./time";
import { LoadError, Loading } from "./ui";
import { InstallGuide } from "./PwaInstallUi";
import { initPwa, setAppDownloadUrl, setHarmonyDownloadUrl, setUbuntuDownloadUrl } from "./pwaInstall";
import { applyDocumentLang, noteHash, resolveLocale, useLocale } from "../locale";
import { useGlobalMotion } from "./motion";
import type { LiveText } from "./errors";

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
  | { name: "positions" }
  | { name: "sharePages" }
  | { name: "account" }
  | { name: "guide" }
  | { name: "settlements"; userId?: string; from?: string; to?: string }
  | { name: "settlementDetail"; id: string };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "account") return { name: "account" };
  if (parts[0] === "guide") return { name: "guide" };
  if (parts[0] === "settlements") {
    if (parts[1]) return { name: "settlementDetail", id: parts[1] };
    const q = hash.includes("?") ? new URLSearchParams(hash.slice(hash.indexOf("?") + 1)) : null;
    const userId = q?.get("userId") || undefined;
    const from = q?.get("from") || undefined;
    const to = q?.get("to") || undefined;
    return {
      name: "settlements",
      ...(userId ? { userId } : {}),
      ...(from && to ? { from, to } : {}),
    };
  }
  if (parts[0] === "records") return parts[1] ? { name: "record", id: parts[1] } : { name: "records" };
  if (parts[0] === "reimbursements") {
    if (parts[1] === "new") return { name: "reimbursementNew" };
    return parts[1] ? { name: "reimbursement", id: parts[1] } : { name: "reimbursements" };
  }
  if (parts[0] === "review") return { name: "review" };
  if (parts[0] === "codes") return { name: "codes", kind: codesKind(hash) };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "projects") return { name: "projects" };
  if (parts[0] === "positions") return { name: "positions" };
  if (parts[0] === "share-pages") return { name: "sharePages" };
  if (parts[0] === "members") {
    if (parts[1] && parts[2] === "entries" && parts[3]) return { name: "memberEntry", userId: parts[1], entryId: parts[3] };
    if (parts[1] && parts[2] === "manage") return { name: "memberManage", userId: parts[1] };
    return parts[1] ? { name: "member", userId: parts[1] } : { name: "members" };
  }
  return { name: "clock" };
}

const ADMIN_ROUTES = new Set<Route["name"]>(["review", "members", "member", "memberEntry", "memberManage", "codes", "settings", "projects", "positions", "sharePages"]);

function getEmployeeNav() {
  return [
    { href: "#/", label: APP_COPY.navToday, match: ["clock"], badge: false },
    { href: "#/records", label: APP_COPY.navRecords, match: ["records", "record", "settlements", "settlementDetail"], badge: false },
    { href: "#/reimbursements", label: APP_COPY.navExpenses, match: ["reimbursements", "reimbursementNew", "reimbursement"], badge: false },
  ];
}
function getAdminNav() {
  return [
    { href: "#/", label: APP_COPY.navClock, match: ["clock", "records", "record", "reimbursements", "reimbursementNew", "reimbursement"], badge: false },
    { href: "#/members", label: APP_COPY.navMembers, match: ["members", "member", "memberEntry", "memberManage", "codes", "settings", "projects", "positions", "sharePages", "settlements", "settlementDetail"], badge: false },
    { href: "#/review", label: APP_COPY.navApprovals, match: ["review"], badge: true },
  ];
}

export function Shell({ env, route }: { env: AppEnv; route: Route | (() => Route) }) {
  const getRoute = typeof route === "function" ? route : () => route;
  const isAdmin = () => env.me.user.role === "admin";

  effect(() => {
    if (!isAdmin()) return;
    Promise.all([
      env.admin.pendingChangeRequests().then((r) => r.items.length),
      env.ts.listReimbursements({ status: "submitted" }).then((r) => r.items.length).catch(() => 0),
      env.admin.payRateRequests("pending").then((r) => r.requests.length).catch(() => 0),
    ])
      .then(([a, b, c]) => pendingCount.set(a + b + c))
      .catch(() => pendingCount.set(null));
  });

  const renderPage = (r: Route) => {
    const admin = env.me.user.role === "admin";
    const adminRoute = ADMIN_ROUTES.has(r.name);
    if (!admin && adminRoute) return ClockPage();
    if (admin && r.name === "review") return ReviewPage();
    if (admin && r.name === "members") return MembersPage();
    if (admin && r.name === "member") return MemberHours({ userId: r.userId });
    if (admin && r.name === "memberManage") return MemberDetail({ userId: r.userId });
    if (admin && r.name === "codes") return CodesPage({ kind: r.kind });
    if (admin && r.name === "settings") return SettingsPage();
    if (admin && r.name === "projects") return ProjectsPage();
    if (admin && r.name === "positions") return PositionsPage();
    if (admin && r.name === "sharePages") return SharePagesPage();
    if (admin && r.name === "memberEntry") return EditEntry({ userId: r.userId, entryId: r.entryId });
    if (r.name === "account") return AccountPage();
    if (r.name === "guide") return GuidePage();
    if (r.name === "settlements") return SettlementsPage({ initialUserId: r.userId, initialFrom: r.from, initialTo: r.to });
    if (r.name === "settlementDetail") return SettlementDetailPage({ id: r.id });
    if (r.name === "records") return RecordsPage();
    if (r.name === "record") {
      return admin
        ? EditEntry({ userId: env.me.user.id, entryId: r.id, backHref: "#/records", backLabel: () => APP_COPY.myRecords })
        : RecordDetail({ id: r.id });
    }
    if (r.name === "reimbursements") return ReimbursementsPage();
    if (r.name === "reimbursementNew") return ReimbursementNew();
    if (r.name === "reimbursement") return ReimbursementDetail({ id: r.id });
    return ClockPage();
  };

  return [
    h(
      "header",
      { class: "top" },
      h("div", { class: "brand" }, () => APP_COPY.brand, h("small", () => APP_COPY.brandSub)),
      h(
        "nav",
        { class: "nav", "aria-label": () => APP_COPY.mainNavLabel },
        () => {
          useLocale();
          const r = getRoute();
          const pending = usePendingCount();
          const nav = isAdmin() ? getAdminNav() : getEmployeeNav();
          return nav.map((n) => {
            const on = n.match.includes(r.name);
            return h(
              "a",
              { href: n.href, class: on ? "on" : "", "aria-current": on ? "page" : null },
              n.label,
              n.badge && pending ? h("span", { class: "n" }, String(pending)) : null,
            );
          });
        },
      ),
      h(
        "div",
        { class: "who" },
        h(
          "a",
          {
            class: () => (getRoute().name === "account" ? "nm on" : "nm"),
            href: "#/account",
            "aria-current": () => (getRoute().name === "account" ? "page" : null),
            "aria-label": () => accountAriaLabel(env.me.user.displayName, useLocale()),
          },
          () => env.me.user.displayName,
        ),
      ),
    ),
    () => {
      const r = getRoute();
      return h("div", { class: "route-view" }, untrack(() => provideEnv(env, () => renderPage(r))));
    },
    InstallGuide(),
  ];
}

export interface AppDeps {
  api: ApiClient;
  serverClock: ServerClock;
  now?: () => number;
  hash(): string;
  onHashChange(cb: () => void): () => void;
  navigate(hash: string): void;
  assign?(url: string): void;
  copyText?(text: string): Promise<void>;
  origin?: string;
}

/** Loads GET /api/me (role, ledger timezone, CSRF token) and optional appDownloadUrl from /api/config, then renders the hash route. */
export function App({ deps }: { deps: AppDeps }) {
  initPwa();

  // Non-blocking: wire optional HTTPS appDownloadUrl (APK) and harmonyDownloadUrl (HarmonyOS NEXT HAP) and ubuntuDownloadUrl (Ubuntu Touch .click)
  // from GET /api/config into PWA_CONFIG.
  void deps.api
    .get<unknown>("/api/config")
    .then((raw) => {
      if (raw && typeof raw === "object" && "appDownloadUrl" in raw) {
        setAppDownloadUrl(parseAppDownloadUrl((raw as { appDownloadUrl?: unknown }).appDownloadUrl));
      }
      if (raw && typeof raw === "object" && "harmonyDownloadUrl" in raw) {
        setHarmonyDownloadUrl(parseAppDownloadUrl((raw as { harmonyDownloadUrl?: unknown }).harmonyDownloadUrl));
      }
      if (raw && typeof raw === "object" && "ubuntuDownloadUrl" in raw) {
        setUbuntuDownloadUrl(parseAppDownloadUrl((raw as { ubuntuDownloadUrl?: unknown }).ubuntuDownloadUrl));
      }
    })
    .catch(() => undefined);

  const me = signal<MeResponse | null>(null);
  const error = signal<LiveText | null>(null);
  const hash = signal<string>(deps.hash());
  const unsubHash = deps.onHashChange(() => hash.set(deps.hash()));
  onCleanup(unsubHash);

  const route = () => parseRoute(hash());

  effect(() => {
    noteHash(hash(), route().name === "account");
  });

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const load = () => {
    error.set(null);
    createTimesheetApi(deps.api)
      .me()
      .then((res) => { if (!disposed) me.set(res); })
      .catch((e: unknown) => {
        if (disposed) return;
        const t = pageErrorText(e);
        if (t) error.set(() => pageErrorText(e) ?? "");
      });
  };
  load();

  const ts = createTimesheetApi(deps.api);
  const clock = createClockApi(deps.api);
  const admin = createAdminApi(deps.api);
  const env: AppEnv = {
    ts,
    clock,
    admin,
    serverClock: deps.serverClock,
    now: deps.now ?? (() => Date.now()),
    get me() {
      return me()!;
    },
    get tz() {
      return me()?.ledgerTimezone || DEFAULT_LEDGER_TZ;
    },
    navigate: deps.navigate,
    setLedgerTimezone: (ledgerTimezone: string) => me.update((m) => (m ? { ...m, ledgerTimezone } : m)),
    setPreferences: (preferences: UserPreferences) => me.update((m) => (m ? { ...m, preferences } : m)),
    setUser: (user: SessionUser) => me.update((m) => (m ? { ...m, user: { ...m.user, ...user } } : m)),
    signedOut: () => (deps.assign ?? ((u: string) => window.location.assign(u)))("/login?reason=signed_out"),
    copyText: deps.copyText ?? ((t: string) => navigator.clipboard.writeText(t)),
    origin: deps.origin ?? window.location.origin,
  };

  useGlobalMotion();

  effect(() => {
    const m = me();
    if (m) applyDocumentLang(resolveLocale(m.preferences?.locale ?? "auto"));
  });

  effect(() => {
    const m = me();
    const r = route();
    const formPage =
      r.name === "reimbursementNew" ||
      r.name === "memberEntry" ||
      // #/records/:id is an edit/detail form for admins and employees alike: no bottom nav.
      r.name === "record" ||
      r.name === "settings";
    const hasNav = !!m && !formPage;
    document.body.classList.toggle("has-nav", hasNav);
    document.body.classList.toggle("form-page", formPage);
  });

  return Show({
    when: () => me() !== null,
    children: () => Shell({ env, route }),
    fallback: () => [
      h("header", { class: "top" }, h("div", { class: "brand" }, () => APP_COPY.brand, h("small", () => APP_COPY.brandSub))),
      h(
        "main",
        { class: "shell" },
        Show({
          when: () => error(),
          children: (err) => LoadError({ text: err, onRetry: load }),
          fallback: () => Loading({}),
        }),
      ),
    ],
  });
}

export { APP_COPY };
