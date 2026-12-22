import { Show, h, signal, type ReadonlySignal } from "signal-dom";
import { TIME_ENTRY_MAX_PHOTOS, type TimeEntryPhoto, type UploadedFile } from "@shared/contract";
import { ApiError } from "../api/errors";
import { PhotoLightbox, photoFormatBadge, type LightboxItem } from "../components/PhotoLightbox";
import { APP_COPY, photoCountLine } from "./copy";
import { IMAGE_FILE_ACCEPT, RECEIPT_IMAGE_TYPES } from "./positions";
import { useLocale } from "../locale";
import { isRedirecting } from "./errors";
import type { LiveText } from "./errors";

export const PHOTO_MIMES = new Set(RECEIPT_IMAGE_TYPES);
export const MAX_PHOTO_BYTES = 50 * 1024 * 1024;
const PHOTO_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i;

function isAcceptedPhotoFile(file: File): boolean {
  const t = (file.type ?? "").toLowerCase();
  if (t && t !== "application/octet-stream") return PHOTO_MIMES.has(t);
  return !file.name || PHOTO_EXT_RE.test(file.name);
}

function PhotoThumb({
  src,
  alt,
  mime,
  fileName,
  lazy = false,
  linkOnFallback = false,
}: {
  src: string;
  alt: string;
  mime?: string;
  fileName?: string;
  lazy?: boolean;
  linkOnFallback?: boolean;
}) {
  const broken = signal(false);
  return () => {
    if (broken()) {
      const badge = photoFormatBadge(mime, fileName);
      if (linkOnFallback) {
        return h(
          "a",
          {
            class: "photo-fallback",
            href: src,
            target: "_blank",
            rel: "noopener noreferrer",
            download: "",
            "aria-label": alt,
          },
          h("span", { class: "photo-fallback-badge" }, badge),
        );
      }
      return h(
        "span",
        { class: "photo-fallback", role: "img", "aria-label": alt },
        h("span", { class: "photo-fallback-badge" }, badge),
      );
    }
    return h("img", {
      src,
      alt,
      loading: lazy ? "lazy" : undefined,
      onError: () => broken.set(true),
    });
  };
}

export interface PendingPhoto {
  key: string;
  fileId?: string;
  mime?: string;
  status: "uploading" | "ready" | "error";
  error?: LiveText;
  file?: File;
}

export function entryPhotoUrl(id: string): string {
  return "/api/files/" + encodeURIComponent(id);
}

function photoAlt(idx: number, locale: string, attached?: boolean) {
  if (locale === "en-GB") return (attached ? "Attached photo " : "Photo ") + (idx + 1);
  if (locale === "hi") return (attached ? "संलग्न फ़ोटो " : "फ़ोटो ") + (idx + 1);
  if (locale === "ur") return (attached ? "منسلک تصویر " : "تصویر ") + (idx + 1);
  return (attached ? "已附照片 " : "照片 ") + (idx + 1);
}
function removePhotoAria(idx: number, locale: string) {
  if (locale === "en-GB") return "Remove photo " + (idx + 1);
  if (locale === "hi") return "फ़ोटो " + (idx + 1) + " हटाएँ";
  if (locale === "ur") return "تصویر " + (idx + 1) + " ہٹائیں";
  return "移除照片 " + (idx + 1);
}

function CameraIcon() {
  return h(
    "svg",
    {
      width: 16,
      height: 16,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("path", { d: "M4 8h3l2-3h6l2 3h3v11H4z" }),
    h("circle", { cx: "12", cy: "13.5", r: "3.2" }),
  );
}

function mapUploadError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.is("unsupported_file_type") || err.status === 415) return APP_COPY.photoBadType;
    if (err.is("file_too_large") || err.status === 413) return APP_COPY.photoTooLarge;
    if (err.code === "network_error") return APP_COPY.photoUploadNetwork;
    if (err.status > 0) return `${APP_COPY.photoUploadFailed} (HTTP ${err.status})`;
  }
  return APP_COPY.photoUploadFailed;
}

export function PhotoUploader({
  photos,
  onChange,
  uploadFile,
  existingPhotos = [],
  disabled = false,
  showHint = true,
  inputId,
}: {
  photos: ReadonlySignal<PendingPhoto[]> | (() => PendingPhoto[]);
  onChange: (updater: (prev: PendingPhoto[]) => PendingPhoto[]) => void;
  uploadFile: (file: Blob, name: string) => Promise<UploadedFile>;
  existingPhotos?: readonly TimeEntryPhoto[] | (() => readonly TimeEntryPhoto[]);
  disabled?: boolean | (() => boolean);
  showHint?: boolean;
  inputId?: string;
}) {
  let inputEl: HTMLInputElement | null = null;
  const inlineErr = signal<LiveText | null>(null);
  const getExisting = typeof existingPhotos === "function" ? existingPhotos : () => existingPhotos;
  const isDisabled = typeof disabled === "function" ? disabled : () => Boolean(disabled);
  const totalCount = () => getExisting().length + photos().length;
  const remaining = () => Math.max(0, TIME_ENTRY_MAX_PHOTOS - totalCount());

  const runUpload = async (key: string, file: File) => {
    try {
      const res = await uploadFile(file, file.name || "photo.jpg");
      const rawMime = res.mime ?? (res as unknown as { mimeType?: string }).mimeType ?? file.type ?? "";
      const normMime = typeof rawMime === "string" ? rawMime.toLowerCase() : "";
      if (!PHOTO_MIMES.has(normMime)) {
        onChange((cur) => cur.map((p) => (p.key === key ? { ...p, status: "error", error: () => APP_COPY.photoBadType } : p)));
        return;
      }
      onChange((cur) =>
        cur.map((p) => (p.key === key ? { ...p, fileId: res.id, mime: normMime, status: "ready", error: undefined } : p)),
      );
    } catch (err) {
      if (isRedirecting(err)) return;
      onChange((cur) => cur.map((p) => (p.key === key ? { ...p, status: "error", error: () => mapUploadError(err) } : p)));
    }
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    inlineErr.set(null);
    const chosen = Array.from(fileList);
    const rem = remaining();
    if (chosen.length > rem) inlineErr.set(() => APP_COPY.photoTooMany);
    const accepted = chosen.slice(0, rem);
    const toUpload: { key: string; file: File }[] = [];
    for (const file of accepted) {
      if (!isAcceptedPhotoFile(file)) {
        inlineErr.set(() => APP_COPY.photoBadType);
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        inlineErr.set(() => APP_COPY.photoTooLarge);
        continue;
      }
      const key = "ph-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
      toUpload.push({ key, file });
      onChange((cur) => [...cur, { key, status: "uploading", file }]);
    }
    for (const item of toUpload) {
      void runUpload(item.key, item.file);
    }
    if (inputEl) inputEl.value = "";
  };

  const remove = (key: string) => {
    inlineErr.set(null);
    onChange((cur) => cur.filter((p) => p.key !== key));
  };

  const retry = (item: PendingPhoto) => {
    if (!item.file) return;
    inlineErr.set(null);
    onChange((cur) => cur.map((p) => (p.key === item.key ? { ...p, status: "uploading", error: undefined } : p)));
    void runUpload(item.key, item.file);
  };

  return h(
    "div",
    { class: "photo-block" },
    h(
      "div",
      { class: "photo-head" },
      h("span", { class: "lab" }, () => APP_COPY.photoProofTitle),
      h("span", { class: "count" }, () => `${totalCount()} / ${TIME_ENTRY_MAX_PHOTOS}`),
    ),
    h(
      "div",
      { class: "photo-strip" },
      () => {
        const activeLocale = useLocale();
        const ex = getExisting();
        return [
          ...ex.map((p, idx) =>
            h(
              "div",
              { class: "photo-tile" },
              PhotoThumb({ src: entryPhotoUrl(p.id), alt: photoAlt(idx, activeLocale, true), mime: p.mime, linkOnFallback: true }),
            ),
          ),
          ...photos().map((p, idx) =>
            h(
              "div",
              { class: p.status === "error" ? "photo-tile photo-tile-err" : "photo-tile" },
              p.status === "ready" && p.fileId
                ? PhotoThumb({
                    src: entryPhotoUrl(p.fileId),
                    alt: photoAlt(ex.length + idx, activeLocale),
                    mime: p.mime ?? p.file?.type,
                    fileName: p.file?.name,
                    linkOnFallback: true,
                  })
                : h(
                    "span",
                    { class: "photo-fallback", "aria-hidden": "true" },
                    h("span", { class: "photo-fallback-badge" }, photoFormatBadge(p.mime ?? p.file?.type, p.file?.name)),
                  ),
              p.status === "uploading" ? h("span", { class: "photo-badge" }, APP_COPY.photoUploading) : null,
              p.status === "error"
                ? h("button", { type: "button", class: "photo-retry", onClick: () => retry(p), disabled: isDisabled }, APP_COPY.retry)
                : null,
              h(
                "button",
                {
                  type: "button",
                  class: "photo-rm",
                  "aria-label": removePhotoAria(ex.length + idx, activeLocale),
                  disabled: isDisabled,
                  onClick: () => remove(p.key),
                },
                "×",
              ),
            ),
          ),
        ];
      },
      Show({
        when: () => remaining() > 0,
        children: () =>
          h(
            "button",
            {
              type: "button",
              class: "photo-add",
              disabled: isDisabled,
              onClick: () => inputEl?.click(),
            },
            CameraIcon(),
            () => APP_COPY.addPhoto,
          ),
      }),
      h("input", {
        ref: (el) => { inputEl = el as HTMLInputElement; },
        id: inputId,
        type: "file",
        accept: IMAGE_FILE_ACCEPT,
        multiple: true,
        hidden: true,
        disabled: isDisabled,
        onChange: (e: Event) => handleFiles((e.target as HTMLInputElement).files),
      }),
    ),
    Show({
      when: () => inlineErr(),
      children: (err) => h("p", { class: "photo-err", role: "alert" }, err),
    }),
    Show({
      when: () => photos().find((p) => p.status === "error" && p.error)?.error,
      children: (err) => h("p", { class: "photo-err", role: "alert" }, err),
    }),
    showHint ? h("p", { class: "photo-hint" }, () => APP_COPY.photoHint) : null,
  );
}

/** Record detail / admin entry detail photo proof card with lightbox (v112-38c). */
export function PhotoGalleryCard({ photos, showPrivacyHint = true }: { photos: readonly TimeEntryPhoto[]; showPrivacyHint?: boolean }) {
  if (photos.length === 0) return null;
  const openIndex = signal<number | null>(null);

  const items = (): LightboxItem[] => {
    const activeLocale = useLocale();
    return photos.map((p, idx) => ({
      id: p.id,
      src: entryPhotoUrl(p.id),
      label: photoAlt(idx, activeLocale),
      mime: p.mime,
    }));
  };

  return h(
    "section",
    { class: "card" },
    h("div", { class: "sec-head" }, h("h2", () => APP_COPY.photoSectionTitle), h("span", { class: "muted small" }, () => photoCountLine(photos.length))),
    h(
      "div",
      { class: "photo-gallery" },
      () =>
        items().map((item, idx) =>
          h(
            "button",
            { type: "button", class: "photo-card", onClick: () => openIndex.set(idx) },
            h("span", { class: "frame" }, PhotoThumb({ src: item.src, alt: item.label, mime: item.mime, lazy: true })),
            h("span", { class: "cap" }, item.label),
          ),
        ),
    ),
    showPrivacyHint ? h("p", { class: "hintline" }, () => APP_COPY.photoPrivacyHint) : null,
    Show({
      when: () => openIndex() !== null,
      children: () =>
        PhotoLightbox({
          items: items(),
          initialIndex: openIndex() ?? 0,
          onClose: () => openIndex.set(null),
        }),
    }),
  );
}
