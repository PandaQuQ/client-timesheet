/**
 * v2.8.2 member × project pay rates card.
 * - Admin mode (`adminUserId` provided): direct set/update/delete via
 *   GET /api/admin/users/:userId/pay-rates,
 *   PUT /api/admin/users/:userId/projects/:projectId/pay-rate,
 *   DELETE /api/admin/users/:userId/projects/:projectId/pay-rate.
 * - Member mode (no `adminUserId`): read-only active rates + pending badge +
 *   "申请修改" form via GET /api/me/pay-rates & POST /api/me/pay-rate-requests.
 */

import { Show, effect, h, onCleanup, signal } from "signal-dom";
import {
  DEFAULT_PAY_CURRENCY,
  PAY_RATE_REASON_MAX,
  type PayRateRequest,
  type PayType,
  type UserProjectPayRate,
} from "@shared/contract";
import { ApiError } from "../api/errors";
import { useLocale } from "../locale";
import { APP_COPY } from "./copy";
import { useEnv } from "./env";
import { pageErrorText } from "./errors";
import { v282Copy } from "./payRatesCopy";
import { Tag } from "./ui";

const CURRENCIES = ["GBP", "EUR", "USD", "CNY"] as const;

const CURRENCY_SYM: Record<string, string> = {
  GBP: "£",
  EUR: "€",
  USD: "$",
  CNY: "¥",
};

export function formatMinorMoney(minor: number, currency: string): string {
  const sym = CURRENCY_SYM[currency.toUpperCase()] ?? `${currency.toUpperCase()} `;
  const sign = minor < 0 ? "-" : "";
  return `${sign}${sym}${(Math.abs(minor) / 100).toFixed(2)}`;
}

export function formatRateBrief(
  rate: Pick<UserProjectPayRate, "payType" | "dailyRateMinor" | "hourlyRateMinor" | "overtimeHourlyRateMinor" | "currency">,
): string {
  const c = v282Copy();
  const baseMinor = rate.payType === "daily" ? rate.dailyRateMinor : rate.hourlyRateMinor;
  const baseLabel = rate.payType === "daily" ? c.payTypeDaily : c.payTypeHourly;
  const parts: string[] = [];
  if (baseMinor != null) {
    parts.push(`${baseLabel} ${formatMinorMoney(baseMinor, rate.currency)}`);
  }
  if (rate.overtimeHourlyRateMinor != null) {
    parts.push(`${c.overtimeHourlyRate} ${formatMinorMoney(rate.overtimeHourlyRateMinor, rate.currency)}`);
  }
  return parts.length > 0 ? parts.join(", ") : c.rateNotSet;
}

function parseMinor(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return Number.NaN;
  const n = Math.round(Number.parseFloat(trimmed) * 100);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
}

function minorToInput(minor: number | null | undefined): string {
  return minor == null ? "" : (minor / 100).toFixed(2);
}

export function PayRatesCard({
  adminUserId,
  onNotice,
}: {
  adminUserId?: string;
  onNotice?: (n: { tone: "info" | "bad"; text: string }) => void;
}) {
  const env = useEnv();
  const isAdminMode = Boolean(adminUserId);
  const rates = signal<UserProjectPayRate[]>([]);
  const pendingReqs = signal<PayRateRequest[]>([]);
  const projects = signal<Array<{ id: string; name: string }>>([]);
  const loading = signal(true);
  const loadErr = signal<string | null>(null);
  const expandedProjectId = signal<string | null>(null);

  // Inline editor state
  const payType = signal<PayType>("hourly");
  const baseInput = signal("");
  const overtimeInput = signal("");
  const currency = signal<string>(DEFAULT_PAY_CURRENCY);
  const reasonInput = signal("");
  const saving = signal(false);
  const formErr = signal<string | null>(null);

  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const load = async () => {
    loading.set(true);
    loadErr.set(null);
    try {
      if (isAdminMode && adminUserId) {
        const [rateRes, projRes, reqRes] = await Promise.all([
          env.admin.userPayRates(adminUserId),
          env.admin.projects().catch(() => ({ projects: [] as Array<{ id: string; name: string; status?: string }> })),
          env.admin.payRateRequests("pending").catch(() => ({ requests: [] as PayRateRequest[] })),
        ]);
        if (disposed) return;
        rates.set(rateRes.rates);
        pendingReqs.set(reqRes.requests.filter((r) => r.userId === adminUserId));
        projects.set(projRes.projects.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name })));
      } else {
        const [rateRes, projRes] = await Promise.all([
          env.ts.myPayRates(),
          env.ts.myProjects({ includeArchived: false }).catch(() => ({ projects: [] as Array<{ id: string; name: string; status?: string }> })),
        ]);
        if (disposed) return;
        rates.set(rateRes.rates);
        pendingReqs.set(rateRes.pendingRequests);
        projects.set(projRes.projects.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name })));
      }
    } catch (e) {
      if (!disposed) {
        loadErr.set(pageErrorText(e) ?? "");
      }
    } finally {
      if (!disposed) loading.set(false);
    }
  };

  effect(() => {
    void load();
  });

  const openEditor = (projectId: string) => {
    if (expandedProjectId.peek() === projectId) {
      expandedProjectId.set(null);
      return;
    }
    const existing = rates.peek().find((r) => r.projectId === projectId);
    const pt: PayType = existing?.payType ?? "hourly";
    payType.set(pt);
    baseInput.set(minorToInput(pt === "daily" ? existing?.dailyRateMinor : existing?.hourlyRateMinor));
    overtimeInput.set(minorToInput(existing?.overtimeHourlyRateMinor));
    currency.set(existing?.currency ?? DEFAULT_PAY_CURRENCY);
    reasonInput.set("");
    formErr.set(null);
    expandedProjectId.set(projectId);
  };

  const submitForm = async (projectId: string) => {
    const c = v282Copy();
    const baseMinor = parseMinor(baseInput.peek());
    const otMinor = parseMinor(overtimeInput.peek());
    if (baseMinor === null || Number.isNaN(baseMinor) || (otMinor !== null && Number.isNaN(otMinor))) {
      formErr.set(c.rateInvalidNumber);
      return;
    }
    const pt = payType.peek();
    const payload = {
      payType: pt,
      dailyRateMinor: pt === "daily" ? baseMinor : null,
      hourlyRateMinor: pt === "hourly" ? baseMinor : null,
      overtimeHourlyRateMinor: otMinor,
      currency: currency.peek() || DEFAULT_PAY_CURRENCY,
    };
    saving.set(true);
    formErr.set(null);
    try {
      if (isAdminMode && adminUserId) {
        await env.admin.setUserProjectPayRate(adminUserId, projectId, payload);
        expandedProjectId.set(null);
        onNotice?.({ tone: "info", text: c.rateSaved });
        await load();
      } else {
        const reason = reasonInput.peek().trim();
        await env.ts.createPayRateRequest({
          projectId,
          ...payload,
          reason: reason ? reason.slice(0, PAY_RATE_REASON_MAX) : null,
        });
        expandedProjectId.set(null);
        onNotice?.({ tone: "info", text: c.rateRequestSubmitted });
        await load();
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "pay_rate_request_pending") {
        formErr.set(c.rateRequestPendingErr);
      } else {
        formErr.set(pageErrorText(e) ?? "");
      }
    } finally {
      if (!disposed) saving.set(false);
    }
  };

  const clearRate = async (projectId: string) => {
    if (!isAdminMode || !adminUserId) return;
    saving.set(true);
    formErr.set(null);
    try {
      await env.admin.deleteUserProjectPayRate(adminUserId, projectId);
      expandedProjectId.set(null);
      onNotice?.({ tone: "info", text: v282Copy().rateSaved });
      await load();
    } catch (e) {
      formErr.set(pageErrorText(e) ?? "");
    } finally {
      if (!disposed) saving.set(false);
    }
  };

  const mergedProjects = () => {
    const map = new Map<string, { id: string; name: string }>();
    for (const p of projects()) map.set(p.id, { id: p.id, name: p.name });
    for (const r of rates()) if (!map.has(r.projectId)) map.set(r.projectId, { id: r.projectId, name: r.projectName });
    for (const q of pendingReqs()) if (!map.has(q.projectId)) map.set(q.projectId, { id: q.projectId, name: q.projectName });
    return [...map.values()];
  };

  return h(
    "section",
    { class: "card", "data-testid": "pay-rates-card" },
    h("h2", () => {
      useLocale();
      return v282Copy().projectPayRatesTitle;
    }),
    Show({
      when: () => loading(),
      children: () => h("p", { class: "muted" }, () => APP_COPY.loading),
    }),
    Show({
      when: () => !loading() && loadErr() !== null,
      children: () => h("p", { class: "err" }, () => loadErr() ?? ""),
    }),
    Show({
      when: () => !loading() && loadErr() === null && mergedProjects().length === 0,
      children: () => h("p", { class: "muted" }, () => {
        useLocale();
        return v282Copy().noProjectsYet;
      }),
    }),
    () => {
      useLocale();
      if (loading() || loadErr() !== null) return null;
      const list = mergedProjects();
      if (list.length === 0) return null;
      const rateMap = new Map(rates().map((r) => [r.projectId, r]));
      const reqMap = new Map(pendingReqs().filter((r) => r.status === "pending").map((r) => [r.projectId, r]));
      const c = v282Copy();
      return h(
        "div",
        { class: "rate-list" },
        ...list.map((proj) => {
          const curRate = rateMap.get(proj.id) ?? null;
          const pending = reqMap.get(proj.id) ?? null;
          const isOpen = expandedProjectId() === proj.id;
          return h(
            "div",
            { class: "rate-row", "data-project-id": proj.id },
            h(
              "div",
              { class: "rate-row-head" },
              h(
                "div",
                null,
                h("strong", proj.name),
                h(
                  "div",
                  { class: "muted", dir: "ltr", style: "font-variant-numeric: tabular-nums; margin-top: 2px;" },
                  curRate ? formatRateBrief(curRate) : c.rateNotSet,
                ),
                pending
                  ? h(
                      "div",
                      { style: "margin-top: 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px;" },
                      Tag({ tone: "warn", children: c.underReviewTag }),
                      h(
                        "span",
                        { class: "muted", dir: "ltr", style: "font-size: 12px; font-variant-numeric: tabular-nums;" },
                        `${c.proposedPrefix}: ${formatRateBrief(pending)}`,
                      ),
                    )
                  : null,
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "btn ghost sm",
                  disabled: !isAdminMode && pending !== null,
                  onClick: () => openEditor(proj.id),
                },
                isAdminMode ? c.saveRate : c.requestChange,
              ),
            ),
            isOpen
              ? h(
                  "div",
                  { class: "rate-form" },
                  h(
                    "div",
                    { class: "rate-seg", role: "group" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: () => (payType() === "daily" ? "chip on" : "chip"),
                        "aria-pressed": () => (payType() === "daily" ? "true" : "false"),
                        onClick: () => payType.set("daily"),
                      },
                      c.payTypeDaily,
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        class: () => (payType() === "hourly" ? "chip on" : "chip"),
                        "aria-pressed": () => (payType() === "hourly" ? "true" : "false"),
                        onClick: () => payType.set("hourly"),
                      },
                      c.payTypeHourly,
                    ),
                  ),
                  h(
                    "div",
                    { class: "field" },
                    h("label", () => (payType() === "daily" ? c.payTypeDaily : c.payTypeHourly)),
                    h("input", {
                      type: "text",
                      inputmode: "decimal",
                      dir: "ltr",
                      placeholder: "0.00",
                      value: () => baseInput(),
                      onInput: (e: Event) => baseInput.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "field" },
                    h("label", c.overtimeHourlyRate),
                    h("input", {
                      type: "text",
                      inputmode: "decimal",
                      dir: "ltr",
                      placeholder: "0.00",
                      value: () => overtimeInput(),
                      onInput: (e: Event) => overtimeInput.set((e.target as HTMLInputElement).value),
                    }),
                  ),
                  h(
                    "div",
                    { class: "field" },
                    h("label", c.currencyLabel),
                    h(
                      "select",
                      {
                        dir: "ltr",
                        value: () => currency(),
                        onChange: (e: Event) => currency.set((e.target as HTMLSelectElement).value),
                      },
                      ...CURRENCIES.map((cur) => h("option", { value: cur }, cur)),
                    ),
                  ),
                  !isAdminMode
                    ? h(
                        "div",
                        { class: "field" },
                        h("label", c.reasonOptional),
                        h("input", {
                          type: "text",
                          maxlength: String(PAY_RATE_REASON_MAX),
                          value: () => reasonInput(),
                          onInput: (e: Event) => reasonInput.set((e.target as HTMLInputElement).value),
                        }),
                      )
                    : null,
                  formErr() ? h("p", { class: "err" }, formErr()!) : null,
                  h(
                    "div",
                    { class: "row", style: "gap: 8px; flex-wrap: wrap;" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn primary sm",
                        disabled: () => saving(),
                        onClick: () => void submitForm(proj.id),
                      },
                      isAdminMode ? c.saveRate : c.submitForApproval,
                    ),
                    isAdminMode && curRate
                      ? h(
                          "button",
                          {
                            type: "button",
                            class: "btn ghost sm",
                            disabled: () => saving(),
                            onClick: () => void clearRate(proj.id),
                          },
                          c.clearRate,
                        )
                      : null,
                  ),
                )
              : null,
          );
        }),
      );
    },
  );
}
