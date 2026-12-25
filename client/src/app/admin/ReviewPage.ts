import { Show, h, onCleanup, signal } from "signal-dom";
import type { ChangeRequest, PayRateRequest, Reimbursement, TimeEntry, UserSummary } from "@shared/contract";
import { formatMinorMoney, formatRateBrief } from "../PayRatesCard";
import { v282Copy } from "../payRatesCopy";
import { ApiError } from "../../api/errors";
import { useCountdown } from "../../auth/countdown";
import { Fld } from "../ChangeRequestSheet";
import { AttachmentStrip, type AttachmentLike } from "../AttachmentField";
import { APP_COPY, CATEGORY_LABEL, receiptLine, submittedStamp } from "../copy";
import { formatTripParts, type ReimbursementV210 } from "../reimbursementV210";
import { useEnv } from "../env";
import { failedField, isRedirecting, overlapOf, pageErrorText, timeErrorText } from "../errors";
import { dayLabel, fmtMinutes, hm, localDate, mdLabel, rangeLabel, stampLabel } from "../time";
import { Diff, LoadError, Loading, money, Notice, Tag , workTypeLabel } from "../ui";
import { useLocale } from "../../locale";
import {
  ADMIN_COPY,
  diffAfterLabel,
  diffBeforeLabel,
  notApprovedOverlap,
  notApprovedReason,
  rejectHintFor,
  reviewEntryTitle,
  reviewExpenseTitle,
  reviewFallbackTitle,
} from "./copy";
import { pendingCount } from "./pending";
import type { LiveText } from "../errors";

type Target = { kind: "time_entry"; entry: TimeEntry } | { kind: "reimbursement"; reimbursement: Reimbursement } | null;
interface Item {
  cr: ChangeRequest;
  target: Target;
}

export const memberEntryHref = (userId: string, entryId: string) =>
  "#/members/" + encodeURIComponent(userId) + "/entries/" + encodeURIComponent(entryId);

export function nameOf(users: Map<string, UserSummary>, id: string | null): string {
  if (!id) return "—";
  return users.get(id)?.displayName ?? "—";
}

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

function diffRows(cr: ChangeRequest, target: Target, tz: string): { k: string; before: string; after: string }[] {
  const d = cr.proposedDiff;
  const rows: { k: string; before: string; after: string }[] = [];
  if (target?.kind === "time_entry") {
    const e = target.entry;
    if (cr.op === "void") return [{ k: ADMIN_COPY.entryKind, before: rangeLabel(e.startedAt, e.endedAt, tz), after: ADMIN_COPY.voidAfter }];
    const start = typeof d.startedAt === "string" ? d.startedAt : e.startedAt;
    const end = typeof d.endedAt === "string" ? d.endedAt : e.endedAt;
    if (typeof d.startedAt === "string") rows.push({ k: ADMIN_COPY.start, before: hm(e.startedAt, tz), after: hm(d.startedAt, tz) });
    if (typeof d.endedAt === "string") rows.push({ k: ADMIN_COPY.end, before: e.endedAt ? hm(e.endedAt, tz) : "—", after: hm(d.endedAt, tz) });
    if (typeof d.isOvertime === "boolean" && d.isOvertime !== Boolean(e.isOvertime))
      rows.push({ k: APP_COPY.workType, before: workTypeLabel(e.isOvertime), after: workTypeLabel(d.isOvertime) });
    if ("note" in d) rows.push({ k: ADMIN_COPY.note, before: e.note || "—", after: typeof d.note === "string" && d.note ? d.note : "—" });
    if (("startedAt" in d || "endedAt" in d) && end)
      rows.push({ k: ADMIN_COPY.duration, before: fmtMinutes(e.durationMinutes ?? 0), after: fmtMinutes(minutesBetween(start, end)) });
    return rows;
  }
  if (target?.kind === "reimbursement") {
    const r = target.reimbursement;
    if (cr.op === "void") return [{ k: ADMIN_COPY.reimbursementKind, before: money(r.amountMinor, r.currency), after: ADMIN_COPY.voidAfter }];
    if (typeof d.category === "string" && d.category !== r.category && d.category in CATEGORY_LABEL)
      rows.push({ k: ADMIN_COPY.categoryLabel, before: CATEGORY_LABEL[r.category], after: CATEGORY_LABEL[d.category as keyof typeof CATEGORY_LABEL] });
    if (typeof d.amountMinor === "number")
      rows.push({ k: ADMIN_COPY.amountLabel, before: money(r.amountMinor, r.currency), after: money(d.amountMinor, typeof d.currency === "string" ? d.currency : r.currency) });
    if (typeof d.expenseDate === "string") rows.push({ k: ADMIN_COPY.dateLabel, before: mdLabel(r.expenseDate), after: mdLabel(d.expenseDate) });
    if (typeof d.description === "string") rows.push({ k: ADMIN_COPY.descriptionLabel, before: r.description, after: d.description });
  }
  return rows;
}

function titleOf(item: Item, who: string, tz: string): string {
  const t = item.target;
  if (t?.kind === "time_entry") return reviewEntryTitle(who, dayLabel(localDate(t.entry.startedAt, tz)));
  if (t?.kind === "reimbursement") return reviewExpenseTitle(who, mdLabel(t.reimbursement.expenseDate));
  return reviewFallbackTitle(who, item.cr.targetKind === "time_entry");
}

type CardNotice =
  | { kind: "targetChanged" }
  | { kind: "overlap"; conflicting: { id: string; startedAt: string; endedAt: string | null } }
  | { kind: "voided" }
  | { kind: "notPending" }
  | { kind: "text"; text: LiveText };

function RequestCard({ item, users, onDone, onRefresh }: { item: Item; users: Map<string, UserSummary>; onDone(id: string): void; onRefresh(): void }) {
  const env = useEnv();
  const { cr, target } = item;
  const self = cr.requesterId === env.me.user.id;
  const who = () => nameOf(users, cr.requesterId) + (self ? ADMIN_COPY.you : "");
  const rejecting = signal(false);
  const note = signal("");
  const noteError = signal<LiveText | undefined>(undefined);
  const notice = signal<CardNotice | null>(null);
  const busy = signal(false);
  const selfRefused = signal(false);
  const countdown = useCountdown(env.now);

  const fail = (e: unknown) => {
    if (isRedirecting(e)) return;
    const conflicting = overlapOf(e);
    const field = failedField(e);
    if (conflicting) notice.set({ kind: "overlap", conflicting });
    else if (e instanceof ApiError && e.is("target_changed")) notice.set({ kind: "targetChanged" });
    else if (field === "status") notice.set({ kind: "voided" });
    else if (e instanceof ApiError && e.is("change_request_not_pending")) notice.set({ kind: "notPending" });
    else if (e instanceof ApiError && e.is("self_approval_forbidden")) selfRefused.set(true);
    else if (e instanceof ApiError && e.is("too_many_attempts")) countdown.start(e.retryAfterSeconds);
    else if (field === "startedAt" || field === "endedAt") notice.set({ kind: "text", text: () => notApprovedReason(timeErrorText(e), useLocale()) });
    else notice.set({ kind: "text", text: () => pageErrorText(e) ?? APP_COPY.generic });
  };

  const approve = async () => {
    busy.set(true);
    notice.set(null);
    try {
      await env.admin.approve(cr.id);
      onDone(cr.id);
    } catch (e) {
      fail(e);
    } finally {
      busy.set(false);
    }
  };

  const reject = async (ev: Event) => {
    ev.preventDefault();
    if (!note.peek().trim()) {
      noteError.set(() => ADMIN_COPY.rejectNoteRequired);
      return;
    }
    noteError.set(undefined);
    busy.set(true);
    notice.set(null);
    try {
      await env.admin.reject(cr.id, { note: note.peek().trim() });
      onDone(cr.id);
    } catch (e) {
      if (failedField(e) === "note") noteError.set(() => ADMIN_COPY.rejectNoteRequired);
      else fail(e);
    } finally {
      busy.set(false);
    }
  };

  const targetUser =
    target?.kind === "time_entry" ? target.entry.userId : target?.kind === "reimbursement" ? target.reimbursement.userId : cr.requesterId;

  return h(
    "div",
    { class: "card req", "data-testid": "cr-" + cr.id },
    h(
      "div",
      { class: "meta" },
      h(
        "div",
        { class: "who2" },
        h("h2", () => titleOf(item, who(), env.tz)),
        h("span", { class: "muted small" }, () => submittedStamp(stampLabel(cr.createdAt, env.tz))),
        target?.kind === "reimbursement"
          ? h(
              "span",
              { class: "muted small" },
              () => CATEGORY_LABEL[target.reimbursement.category],
              h("span", { class: "gap-sep" }, () => (target.reimbursement.receipt ? receiptLine(target.reimbursement.receipt) : APP_COPY.noReceipt)),
            )
          : null,
      ),
      Tag({ tone: "warn", children: () => ADMIN_COPY.pendingTag }),
    ),
    () => {
      useLocale();
      const rows = diffRows(cr, target, env.tz);
      if (rows.length === 0) return null;
      return h(
        "div",
        { class: "diffs" },
        rows.map((r) => Diff({ beforeLabel: diffBeforeLabel(r.k), before: r.before, afterLabel: diffAfterLabel(r.k), after: r.after })),
      );
    },
    h("div", { class: "quote" }, cr.reason),
    () => {
      useLocale();
      const afterAtts = cr.attachments ?? [];
      if (afterAtts.length === 0) return null;
      const beforeAtts: AttachmentLike[] =
        target?.kind === "time_entry"
          ? (target.entry.photos ?? [])
          : target?.kind === "reimbursement"
            ? target.reimbursement.receipts && target.reimbursement.receipts.length > 0
              ? target.reimbursement.receipts
              : target.reimbursement.receiptFileId
                ? [{ id: target.reimbursement.receiptFileId, mime: target.reimbursement.receipt?.mime ?? "application/octet-stream", sizeBytes: target.reimbursement.receipt?.sizeBytes ?? 0 }]
                : []
            : [];
      return h(
        "div",
        { class: "att-compare", "data-testid": "cr-attachments-" + cr.id },
        beforeAtts.length > 0 ? AttachmentStrip({ attachments: beforeAtts, label: () => APP_COPY.attachmentsBefore }) : null,
        AttachmentStrip({ attachments: afterAtts, label: () => (beforeAtts.length > 0 ? APP_COPY.attachmentsAfter : APP_COPY.attachmentsLabel) }),
      );
    },
    () => {
      useLocale();
      const n = notice();
      if (!n) return null;
      if (n.kind === "targetChanged") return Notice({ children: [h("b", ADMIN_COPY.targetChangedTitle), h("span", ADMIN_COPY.targetChangedBody)] });
      if (n.kind === "overlap") {
        return Notice({
          tone: "bad",
          children: [
            h("b", notApprovedOverlap(n.conflicting, env.tz)),
            h("span", ADMIN_COPY.overlapPending, h("a", { href: memberEntryHref(targetUser, n.conflicting.id) }, APP_COPY.viewConflict)),
          ],
        });
      }
      if (n.kind === "voided") return Notice({ children: h("b", ADMIN_COPY.voided) });
      if (n.kind === "notPending") return Notice({ children: h("b", APP_COPY.crNotPending) });
      return Notice({ tone: "bad", children: n.text });
    },
    Show({
      when: () => countdown.locked,
      children: () => Notice({ tone: "bad", children: [() => countdown.text, h("span", { class: "cd" }, () => countdown.remainingLabel)] }),
    }),
    () => {
      useLocale();
      if (self || selfRefused()) return h("div", { class: "last-hint" }, ADMIN_COPY.selfApproval);
      if (rejecting()) {
        return h(
          "form",
          { class: "sheet-form", onSubmit: (e: Event) => void reject(e), novalidate: true },
          Fld({
            label: () => ADMIN_COPY.rejectNoteLabel,
            error: () => noteError(),
            hint: () => rejectHintFor(nameOf(users, cr.requesterId)),
            children: (id, d) =>
              h("textarea", {
                id,
                value: note,
                maxlength: "500",
                onInput: (e: Event) => note.set((e.target as HTMLTextAreaElement).value),
                onChange: (e: Event) => note.set((e.target as HTMLTextAreaElement).value),
                "aria-describedby": d,
                "aria-invalid": () => (noteError() ? "true" : null),
              }),
          }),
          h(
            "div",
            { class: "actions end" },
            h("button", { type: "button", class: "btn ghost", onClick: () => rejecting.set(false) }, APP_COPY.cancel),
            h("button", { type: "submit", class: "btn danger", disabled: () => busy() || countdown.locked }, ADMIN_COPY.confirmReject),
          ),
        );
      }
      const n = notice();
      const stale = n?.kind === "targetChanged" || n?.kind === "voided" || n?.kind === "notPending";
      if (stale) {
        return h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "btn", onClick: onRefresh }, ADMIN_COPY.refresh),
          h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: () => rejecting.set(true) }, ADMIN_COPY.reject),
          h("button", { type: "button", class: "btn", disabled: true, "aria-disabled": "true" }, ADMIN_COPY.approve),
        );
      }
      return h(
        "div",
        { class: "actions" },
        h("button", { type: "button", class: "btn", disabled: () => busy() || countdown.locked, onClick: () => void approve() }, ADMIN_COPY.approve),
        h("button", { type: "button", class: "btn ghost", disabled: busy, onClick: () => rejecting.set(true) }, ADMIN_COPY.reject),
      );
    },
  );
}

export function ReviewPage() {
  const env = useEnv();
  const items = signal<Item[] | null>(null);
  const users = signal<Map<string, UserSummary>>(new Map());
  const pendingReimbs = signal<Reimbursement[]>([]);
  const pendingRates = signal<PayRateRequest[]>([]);
  const activeTab = signal<"all" | "changes" | "expenses" | "rates">("all");
  const error = signal<LiveText | null>(null);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const syncBadge = () => {
    const a = (items.peek() ?? []).length;
    const b = pendingReimbs.peek().length;
    const c = pendingRates.peek().length;
    pendingCount.set(a + b + c);
  };

  const load = async () => {
    error.set(null);
    try {
      const [list, us, reimbsRes, ratesRes] = await Promise.all([
        env.admin.pendingChangeRequests(),
        env.admin.users(),
        env.ts.listReimbursements({ status: "submitted" }).catch(() => ({ items: [] as Reimbursement[] })),
        env.admin.payRateRequests("pending").catch(() => ({ requests: [] as PayRateRequest[] })),
      ]);
      const targets = await Promise.all(
        list.items.map(async (cr): Promise<Target> => {
          try {
            return cr.targetKind === "time_entry"
              ? { kind: "time_entry", entry: await env.ts.getEntry(cr.targetId) }
              : { kind: "reimbursement", reimbursement: await env.ts.getReimbursement(cr.targetId) };
          } catch (e) {
            if (isRedirecting(e)) throw e;
            return null;
          }
        }),
      );
      if (disposed) return;
      users.set(new Map(us.items.map((u) => [u.id, u])));
      items.set(list.items.map((cr, i) => ({ cr, target: targets[i] })));
      pendingReimbs.set(reimbsRes.items);
      pendingRates.set(ratesRes.requests);
      syncBadge();
    } catch (e) {
      if (disposed) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };
  void load();

  const done = (id: string) => {
    items.set((items.peek() ?? []).filter((x) => x.cr.id !== id));
    syncBadge();
  };

  const doneReimb = (id: string) => {
    pendingReimbs.set(pendingReimbs.peek().filter((r) => r.id !== id));
    syncBadge();
  };

  const doneRate = (id: string) => {
    pendingRates.set(pendingRates.peek().filter((r) => r.id !== id));
    syncBadge();
  };

  return h(
    "main",
    { class: "shell" },
    h("div", { class: "head" }, h("h1", () => ADMIN_COPY.reviewTitle)),
    () => {
      useLocale();
      if (error()) return LoadError({ text: error()!, onRetry: () => void load() });
      const list = items();
      if (!list) return Loading({});
      const reimbs = pendingReimbs();
      const rates = pendingRates();
      const total = list.length + reimbs.length + rates.length;
      const c = v282Copy();
      const tab = activeTab();
      const uMap = users();

      const tabBtn = (id: "all" | "changes" | "expenses" | "rates", label: string) =>
        h(
          "button",
          {
            type: "button",
            class: tab === id ? "chip on" : "chip",
            "aria-pressed": tab === id ? "true" : "false",
            onClick: () => activeTab.set(id),
          },
          label,
        );

      const showChanges = tab === "all" || tab === "changes";
      const showExpenses = tab === "all" || tab === "expenses";
      const showRates = tab === "all" || tab === "rates";
      const visibleCount =
        (showChanges ? list.length : 0) +
        (showExpenses ? reimbs.length : 0) +
        (showRates ? rates.length : 0);

      return h(
        "div",
        null,
        h(
          "div",
          { class: "review-tabs", role: "group", "data-testid": "review-tabs" },
          tabBtn("all", c.tabAll(total)),
          tabBtn("changes", c.tabChanges(list.length)),
          tabBtn("expenses", c.tabExpenses(reimbs.length)),
          tabBtn("rates", c.tabPayRates(rates.length)),
        ),
        total === 0
          ? h("p", { class: "hintline" }, ADMIN_COPY.noPending)
          : visibleCount === 0
            ? h("p", { class: "hintline" }, c.emptyTab)
            : h(
                "div",
                { class: "stack" },
                showChanges
                  ? list.map((it) => RequestCard({ item: it, users: uMap, onDone: done, onRefresh: () => void load() }))
                  : null,
                showExpenses
                  ? reimbs.map((r) => PendingReimbursementCard({ r, users: uMap, onDone: doneReimb }))
                  : null,
                showRates
                  ? rates.map((req) => PayRateRequestCard({ req, onDone: doneRate }))
                  : null,
              ),
      );
    },
  );
}

function PendingReimbursementCard({
  r,
  users,
  onDone,
}: {
  r: Reimbursement;
  users: Map<string, UserSummary>;
  onDone: (id: string) => void;
}) {
  const env = useEnv();
  const note = signal("");
  const busy = signal(false);
  const err = signal<string | null>(null);
  const who = users.get(r.userId)?.displayName ?? r.userId;

  const decide = async (decision: "approved" | "rejected") => {
    if (busy.peek()) return;
    busy.set(true);
    err.set(null);
    try {
      const trimmed = note.peek().trim();
      await env.admin.decideReimbursement(r.id, {
        decision,
        note: trimmed ? trimmed : null,
      });
      onDone(r.id);
    } catch (e) {
      const msg = pageErrorText(e);
      err.set(msg ?? "");
    } finally {
      busy.set(false);
    }
  };

  return h(
    "section",
    { class: "card", "data-pending-reimb": r.id },
    h(
      "div",
      { class: "review-card-head" },
      h("strong", { class: "review-card-name" }, who),
      h("strong", { class: "num review-card-amt", dir: "ltr" }, formatMinorMoney(r.amountMinor, r.currency)),
    ),
    () => {
      const loc = useLocale();
      const trip = formatTripParts(r as ReimbursementV210, loc);
      if (!trip) return null;
      return h(
        "p",
        { class: "review-trip-line", "data-trip-line": "1" },
        trip.mode ? h("span", trip.mode) : null,
        trip.route ? h("span", { class: trip.mode ? "gap-sep" : "" }, trip.route) : null,
      );
    },
    h(
      "p",
      { class: "muted", style: "margin: 4px 0 8px;" },
      h("span", { dir: "ltr" }, r.expenseDate),
      " ",
      () => { useLocale(); return CATEGORY_LABEL[r.category] ?? r.category; },
      r.description ? ` — ${r.description}` : "",
    ),
    h(
      "p",
      { style: "margin: 0 0 10px;" },
      h("a", { href: "#/reimbursements/" + encodeURIComponent(r.id), style: "text-decoration: underline; font-size: 13px;" }, () => {
        useLocale();
        return v282Copy().pendingExpensesTitle;
      }),
    ),
    h("input", {
      type: "text",
      class: "input",
      placeholder: () => { useLocale(); return v282Copy().rejectNotePlaceholder; },
      value: () => note(),
      onInput: (e: Event) => note.set((e.target as HTMLInputElement).value),
    }),
    () => (err() ? h("p", { class: "err" }, err()!) : null),
    h(
      "div",
      { class: "review-card-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn primary sm",
          disabled: () => busy(),
          onClick: () => void decide("approved"),
        },
        () => { useLocale(); return v282Copy().approve; },
      ),
      h(
        "button",
        {
          type: "button",
          class: "btn ghost sm",
          disabled: () => busy(),
          onClick: () => void decide("rejected"),
        },
        () => { useLocale(); return v282Copy().reject; },
      ),
    ),
  );
}

function PayRateRequestCard({
  req,
  onDone,
}: {
  req: PayRateRequest;
  onDone: (id: string) => void;
}) {
  const env = useEnv();
  const note = signal("");
  const busy = signal(false);
  const err = signal<string | null>(null);

  const decide = async (decision: "approved" | "rejected") => {
    if (busy.peek()) return;
    busy.set(true);
    err.set(null);
    try {
      const trimmed = note.peek().trim();
      await env.admin.decidePayRateRequest(req.id, {
        decision,
        note: trimmed ? trimmed : null,
      });
      onDone(req.id);
    } catch (e) {
      const msg = pageErrorText(e);
      err.set(msg ?? "");
    } finally {
      busy.set(false);
    }
  };

  return h(
    "section",
    { class: "card", "data-pending-rate": req.id },
    h(
      "div",
      { class: "review-card-head" },
      h("strong", { class: "review-card-name" }, req.userDisplayName),
      Tag({ tone: "warn", children: () => { useLocale(); return v282Copy().rateRequestsTitle; } }),
    ),
    h("p", { style: "margin: 6px 0 4px; font-weight: 600;" }, req.projectName),
    h("p", { class: "num", dir: "ltr", style: "margin: 0 0 6px;" }, () => {
      useLocale();
      return formatRateBrief(req);
    }),
    req.reason ? h("p", { class: "muted", style: "margin: 0 0 10px;" }, req.reason) : null,
    h("input", {
      type: "text",
      class: "input",
      placeholder: () => { useLocale(); return v282Copy().rejectNotePlaceholder; },
      value: () => note(),
      onInput: (e: Event) => note.set((e.target as HTMLInputElement).value),
    }),
    () => (err() ? h("p", { class: "err" }, err()!) : null),
    h(
      "div",
      { class: "review-card-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn primary sm",
          disabled: () => busy(),
          onClick: () => void decide("approved"),
        },
        () => { useLocale(); return v282Copy().approve; },
      ),
      h(
        "button",
        {
          type: "button",
          class: "btn ghost sm",
          disabled: () => busy(),
          onClick: () => void decide("rejected"),
        },
        () => { useLocale(); return v282Copy().reject; },
      ),
    ),
  );
}
