/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" only in the screenshot build (in-browser mock backend). Unset in every real build. */
  readonly VITE_TIMESHEET_MOCK?: string;
}
