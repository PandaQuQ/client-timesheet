import { useRef, useState } from "react";
import { TIME_ENTRY_MAX_PHOTOS, type TimeEntryPhoto, type UploadedFile } from "@shared/contract";
import { ApiError } from "../api/errors";
import { PhotoLightbox, type LightboxItem } from "../components/PhotoLightbox";
import { APP_COPY, photoCountLine, useAppCopy } from "./copy";
import { useLocale } from "../locale";
import { isRedirecting } from "./errors";

const PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export interface PendingPhoto {
  key: string;
  fileId?: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  file?: File;
}

export function entryPhotoUrl(id: string): string {
  return "/api/files/" + encodeURIComponent(id);
}

function photoAlt(idx: number, locale: string, attached?: boolean) {
  if (locale === "en-GB") return (attached ? "Attached photo " : "Photo ") + (idx + 1);
  if (locale === "hi") return (attached ? "संलग्न फ़ोटो " : "फ़ोटो ") + (idx + 1);
  return (attached ? "已附照片 " : "照片 ") + (idx + 1);
}
function removePhotoAria(idx: number, locale: string) {
  if (locale === "en-GB") return "Remove photo " + (idx + 1);
  if (locale === "hi") return "फ़ोटो " + (idx + 1) + " हटाएँ";
  return "移除照片 " + (idx + 1);
}

function CameraIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </svg>
  );
}

function mapUploadError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.is("unsupported_file_type")) return APP_COPY.photoBadType;
    if (err.is("file_too_large")) return APP_COPY.photoTooLarge;
  }
  return APP_COPY.photoUploadFailed;
}

/**
 * Optional 0px-hairline photo proof uploader for clock-in, clock-out and manual entry (v112-38a / v112-38b).
 * Failed uploads never block submitting a clock punch; users can retry or remove them.
 */
export function PhotoUploader({
  photos,
  onChange,
  uploadFile,
  existingPhotos = [],
  disabled = false,
  showHint = true,
  inputId,
}: {
  photos: PendingPhoto[];
  onChange: React.Dispatch<React.SetStateAction<PendingPhoto[]>>;
  uploadFile: (file: Blob, name: string) => Promise<UploadedFile>;
  existingPhotos?: readonly TimeEntryPhoto[];
  disabled?: boolean;
  showHint?: boolean;
  inputId?: string;
}) {
  const activeLocale = useLocale();
  useAppCopy();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [inlineErr, setInlineErr] = useState<string | null>(null);
  const totalCount = existingPhotos.length + photos.length;
  const remaining = Math.max(0, TIME_ENTRY_MAX_PHOTOS - totalCount);

  const runUpload = async (key: string, file: File) => {
    try {
      const res = await uploadFile(file, file.name || "photo.jpg");
      if (!PHOTO_MIMES.has(res.mime)) {
        onChange((cur) => cur.map((p) => (p.key === key ? { ...p, status: "error", error: APP_COPY.photoBadType } : p)));
        return;
      }
      onChange((cur) => cur.map((p) => (p.key === key ? { ...p, fileId: res.id, status: "ready", error: undefined } : p)));
    } catch (err) {
      if (isRedirecting(err)) return;
      onChange((cur) => cur.map((p) => (p.key === key ? { ...p, status: "error", error: mapUploadError(err) } : p)));
    }
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setInlineErr(null);
    const chosen = Array.from(fileList);
    if (chosen.length > remaining) {
      setInlineErr(APP_COPY.photoTooMany);
    }
    const accepted = chosen.slice(0, remaining);
    const toUpload: { key: string; file: File }[] = [];
    for (const file of accepted) {
      if (file.type && !PHOTO_MIMES.has(file.type)) {
        setInlineErr(APP_COPY.photoBadType);
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        setInlineErr(APP_COPY.photoTooLarge);
        continue;
      }
      const key = "ph-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
      toUpload.push({ key, file });
      onChange((cur) => [...cur, { key, status: "uploading", file }]);
    }
    for (const item of toUpload) {
      void runUpload(item.key, item.file);
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  const remove = (key: string) => {
    setInlineErr(null);
    onChange((cur) => cur.filter((p) => p.key !== key));
  };

  const retry = (item: PendingPhoto) => {
    if (!item.file) return;
    setInlineErr(null);
    onChange((cur) => cur.map((p) => (p.key === item.key ? { ...p, status: "uploading", error: undefined } : p)));
    void runUpload(item.key, item.file);
  };

  return (
    <div className="photo-block">
      <div className="photo-head">
        <span className="lab">{APP_COPY.photoProofTitle}</span>
        <span className="count">{totalCount} / {TIME_ENTRY_MAX_PHOTOS}</span>
      </div>
      <div className="photo-strip">
        {existingPhotos.map((p, idx) => (
          <div key={p.id} className="photo-tile">
            <img src={entryPhotoUrl(p.id)} alt={photoAlt(idx, activeLocale, true)} />
          </div>
        ))}
        {photos.map((p, idx) => (
          <div key={p.key} className={p.status === "error" ? "photo-tile photo-tile-err" : "photo-tile"}>
            {p.status === "ready" && p.fileId ? (
              // Server copy, same-origin /api/files/:id: allowed by CSP img-src 'self' (blob: previews are not).
              <img src={entryPhotoUrl(p.fileId)} alt={photoAlt(existingPhotos.length + idx, activeLocale)} />
            ) : (
              <span className="photo-placeholder" aria-hidden="true" />
            )}
            {p.status === "uploading" && <span className="photo-badge">{APP_COPY.photoUploading}</span>}
            {p.status === "error" && (
              <button type="button" className="photo-retry" onClick={() => retry(p)} disabled={disabled}>
                {APP_COPY.retry}
              </button>
            )}
            <button
              type="button"
              className="photo-rm"
              aria-label={removePhotoAria(existingPhotos.length + idx, activeLocale)}
              disabled={disabled}
              onClick={() => remove(p.key)}
            >
              ×
            </button>
          </div>
        ))}
        {remaining > 0 && (
          <button
            type="button"
            className="photo-add"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            <CameraIcon />
            {APP_COPY.addPhoto}
          </button>
        )}
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          disabled={disabled}
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>
      {inlineErr && (
        <p className="photo-err" role="alert">
          {inlineErr}
        </p>
      )}
      {photos.some((p) => p.status === "error" && p.error) && (
        <p className="photo-err" role="alert">
          {photos.find((p) => p.status === "error" && p.error)?.error}
        </p>
      )}
      {showHint && <p className="photo-hint">{APP_COPY.photoHint}</p>}
    </div>
  );
}

/** Record detail / admin entry detail photo proof card with lightbox (v112-38c). */
export function PhotoGalleryCard({ photos, showPrivacyHint = true }: { photos: readonly TimeEntryPhoto[]; showPrivacyHint?: boolean }) {
  const activeLocale = useLocale(); useAppCopy();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const items: LightboxItem[] = photos.map((p, idx) => ({
    id: p.id,
    src: entryPhotoUrl(p.id),
    label: photoAlt(idx, activeLocale),
  }));
  return (
    <section className="card">
      <div className="sec-head">
        <h2>{APP_COPY.photoSectionTitle}</h2>
        <span className="muted small">{photoCountLine(photos.length)}</span>
      </div>
      <div className="photo-gallery">
        {items.map((item, idx) => (
          <button key={item.id} type="button" className="photo-card" onClick={() => setOpenIndex(idx)}>
            <span className="frame">
              <img src={item.src} alt={item.label} loading="lazy" />
            </span>
            <span className="cap">{item.label}</span>
          </button>
        ))}
      </div>
      {showPrivacyHint && <p className="hintline">{APP_COPY.photoPrivacyHint}</p>}
      {openIndex !== null && <PhotoLightbox items={items} initialIndex={openIndex} onClose={() => setOpenIndex(null)} />}
    </section>
  );
}
