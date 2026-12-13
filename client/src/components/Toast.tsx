import { useEffect } from "react";

export type ToastState = { id: number; text: string; onUndo?: () => void };

/** Bottom toast with 撤销 (SPEC §3c.3). Stays 5 s. */
export function Toast({ toast, onClose }: { toast: ToastState | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(onClose, 5000);
    return () => window.clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.onUndo && (
        <button
          type="button"
          onClick={() => {
            const undo = toast.onUndo;
            onClose();
            undo?.();
          }}
        >
          撤销
        </button>
      )}
    </div>
  );
}
