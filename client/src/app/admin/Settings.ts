import { Show, h, onCleanup, signal } from "signal-dom";
import { useLocale } from "../../locale";
import type { AuditRow, UserSummary } from "@shared/contract";
import { useEnv, serverNowMs, serverToday } from "../env";
import { GuideEntryCard } from "../GuidePage";
import { failedField, pageErrorText } from "../errors";
import { addDays, fmtHoursShort, fmtMinutes, mdLabel, rangeLabel, splitByDay, stampLabel, zonedToUtcMs } from "../time";
import { DEFAULT_TZ, matchTimezone, orderTimezones, tzDisplayName, tzOffset, tzTimeLabel } from "../tz";
import { Arrow, Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { auditTzLine } from "./copy";
import { confirmTzTitle, M3_COPY, splitByLabel, tzNowLine, tzSaved, whatIfShift } from "./m3copy";
import { Check, ChevD, ConfirmSheet, Lines, SearchIcon, TzLines } from "./m3ui";
import type { LiveText } from "../errors";

export const SETTINGS_AUDIT = { targetKind: "settings", targetId: "ledger_timezone" } as const;

function tzPair(row: Pick<AuditRow, "before" | "after">): { from: string; to: string } | null {
  const from = (row.before as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  const to = (row.after as { ledgerTimezone?: unknown } | null)?.ledgerTimezone;
  if (typeof from !== "string" || typeof to !== "string") return null;
  return { from, to };
}

export function tzChangeLine(row: Pick<AuditRow, "before" | "after">): string | null {
  const p = tzPair(row);
  return p && tzDisplayName(p.from).city + " → " + tzDisplayName(p.to).city;
}

export function tzChangeIanaLine(row: Pick<AuditRow, "before" | "after">): string | null {
  const p = tzPair(row);
  return p && tzDisplayName(p.from).iana + " → " + tzDisplayName(p.to).iana;
}

function splitLines(startMs: number, endMs: number, tz: string) {
  const l = useLocale();
  const verb = l === "zh-HK" ? " 記 " : l === "zh-CN" ? " 记 " : " ";
  return splitByDay(new Date(startMs).toISOString(), new Date(endMs).toISOString(), tz).map((p, i) =>
    h("span", i > 0 ? h("br") : null, mdLabel(p.date) + verb + fmtHoursShort(p.minutes)),
  );
}

export function SettingsPage() {
  const env = useEnv();
  const zones = signal<string[] | null>(null);
  const current = signal<string | null>(null);
  const picked = signal<string | null>(null);
  const audit = signal<AuditRow[]>([]);
  const users = signal<Map<string, UserSummary>>(new Map());
  const error = signal<LiveText | null>(null);
  const fieldError = signal(false);
  const notice = signal<LiveText | null>(null);
  const saved = signal<string | null>(null);
  const picking = signal(false);
  const confirming = signal(false);
  const busy = signal(false);

  let disposed = false;
  onCleanup(() => { disposed = true; });

  const loadAudit = async () => {
    const log = await env.admin.auditLog({ ...SETTINGS_AUDIT, limit: 20 });
    if (!disposed) audit.set(log.items.filter((r) => r.action === "settings.ledger_timezone_changed"));
  };

  const load = async () => {
    error.set(null);
    try {
      const [s, tz, us] = await Promise.all([env.admin.settings(), env.admin.timezones(), env.admin.users()]);
      if (disposed) return;
      current.set(s.ledgerTimezone);
      picked.set(s.ledgerTimezone);
      zones.set(orderTimezones(tz.timezones));
      users.set(new Map(us.items.map((u) => [u.id, u])));
      await loadAudit().catch(() => { if (!disposed) audit.set([]); });
    } catch (e) {
      if (disposed) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };
  void load();

  const save = async () => {
    const p = picked.peek();
    if (!p) return;
    busy.set(true);
    fieldError.set(false);
    notice.set(null);
    try {
      const res = await env.admin.patchSettings({ ledgerTimezone: p });
      current.set(res.ledgerTimezone);
      picked.set(res.ledgerTimezone);
      env.setLedgerTimezone(res.ledgerTimezone);
      confirming.set(false);
      await loadAudit().catch(() => undefined);
      saved.set(res.ledgerTimezone);
    } catch (e) {
      confirming.set(false);
      if (failedField(e) === "ledgerTimezone") fieldError.set(true);
      else {
        const t = pageErrorText(e);
        if (t) notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busy.set(false);
    }
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => M3_COPY.membersTitle }),
    Show({
      when: () => saved(),
      keyed: true,
      children: (s) => Notice({ tone: "info", children: h("span", () => tzSaved(tzDisplayName(s).city, tzDisplayName(s).iana)) }),
    }),
    h(
      "div",
      { class: "head" },
      h("h1", { class: "title-tags" }, () => M3_COPY.settingsTitle, Tag({ tone: "mute", children: () => M3_COPY.adminOnlyEdit })),
      h("p", { class: "lede" }, () => M3_COPY.settingsLede),
    ),
    GuideEntryCard({ href: "#/guide" }),
    () => {
      useLocale();
      if (error()) return LoadError({ text: error()!, onRetry: () => void load() });
      const zs = zones();
      const cur = current();
      const pk = picked();
      if (!zs || !cur || !pk) return Loading({});

      const now = serverNowMs(env);
      const changed = pk !== cur;
      const pickedName = tzDisplayName(pk);
      const currentName = tzDisplayName(cur);
      const day = addDays(serverToday(env), -1);
      const exStart = zonedToUtcMs(day, "18:00", cur);
      const exEnd = exStart + 8 * 3600000;

      return [
        Show({ when: () => notice(), keyed: true, children: (msg) => Notice({ tone: "bad", children: h("b", msg) }) }),
        h(
          "div",
          { class: "cols wide-l" },
          h(
            "div",
            { class: "stack" },
            h(
              "section",
              { class: "card" },
              h("h2", M3_COPY.tzCard),
              h(
                "div",
                { class: () => (fieldError() ? "fld err" : "fld") },
                h("span", { class: "lab", id: "tz-lab" }, M3_COPY.tzField),
                h(
                  "button",
                  {
                    type: "button",
                    class: "field-like tz-field",
                    "aria-haspopup": "dialog",
                    "aria-labelledby": "tz-lab tz-val",
                    "aria-describedby": "tz-note",
                    "aria-invalid": () => (fieldError() ? "true" : null),
                    onClick: () => picking.set(true),
                  },
                  h("span", { id: "tz-val", class: "l1" }, h("b", pickedName.city), h("span", { class: "off" }, tzOffset(pk, now))),
                  h("code", { class: "iana" }, pickedName.iana),
                  h("span", { class: "go" }, ChevD()),
                ),
                () =>
                  fieldError()
                    ? FieldMessage({ id: "tz-note", children: M3_COPY.tzInvalid })
                    : h("div", { class: "hint", id: "tz-note" }, tzNowLine(stampLabel(now, pk))),
              ),
              changed
                ? h(
                    "div",
                    { class: "whatif" },
                    h("div", { class: "sec-head" }, h("h3", M3_COPY.whatIf), Tag({ tone: "mute", children: M3_COPY.sample })),
                    h(
                      "p",
                      { class: "small muted" },
                      whatIfShift(
                        tzTimeLabel(cur),
                        mdLabel(day) + " " + rangeLabel(new Date(exStart).toISOString(), new Date(exEnd).toISOString(), cur),
                        fmtMinutes(480),
                      ),
                    ),
                    h(
                      "div",
                      { class: "diff" },
                      h("div", { class: "col before" }, h("span", { class: "k" }, splitByLabel(currentName.city)), h("span", { class: "v" }, splitLines(exStart, exEnd, cur))),
                      h("div", { class: "ar" }, Arrow()),
                      h("div", { class: "col after" }, h("span", { class: "k" }, splitByLabel(pickedName.city)), h("span", { class: "v" }, splitLines(exStart, exEnd, pk))),
                    ),
                  )
                : null,
              h(
                "div",
                { class: "actions" },
                h("button", { type: "button", class: "btn", disabled: () => !changed || busy(), onClick: () => confirming.set(true) }, M3_COPY.save),
              ),
            ),
            Show({
              when: () => audit().length > 0,
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h("div", { class: "sec-head" }, h("h2", M3_COPY.recent), Tag({ tone: "mute", children: M3_COPY.adminOnlySee })),
                  h(
                    "ul",
                    { class: "audit" },
                    () =>
                      audit().map((row) =>
                        h(
                          "li",
                          h("span", { class: "when" }, h("span", stampLabel(row.at, env.tz)), h("span", users().get(row.actorUserId ?? "")?.displayName ?? "")),
                          h("span", { class: "ch" }, M3_COPY.tzChanged),
                          tzChangeLine(row) ? h("span", { class: "tzchg" }, tzChangeLine(row)!) : null,
                          tzChangeIanaLine(row) ? h("code", { class: "iana" }, tzChangeIanaLine(row)!) : null,
                        ),
                      ),
                  ),
                  h("p", { class: "hintline" }, auditTzLine(env.tz)),
                ),
            }),
          ),
          h(
            "div",
            { class: "stack" },
            h(
              "section",
              { class: "card" },
              h("h2", M3_COPY.effects),
              h("dl", { class: "affects" }, M3_COPY.effectRows.map(([k, v]) => h("div", h("dt", k), h("dd", v)))),
            ),
          ),
        ),
        Show({
          when: () => picking(),
          children: () =>
            TzPicker({
              zones: zs,
              value: pk,
              now,
              onClose: () => picking.set(false),
              onPick: (z) => {
                picked.set(z);
                fieldError.set(false);
                saved.set(null);
                picking.set(false);
              },
            }),
        }),
        Show({
          when: () => confirming(),
          children: () =>
            ConfirmSheet({
              title: confirmTzTitle(pickedName.city),
              sub: pickedName.iana,
              action: M3_COPY.confirmChange,
              busy,
              onClose: () => confirming.set(false),
              onConfirm: () => void save(),
              children: Lines({ lines: [M3_COPY.confirmBody] }),
            }),
        }),
      ];
    },
  );
}

export function TzPicker({
  zones,
  value,
  now,
  onPick,
  onClose,
}: {
  zones: string[];
  value: string;
  now: number;
  onPick(z: string): void;
  onClose(): void;
}) {
  const q = signal("");
  return Sheet({
    label: () => M3_COPY.pickTitle,
    onClose,
    children: [
      h("div", { class: "sheet-title" }, h("h2", () => M3_COPY.pickTitle)),
      h(
        "label",
        { class: "search" },
        SearchIcon(),
        h("input", {
          type: "search",
          "aria-label": () => M3_COPY.pickTitle,
          placeholder: () => M3_COPY.searchPlaceholder,
          value: q,
          onInput: (e: Event) => q.set((e.target as HTMLInputElement).value),
          onChange: (e: Event) => q.set((e.target as HTMLInputElement).value),
        }),
      ),
      h("ul", { class: "tzlist" }, () => {
        const query = q();
        return zones
          .filter((z) => matchTimezone(z, query))
          .map((z) => {
            const d = tzDisplayName(z);
            const on = z === value;
            return h(
              "li",
              h(
                "button",
                { type: "button", class: on ? "tz on" : "tz", "aria-pressed": String(on), onClick: () => onPick(z) },
                TzLines({ city: d.city, offset: tzOffset(z, now), iana: d.iana, isDefault: z === DEFAULT_TZ }),
                on ? h("span", { class: "tick" }, Check()) : null,
              ),
            );
          });
      }),
    ],
  });
}
