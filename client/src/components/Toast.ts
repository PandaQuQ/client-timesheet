import { Show, effect, h, type ReadonlySignal } from "signal-dom";
import type { ResolvedLocale } from "@shared/contract";
import { useLocale } from "../locale";

const UNDO_LABEL: Record<ResolvedLocale, string> = { "zh-CN": "撤销", "zh-HK": "撤銷", "en-GB": "Undo", hi: "पूर्ववत करें" };

export type ToastState = { id: number; text: string | (() => string); onUndo?: () => void };

/** Bottom toast with 撤销 (SPEC §3c.3). Stays 5 s. */
export function Toast({ toast, onClose }: { toast: ToastState | null | ReadonlySignal<ToastState | null>; onClose: () => void }) {
  const getToast = typeof toast === "function" ? toast : () => toast;
  effect(() => {
    const t = getToast();
    if (!t) return;
    const timer = window.setTimeout(onClose, 5000);
    return () => window.clearTimeout(timer);
  });
  return Show({
    when: getToast,
    children: (t) =>
      h(
        "div",
        { class: "toast", role: "status" },
        h("span", t.text),
        t.onUndo
          ? h(
              "button",
              {
                type: "button",
                onClick: () => {
                  const undo = t.onUndo;
                  onClose();
                  undo?.();
                },
              },
              () => UNDO_LABEL[useLocale()],
            )
          : null,
      ),
  });
}
