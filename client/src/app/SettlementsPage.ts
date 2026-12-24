import { Show, effect, h, onCleanup, signal } from "signal-dom";
import type {
  CurrencyMinorTotals,
  Id,
  SettlementPreviewResponse,
  SettlementRecord,
  UserSummary,
} from "@shared/contract";
import { SETTLEMENT_MAX_RANGE_DAYS, SETTLEMENT_NOTE_MAX } from "@shared/contract";
const newIdempotencyKey = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `settle-${Date.now()}-${Math.random().toString(36).slice(2)}`);
import { getActiveLocale, useLocale } from "../locale";
import { CustomRangeFields } from "./CustomRangeFields";
import { Chips, HoldButton } from "./admin/m3ui";
import { serverToday, useEnv } from "./env";
import { isRedirecting, pageErrorText, type LiveText } from "./errors";
import { presetRange, RANGE_COPY, validateRange, type DateRange, type HistoryRange } from "./historyRange";
import { settlementCopy } from "./settlementCopy";
import { v282Copy } from "./payRatesCopy";
import { fmtMinutes, stampLabel } from "./time";
import { Back, LoadError, Loading, money, Notice, Tag } from "./ui";

export const settlementsHref = (userId?: string) =>
  userId ? "#/settlements?userId=" + encodeURIComponent(userId) : "#/settlements";

export const settlementDetailHref = (id: string) =>
  "#/settlements/" + encodeURIComponent(id);

export const settlementsRangeHref = (from: string, to: string) =>
  `#/settlements?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

interface StoredSettlementsView {
  range: Range;
  custom?: DateRange;
  memberMode?: "all" | "pick";
  selectedUserIds?: Id[];
  projectFilter?: string;
  showUndone?: boolean;
}

const VALID_SETTLE_RANGES: readonly Range[] = ["week", "lastWeek", "month", "lastMonth", "custom"];

function settlementsViewKey(userId: string): string {
  return "ct:settlements:view:" + userId;
}

function loadSettlementsView(userId: string): StoredSettlementsView | null {
  try {
    const raw = window.sessionStorage.getItem(settlementsViewKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSettlementsView>;
    if (!parsed || typeof parsed !== "object" || !parsed.range || !VALID_SETTLE_RANGES.includes(parsed.range)) {
      return null;
    }
    let custom: DateRange | undefined;
    if (
      parsed.custom &&
      typeof parsed.custom.from === "string" &&
      typeof parsed.custom.to === "string" &&
      !validateRange(parsed.custom.from, parsed.custom.to)
    ) {
      custom = { from: parsed.custom.from, to: parsed.custom.to };
    }
    return {
      range: parsed.range,
      custom,
      memberMode: parsed.memberMode === "pick" ? "pick" : parsed.memberMode === "all" ? "all" : undefined,
      selectedUserIds: Array.isArray(parsed.selectedUserIds)
        ? parsed.selectedUserIds.filter((x): x is Id => typeof x === "string")
        : undefined,
      projectFilter: typeof parsed.projectFilter === "string" ? parsed.projectFilter : undefined,
      showUndone: typeof parsed.showUndone === "boolean" ? parsed.showUndone : undefined,
    };
  } catch {
    return null;
  }
}

function saveSettlementsView(userId: string, state: StoredSettlementsView): void {
  try {
    window.sessionStorage.setItem(settlementsViewKey(userId), JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

type Range = Exclude<HistoryRange, "all">;
const rangeOf = (r: Range, today: string): DateRange => presetRange(r, today) ?? presetRange("month", today)!;

function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + "T00:00:00Z");
  const b = Date.parse(to + "T00:00:00Z");
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.floor((b - a) / 86400000) + 1;
}

export function formatCurrencies(map: CurrencyMinorTotals, emptyText: string): string {
  const entries = Object.entries(map).filter(([, minor]) => minor !== 0);
  if (entries.length === 0) return emptyText;
  return entries.map(([ccy, minor]) => money(minor, ccy)).join(" / ");
}

export function triggerDownload(blob: Blob, filename: string) {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SettlementsPage({
  initialUserId,
  initialFrom,
  initialTo,
}: { initialUserId?: string; initialFrom?: string; initialTo?: string } = {}) {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const today = serverToday(env);
  const saved = loadSettlementsView(env.me.user.id);
  const hasExplicitRange = Boolean(initialFrom && initialTo && !validateRange(initialFrom, initialTo));

  const startMode: Range = hasExplicitRange ? "custom" : saved?.range ?? "month";
  const initialRange: DateRange = hasExplicitRange
    ? { from: initialFrom!, to: initialTo! }
    : startMode === "custom" && saved?.custom
      ? saved.custom
      : rangeOf(startMode, today);

  const range = signal<Range>(startMode);
  const applied = signal<DateRange>(initialRange);
  const draft = signal<DateRange>(initialRange);
  const rangeHint = signal<LiveText | null>(null);

  const members = signal<UserSummary[]>([]);
  const selectedUserIds = signal<Id[]>(
    initialUserId ? [initialUserId] : saved?.selectedUserIds ?? [],
  );
  const memberMode = signal<"all" | "pick">(
    initialUserId ? "pick" : saved?.memberMode ?? "all",
  );

  const projects = signal<{ id: Id; name: string }[]>([]);
  const projectFilter = signal<string>(saved?.projectFilter ?? "");

  const preview = signal<SettlementPreviewResponse | null>(null);
  const previewLoading = signal(false);
  const previewError = signal<LiveText | null>(null);

  const note = signal("");
  const actionBusy = signal(false);
  const exportBusy = signal(false);
  const undoBusyId = signal<Id | null>(null);
  const actionNotice = signal<{ tone: "info" | "bad" | "warn"; text: LiveText } | null>(null);

  const history = signal<SettlementRecord[] | null>(null);
  const historyError = signal<LiveText | null>(null);
  const showUndone = signal(saved?.showUndone ?? true);

  let disposed = false;
  let previewSeq = 0;
  let historySeq = 0;
  onCleanup(() => {
    disposed = true;
  });

  effect(() => {
    const r = range();
    const cur = applied();
    saveSettlementsView(env.me.user.id, {
      range: r,
      custom: r === "custom" ? cur : undefined,
      memberMode: isAdmin ? memberMode() : undefined,
      selectedUserIds: isAdmin ? selectedUserIds() : undefined,
      projectFilter: projectFilter() || undefined,
      showUndone: showUndone(),
    });
  });

  const isAdminPickEmpty = () =>
    isAdmin && memberMode() === "pick" && selectedUserIds().length === 0;
  const peekAdminPickEmpty = () =>
    isAdmin && memberMode.peek() === "pick" && selectedUserIds.peek().length === 0;

  const buildFilterBody = () => {
    const { from, to } = applied.peek();
    const pid = projectFilter.peek();
    const userIds = isAdmin && memberMode.peek() === "pick" ? selectedUserIds.peek() : undefined;
    return {
      from,
      to,
      ...(userIds && userIds.length > 0 ? { userIds } : {}),
      ...(pid ? { projectIds: [pid] } : {}),
    };
  };

  const loadPreview = async () => {
    if (peekAdminPickEmpty()) {
      ++previewSeq;
      previewLoading.set(false);
      previewError.set(null);
      preview.set(null);
      return;
    }
    const { from, to } = applied.peek();
    if (daysBetween(from, to) > SETTLEMENT_MAX_RANGE_DAYS) {
      previewError.set(() => settlementCopy().rangeTooLong);
      preview.set(null);
      return;
    }
    const mine = ++previewSeq;
    previewLoading.set(true);
    previewError.set(null);
    try {
      const body = buildFilterBody();
      const res = isAdmin
        ? await env.admin.previewSettlement(body)
        : await env.ts.previewMySettlement(body);
      if (disposed || mine !== previewSeq) return;
      preview.set(res);
    } catch (e) {
      if (disposed || mine !== previewSeq || isRedirecting(e)) return;
      preview.set(null);
      const text = pageErrorText(e);
      if (text) previewError.set(() => text);
    } finally {
      if (!disposed && mine === previewSeq) previewLoading.set(false);
    }
  };

  const loadHistory = async () => {
    const mine = ++historySeq;
    historyError.set(null);
    try {
      const includeUndone = showUndone.peek();
      const userId = isAdmin && memberMode.peek() === "pick" && selectedUserIds.peek().length === 1
        ? selectedUserIds.peek()[0]
        : undefined;
      const res = isAdmin
        ? await env.admin.listSettlements({ includeUndone, userId, limit: 50 })
        : await env.ts.listMySettlements({ includeUndone, limit: 50 });
      if (disposed || mine !== historySeq) return;
      history.set(res.items);
    } catch (e) {
      if (disposed || mine !== historySeq || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) historyError.set(() => text);
    }
  };

  effect(() => {
    if (isAdmin) {
      void env.admin.users("active").then((r) => {
        if (!disposed) members.set(r.items);
      }).catch(() => {});
      void env.admin.projects().then((r) => {
        if (!disposed) projects.set(r.projects);
      }).catch(() => {});
    } else {
      void env.ts.myProjects({ includeArchived: true }).then((r) => {
        if (!disposed) projects.set(r.projects);
      }).catch(() => {});
    }
  });

  effect(() => {
    applied();
    projectFilter();
    memberMode();
    selectedUserIds();
    void loadPreview();
  });

  effect(() => {
    showUndone();
    memberMode();
    selectedUserIds();
    void loadHistory();
  });

  const pickRange = (r: Range) => {
    range.set(r);
    rangeHint.set(null);
    if (r === "custom") {
      draft.set(applied.peek());
      return;
    }
    const next = rangeOf(r, today);
    draft.set(next);
    applied.set(next);
  };

  const applyCustom = () => {
    const d = draft.peek();
    const err = validateRange(d.from, d.to);
    if (err) {
      rangeHint.set(() => err);
      return;
    }
    if (daysBetween(d.from, d.to) > SETTLEMENT_MAX_RANGE_DAYS) {
      rangeHint.set(() => settlementCopy().rangeTooLong);
      return;
    }
    rangeHint.set(null);
    applied.set({ ...d });
  };

  const toggleMember = (id: Id) => {
    const cur = selectedUserIds.peek();
    if (cur.includes(id)) selectedUserIds.set(cur.filter((x) => x !== id));
    else selectedUserIds.set([...cur, id]);
  };

  const handleConfirm = async () => {
    if (actionBusy.peek()) return;
    if (peekAdminPickEmpty()) {
      actionNotice.set({ tone: "warn", text: () => settlementCopy().pickMembersRequired });
      return;
    }
    actionBusy.set(true);
    actionNotice.set(null);
    try {
      const trimmedNote = note.peek().trim();
      const payload = {
        ...buildFilterBody(),
        ...(trimmedNote ? { note: trimmedNote } : {}),
      };
      const key = newIdempotencyKey();
      if (isAdmin) {
        await env.admin.confirmSettlement(payload, key);
      } else {
        await env.ts.confirmMySettlement(payload, key);
      }
      if (disposed) return;
      note.set("");
      actionNotice.set({ tone: "info", text: () => settlementCopy().confirmDone });
      await Promise.all([loadPreview(), loadHistory()]);
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) actionNotice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) actionBusy.set(false);
    }
  };

  const handleExportRange = async () => {
    if (exportBusy.peek()) return;
    if (peekAdminPickEmpty()) {
      actionNotice.set({ tone: "warn", text: () => settlementCopy().pickMembersRequired });
      return;
    }
    const { from, to } = applied.peek();
    if (daysBetween(from, to) > SETTLEMENT_MAX_RANGE_DAYS) {
      actionNotice.set({ tone: "bad", text: () => settlementCopy().rangeTooLong });
      return;
    }
    exportBusy.set(true);
    actionNotice.set(null);
    try {
      const body = { ...buildFilterBody(), locale: getActiveLocale() };
      const file = isAdmin
        ? await env.admin.exportSettlementZip(body)
        : await env.ts.exportMySettlementZip(body);
      if (disposed) return;
      triggerDownload(file.blob, file.filename ?? `settlement-${from}_${to}.zip`);
      actionNotice.set({ tone: "info", text: () => settlementCopy().exportDone });
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) actionNotice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) exportBusy.set(false);
    }
  };

  const handleDownloadById = async (rec: SettlementRecord) => {
    if (exportBusy.peek()) return;
    exportBusy.set(true);
    actionNotice.set(null);
    try {
      const locale = getActiveLocale();
      const file = isAdmin
        ? await env.admin.exportSettlementByIdZip(rec.id, locale)
        : await env.ts.exportMySettlementByIdZip(rec.id, locale);
      if (disposed) return;
      triggerDownload(file.blob, file.filename ?? `settlement-${rec.from}_${rec.to}.zip`);
      actionNotice.set({ tone: "info", text: () => settlementCopy().exportDone });
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) actionNotice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) exportBusy.set(false);
    }
  };

  const handleUndo = async (rec: SettlementRecord) => {
    const allowed = rec.canUndo ?? isAdmin;
    if (!allowed || undoBusyId.peek()) return;
    undoBusyId.set(rec.id);
    actionNotice.set(null);
    try {
      if (isAdmin) {
        await env.admin.undoSettlement(rec.id, {});
      } else {
        await env.ts.undoMySettlement(rec.id, {});
      }
      if (disposed) return;
      actionNotice.set({ tone: "info", text: () => settlementCopy().undoDone });
      await Promise.all([loadPreview(), loadHistory()]);
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) actionNotice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) undoBusyId.set(null);
    }
  };

  const tz = () => env.tz;

  return h(
    "div",
    { class: "shell mid" },
    h(
      "div",
      { class: "head" },
      Back({
        href: isAdmin ? "#/members" : "#/records",
        children: () => {
          useLocale();
          return isAdmin ? settlementCopy().backToMembers : settlementCopy().backToRecords;
        },
      }),
      h("h1", () => {
        useLocale();
        return isAdmin ? settlementCopy().adminTitle : settlementCopy().memberTitle;
      }),
    ),
    !isAdmin
      ? h("p", { class: "hintline" }, () => {
          useLocale();
          return settlementCopy().memberExportIntro;
        })
      : null,
    () => { const n = actionNotice(); return n ? Notice({ tone: n.tone, children: h("span", n.text) }) : null; },
    // ---- Filter card ----
    h(
      "section",
      { class: "card settle-filter" },
      h("h2", { class: "sec-title" }, () => {
        useLocale();
        return settlementCopy().filterSection;
      }),
      Chips<Range>({
        label: () => { useLocale(); return settlementCopy().rangeLabel; },
        value: range,
        onChange: pickRange,
        options: () => {
          useLocale();
          return [
            ["week", RANGE_COPY.week],
            ["lastWeek", RANGE_COPY.lastWeek],
            ["month", RANGE_COPY.month],
            ["lastMonth", RANGE_COPY.lastMonth],
            ["custom", RANGE_COPY.custom],
          ] as const;
        },
      }),
      Show({
        when: () => range() === "custom",
        children: () =>
          CustomRangeFields({
            from: () => draft().from,
            to: () => draft().to,
            onFrom: (v) => draft.set({ ...draft.peek(), from: v }),
            onTo: (v) => draft.set({ ...draft.peek(), to: v }),
            onApply: applyCustom,
            hint: () => rangeHint()?.() ?? null,
          }),
      }),
      // Project selector
      Show({
        when: () => projects().length > 0,
        children: () =>
          h(
            "label",
            { class: "field" },
            h("span", { class: "label" }, () => {
              useLocale();
              return settlementCopy().projectLabel;
            }),
            h(
              "select",
              {
                class: "input",
                value: () => projectFilter(),
                onChange: (e: Event) => projectFilter.set((e.target as HTMLSelectElement).value),
              },
              h("option", { value: "" }, () => {
                useLocale();
                return settlementCopy().allProjects;
              }),
              () =>
                projects().map((p) =>
                  h("option", { value: p.id }, p.name),
                ),
            ),
          ),
      }),
      // Admin member selector
      isAdmin
        ? h(
            "div",
            { class: "settle-members-box" },
            Chips<"all" | "pick">({
              label: () => { useLocale(); return settlementCopy().membersLabel; },
              value: memberMode,
              onChange: (m) => memberMode.set(m),
              options: () => {
                useLocale();
                const c = settlementCopy();
                return [
                  ["all", c.allMembers],
                  [
                    "pick",
                    selectedUserIds().length > 0
                      ? `${c.pickMembers} (${selectedUserIds().length})`
                      : c.pickMembers,
                  ],
                ] as const;
              },
            }),
            Show({
              when: () => memberMode() === "pick",
              children: () =>
                h(
                  "div",
                  { class: "settle-member-picks" },
                  () =>
                    members().map((u) => {
                      const active = () => selectedUserIds().includes(u.id);
                      return h(
                        "button",
                        {
                          type: "button",
                          class: () => (active() ? "chip on" : "chip"),
                          "aria-pressed": () => (active() ? "true" : "false"),
                          onClick: () => toggleMember(u.id),
                        },
                        () => (active() ? h("span", { class: "chip-check", "aria-hidden": "true" }, "✓") : null),
                        u.displayName,
                      );
                    }),
                ),
            }),
            Show({
              when: () => isAdminPickEmpty(),
              children: () =>
                h("p", { class: "hintline" }, () => {
                  useLocale();
                  return settlementCopy().pickMembersRequired;
                }),
            }),
          )
        : null,
    ),
    // ---- Preview & Confirm card (admin + member self-service) ----
    h(
      "section",
      { class: "card settle-preview" },
          h("h2", { class: "sec-title" }, () => {
            useLocale();
            return settlementCopy().previewTitle;
          }),
          () => { const err = previewError(); return err ? LoadError({ text: err, onRetry: () => void loadPreview() }) : null; },
          Show({
            when: () => previewLoading() && !preview(),
            children: () => Loading({ variant: "list" }),
          }),
          () => {
            const c = () => {
              useLocale();
              return settlementCopy();
            };
            if (isAdminPickEmpty()) {
              return h(
                "div",
                { class: "settle-summary" },
                h("p", { class: "empty" }, () => c().pickMembersRequired),
                h(
                  "div",
                  { class: "row-actions settle-actions" },
                  HoldButton({
                    label: () => c().confirmHold,
                    disabled: () => true,
                    onConfirm: () => {},
                  }),
                  h(
                    "button",
                    {
                      type: "button",
                      class: "btn",
                      disabled: () => true,
                    },
                    () => c().exportZip,
                  ),
                ),
              );
            }
            const pv = preview();
            if (!pv) return null;
            const canConfirm = () =>
              !actionBusy() &&
              !isAdminPickEmpty() &&
              pv.pendingChangeRequestCount === 0 &&
              (pv.totals.selectedTimeEntryCount > 0 || pv.totals.selectedReimbursementCount > 0);
            const pendingMap = pv.totals.pendingReimbursementByCurrency ?? {};
            const hasPending = Object.keys(pendingMap).length > 0;
            const pendingCountTotal = pv.byUser.reduce((acc, u) => acc + (u.pendingReimbursementCount ?? 0), 0);
            const fmtPay = (map: Record<string, number> | undefined, minutes: number, missing?: boolean) => {
              if (map && Object.keys(map).length > 0) return formatCurrencies(map, v282Copy().rateNotSet);
              if (minutes > 0 && missing) return v282Copy().rateNotSet;
              return minutes > 0 ? v282Copy().rateNotSet : c().noReimbursements;
            };
            return h(
              "div",
              { class: "settle-summary" },
              // Top full-width settlement total card
              h(
                "div",
                { class: "settle-total-card", "data-testid": "settlement-total-card" },
                h("span", { class: "label" }, () => { useLocale(); return v282Copy().settlementTotal; }),
                h("strong", { class: "val num", dir: "ltr" }, () => {
                  useLocale();
                  const tot = pv.totals.totalPayableByCurrency;
                  if (tot && Object.keys(tot).length > 0) return formatCurrencies(tot, v282Copy().rateNotSet);
                  if (pv.totals.reimbursementByCurrency && Object.keys(pv.totals.reimbursementByCurrency).length > 0) {
                    return formatCurrencies(pv.totals.reimbursementByCurrency, c().noReimbursements);
                  }
                  return pv.totals.hasMissingRate ? v282Copy().rateNotSet : c().noReimbursements;
                }),
                pv.totals.hasMissingRate
                  ? h("span", { class: "sub" }, () => { useLocale(); return v282Copy().missingRateHint; })
                  : null,
              ),
              // 4-tile amount breakdown (2x2 mobile / 4-col desktop)
              h(
                "div",
                { class: "settle-kpis num" },
                h(
                  "div",
                  { class: "settle-kpi" },
                  h("span", { class: "label" }, () => { useLocale(); return v282Copy().regularPay; }),
                  h("strong", { class: "num", dir: "ltr" }, () => {
                    useLocale();
                    return fmtPay(pv.totals.regularPayByCurrency, pv.totals.regularMinutes, pv.totals.hasMissingRate);
                  }),
                  h("span", { class: "settle-kpi-sub" }, fmtMinutes(pv.totals.regularMinutes)),
                ),
                h(
                  "div",
                  { class: "settle-kpi" },
                  h("span", { class: "label" }, () => { useLocale(); return v282Copy().overtimePay; }),
                  h("strong", { class: "num", dir: "ltr" }, () => {
                    useLocale();
                    return fmtPay(pv.totals.overtimePayByCurrency, pv.totals.overtimeMinutes, pv.totals.hasMissingRate);
                  }),
                  h("span", { class: "settle-kpi-sub" }, fmtMinutes(pv.totals.overtimeMinutes)),
                ),
                h(
                  "div",
                  { class: "settle-kpi" },
                  h("span", { class: "label" }, () => { useLocale(); return v282Copy().approvedExpenses; }),
                  h("strong", { class: "num", dir: "ltr" }, () =>
                    formatCurrencies(pv.totals.reimbursementByCurrency, c().noReimbursements),
                  ),
                  h("span", { class: "settle-kpi-sub" }, () => c().reimbursementsCount(pv.totals.selectedReimbursementCount)),
                ),
                h(
                  "div",
                  { class: "settle-kpi settle-kpi-pending", "data-testid": "pending-reimb-tile" },
                  h("span", { class: "label" }, () => { useLocale(); return v282Copy().pendingExpensesExcluded; }),
                  h("strong", { class: "val num", dir: "ltr" }, () =>
                    formatCurrencies(pendingMap, c().noReimbursements),
                  ),
                  isAdmin && (hasPending || pendingCountTotal > 0)
                    ? h(
                        "a",
                        { class: "settle-kpi-sub", href: "#/review", style: "text-decoration: underline;" },
                        () => { useLocale(); return v282Copy().goToReview; },
                      )
                    : h("span", { class: "settle-kpi-sub" }, () => c().reimbursementsCount(pendingCountTotal)),
                ),
              ),
              h("p", { class: "hintline" }, () => {
                const cc = c();
                return `${cc.entriesCount(pv.totals.selectedTimeEntryCount)} / ${cc.reimbursementsCount(pv.totals.selectedReimbursementCount)} (${cc.multiCurrencyHint})`;
              }),
              isAdmin && pv.byUser.length > 0
                ? h(
                    "div",
                    { class: "settle-by-user" },
                    h("h3", { class: "sub-title" }, () => c().memberBreakdown),
                    ...pv.byUser.map((u) => {
                      const uPending = u.pendingReimbursementByCurrency ?? {};
                      const hasUPending = Object.keys(uPending).length > 0;
                      return h(
                        "div",
                        { class: "settle-user-row" },
                        h(
                          "div",
                          { class: "settle-user-head settle-member-head" },
                          h(
                            "span",
                            { style: "display: inline-flex; align-items: center; gap: 6px;" },
                            h("strong", u.userDisplayName),
                            u.positionName ? Tag({ tone: "mute", children: u.positionName }) : null,
                          ),
                          h("span", { class: "settle-member-total num", dir: "ltr" }, () => {
                            useLocale();
                            if (u.totalPayableByCurrency && Object.keys(u.totalPayableByCurrency).length > 0) {
                              return formatCurrencies(u.totalPayableByCurrency, v282Copy().rateNotSet);
                            }
                            return u.hasMissingRate ? v282Copy().rateNotSet : formatCurrencies(u.reimbursementByCurrency, c().noReimbursements);
                          }),
                        ),
                        h(
                          "div",
                          { class: "settle-user-metrics num" },
                          h("span", () => {
                            useLocale();
                            return `${v282Copy().regularPay} ${fmtPay(u.regularPayByCurrency, u.regularMinutes, u.hasMissingRate)} (${fmtMinutes(u.regularMinutes)})`;
                          }),
                          h("span", () => {
                            useLocale();
                            return `${v282Copy().overtimePay} ${fmtPay(u.overtimePayByCurrency, u.overtimeMinutes, u.hasMissingRate)} (${fmtMinutes(u.overtimeMinutes)})`;
                          }),
                          h("span", () => {
                            useLocale();
                            return `${v282Copy().approvedExpenses} ${formatCurrencies(u.reimbursementByCurrency, c().noReimbursements)}`;
                          }),
                          hasUPending
                            ? h("span", { class: "muted" }, () => {
                                useLocale();
                                return `${v282Copy().pendingExpensesExcluded} ${formatCurrencies(uPending, c().noReimbursements)}`;
                              })
                            : null,
                        ),
                      );
                    }),
                  )
                : pv.totals.selectedTimeEntryCount === 0 && pv.totals.selectedReimbursementCount === 0
                  ? h("p", { class: "empty" }, () => c().previewEmpty)
                  : null,
              h(
                "label",
                { class: "field" },
                h("span", { class: "label" }, () => c().noteLabel),
                h("input", {
                  type: "text",
                  class: "input",
                  maxLength: SETTLEMENT_NOTE_MAX,
                  placeholder: () => c().notePlaceholder,
                  value: () => note(),
                  onInput: (e: Event) => note.set((e.target as HTMLInputElement).value),
                }),
              ),
              h(
                "div",
                { class: "row-actions settle-actions" },
                HoldButton({
                  label: () => c().confirmHold,
                  disabled: () => !canConfirm(),
                  onConfirm: () => void handleConfirm(),
                }),
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn",
                    disabled: () => exportBusy() || isAdminPickEmpty(),
                    onClick: () => void handleExportRange(),
                  },
                  () => (exportBusy() ? c().exportingZip : isAdmin ? c().exportZip : c().exportOwnZip),
                ),
              ),
            );
          },
    ),
    // ---- Settlement history ----
    h(
      "section",
      { class: "card settle-history" },
      h(
        "div",
        { class: "settle-history-head" },
        h("h2", { class: "sec-title" }, () => {
          useLocale();
          return isAdmin ? settlementCopy().historyTitle : settlementCopy().myHistoryTitle;
        }),
        h(
          "label",
          { class: "settle-toggle" },
          h("input", {
            type: "checkbox",
            checked: () => showUndone(),
            onChange: (e: Event) => showUndone.set((e.target as HTMLInputElement).checked),
          }),
          h("span", () => {
            useLocale();
            return settlementCopy().showUndone;
          }),
        ),
      ),
      () => { const err = historyError(); return err ? LoadError({ text: err, onRetry: () => void loadHistory() }) : null; },
      Show({
        when: () => history() === null && !historyError(),
        children: () => Loading({ variant: "list" }),
      }),
      () => { const items = history(); if (!items) return null;
        const c = () => {
          useLocale();
          return settlementCopy();
        };
        if (items.length === 0) return h("p", { class: "empty" }, () => c().historyEmpty);
        return h(
          "div",
          { class: "settle-list" },
          ...items.map((rec) => {
            const undone = Boolean(rec.undoneAt);
            const names = isAdmin ? rec.byUser.map((u) => u.userDisplayName).join(", ") : "";
            const canUndo = rec.canUndo ?? isAdmin;
            return h(
              "article",
              { class: undone ? "settle-row is-undone" : "settle-row" },
              h(
                "div",
                { class: "settle-row-top" },
                h(
                  "a",
                  { class: "settle-row-link num", dir: "ltr", href: settlementDetailHref(rec.id) },
                  `${rec.from} – ${rec.to}`,
                ),
                Tag({
                  tone: undone ? "mute" : "ok",
                  children: () => (undone ? c().statusUndone : c().statusActive),
                }),
              ),
              names ? h("div", { class: "settle-row-names" }, names) : null,
              h(
                "div",
                { class: "settle-row-metrics num" },
                h("span", () => `${c().regularHours} ${fmtMinutes(rec.totals.regularMinutes)}`),
                h("span", () => `${c().overtimeHours} ${fmtMinutes(rec.totals.overtimeMinutes)}`),
                h("span", () =>
                  `${c().reimbursementsLabel} ${formatCurrencies(rec.totals.reimbursementByCurrency, c().noReimbursements)}`,
                ),
              ),
              rec.note ? h("p", { class: "settle-row-note" }, rec.note) : null,
              h(
                "div",
                { class: "settle-row-meta" },
                h("span", () => c().confirmedAt(stampLabel(rec.createdAt, tz()))),
                undone && rec.undoneAt
                  ? h("span", () => c().undoneAt(stampLabel(rec.undoneAt!, tz())))
                  : null,
              ),
              h(
                "div",
                { class: "row-actions settle-row-actions" },
                h(
                  "a",
                  { class: "btn", href: settlementDetailHref(rec.id) },
                  () => c().viewDetail,
                ),
                !undone
                  ? h(
                      "button",
                      {
                        type: "button",
                        class: "btn",
                        disabled: () => exportBusy(),
                        onClick: () => void handleDownloadById(rec),
                      },
                      () => c().downloadZip,
                    )
                  : null,
                !undone && canUndo
                  ? HoldButton({
                      label: () => c().undoHold,
                      danger: true,
                      disabled: () => undoBusyId() !== null,
                      onConfirm: () => void handleUndo(rec),
                    })
                  : null,
              ),
            );
          }),
        );
      },
    ),
  );
}
