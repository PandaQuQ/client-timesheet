import { h, type Child } from "signal-dom";

/** Minimal placeholder frame shared by every entry. Must stay free of api/auth imports (the share entry uses it). */
export function PageShell({ kicker, title, children }: { kicker?: string; title: string; children?: Child }) {
  return h(
    "main",
    { class: "shell" },
    h(
      "section",
      { class: "card" },
      kicker ? h("p", { class: "kicker" }, kicker) : null,
      h("h1", title),
      children ?? null,
    ),
  );
}
