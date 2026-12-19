import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, type Migration } from "./migrations";

export type Db = DatabaseSync;
type Param = null | number | bigint | string | Uint8Array;

/** Opens (and migrates) the SQLite database: WAL, foreign keys on, busy timeout (contract section 0). */
export function openDb(file: string, migrations: Migration[] = MIGRATIONS): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db, migrations);
  return db;
}

export function migrate(db: Db, migrations: Migration[]): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
  const applied = new Set(all<{ version: number }>(db, "SELECT version FROM schema_migrations").map((r) => r.version));
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (applied.has(m.version)) continue;
    if (m.disableForeignKeys) db.exec("PRAGMA foreign_keys = OFF");
    try {
      tx(db, () => {
        db.exec(m.sql);
        if (m.disableForeignKeys) {
          const violations = all<Record<string, unknown>>(db, "PRAGMA foreign_key_check");
          if (violations.length > 0) {
            throw new Error("migration v" + m.version + " failed foreign_key_check: " + JSON.stringify(violations[0]));
          }
        }
        run(db, "INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)", m.version, m.name, new Date().toISOString());
      });
    } finally {
      if (m.disableForeignKeys) db.exec("PRAGMA foreign_keys = ON");
    }
  }
}

const depth = new WeakMap<Db, number>();

/**
 * Runs fn in BEGIN IMMEDIATE (nested calls become savepoints). fn must be synchronous:
 * do async work (argon2, network) before opening the transaction.
 */
export function tx<T>(db: Db, fn: () => T): T {
  const d = depth.get(db) ?? 0;
  const sp = "sp" + d;
  db.exec(d === 0 ? "BEGIN IMMEDIATE" : "SAVEPOINT " + sp);
  depth.set(db, d + 1);
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error("tx() callback must be synchronous");
    db.exec(d === 0 ? "COMMIT" : "RELEASE " + sp);
    return result;
  } catch (e) {
    db.exec(d === 0 ? "ROLLBACK" : "ROLLBACK TO " + sp + "; RELEASE " + sp);
    throw e;
  } finally {
    depth.set(db, d);
  }
}

export function get<T>(db: Db, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function all<T>(db: Db, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

/** Returns the number of changed rows. */
export function run(db: Db, sql: string, ...params: Param[]): number {
  return Number(db.prepare(sql).run(...params).changes);
}

/** True when the error is a SQLite UNIQUE violation on the given "table.column". */
export function isUniqueViolation(e: unknown, column: string): boolean {
  return e instanceof Error && /UNIQUE constraint failed/.test(e.message) && e.message.includes(column);
}
