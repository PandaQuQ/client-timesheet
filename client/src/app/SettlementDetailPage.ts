import { Show, h, onCleanup, signal } from "signal-dom";
import type { Id, ReimbursementCategory } from "@shared/contract";
import type { SettlementDetailWithLines } from "../api/timesheet";
import { getActiveLocale, useLocale } from "../locale";
import { HoldButton } from "./admin/m3ui";
import { memberEntryHref } from "./admin/ReviewPage";
import { APP_COPY, CATEGORY_LABEL, receiptLine } from "./copy";
import { useEnv } from "./env";
import { isRedirecting, pageErrorText, type LiveText } from "./errors";
import { categoryOptionLabel, formatTripParts, receiptKindPrefix, type ReceiptKind, type TransportMode } from "./reimbursementV210";
import { settlementCopy } from "./settlementCopy";
import { formatCurrencies, settlementsRangeHref, triggerDownload } from "./SettlementsPage";
import { fmtMinutes, stampLabel } from "./time";
import { Back, LoadError, Loading, money, Notice, Tag, workTypeLabel } from "./ui";

export function SettlementDetailPage({ id }: { id: Id }) {
  const env = useEnv();
  const isAdmin = env.me.user.role === "admin";
  const myId = env.me.user.id;
  const tz = () => env.tz;

  const detail = signal<SettlementDetailWithLines | null>(null);
  const loading = signal(true);
  const loadError = signal<LiveText | null>(null);
  const notFound = signal(false);
  const exportBusy = signal(false);
  const undoBusy = signal(false);
  const notice = signal<{ tone: "info" | "bad" | "warn"; text: LiveText } | null>(null);

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    notFound.set(false);
    try {
      const res = isAdmin
        ? await env.admin.getSettlement(id)
        : await env.ts.getMySettlement(id);
      if (disposed) return;
      detail.set(res);
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const status = (e as { status?: number })?.status;
      if (status === 404 || status === 403) {
        notFound.set(true);
      } else {
        const text = pageErrorText(e);
        if (text) loadError.set(() => text);
      }
    } finally {
      if (!disposed) loading.set(false);
    }
  };

  void load();

  const handleDownloadZip = async () => {
    const d = detail.peek();
    if (!d || exportBusy.peek()) return;
    exportBusy.set(true);
    notice.set(null);
    try {
      const locale = getActiveLocale();
      const file = isAdmin
        ? await env.admin.exportSettlementByIdZip(d.settlement.id, locale)
        : await env.ts.exportMySettlementByIdZip(d.settlement.id, locale);
      if (disposed) return;
      triggerDownload(file.blob, file.filename ?? `settlement-${d.settlement.from}_${d.settlement.to}.zip`);
      notice.set({ tone: "info", text: () => settlementCopy().exportDone });
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) notice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) exportBusy.set(false);
    }
  };

  const handleUndo = async () => {
    const d = detail.peek();
    if (!d || undoBusy.peek()) return;
    undoBusy.set(true);
    notice.set(null);
    try {
      if (isAdmin) {
        await env.admin.undoSettlement(d.settlement.id);
      } else {
        await env.ts.undoMySettlement(d.settlement.id);
      }
      if (disposed) return;
      notice.set({ tone: "info", text: () => settlementCopy().undoDone });
      await load();
    } catch (e) {
      if (disposed || isRedirecting(e)) return;
      const text = pageErrorText(e);
      if (text) notice.set({ tone: "bad", text: () => text });
    } finally {
      if (!disposed) undoBusy.set(false);
    }
  };

  const categoryText = (cat: string): string => {
    const known = CATEGORY_LABEL[cat as ReimbursementCategory];
    if (!known) return cat;
    return categoryOptionLabel(cat as ReimbursementCategory, known, getActiveLocale());
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({
      href: "#/settlements",
      children: () => {
        useLocale();
        const cc = settlementCopy();
        return isAdmin ? cc.adminTitle : cc.memberTitle;
      },
    }),
    () => {
      const err = loadError();
      return err ? LoadError({ text: err, onRetry: () => void load() }) : null;
    },
    Show({
      when: () => notFound(),
      children: () =>
        Notice({
          tone: "bad",
          children: () => {
            useLocale();
            return settlementCopy().detailNotFound;
          },
        }),
    }),
    Show({
      when: () => loading() && !detail(),
      children: () => Loading({ variant: "list" }),
    }),
    () => {
      const n = notice();
      return n ? Notice({ tone: n.tone, children: n.text }) : null;
    },
    () => {
      const d = detail();
      if (!d) return null;
      const activeLocale = useLocale();
      const c = () => {
        useLocale();
        return settlementCopy();
      };
      const rec = d.settlement;
      const undone = Boolean(rec.undoneAt);
      const canUndo = !undone && (rec.canUndo ?? isAdmin);
      const timeEntries = d.timeEntries ?? [];
      const reimbursements = d.reimbursements ?? [];

      return h(
        "div",
        { class: "settle-detail" },
        // ---- Header ----
        h(
          "div",
          { class: "head row settle-detail-head" },
          h(
            "div",
            { class: "head" },
            h("h1", { class: "num", dir: "ltr" }, `${rec.from} – ${rec.to}`),
            h(
              "p",
              { class: "lede" },
              () => `${c().createdBy(rec.createdByDisplayName)}  ${c().confirmedAt(stampLabel(rec.createdAt, tz()))}`,
            ),
          ),
          h(
            "div",
            { class: "settle-detail-head-acts" },
            Tag({
              tone: undone ? "mute" : "ok",
              children: () => (undone ? c().statusUndone : c().statusActive),
            }),
            h(
              "a",
              { class: "btn", href: settlementsRangeHref(rec.from, rec.to) },
              () => c().jumpToPeriod,
            ),
          ),
        ),
        undone && rec.undoneAt
          ? Notice({
              tone: "warn",
              children: () => {
                const cc = c();
                const who = rec.undoneByDisplayName ? cc.undoneBy(rec.undoneByDisplayName) + " " : "";
                const reason = rec.undoReason ? ` (${rec.undoReason})` : "";
                return `${who}${cc.undoneAt(stampLabel(rec.undoneAt!, tz()))}${reason}`;
              },
            })
          : null,
        rec.note ? h("p", { class: "settle-row-note" }, rec.note) : null,

        // ---- Summary & Breakdowns ----
        h(
          "section",
          { class: "card settle-detail-card" },
          h("h2", { class: "sec-title" }, () => c().detailTitle),
          h(
            "div",
            { class: "settle-kpis num" },
            h(
              "div",
              { class: "settle-kpi" },
              h("span", { class: "label" }, () => c().regularHours),
              h("strong", { class: "num" }, fmtMinutes(rec.totals.regularMinutes)),
            ),
            h(
              "div",
              { class: "settle-kpi" },
              h("span", { class: "label" }, () => c().overtimeHours),
              h("strong", { class: "num" }, fmtMinutes(rec.totals.overtimeMinutes)),
            ),
            h(
              "div",
              { class: "settle-kpi" },
              h("span", { class: "label" }, () => c().totalHours),
              h("strong", { class: "num" }, fmtMinutes(rec.totals.totalMinutes)),
            ),
            h(
              "div",
              { class: "settle-kpi" },
              h("span", { class: "label" }, () => c().reimbursementsLabel),
              h("strong", { class: "num", dir: "ltr" }, () =>
                formatCurrencies(rec.totals.reimbursementByCurrency, c().noReimbursements),
              ),
            ),
          ),
          h("p", { class: "hintline" }, () => {
            const cc = c();
            return `${cc.entriesCount(rec.totals.selectedTimeEntryCount)} / ${cc.reimbursementsCount(rec.totals.selectedReimbursementCount)} (${cc.multiCurrencyHint})`;
          }),
          rec.byProject.length > 0
            ? h(
                "div",
                { class: "settle-by-user" },
                h("h3", { class: "sub-title" }, () => c().projectBreakdown),
                ...rec.byProject.map((proj) =>
                  h(
                    "div",
                    { class: "settle-user-row" },
                    h("strong", proj.projectName || c().noProject),
                    h(
                      "div",
                      { class: "settle-user-metrics num" },
                      h("span", () => `${c().regularHours} ${fmtMinutes(proj.regularMinutes)}`),
                      h("span", () => `${c().overtimeHours} ${fmtMinutes(proj.overtimeMinutes)}`),
                      h("span", () => `${c().totalHours} ${fmtMinutes(proj.totalMinutes)}`),
                    ),
                  ),
                ),
              )
            : null,
          isAdmin && rec.byUser.length > 0
            ? h(
                "div",
                { class: "settle-by-user" },
                h("h3", { class: "sub-title" }, () => c().memberBreakdown),
                ...rec.byUser.map((u) =>
                  h(
                    "div",
                    { class: "settle-user-row" },
                    h(
                      "div",
                      { class: "settle-user-head" },
                      h("strong", u.userDisplayName),
                      u.positionName ? Tag({ tone: "mute", children: u.positionName }) : null,
                    ),
                    h(
                      "div",
                      { class: "settle-user-metrics num" },
                      h("span", () => `${c().regularHours} ${fmtMinutes(u.regularMinutes)}`),
                      h("span", () => `${c().overtimeHours} ${fmtMinutes(u.overtimeMinutes)}`),
                      h("span", () =>
                        `${c().reimbursementsLabel} ${formatCurrencies(u.reimbursementByCurrency, c().noReimbursements)}`,
                      ),
                    ),
                  ),
                ),
              )
            : null,
          h(
            "div",
            { class: "row-actions settle-actions" },
            !undone
              ? h(
                  "button",
                  {
                    type: "button",
                    class: "btn primary",
                    disabled: () => exportBusy(),
                    onClick: () => void handleDownloadZip(),
                  },
                  () => (exportBusy() ? c().exportingZip : isAdmin ? c().downloadZip : c().exportOwnZip),
                )
              : null,
            canUndo
              ? HoldButton({
                  label: () => c().undoHold,
                  danger: true,
                  disabled: () => undoBusy(),
                  onConfirm: () => void handleUndo(),
                })
              : null,
          ),
        ),

        // ---- Time Entries ----
        h(
          "section",
          { class: "card settle-detail-card" },
          h("h2", { class: "sec-title" }, () => `${c().timeEntriesTitle} (${timeEntries.length})`),
          timeEntries.length === 0
            ? h("p", { class: "empty" }, () => c().timeEntriesEmpty)
            : h(
                "ul",
                { class: "settle-detail-list" },
                ...timeEntries.map((te) => {
                  const href =
                    te.userId === myId
                      ? "#/records/" + encodeURIComponent(te.id)
                      : isAdmin
                        ? memberEntryHref(te.userId, te.id)
                        : null;
                  const topLine = h(
                    "div",
                    { class: "settle-detail-row-top" },
                    h("span", { class: "num" }, te.date),
                    Tag({
                      tone: te.isOvertime ? "warn" : "mute",
                      children: () => workTypeLabel(te.isOvertime),
                    }),
                    te.projectName ? Tag({ tone: "mute", children: te.projectName }) : null,
                    isAdmin ? h("span", { class: "settle-detail-user" }, te.userDisplayName) : null,
                    h("strong", { class: "num settle-detail-end" }, fmtMinutes(te.durationMinutes)),
                  );
                  return h(
                    "li",
                    { class: "settle-detail-item" },
                    href
                      ? h(
                          "a",
                          { class: "settle-detail-anchor", href },
                          topLine,
                          te.note ? h("p", { class: "settle-detail-note" }, te.note) : null,
                        )
                      : h(
                          "div",
                          { class: "settle-detail-static" },
                          topLine,
                          te.note ? h("p", { class: "settle-detail-note" }, te.note) : null,
                        ),
                  );
                }),
              ),
        ),

        // ---- Reimbursements & Receipts ----
        h(
          "section",
          { class: "card settle-detail-card" },
          h("h2", { class: "sec-title" }, () => `${c().reimbursementsTitle} (${reimbursements.length})`),
          reimbursements.length === 0
            ? h("p", { class: "empty" }, () => c().reimbursementsEmpty)
            : h(
                "ul",
                { class: "settle-detail-list" },
                ...reimbursements.map((rb) => {
                  const ownHref = rb.userId === myId ? "#/reimbursements/" + encodeURIComponent(rb.id) : null;
                  const rbV210 = rb as typeof rb & {
                    transportMode?: TransportMode | null;
                    transportFrom?: string | null;
                    transportTo?: string | null;
                  };
                  const tripParts = formatTripParts(rbV210, activeLocale);
                  const tripLine = tripParts
                    ? h(
                        "div",
                        { class: "review-trip-line settle-detail-trip" },
                        tripParts.mode ? h("span", { class: "review-trip-mode" }, tripParts.mode) : null,
                        tripParts.route ? h("span", { class: "review-trip-route" }, tripParts.route) : null,
                      )
                    : null;
                  const headContent = h(
                    "div",
                    { class: "settle-detail-row-top" },
                    h("span", { class: "num" }, rb.expenseDate),
                    Tag({ tone: "mute", children: () => categoryText(rb.category) }),
                    isAdmin ? h("span", { class: "settle-detail-user" }, rb.userDisplayName) : null,
                    h(
                      "strong",
                      { class: "num ltr-iso settle-detail-end", dir: "ltr" },
                      money(rb.amountMinor, rb.currency),
                    ),
                  );
                  return h(
                    "li",
                    { class: "settle-detail-item" },
                    ownHref
                      ? h(
                          "a",
                          { class: "settle-detail-anchor", href: ownHref },
                          headContent,
                          tripLine,
                          rb.description ? h("p", { class: "settle-detail-note" }, rb.description) : null,
                        )
                      : h(
                          "div",
                          { class: "settle-detail-static" },
                          headContent,
                          tripLine,
                          rb.description ? h("p", { class: "settle-detail-note" }, rb.description) : null,
                        ),
                    rb.receipts.length > 0
                      ? h(
                          "div",
                          { class: "receipt-links settle-detail-receipts" },
                          ...rb.receipts.map((f, idx) => {
                            const kindPrefix = receiptKindPrefix((f as typeof f & { kind?: ReceiptKind }).kind, activeLocale);
                            const baseLabel =
                              f.sizeBytes > 0
                                ? receiptLine(
                                    {
                                      mime: (f.mime || "application/pdf") as Parameters<typeof receiptLine>[0]["mime"],
                                      sizeBytes: f.sizeBytes,
                                    },
                                    activeLocale,
                                  )
                                : `${APP_COPY.receiptAttached} #${idx + 1}`;
                            return h(
                              "a",
                              {
                                class: "chip settle-receipt-chip",
                                href: "/api/files/" + encodeURIComponent(f.id),
                                target: "_blank",
                                rel: "noopener noreferrer",
                              },
                              kindPrefix ? `${kindPrefix} ${baseLabel}` : baseLabel,
                            );
                          }),
                        )
                      : null,
                  );
                }),
              ),
        ),
      );
    },
  );
}
