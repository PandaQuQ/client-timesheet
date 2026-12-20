import { ApiError } from "../api/errors";
import { COPY, type AuthCopy } from "./copy";

/**
 * 500 internal_error, a response we could not read, or no response at all (all ApiError). The UI shows the one fallback sentence
 * (COPY.generic) for these and never the backend `message` or the requestId.
 */
export function isServerTrouble(err: unknown): boolean {
  return err instanceof ApiError && (err.code === "internal_error" || err.code === "network_error" || err.code === "http_error");
}

/**
 * Key of an auth error sentence. Error signals store the key, not the translated text, so a message that is already
 * on screen follows a later language switch (the text is looked up in COPY when it is rendered).
 */
export type AuthErrorKey = keyof AuthCopy;

/** Translates a stored error key in the current language; null stays null (no error). Call it while rendering. */
export function authErrorText(key: AuthErrorKey | null | undefined): string | null {
  return key ? COPY[key] : null;
}
