import { Show, h, onCleanup, signal, type Child } from "signal-dom";
import type { ShareResponse, ShareSlice, ShareUser } from "@shared/contract";
import { dayLabel, durationDisplay, fmtMinutes, mdLabel, rangeLabel, stampLabel } from "../app/time";
import { tzDisplayName } from "../app/tz";
import { PhotoLightbox, photoFormatBadge, type LightboxItem } from "../components/PhotoLightbox";
import { useSlidingIndicator } from "../components/useSlidingIndicator";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { getActiveLocale, useLocalLocale, useLocale } from "../locale";
import { exportShareZip, fetchShare, sharePhotoUrl, tokenFromPath, unlockShare, type ShareReimbursement, type ShareResult } from "./api";
import { shareCategoryLabel, shareMimeShort, shareMoney, shareReceiptKindPrefix, shareReimbCopy, shareTripParts } from "./reimbursementsCopy";
import {
  generatedLine,
  rateLimitedMinutes,
  rangeLine,
  SHARE_COPY as C,
  sharePeopleRange,
  sharePhotoCap,
  sharePhotoLabel,
  sharePhotoViewAria,
  shareRetryAfterLine,
  shareSplitNote,
  tzLine,
} from "./copy";

type View = { kind: "loading" } | ShareResult;
type PublicPhoto = NonNullable<ShareSlice["photos"]>[number];

function ShareSkeleton() {
  const shown = signal(false);
  const t = window.setTimeout(() => shown.set(true), 200);
  onCleanup(() => window.clearTimeout(t));
  return Show({
    when: () => shown(),
    children: () =>
      h(
        "div",
        { class: "sk-wrap", role: "status", "aria-busy": "true" },
        h("div", { class: "sk sk-hero", "aria-hidden": "true" }),
        h(
          "div",
          { class: "sk-list", "aria-hidden": "true" },
          h("div", { class: "sk-row" }, h("span", { class: "sk sk-line w-55" }), h("span", { class: "sk sk-bar" })),
          h("div", { class: "sk-row" }, h("span", { class: "sk sk-line w-45" }), h("span", { class: "sk sk-bar" })),
        ),
      ),
  });
}

const bar = (minutes: number, max: number) => ({ "--w": (max > 0 ? Math.round((minutes / max) * 100) : 0) + "%" });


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
    mime: p.mime,
  }));
  return h(
    "div",
    { class: "share-photos", "aria-label": C.photoStripLabel },
    items.map((item, idx) => {
      const broken = signal(false);
      return h(
        "button",
        {
          type: "button",
          class: "share-thumb",
          "aria-label": sharePhotoViewAria(idx),
          onClick: () => onOpen(items, idx),
        },
        () =>
          broken()
            ? h(
                "span",
                { class: "photo-fallback", role: "img", "aria-label": item.label },
                h("span", { class: "photo-fallback-badge" }, photoFormatBadge(item.mime)),
              )
            : h("img", { src: item.src, alt: item.label, loading: "lazy", onError: () => broken.set(true) }),
      );
    }),
    h("span", { class: "share-photo-cap" }, sharePhotoCap(photos.length)),
  );
}

function triggerShareDownload(blob: Blob, filename: string) {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DownloadIcon() {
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
    h("path", { d: "M12 3v12" }),
    h("path", { d: "M7 10l5 5 5-5" }),
    h("path", { d: "M5 20h14" }),
  );
}

type ExportErr =
  | { kind: "disabled" }
  | { kind: "limited"; retryAfterSeconds?: number }
  | { kind: "error" }
  | null;

function Header({
  data,
  token,
  f,
  onLocked,
  onInvalid,
}: {
  data: ShareResponse;
  token: string;
  f?: typeof fetch;
  onLocked(): void;
  onInvalid(): void;
}) {
  const tz = data.page.timezone;
  const city = tzDisplayName(tz).city;
  const allowExport = data.page.allowExport !== false;
  const exportBusy = signal(false);
  const exportErr = signal<ExportErr>(null);

  const onExport = async () => {
    if (exportBusy() || !token) return;
    exportBusy.set(true);
    exportErr.set(null);
    const res = await exportShareZip(token, f);
    exportBusy.set(false);
    if (res.kind === "ok") {
      triggerShareDownload(res.blob, res.filename);
      return;
    }
    if (res.kind === "locked") {
      onLocked();
      return;
    }
    if (res.kind === "invalid") {
      onInvalid();
      return;
    }
    if (res.kind === "disabled") {
      exportErr.set({ kind: "disabled" });
      return;
    }
    if (res.kind === "limited") {
      exportErr.set({ kind: "limited", retryAfterSeconds: res.retryAfterSeconds });
      return;
    }
    exportErr.set({ kind: "error" });
  };

  return h(
    "div",
    { class: "head" },
    h(
      "div",
      { class: "share-head-top" },
      h("h1", { dir: "auto" }, data.page.title),
      allowExport
        ? h(
            "button",
            {
              type: "button",
              class: "btn ghost sm share-export-btn",
              disabled: exportBusy,
              onClick: () => void onExport(),
            },
            DownloadIcon(),
            () => (exportBusy() ? C.exportingZip : C.exportZip),
          )
        : null,
    ),
    h(
      "p",
      { class: "meta muted" },
      h("span", { dir: "ltr", class: "ltr-iso" }, rangeLine(mdLabel(data.page.from), mdLabel(data.page.to))),
      h("span", tzLine(city)),
      h("span", generatedLine(useLocale() === "ur" ? "\u2066" + stampLabel(data.page.generatedAt, tz) + "\u2069" : stampLabel(data.page.generatedAt, tz))),
    ),
    data.page.projects && data.page.projects.length > 0
      ? h(
          "p",
          { class: "share-projects" },
          h("span", { class: "sp-k" }, C.projectTagLabel),
          data.page.projects.map((p) => h("span", { class: "ptag" }, p.name)),
        )
      : null,
    Show({
      when: exportErr,
      children: (err) =>
        h(
          "p",
          { class: "share-export-err", role: "alert" },
          () => {
            useLocale();
            if (err.kind === "disabled") return C.exportDisabled;
            if (err.kind === "limited") {
              return err.retryAfterSeconds
                ? shareRetryAfterLine(err.retryAfterSeconds, "export")
                : C.exportRateLimited;
            }
            return C.exportFailed;
          },
        ),
    }),
  );
}

type LockErr =
  | { kind: "required" }
  | { kind: "wrong" }
  | { kind: "limited"; retryAfterSeconds?: number }
  | { kind: "error" }
  | null;

function ShareLockGate({
  token,
  f,
  onUnlocked,
  onInvalid,
}: {
  token: string;
  f?: typeof fetch;
  onUnlocked(): void;
  onInvalid(): void;
}) {
  const password = signal("");
  const busy = signal(false);
  const err = signal<LockErr>(null);

  const onInput = (e: Event) => {
    password.set((e.target as HTMLInputElement).value);
    if (err()) err.set(null);
  };

  const onSubmit = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    if (!password()) {
      err.set({ kind: "required" });
      return;
    }
    busy.set(true);
    err.set(null);
    const res = await unlockShare(token, password(), f);
    busy.set(false);
    if (res.kind === "ok") {
      password.set("");
      onUnlocked();
      return;
    }
    if (res.kind === "wrong_password") {
      err.set({ kind: "wrong" });
      return;
    }
    if (res.kind === "invalid") {
      onInvalid();
      return;
    }
    if (res.kind === "limited") {
      err.set({ kind: "limited", retryAfterSeconds: res.retryAfterSeconds });
      return;
    }
    err.set({ kind: "error" });
  };

  return h(
    "section",
    { class: "card calm share-lock" },
    h("h1", null, () => C.lockedTitle),
    h("p", { class: "muted" }, () => C.lockedLine),
    h(
      "form",
      { class: "share-lock-form", novalidate: true, onSubmit: (e: Event) => void onSubmit(e) },
      h(
        "div",
        { class: () => (err() ? "fld err" : "fld") },
        h("label", { for: "share-unlock-pw" }, () => C.passwordLabel),
        h("input", {
          id: "share-unlock-pw",
          type: "password",
          autocomplete: "current-password",
          placeholder: () => C.passwordPlaceholder,
          value: password,
          disabled: busy,
          onInput,
          onChange: onInput,
          "aria-invalid": () => (err() ? "true" : undefined),
        }),
      ),
      Show({
        when: err,
        children: (eVal) =>
          h(
            "p",
            { class: "share-lock-err", role: "alert" },
            () => {
              useLocale();
              if (eVal.kind === "required") return C.passwordRequired;
              if (eVal.kind === "wrong") return C.wrongPassword;
              if (eVal.kind === "limited") {
                return eVal.retryAfterSeconds
                  ? shareRetryAfterLine(eVal.retryAfterSeconds, "unlock")
                  : C.rateLimited;
              }
              return C.generic;
            },
          ),
      }),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          { type: "submit", class: "btn", disabled: busy },
          () => (busy() ? C.unlockingBtn : C.unlockBtn),
        ),
      ),
    ),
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
  if (totals.grandTotalMinutes === 0) {
    return h(
      "section",
      { class: "card" },
      h("div", { class: "empty" }, h("h2", C.emptyAll), h("p", { class: "muted" }, C.emptyAllLine)),
    );
  }
  const names = new Map(users.map((u) => [u.key, u.displayName]));
  const max = Math.max(...totals.perUser.map((p) => p.totalMinutes), 0);
  // LRI ... PDI keeps the date range in left-to-right order inside the RTL Urdu sentence.
  const rawRange = rangeLine(mdLabel(data.page.from), mdLabel(data.page.to));
  const range = useLocale() === "ur" ? "\u2066" + rawRange + "\u2069" : rawRange;
  const showPhotos = Boolean(data.page.showPhotos);

  const slicePhotosByDate = new Map<string, Array<{ userName: string; slice: ShareSlice; photos: PublicPhoto[] }>>();
  const projectsByDate = new Map<string, string[]>();
  for (const d of totals.days) {
    const slices: ShareSlice[] = [];
    const groups: Array<{ userName: string; slice: ShareSlice; photos: PublicPhoto[] }> = [];
    for (const u of users) {
      const ud = u.days.find((x) => x.date === d.date);
      if (!ud) continue;
      for (const s of ud.slices) {
        slices.push(s);
        if (showPhotos && s.photos && s.photos.length > 0) {
          groups.push({ userName: u.displayName, slice: s, photos: s.photos });
        }
      }
    }
    if (groups.length > 0) slicePhotosByDate.set(d.date, groups);
    const projNames: string[] = [];
    for (const s of slices) {
      if (s.projectName && !projNames.includes(s.projectName)) projNames.push(s.projectName);
    }
    if (projNames.length > 0) projectsByDate.set(d.date, projNames);
  }

  const renderUserCols = (byUser: Record<string, number>) =>
    h(
      "span",
      { class: "ucs" },
      users.map((u) => {
        const m = byUser[u.key] ?? 0;
        return h(
          "span",
          { class: m === 0 ? "uc z" : "uc" },
          h("span", { class: "un" }, names.get(u.key) ?? ""),
          " ",
          h("b", m === 0 ? C.dash : fmtMinutes(m)),
        );
      }),
    );

  return [
    h(
      "section",
      { class: "card totals" },
      h("h2", { class: "sr-only" }, C.perUser),
      h(
        "div",
        { class: "inv" },
        h("span", { class: "lbl" }, C.grandTotal),
        h("span", { class: "grand num" }, durationDisplay(totals.grandTotalMinutes)),
        h("span", { class: "sub" }, sharePeopleRange(users.length, range)),
      ),
      h(
        "ul",
        { class: "list people" },
        users.map((u) => {
          const total = totals.perUser.find((p) => p.key === u.key)?.totalMinutes ?? u.totalMinutes;
          const isLead = max > 0 && total === max;
          return h(
            "li",
            h("div", { class: "main" }, h("span", { class: "t" }, u.displayName)),
            h("div", { class: "end" }, h("span", { class: "hours" }, fmtMinutes(total))),
            h("span", { class: isLead ? "dbar lead full" : "dbar full", "aria-hidden": "true" }, h("i", { style: bar(total, max) })),
          );
        }),
      ),
    ),
    h(
      "section",
      { class: "card" },
      h("h2", C.byDay),
      h(
        "div",
        { class: "daytable", style: { "--n": String(users.length) } },
        h(
          "div",
          { class: "dayhead", "aria-hidden": "true" },
          h("span", C.dateCol),
          users.map((u) => h("span", { class: "hc" }, u.displayName)),
          h("span", { class: "hc" }, C.sum),
        ),
        h(
          "ul",
          { class: "dayrows" },
          totals.days.map((d) => {
            const sliceGroups = showPhotos ? slicePhotosByDate.get(d.date) ?? [] : [];
            const dayProjects = projectsByDate.get(d.date) ?? [];
            if (sliceGroups.length > 0 || dayProjects.length > 0) {
              return h(
                "li",
                { class: "day-block" },
                h(
                  "div",
                  { class: d.totalMinutes === 0 ? "dayrow zero" : "dayrow" },
                  h("span", { class: "dd" }, dayLabel(d.date)),
                  renderUserCols(d.byUser),
                  h("span", { class: "dt" }, fmtMinutes(d.totalMinutes)),
                ),
                dayProjects.length > 0
                  ? h("div", { class: "day-proj" }, dayProjects.map((nm) => h("span", { class: "ptag" }, nm)))
                  : null,
                sliceGroups.length > 0
                  ? h(
                      "div",
                      { class: "slice-photo-groups" },
                      sliceGroups.map((g) =>
                        h(
                          "div",
                          { class: "slice-photo-group" },
                          h(
                            "div",
                            { class: "slice-photo-meta" },
                            users.length > 1 ? h("span", { class: "slice-photo-user" }, g.userName) : null,
                            sliceText(g.slice, data.page.timezone),
                          ),
                          SharePhotoStrip({ photos: g.photos, token, onOpen: onOpenPhotos }),
                        ),
                      ),
                    )
                  : null,
              );
            }
            return h(
              "li",
              { class: d.totalMinutes === 0 ? "dayrow zero" : "dayrow" },
              h("span", { class: "dd" }, dayLabel(d.date)),
              renderUserCols(d.byUser),
              h("span", { class: "dt" }, fmtMinutes(d.totalMinutes)),
            );
          }),
        ),
      ),
    ),
  ];
}

function sliceText(s: ShareSlice, tz: string) {
  return h(
    "span",
    rangeLabel(s.startedAt, s.endedAt, tz),
    s.isOvertime ? h("span", { class: "tag warn cont" }, C.overtimeTag) : null,
    s.continuesToNext ? h("span", { class: "tag mute cont" }, C.continuesToNext) : null,
    s.continuesFromPrev ? h("span", { class: "tag mute cont" }, C.continuesFromPrev) : null,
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
  if (user.days.length === 0 || user.totalMinutes === 0) {
    return h("section", { class: "card" }, h("div", { class: "empty" }, h("h2", C.emptyUser)));
  }
  const max = Math.max(...user.days.map((d) => d.minutes));
  const split = user.days.some((d) => d.slices.some((s) => s.continuesFromPrev || s.continuesToNext));
  return h(
    "section",
    { class: "card" },
    h("div", { class: "sumline" }, h("span", C.userTotal), h("span", { class: "big" }, durationDisplay(user.totalMinutes))),
    h(
      "ul",
      { class: "list" },
      user.days.map((d) => {
        const isLead = max > 0 && d.minutes === max;
        const dayProjects = [...new Set(d.slices.map((s) => s.projectName).filter((x): x is string => Boolean(x)))];
        return h(
          "li",
          h(
            "div",
            { class: "main" },
            h("span", { class: "t" }, dayLabel(d.date)),
            h(
              "div",
              { class: "slice-list" },
              d.slices.map((s) => {
                const sphotos = showPhotos && s.photos && s.photos.length > 0 ? s.photos : [];
                return h(
                  "div",
                  { class: "slice-item" },
                  h("span", { class: "s meta" }, sliceText(s, tz)),
                  sphotos.length > 0 ? SharePhotoStrip({ photos: sphotos, token, onOpen: onOpenPhotos }) : null,
                );
              }),
            ),
            dayProjects.length > 0
              ? h("span", { class: "proj-badges" }, dayProjects.map((nm) => h("span", { class: "ptag" }, nm)))
              : null,
          ),
          h("div", { class: "end" }, h("span", { class: "hours" }, fmtMinutes(d.minutes))),
          h("span", { class: isLead ? "dbar lead full" : "dbar full", "aria-hidden": "true" }, h("i", { style: bar(d.minutes, max) })),
        );
      }),
    ),
    split ? h("div", { class: "split-note" }, h("span", shareSplitNote(tzDisplayName(tz).city))) : null,
  );
}


function ShareReimbursementsCard({
  items,
  token,
  showPhotos,
  showUser,
}: {
  items: ShareReimbursement[];
  token: string;
  showPhotos: boolean;
  showUser: boolean;
}) {
  if (items.length === 0) return null;
  const locale = getActiveLocale();
  const rc = shareReimbCopy(locale);
  return h(
    "section",
    { class: "card share-reimb-card", "data-share-reimbursements": "" },
    h("div", { class: "sumline" }, h("span", rc.sectionTitle), h("span", { class: "num" }, String(items.length))),
    h(
      "ul",
      { class: "share-reimb-list" },
      items.map((rb) => {
        const trip = shareTripParts(rb, locale);
        const receiptItems = showPhotos && Array.isArray(rb.receiptItems) ? rb.receiptItems : [];
        return h(
          "li",
          { class: "share-reimb-item" },
          h(
            "div",
            { class: "share-reimb-head" },
            h("span", { class: "num share-reimb-date" }, rb.expenseDate),
            h("span", { class: "tag mute share-reimb-cat" }, shareCategoryLabel(rb.category, locale)),
            showUser ? h("span", { class: "share-reimb-user" }, rb.displayName) : null,
            h("strong", { class: "num share-reimb-amt", dir: "ltr" }, shareMoney(rb.amountMinor, rb.currency)),
          ),
          trip
            ? h(
                "div",
                { class: "share-trip-line" },
                trip.mode ? h("span", { class: "share-trip-mode" }, trip.mode) : null,
                trip.route ? h("span", { class: "share-trip-route" }, trip.route) : null,
              )
            : null,
          rb.description ? h("p", { class: "share-reimb-desc" }, rb.description) : null,
          receiptItems.length > 0
            ? h(
                "div",
                { class: "share-reimb-receipts" },
                receiptItems.map((it, idx) => {
                  const prefix = shareReceiptKindPrefix(it.kind, locale);
                  const ext = shareMimeShort(it.mime);
                  const base = ext ? `${rc.receiptLabel} #${idx + 1} (${ext})` : `${rc.receiptLabel} #${idx + 1}`;
                  return h(
                    "a",
                    {
                      class: "share-receipt-chip",
                      href: sharePhotoUrl(token, it.fileId),
                      target: "_blank",
                      rel: "noopener noreferrer",
                    },
                    prefix ? h("span", { class: "share-receipt-kind" }, prefix) : null,
                    h("span", base),
                  );
                }),
              )
            : rb.receiptCount > 0
              ? h("p", { class: "share-reimb-rcount" }, rc.receiptCountText(rb.receiptCount))
              : null,
        );
      }),
    ),
  );
}

function ShareTabs({
  users,
  activeKey,
  onSelect,
}: {
  users: ShareUser[];
  activeKey: () => string;
  onSelect(key: string): void;
}) {
  let refEl: HTMLElement | null = null;
  useSlidingIndicator(() => refEl, activeKey);
  return h(
    "nav",
    {
      ref: (el) => { refEl = el as HTMLElement; },
      class: "ptabs utabs",
      "aria-label": () => C.tabsLabel,
    },
    h(
      "a",
      {
        href: "#",
        class: () => (activeKey() === "" ? "on" : ""),
        "aria-current": () => (activeKey() === "" ? "page" : null),
        onClick: () => onSelect(""),
      },
      () => C.totalsTab,
    ),
    users.map((u) =>
      h(
        "a",
        {
          href: "#" + u.key,
          class: () => (activeKey() === u.key ? "on" : ""),
          "aria-current": () => (activeKey() === u.key ? "page" : null),
          onClick: () => onSelect(u.key),
        },
        u.displayName,
      ),
    ),
    h("span", { class: "ind", "aria-hidden": "true" }),
  );
}

/** Anonymous, read-only share page at /s/<token> (screens 30-33 + v112-40a). */
export function SharePage({ pathname = window.location.pathname, f }: { pathname?: string; f?: typeof fetch } = {}) {
  const [locale, chooseLocale] = useLocalLocale();
  const token = tokenFromPath(pathname);
  const view = signal<View>(token ? { kind: "loading" } : { kind: "invalid" });
  const tab = signal<string>(window.location.hash.replace(/^#/, ""));
  const lightbox = signal<{ items: LightboxItem[]; index: number } | null>(null);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const reload = () => {
    if (!token) return;
    view.set({ kind: "loading" });
    void fetchShare(token, f).then((res) => {
      if (!disposed) view.set(res);
    });
  };

  if (token) {
    void fetchShare(token, f).then((res) => {
      if (!disposed) view.set(res);
    });
  }

  const onHash = () => tab.set(window.location.hash.replace(/^#/, ""));
  window.addEventListener("hashchange", onHash);
  onCleanup(() => window.removeEventListener("hashchange", onHash));

  document.body.classList.add("public");

  const openPhotos = (items: LightboxItem[], index: number) => lightbox.set({ items, index });

  const calm = (title: string, line?: string, action?: Child) =>
    h(
      "section",
      { class: "card calm" },
      h("h1", title),
      line ? h("p", { class: "muted" }, line) : null,
      action ?? null,
    );

  const isNarrow = () => {
    const v = view();
    return v.kind === "locked" || v.kind === "invalid" || v.kind === "limited" || v.kind === "error";
  };

  return [
    h(
      "header",
      { class: "top" },
      h("div", { class: "brand" }, () => C.brand),
      LanguageSwitcher({ locale, onChoose: chooseLocale }),
    ),
    h(
      "main",
      { class: () => (isNarrow() ? "shell narrow" : "shell share") },
      () => {
        useLocale();
        const v = view();
        if (v.kind === "loading") return ShareSkeleton();
        if (v.kind === "locked") {
          return ShareLockGate({
            token: token ?? "",
            f,
            onUnlocked: reload,
            onInvalid: () => view.set({ kind: "invalid" }),
          });
        }
        if (v.kind === "invalid") return calm(C.invalid, C.invalidLine);
        if (v.kind === "limited") {
          return calm(
            v.retryAfterSeconds ? rateLimitedMinutes(Math.ceil(v.retryAfterSeconds / 60)) : C.rateLimited,
            C.rateLimitedLine,
          );
        }
        if (v.kind === "error") return calm(C.generic);

        const data = v.data;
        const activeUser = () => data.users.find((u) => u.key === tab());

        return [
          Header({
            data,
            token: token ?? "",
            f,
            onLocked: () => view.set({ kind: "locked" }),
            onInvalid: () => view.set({ kind: "invalid" }),
          }),
          ShareTabs({ users: data.users, activeKey: () => activeUser()?.key ?? "", onSelect: (k) => tab.set(k) }),
          () => {
            useLocale();
            const user = activeUser();
            const allReimbs = Array.isArray(data.reimbursements) ? data.reimbursements : [];
            const shownReimbs = user ? allReimbs.filter((r) => r.userKey === user.key) : allReimbs;
            return h(
              "div",
              { class: "fade-in stack" },
              user
                ? UserTab({
                    user,
                    tz: data.page.timezone,
                    token: token ?? "",
                    showPhotos: Boolean(data.page.showPhotos),
                    onOpenPhotos: openPhotos,
                  })
                : Totals({ data, token: token ?? "", onOpenPhotos: openPhotos }),
              ShareReimbursementsCard({
                items: shownReimbs,
                token: token ?? "",
                showPhotos: Boolean(data.page.showPhotos),
                showUser: !user && data.users.length > 1,
              }),
            );
          },
          Show({
            when: () => lightbox(),
            children: (lb) =>
              PhotoLightbox({
                items: lb.items,
                initialIndex: lb.index,
                onClose: () => lightbox.set(null),
              }),
          }),
        ];
      },
    ),
  ];
}
