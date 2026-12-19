import { useEffect, useState } from "react";

export interface LightboxItem {
  id: string;
  src: string;
  label: string;
}

/**
 * Fullscreen dark-scrim photo preview for record detail and public /s/<token> share page (v1.12).
 * Supports Escape to close, ArrowLeft/ArrowRight to switch when multiple photos exist, and click-scrim close.
 */
export function PhotoLightbox({
  items,
  initialIndex,
  onClose,
}: {
  items: readonly LightboxItem[];
  initialIndex: number;
  onClose(): void;
}) {
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)));
  const total = items.length;
  const item = items[index];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && total > 1) {
        e.preventDefault();
        setIndex((i) => (i - 1 + total) % total);
      } else if (e.key === "ArrowRight" && total > 1) {
        e.preventDefault();
        setIndex((i) => (i + 1) % total);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, total]);

  if (!item) return null;

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="查看大图">
      <div className="lightbox-scrim" onClick={onClose} aria-hidden="true" />
      <div className="lightbox-box">
        <div className="lightbox-bar">
          <span className="lightbox-cap">
            {item.label}
            {total > 1 ? ` (${index + 1} / ${total})` : ""}
          </span>
          <button type="button" className="btn ghost sm lightbox-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="lightbox-stage">
          <img src={item.src} alt={item.label} />
        </div>
        {total > 1 && (
          <div className="lightbox-nav">
            <button type="button" className="btn ghost sm" onClick={() => setIndex((i) => (i - 1 + total) % total)}>
              上一张
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setIndex((i) => (i + 1) % total)}>
              下一张
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
