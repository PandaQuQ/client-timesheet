import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import type { AuthEnv } from "./env";
import { COPY, useAuthCopy } from "./copy";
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
  useAuthCopy();
  const [status, setStatus] = useState("");

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <>
      <Head title={COPY.saveRecoveryTitle} lede={COPY.saveRecoveryLede} />
      <div className="card">
        <Notice icon="warn">
          <b>{COPY.shownOnceBold}</b>
          <span>{COPY.shownOnceDesc}</span>
        </Notice>
        <ul className="rcodes" aria-label={COPY.recoveryLabel}>
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              env.copyText(codes.join("\n")).then(
                () => setStatus(COPY.copied),
                () => setStatus(COPY.copyFailed),
              );
            }}
          >
            <Icon name="copy" size={16} />
            {COPY.copyAllBtn}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => env.downloadText("recovery-codes.txt", COPY.downloadHeader + "\n\n" + codes.join("\n") + "\n")}
          >
            {COPY.downloadTxtBtn}
          </button>
        </div>
        <div className="status-line" role="status">
          {status}
        </div>
        <button type="button" className="btn block" onClick={onSaved}>
          {COPY.savedBtn}
        </button>
      </div>
    </>
  );
}
