import { computed, effect, For, h, Show, signal } from "signal-dom";
import type { Position, PositionI18n } from "@shared/contract";
import { ApiError } from "../../api/errors";
import { LOCALE_NAMES, RESOLVED_LOCALES, useLocale, type ResolvedLocale } from "../../locale";
import { APP_COPY } from "../copy";
import { useEnv } from "../env";
import { failedField, isRedirecting, pageErrorText, type LiveText } from "../errors";
import { cleanPositionI18n, POSITION_NAME_MAX, positionLabel } from "../positions";
import { Back, FieldMessage, LoadError, Loading, Notice, Sheet, Tag } from "../ui";
import { M3_COPY } from "./m3copy";
import { Chips } from "./m3ui";

export const positionsHref = "#/positions";

type PositionStatusFilter = "active" | "archived";

function getStatusTabs(): readonly (readonly [PositionStatusFilter, string])[] {
  return [
    ["active", M3_COPY.positionActive],
    ["archived", M3_COPY.positionArchived],
  ];
}

type SheetMode = { kind: "create" } | { kind: "edit"; position: Position } | null;

function CheckIcon(): Node {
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
    h("path", { d: "M5 12.5l4.5 4.5L19 7.5" }),
  );
}

function PositionFormSheet(props: {
  mode: { kind: "create" } | { kind: "edit"; position: Position };
  onClose(): void;
  onSaved(noticeText: LiveText): void;
}): Node {
  const env = useEnv();
  const pos = props.mode.kind === "edit" ? props.mode.position : null;
  const isEdit = pos !== null;

  const name = signal(pos?.name ?? "");
  const allowChargingFuel = signal(pos?.allowChargingFuel ?? false);
  const initialI18n: Record<ResolvedLocale, string> = {
    "zh-CN": pos?.nameI18n?.["zh-CN"] ?? "",
    "zh-HK": pos?.nameI18n?.["zh-HK"] ?? "",
    "en-GB": pos?.nameI18n?.["en-GB"] ?? "",
    hi: pos?.nameI18n?.hi ?? "",
    ur: pos?.nameI18n?.ur ?? "",
  };
  const i18n = signal<Record<ResolvedLocale, string>>(initialI18n);
  const hasInitialI18n = Object.values(initialI18n).some((v) => v.trim().length > 0);
  const showI18n = signal(hasInitialI18n);
  const nameError = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const busy = signal(false);

  const setLocaleName = (loc: ResolvedLocale, val: string) => {
    i18n.update((cur) => ({ ...cur, [loc]: val }));
  };

  const submit = async (ev: Event) => {
    ev.preventDefault();
    if (busy()) return;
    const trimmed = name().trim();
    if (trimmed.length < 1 || trimmed.length > POSITION_NAME_MAX) {
      nameError.set(() => M3_COPY.positionNameInvalid);
      return;
    }
    nameError.set(null);
    notice.set(null);
    busy.set(true);
    try {
      const cleanedI18n: PositionI18n | undefined = cleanPositionI18n(i18n());
      if (isEdit && pos) {
        await env.admin.patchPosition(pos.id, {
          name: trimmed,
          nameI18n: cleanedI18n ?? {},
          allowChargingFuel: allowChargingFuel(),
        });
        props.onSaved(() => M3_COPY.positionUpdatedNotice);
      } else {
        await env.admin.createPosition({
          name: trimmed,
          ...(cleanedI18n ? { nameI18n: cleanedI18n } : {}),
          allowChargingFuel: allowChargingFuel(),
        });
        props.onSaved(() => M3_COPY.positionCreatedNotice);
      }
    } catch (e) {
      if (isRedirecting(e)) return;
      if (e instanceof ApiError && e.code === "position_name_taken") {
        nameError.set(() => M3_COPY.positionNameTaken);
      } else if (failedField(e) === "name") {
        nameError.set(() => M3_COPY.positionNameInvalid);
      } else {
        notice.set(() => pageErrorText(e) ?? APP_COPY.generic);
      }
    } finally {
      busy.set(false);
    }
  };

  return Sheet({
    label: () => (isEdit ? M3_COPY.positionEdit : M3_COPY.positionNew),
    onClose: props.onClose,
    children: h(
      "form",
      { class: "sheet-form", novalidate: true, onSubmit: (e: Event) => void submit(e) },
      h("div", { class: "sheet-title" }, h("h2", null, () => (isEdit ? M3_COPY.positionEdit : M3_COPY.positionNew))),
      h(
        "div",
        { class: () => (nameError() ? "fld err" : "fld") },
        h("label", { for: "pos-name" }, () => M3_COPY.positionNameLabel),
        h("input", {
          id: "pos-name",
          value: name,
          maxlength: POSITION_NAME_MAX,
          onInput: (e: Event) => name.set((e.target as HTMLInputElement).value),
          onChange: (e: Event) => name.set((e.target as HTMLInputElement).value),
          "aria-describedby": "pos-name-note",
          "aria-invalid": () => (nameError() ? "true" : undefined),
        }),
        Show({
          when: nameError,
          children: (err) => FieldMessage({ id: "pos-name-note", children: err }),
          fallback: () => h("div", { class: "hint", id: "pos-name-note" }, () => M3_COPY.positionNameHint),
        }),
      ),
      h(
        "div",
        { class: "fld" },
        h(
          "button",
          {
            type: "button",
            role: "checkbox",
            "aria-checked": () => (allowChargingFuel() ? "true" : "false"),
            class: () => (allowChargingFuel() ? "chk on" : "chk"),
            onClick: () => allowChargingFuel.update((v) => !v),
          },
          h("span", { class: "box", "aria-hidden": "true" }, Show({ when: allowChargingFuel, children: () => CheckIcon() })),
          h("span", null, () => M3_COPY.positionAllowChargingFuel),
        ),
        h("div", { class: "hint" }, () => M3_COPY.positionAllowChargingFuelHint),
      ),
      h(
        "div",
        { class: "fld" },
        h(
          "button",
          {
            type: "button",
            class: "btn ghost sm",
            "aria-expanded": () => (showI18n() ? "true" : "false"),
            onClick: () => showI18n.update((v) => !v),
          },
          () => M3_COPY.positionI18nToggle,
        ),
        Show({
          when: showI18n,
          children: () =>
            h(
              "div",
              { class: "pos-i18n-grid" },
              h("div", { class: "hint" }, () => M3_COPY.positionI18nHint),
              ...RESOLVED_LOCALES.map((loc) =>
                h(
                  "div",
                  { class: "fld" },
                  h("label", { for: "pos-i18n-" + loc, lang: loc }, LOCALE_NAMES[loc]),
                  h("input", {
                    id: "pos-i18n-" + loc,
                    lang: loc,
                    dir: loc === "ur" ? "rtl" : "ltr",
                    value: () => i18n()[loc],
                    maxlength: POSITION_NAME_MAX,
                    placeholder: () => name().trim() || undefined,
                    onInput: (e: Event) => setLocaleName(loc, (e.target as HTMLInputElement).value),
                    onChange: (e: Event) => setLocaleName(loc, (e.target as HTMLInputElement).value),
                  }),
                ),
              ),
            ),
        }),
      ),
      Show({
        when: notice,
        children: (msg) => Notice({ tone: "bad", children: h("b", null, msg) }),
      }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: props.onClose }, () => M3_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: busy }, () => M3_COPY.positionSave),
      ),
    ),
  });
}

/** v2.1 Admin Positions management page (#/positions). */
export function PositionsPage(): Node {
  const env = useEnv();
  const status = signal<PositionStatusFilter>("active");
  const positions = signal<Position[] | null>(null);
  const error = signal<LiveText | null>(null);
  const notice = signal<LiveText | null>(null);
  const sheet = signal<SheetMode>(null);
  const busyId = signal<string | null>(null);

  let loadSeq = 0;
  const load = async () => {
    const seq = ++loadSeq;
    error.set(null);
    try {
      const res = await env.admin.positions({ includeArchived: true });
      if (seq === loadSeq) positions.set(res.positions);
    } catch (e) {
      if (seq !== loadSeq) return;
      const t = pageErrorText(e);
      if (t) error.set(() => pageErrorText(e) ?? "");
    }
  };

  effect(() => {
    void load();
  });

  const shown = computed(() => {
    const list = positions() ?? [];
    const wantArchived = status() === "archived";
    return list.filter((p) => (wantArchived ? p.archivedAt !== null : p.archivedAt === null));
  });

  const toggleArchive = async (p: Position) => {
    if (busyId()) return;
    busyId.set(p.id);
    notice.set(null);
    try {
      const archived = p.archivedAt === null;
      await env.admin.patchPosition(p.id, { archived });
      notice.set(() => (archived ? M3_COPY.positionArchivedNotice : M3_COPY.positionRestoredNotice));
      await load();
    } catch (e) {
      if (!isRedirecting(e)) {
        const t = pageErrorText(e);
        if (t) notice.set(() => pageErrorText(e) ?? "");
      }
    } finally {
      busyId.set(null);
    }
  };

  return h(
    "main",
    { class: "shell mid" },
    Back({ href: "#/members", children: () => M3_COPY.membersTitle }),
    h(
      "div",
      { class: "head row" },
      h(
        "div",
        { class: "head" },
        h("h1", null, () => M3_COPY.positionsTitle),
        h("p", { class: "lede" }, () => M3_COPY.positionsLede),
      ),
      h("button", { type: "button", class: "btn sm", onClick: () => sheet.set({ kind: "create" }) }, () => M3_COPY.positionNew),
    ),
    Chips<PositionStatusFilter>({
      label: () => M3_COPY.positionStatusLabel,
      value: status,
      options: getStatusTabs,
      onChange: (v) => {
        status.set(v);
        notice.set(null);
      },
    }),
    Show({
      when: notice,
      children: (msg) => Notice({ tone: "info", children: h("b", null, msg) }),
    }),
    Show({
      when: error,
      children: (err) => LoadError({ text: err, onRetry: () => void load() }),
      fallback: () =>
        Show({
          when: () => positions() !== null,
          fallback: () => Loading(),
          children: () =>
            Show({
              when: () => shown().length > 0,
              fallback: () =>
                h(
                  "section",
                  { class: "card" },
                  h("p", { class: "muted" }, () => (status() === "active" ? M3_COPY.positionEmptyActive : M3_COPY.positionEmptyArchived)),
                ),
              children: () =>
                h(
                  "section",
                  { class: "card" },
                  h(
                    "ul",
                    { class: "list" },
                    For({
                      each: shown,
                      key: (p) => `${p.id}:${p.name}:${p.allowChargingFuel}:${p.archivedAt ?? ""}`,
                      children: (pSig) => {
                        const p = pSig();
                        const archived = p.archivedAt !== null;
                        const rowBusy = () => busyId() === p.id;
                        return h(
                          "li",
                          { class: archived ? "faded stack-m" : "stack-m", "data-position": p.id },
                          h(
                            "div",
                            { class: "main" },
                            h(
                              "span",
                              { class: "t" },
                              h("span", null, () => positionLabel(p, useLocale())),
                              p.allowChargingFuel
                                ? Tag({ tone: "ok", children: () => M3_COPY.positionChargingFuelTag })
                                : Tag({ tone: "mute", children: () => M3_COPY.positionStandardTag }),
                              p.code ? Tag({ tone: "mute", children: () => M3_COPY.positionBuiltInTag }) : null,
                            ),
                            archived ? h("span", { class: "s" }, () => M3_COPY.positionArchivedNote) : null,
                          ),
                          h(
                            "div",
                            { class: "row-act" },
                            h(
                              "button",
                              {
                                type: "button",
                                class: "btn ghost sm",
                                disabled: rowBusy,
                                onClick: () => sheet.set({ kind: "edit", position: p }),
                              },
                              () => M3_COPY.projectEditBtn,
                            ),
                            h(
                              "button",
                              {
                                type: "button",
                                class: "btn ghost sm",
                                disabled: rowBusy,
                                onClick: () => void toggleArchive(p),
                              },
                              () => (archived ? M3_COPY.positionRestoreBtn : M3_COPY.positionArchiveBtn),
                            ),
                          ),
                        );
                      },
                    }),
                  ),
                ),
            }),
        }),
    }),
    Show({
      when: sheet,
      keyed: true,
      children: (mode) =>
        PositionFormSheet({
          mode,
          onClose: () => sheet.set(null),
          onSaved: (msg) => {
            sheet.set(null);
            notice.set(msg);
            void load();
          },
        }),
    }),
  );
}
