import { h, type Child } from "signal-dom";

const GLYPHS: Record<string, () => Child> = {
  cam: () => [h("path", { d: "M4 8h3l1.5-2h7L17 8h3v11H4z" }), h("circle", { cx: "12", cy: "13", r: "3.5" })],
  clip: () => h("path", { d: "M20 11.5l-8 8a5 5 0 01-7-7l8.5-8.5a3.3 3.3 0 014.7 4.7L9.5 17a1.7 1.7 0 01-2.4-2.4L14.5 7" }),
  lock: () => [h("rect", { x: "5", y: "11", width: "14", height: "9", rx: "2" }), h("path", { d: "M8 11V8a4 4 0 018 0v3" })],
  trash: () => h("path", { d: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" }),
  x: () => h("path", { d: "M6 6l12 12M18 6L6 18" }),
  warn: () => [h("path", { d: "M12 4l9 16H3z" }), h("path", { d: "M12 10v4M12 17v.5" })],
  chev: () => h("path", { d: "M7 10l5 5 5-5" }),
  dl: () => h("path", { d: "M12 4v11M7 11l5 5 5-5M5 20h14" }),
  stop: () => h("rect", { x: "6", y: "6", width: "12", height: "12", rx: "2" }),
  back: () => h("path", { d: "M14 6l-6 6 6 6" }),
  info: () => [h("circle", { cx: "12", cy: "12", r: "9" }), h("path", { d: "M12 11v5M12 8v.5" })],
  key: () => [h("circle", { cx: "8", cy: "15", r: "4" }), h("path", { d: "M11 12l8-8M16 7l3 3M14 9l2 2" })],
  copy: () => [h("rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }), h("path", { d: "M5 15V6a2 2 0 012-2h9" })],
  gear: () => [
    h("circle", { cx: "12", cy: "12", r: "3" }),
    h("path", { d: "M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" }),
  ],
};

export type IconName =
  | "cam"
  | "clip"
  | "lock"
  | "trash"
  | "x"
  | "warn"
  | "chev"
  | "dl"
  | "stop"
  | "back"
  | "info"
  | "key"
  | "copy"
  | "gear";

/** Line icons. Pure DOM nodes only: innerHTML/dangerouslySetInnerHTML are banned (contract section 8 #15). */
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return h(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    GLYPHS[name](),
  );
}
