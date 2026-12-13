import { writeAudit } from "./audit/audit";
import { createCode } from "./codes/registration-codes";
import { openDb, tx, type Db } from "./db";
import { resetMfa } from "./mfa/mfa";
import { Sessions } from "./auth/sessions";
import { activeAdminCount, findUserByEmail } from "./users/users";
import { normalizeEmail } from "./http/validate";

/**
 * Server-side CLI (contract section 2). No HTTP entry, no initial password anywhere:
 *   npm run cli -- bootstrap-admin --email <e>   one 24 h admin signup code, printed once, only while no active admin exists
 *   npm run cli -- reset-mfa --email <e>         clears a user's second factors and sessions (actor_kind = cli)
 * DATABASE_PATH selects the database (default data/timesheet.db).
 */
export type CliResult = { ok: true; out: string } | { ok: false; err: string };

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function runCli(db: Db, args: string[], nowMs: number = Date.now()): CliResult {
  const [cmd] = args;
  const email = normalizeEmail(arg(args, "--email") ?? "");
  if (cmd !== "bootstrap-admin" && cmd !== "reset-mfa") return { ok: false, err: "usage: bootstrap-admin --email <e> | reset-mfa --email <e>" };
  if (!email) return { ok: false, err: "--email <address> is required" };

  if (cmd === "bootstrap-admin") {
    return tx(db, () => {
      if (activeAdminCount(db) > 0) return { ok: false, err: "an active admin already exists; use the admin UI to invite people" } as const;
      const c = createCode(db, nowMs, { kind: "signup", presetRole: "admin", note: "bootstrap-admin: " + email, expiresInHours: 24, createdBy: null });
      writeAudit(db, nowMs, { action: "regcode.created", actorKind: "cli", targetKind: "registration_code", targetId: c.id, meta: { kind: "signup", presetRole: "admin", bootstrap: true, expiresAt: c.expiresAt } });
      return { ok: true, out: "Admin registration code (shown once, valid until " + c.expiresAt + "):\n" + c.code + "\nOpen /redeem and enter it." } as const;
    });
  }

  return tx(db, () => {
    const user = findUserByEmail(db, email);
    if (!user) return { ok: false, err: "no such user" } as const;
    // v1.8: the same audit rules as HTTP mfa/reset (v1.7 B2).
    const hadSecondFactor = resetMfa(db, nowMs, user.id);
    const count = new Sessions(db, () => nowMs).revokeAllLive(user.id);
    if (hadSecondFactor) writeAudit(db, nowMs, { action: "mfa.reset_by_admin", actorKind: "cli", targetKind: "user", targetId: user.id, meta: { target_user_id: user.id } });
    if (count > 0) writeAudit(db, nowMs, { action: "user.sessions_revoked", actorKind: "cli", targetKind: "user", targetId: user.id, meta: { count, reason: "mfa_reset" } });
    return { ok: true, out: "Second factors and sessions cleared for " + email + ". Next login goes through enrolment again." } as const;
  });
}

const isMain = process.argv[1] && /cli\.[tj]s$/.test(process.argv[1]);
if (isMain) {
  const db = openDb(process.env.DATABASE_PATH?.trim() || "data/timesheet.db");
  const r = runCli(db, process.argv.slice(2));
  if (r.ok) console.log(r.out);
  else {
    console.error(r.err);
    process.exitCode = 1;
  }
  db.close();
}
