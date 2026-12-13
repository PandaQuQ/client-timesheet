export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
  reset(widgetId: string): void;
}

/** The slice of Document the loader needs, so it can be tested without a DOM. */
export interface ScriptHost {
  createElement(tag: "script"): { src: string; async: boolean; onload: (() => void) | null; onerror: (() => void) | null };
  head: { appendChild(node: never): unknown };
}

const loads = new WeakMap<object, Promise<void>>();

/** Appends the Turnstile script once per document. Only imported by the /login, /register and /redeem entries. */
export function loadTurnstileScript(doc: ScriptHost): Promise<void> {
  const cached = loads.get(doc);
  if (cached) return cached;
  const p = new Promise<void>((resolve, reject) => {
    const el = doc.createElement("script");
    el.src = TURNSTILE_SCRIPT_URL;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      loads.delete(doc);
      reject(new Error("turnstile script failed to load"));
    };
    doc.head.appendChild(el as never);
  });
  loads.set(doc, p);
  return p;
}
