import { Show, h } from "signal-dom";
import { RANGE_COPY } from "./historyRange";

let seq = 0;

/** UKSEV custom range: two 0px-corner hairline date inputs (pre-filled) plus a 查询 button; calm inline hint on invalid input. */
export function CustomRangeFields({
  from,
  to,
  hint,
  onFrom,
  onTo,
  onApply,
}: {
  from: string | (() => string);
  to: string | (() => string);
  hint: string | null | (() => string | null);
  onFrom(v: string): void;
  onTo(v: string): void;
  onApply(): void;
}) {
  const id = "cr-" + ++seq;
  const hintId = id + "-hint";
  const getFrom = typeof from === "function" ? from : () => from;
  const getTo = typeof to === "function" ? to : () => to;
  const getHint = typeof hint === "function" ? hint : () => hint;

  return h(
    "form",
    {
      class: "range-custom",
      "aria-label": () => RANGE_COPY.custom,
      novalidate: true,
      onSubmit: (e: Event) => {
        e.preventDefault();
        onApply();
      },
    },
    h(
      "div",
      { class: "pair" },
      h(
        "div",
        { class: "fld" },
        h("label", { for: id + "-from" }, () => RANGE_COPY.from),
        h("input", {
          id: id + "-from",
          type: "date",
          value: getFrom,
          onInput: (e: Event) => onFrom((e.target as HTMLInputElement).value),
          onChange: (e: Event) => onFrom((e.target as HTMLInputElement).value),
        }),
      ),
      h(
        "div",
        { class: () => (getHint() ? "fld err" : "fld") },
        h("label", { for: id + "-to" }, () => RANGE_COPY.to),
        h("input", {
          id: id + "-to",
          type: "date",
          value: getTo,
          onInput: (e: Event) => onTo((e.target as HTMLInputElement).value),
          onChange: (e: Event) => onTo((e.target as HTMLInputElement).value),
          "aria-invalid": () => (getHint() ? "true" : null),
          "aria-describedby": () => (getHint() ? hintId : null),
        }),
      ),
    ),
    h(
      "div",
      { class: "range-custom-act" },
      h("button", { type: "submit", class: "btn ghost sm" }, () => RANGE_COPY.apply),
      Show({
        when: getHint,
        keyed: true,
        children: (txt) => h("p", { class: "hintline range-hint", id: hintId, role: "status" }, txt),
      }),
    ),
  );
}
