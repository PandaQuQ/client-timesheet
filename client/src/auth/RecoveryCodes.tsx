import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import type { AuthEnv } from "./env";
import { COPY } from "./copy";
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
  const [status, setStatus] = useState("");

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <>
      <Head title="保存恢复码" lede="设备都不在手边时，用恢复码登录。每个只能用一次。" />
      <div className="card">
        <Notice icon="warn">
          <b>只显示这一次</b>
          <span>请存到密码管理器或打印出来。关掉后看不到，只能重新生成。</span>
        </Notice>
        <ul className="rcodes" aria-label="恢复码">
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
            复制全部
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => env.downloadText("recovery-codes.txt", "工时账本 恢复码（每个只能用一次）\n\n" + codes.join("\n") + "\n")}
          >
            下载 .txt
          </button>
        </div>
        <div className="status-line" role="status">
          {status}
        </div>
        <button type="button" className="btn block" onClick={onSaved}>
          我已保存
        </button>
      </div>
    </>
  );
}
