import { h, onCleanup, signal } from "signal-dom";
import { Icon } from "../components/Icon";
import { COPY } from "./copy";
import type { AuthEnv } from "./env";
import { Head, Notice } from "./ui";

/**
 * 03d. The ten plaintext codes live only in this component's props: not in storage, not in the URL, not logged.
 * "我已保存" calls onSaved and the parent drops them; there is no way to bring them back (only regenerate).
 */
export function RecoveryCodes({
  codes,
  env,
  onSaved,
}: {
  codes: readonly string[];
  env: Pick<AuthEnv, "copyText" | "downloadText">;
  onSaved(): void;
}) {
  // Stores which status to show, not the translated text, so it follows a later language switch.
  const status = signal<"copied" | "copyFailed" | null>(null);

  const warn = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", warn);
  onCleanup(() => window.removeEventListener("beforeunload", warn));

  return [
    Head({ title: () => COPY.saveRecoveryTitle, lede: () => COPY.saveRecoveryLede }),
    h(
      "div",
      { class: "card" },
      Notice({
        icon: "warn",
        children: [h("b", () => COPY.shownOnceBold), h("span", () => COPY.shownOnceDesc)],
      }),
      h(
        "ul",
        { class: "rcodes", "aria-label": () => COPY.recoveryLabel },
        codes.map((c) => h("li", c)),
      ),
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn ghost",
            onClick: () => {
              env.copyText(codes.join("\n")).then(
                () => status.set("copied"),
                () => status.set("copyFailed"),
              );
            },
          },
          Icon({ name: "copy", size: 16 }),
          () => COPY.copyAllBtn,
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn ghost",
            onClick: () => env.downloadText("recovery-codes.txt", COPY.downloadHeader + "\n\n" + codes.join("\n") + "\n"),
          },
          () => COPY.downloadTxtBtn,
        ),
      ),
      h("div", { class: "status-line", role: "status" }, () => {
        const s = status();
        return s ? COPY[s] : "";
      }),
      h("button", { type: "button", class: "btn block", onClick: onSaved }, () => COPY.savedBtn),
    ),
  ];
}
