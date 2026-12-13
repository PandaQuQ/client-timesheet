import type { ReactNode } from "react";

/** Minimal placeholder frame shared by every entry. Must stay free of api/auth imports (the share entry uses it). */
export function PageShell({ kicker, title, children }: { kicker?: string; title: string; children?: ReactNode }) {
  return (
    <main className="shell">
      <section className="card">
        {kicker && <p className="kicker">{kicker}</p>}
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}
