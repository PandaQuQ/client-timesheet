#!/usr/bin/env bash
# End-to-end v1.x SQLite <-> v2.0 ledger-store cutover & rollback rehearsal.
# Usage:
#   server-rs/scripts/rehearse-cutover.sh [optional-existing-sqlite-path]
# If no SQLite path is provided, synthesizes a realistic v1.15 SQLite fixture,
# runs sqlite-import -> verify -> sqlite-export, and asserts 100% per-table SHA-256 parity.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="${TIMESHEET_RS_BIN:-$REPO_ROOT/server-rs/target/debug/timesheet-server}"

if [[ ! -x "$BIN" ]]; then
  echo "[rehearse] building timesheet-server..."
  cargo build --locked --manifest-path "$REPO_ROOT/server-rs/Cargo.toml" --bin timesheet-server
fi

TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ct-rs-cutover-XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT

SRC_SQLITE="${1:-}"
if [[ -z "$SRC_SQLITE" ]]; then
  SRC_SQLITE="$TMP_ROOT/v115-source.sqlite"
  python3 - "$SRC_SQLITE" <<'PY'
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.executescript("""
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'zh-CN',
  created_at TEXT NOT NULL
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  archived_at TEXT
);
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  note TEXT NOT NULL
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO users VALUES
  ('01J00000000000000000000001', 'admin@example.com', 'Admin', 'admin', 'active', 'zh-HK', '2026-12-19T00:00:00Z'),
  ('01J00000000000000000000002', 'emp@example.com', 'Member One', 'employee', 'active', 'en-GB', '2026-12-19T00:01:00Z');
INSERT INTO projects VALUES
  ('01J00000000000000000000010', 'UKSEV Main', '#0f766e', NULL);
INSERT INTO time_entries VALUES
  ('01J00000000000000000000020', '01J00000000000000000000002', '01J00000000000000000000010',
   '2026-12-19T09:00:00Z', '2026-12-19T12:30:00Z', 'Morning shift');
INSERT INTO audit_log VALUES
  ('01J00000000000000000000030', '01J00000000000000000000001', 'project.created', '01J00000000000000000000010', '2026-12-19T00:02:00Z');
""")
conn.commit()
conn.close()
PY
fi

LEDGER_DIR="$TMP_ROOT/ledger"
ROLLBACK_SQLITE="$TMP_ROOT/v115-rollback.sqlite"

echo "[rehearse] 1/3 sqlite-import -> $LEDGER_DIR"
IMPORT_OUT="$("$BIN" sqlite-import "$SRC_SQLITE" "$LEDGER_DIR")"
echo "$IMPORT_OUT"

echo "[rehearse] 2/3 verify CRC32C pages & WAL integrity"
"$BIN" verify "$LEDGER_DIR"

echo "[rehearse] 3/3 sqlite-export (rollback) -> $ROLLBACK_SQLITE"
EXPORT_OUT="$("$BIN" sqlite-export "$LEDGER_DIR" "$ROLLBACK_SQLITE")"
echo "$EXPORT_OUT"

# Assert exact per-table digest parity between import and rollback export.
IMPORT_DIGESTS="$(printf '%s\n' "$IMPORT_OUT" | tail -n +2 | sort)"
EXPORT_DIGESTS="$(printf '%s\n' "$EXPORT_OUT" | tail -n +2 | sort)"
if [[ "$IMPORT_DIGESTS" != "$EXPORT_DIGESTS" ]]; then
  echo "[rehearse] FAIL: import vs rollback export digests differ!" >&2
  exit 1
fi

echo "[rehearse] PASS: lossless SQLite <-> ledger-store cutover & rollback verified (100% SHA-256 parity)."
