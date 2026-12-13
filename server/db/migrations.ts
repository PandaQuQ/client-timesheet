/**
 * Ordered schema migrations. Append new entries (M2: time_entries, reimbursements, files, change_requests,
 * idempotency_keys; M4: share pages); never edit an applied one.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "m1_accounts_codes_mfa",
    sql: `
CREATE TABLE registration_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'signup' CHECK (kind IN ('signup','password_reset')),
  target_user_id TEXT REFERENCES users(id),
  preset_role TEXT CHECK (preset_role IS NULL OR preset_role IN ('admin','employee')),
  preset_display_name TEXT,
  note TEXT,
  expires_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT REFERENCES users(id),
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id),
  CHECK (kind = 'password_reset' OR target_user_id IS NULL),
  CHECK (kind = 'signup' OR target_user_id IS NOT NULL)
);
CREATE INDEX registration_codes_expires ON registration_codes(expires_at);
CREATE INDEX registration_codes_created ON registration_codes(created_at, id);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  display_name_norm TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin','employee')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  password_hash TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  mfa_required INTEGER NOT NULL CHECK (mfa_required IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_via_code_id TEXT REFERENCES registration_codes(id),
  CHECK (role <> 'admin' OR mfa_required = 1)
);
CREATE INDEX users_role_status ON users(role, status);
CREATE INDEX users_created ON users(created_at, id);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  state TEXT NOT NULL CHECK (state IN ('mfa_pending','enroll_required','active')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  idle_expires_at TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX sessions_user_live ON sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_absolute ON sessions(absolute_expires_at);

CREATE TABLE user_totp (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  secret_enc TEXT NOT NULL,
  confirmed_at TEXT,
  last_used_step INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  credential_id BLOB NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  name TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX webauthn_credentials_user ON webauthn_credentials(user_id) WHERE revoked_at IS NULL;

CREATE TABLE recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX recovery_codes_user ON recovery_codes(user_id, code_hash);

CREATE TABLE auth_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('webauthn_register','webauthn_auth')),
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX auth_challenges_user ON auth_challenges(user_id, purpose);

-- Times in this table are epoch milliseconds (counters, not user-facing data).
CREATE TABLE auth_throttle (
  key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings(key, value) VALUES ('ledger_timezone', 'Europe/London');

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_user_id TEXT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('user','cli','system','anonymous')),
  action TEXT NOT NULL,
  target_kind TEXT,
  target_id TEXT,
  before TEXT,
  after TEXT,
  meta TEXT,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX audit_log_at ON audit_log(at);
CREATE INDEX audit_log_actor ON audit_log(actor_user_id, at);
CREATE INDEX audit_log_target ON audit_log(target_kind, target_id, at);
CREATE INDEX audit_log_action ON audit_log(action, at);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
`,
  },
];
