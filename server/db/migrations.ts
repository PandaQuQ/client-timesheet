/**
 * Ordered schema migrations. Append new entries (M2: time_entries, reimbursements, files, change_requests,
 * idempotency_keys; M4: share pages); never edit an applied one.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Runs PRAGMA foreign_keys = OFF outside the tx and enforces PRAGMA foreign_key_check before commit. */
  disableForeignKeys?: boolean;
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
  {
    version: 2,
    name: "m2_time_entries_reimbursements_change_requests",
    sql: `
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_minutes INTEGER,
  project TEXT,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','closed','void')),
  source TEXT NOT NULL CHECK (source IN ('clock','admin')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  CHECK (status <> 'open' OR ended_at IS NULL),
  CHECK (status <> 'closed' OR (ended_at IS NOT NULL AND duration_minutes IS NOT NULL))
);
CREATE UNIQUE INDEX time_entries_one_open ON time_entries(user_id) WHERE status = 'open';
CREATE INDEX time_entries_user_start ON time_entries(user_id, started_at);
CREATE INDEX time_entries_start ON time_entries(started_at);

CREATE TABLE files (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  storage_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX files_owner ON files(owner_user_id, created_at);

CREATE TABLE reimbursements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  currency TEXT NOT NULL DEFAULT 'GBP' CHECK (length(currency) = 3 AND currency = upper(currency)),
  expense_date TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('transport','meals','lodging','supplies','other')),
  receipt_file_id TEXT REFERENCES files(id),
  status TEXT NOT NULL CHECK (status IN ('submitted','approved','rejected','void')),
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX reimbursements_user_created ON reimbursements(user_id, created_at);
CREATE INDEX reimbursements_status ON reimbursements(status);

CREATE TABLE change_requests (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(id),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('time_entry','reimbursement')),
  target_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('update','void')),
  proposed_diff TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','withdrawn')),
  reviewer_id TEXT REFERENCES users(id),
  review_note TEXT,
  applied_before TEXT,
  applied_after TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  CHECK (status = 'pending' OR decided_at IS NOT NULL),
  CHECK (status NOT IN ('approved','rejected') OR reviewer_id IS NOT NULL),
  CHECK (status <> 'rejected' OR review_note IS NOT NULL),
  CHECK (status <> 'approved' OR (applied_before IS NOT NULL AND applied_after IS NOT NULL))
);
CREATE UNIQUE INDEX change_requests_one_pending ON change_requests(target_kind, target_id) WHERE status = 'pending';
CREATE INDEX change_requests_target ON change_requests(target_kind, target_id, created_at);
CREATE INDEX change_requests_requester ON change_requests(requester_id, created_at);
CREATE INDEX change_requests_status ON change_requests(status, created_at);

CREATE TABLE idempotency_keys (
  user_id TEXT NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, endpoint, key)
);
CREATE INDEX idempotency_keys_created ON idempotency_keys(created_at);
`,
  },
  {
    version: 3,
    name: "m4_share_pages",
    sql: `
CREATE TABLE share_pages (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  range_start TEXT NOT NULL,
  range_end TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  last_accessed_at TEXT,
  access_count INTEGER NOT NULL DEFAULT 0,
  CHECK (range_start <= range_end),
  CHECK (julianday(range_end) - julianday(range_start) <= 365)
);
CREATE INDEX share_pages_created ON share_pages(created_at, id);

CREATE TABLE share_page_users (
  share_page_id TEXT NOT NULL REFERENCES share_pages(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (share_page_id, user_id)
);
`,
  },
  {
    version: 4,
    name: "v111_user_preferences",
    sql: `
ALTER TABLE users ADD COLUMN session_timeout_hours INTEGER NULL CHECK (session_timeout_hours IS NULL OR (session_timeout_hours >= 1 AND session_timeout_hours <= 720));
ALTER TABLE users ADD COLUMN locale TEXT NOT NULL DEFAULT 'auto' CHECK (locale IN ('auto', 'zh-CN', 'zh-HK', 'en-GB', 'hi'));
`,
  },
  {
    version: 5,
    name: "v112_clock_photos_and_share_links",
    sql: `
CREATE TABLE time_entries_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_minutes INTEGER,
  project TEXT,
  note TEXT,
  status TEXT NOT NULL CHECK (status IN ('open','closed','void')),
  source TEXT NOT NULL CHECK (source IN ('clock','admin','manual')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ended_at IS NULL OR ended_at > started_at),
  CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  CHECK (status <> 'open' OR ended_at IS NULL),
  CHECK (status <> 'closed' OR (ended_at IS NOT NULL AND duration_minutes IS NOT NULL))
);
INSERT INTO time_entries_new(id, user_id, started_at, ended_at, duration_minutes, project, note, status, source, version, created_at, updated_at)
SELECT id, user_id, started_at, ended_at, duration_minutes, project, note, status, source, version, created_at, updated_at FROM time_entries;
DROP TABLE time_entries;
ALTER TABLE time_entries_new RENAME TO time_entries;
CREATE UNIQUE INDEX time_entries_one_open ON time_entries(user_id) WHERE status = 'open';
CREATE INDEX time_entries_user_start ON time_entries(user_id, started_at);
CREATE INDEX time_entries_start ON time_entries(started_at);

CREATE TABLE time_entry_photos (
  time_entry_id TEXT NOT NULL REFERENCES time_entries(id),
  file_id TEXT NOT NULL UNIQUE REFERENCES files(id),
  sort_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (time_entry_id, file_id)
);

ALTER TABLE share_pages ADD COLUMN show_photos INTEGER NOT NULL DEFAULT 0 CHECK (show_photos IN (0, 1));
ALTER TABLE share_pages ADD COLUMN token_enc TEXT NULL;
`,
  },
  {
    version: 6,
    name: "v113_projects",
    sql: `
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  description TEXT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  assigned_by TEXT NOT NULL REFERENCES users(id),
  assigned_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_members_user ON project_members(user_id, project_id);

ALTER TABLE time_entries ADD COLUMN project_id TEXT NULL REFERENCES projects(id);
CREATE INDEX time_entries_project_start ON time_entries(project_id, started_at);

CREATE TABLE share_page_projects (
  share_page_id TEXT NOT NULL REFERENCES share_pages(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (share_page_id, project_id)
);
`,
  },
  {
    version: 7,
    name: "v115_users_soft_delete",
    disableForeignKeys: true,
    sql: `
CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  display_name_norm TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','employee')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','deleted')),
  password_hash TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  mfa_required INTEGER NOT NULL CHECK (mfa_required IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_via_code_id TEXT REFERENCES registration_codes(id),
  session_timeout_hours INTEGER NULL CHECK (session_timeout_hours IS NULL OR (session_timeout_hours >= 1 AND session_timeout_hours <= 720)),
  locale TEXT NOT NULL DEFAULT 'auto' CHECK (locale IN ('auto', 'zh-CN', 'zh-HK', 'en-GB', 'hi')),
  deleted_at TEXT NULL,
  CHECK (role <> 'admin' OR mfa_required = 1)
);
INSERT INTO users_new(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, created_via_code_id, session_timeout_hours, locale, deleted_at)
SELECT id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, created_via_code_id, session_timeout_hours, locale, NULL FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX users_role_status ON users(role, status);
CREATE INDEX users_created ON users(created_at, id);
CREATE UNIQUE INDEX users_email_live ON users(email COLLATE NOCASE) WHERE status <> 'deleted';
CREATE UNIQUE INDEX users_display_name_norm_live ON users(display_name_norm) WHERE status <> 'deleted';
`,
  },
  {
    version: 8,
    name: "v21_positions_charging_fuel_ur",
    disableForeignKeys: true,
    sql: `
CREATE TABLE positions (
  id TEXT PRIMARY KEY,
  code TEXT NULL UNIQUE,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  name_i18n_json TEXT NULL,
  allow_charging_fuel INTEGER NOT NULL DEFAULT 0 CHECK (allow_charging_fuel IN (0,1)),
  archived_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO positions(id, code, name, name_norm, name_i18n_json, allow_charging_fuel, archived_at, created_at, updated_at) VALUES
  ('pos_driver_safety', 'driver_safety', '司机 / 安全员', '司机 / 安全员', '{"zh-CN":"司机 / 安全员","zh-HK":"司機 / 安全員","en-GB":"Driver / Safety Operator","hi":"ड्राइवर / सेफ़्टी ऑपरेटर","ur":"ڈرائیور / سیفٹی آپریٹر"}', 1, NULL, '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z'),
  ('pos_test_engineer', 'test_engineer', '测试工程师', '测试工程师', '{"zh-CN":"测试工程师","zh-HK":"測試工程師","en-GB":"Test Engineer","hi":"टेस्ट इंजीनियर","ur":"ٹیسٹ انجینئر"}', 0, NULL, '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z'),
  ('pos_field_app_engineer', 'field_app_engineer', '前方应用工程师', '前方应用工程师', '{"zh-CN":"前方应用工程师","zh-HK":"現場應用工程師","en-GB":"Field Application Engineer","hi":"फ़ील्ड एप्लिकेशन इंजीनियर","ur":"فیلڈ ایپلیکیشن انجینئر"}', 0, NULL, '2026-12-19T00:00:00Z', '2026-12-19T00:00:00Z');

CREATE TABLE users_v21 (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  display_name_norm TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','employee')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','deleted')),
  password_hash TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  mfa_required INTEGER NOT NULL CHECK (mfa_required IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_via_code_id TEXT REFERENCES registration_codes(id),
  session_timeout_hours INTEGER NULL CHECK (session_timeout_hours IS NULL OR (session_timeout_hours >= 1 AND session_timeout_hours <= 720)),
  locale TEXT NOT NULL DEFAULT 'auto' CHECK (locale IN ('auto', 'zh-CN', 'zh-HK', 'en-GB', 'hi', 'ur')),
  deleted_at TEXT NULL,
  position_id TEXT NULL REFERENCES positions(id),
  CHECK (role <> 'admin' OR mfa_required = 1)
);
INSERT INTO users_v21(id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, created_via_code_id, session_timeout_hours, locale, deleted_at, position_id)
SELECT id, email, display_name, display_name_norm, role, status, password_hash, timezone, mfa_required, created_at, updated_at, created_via_code_id, session_timeout_hours, locale, deleted_at, NULL FROM users;
DROP TABLE users;
ALTER TABLE users_v21 RENAME TO users;
CREATE INDEX users_role_status ON users(role, status);
CREATE INDEX users_created ON users(created_at, id);
CREATE UNIQUE INDEX users_email_live ON users(email COLLATE NOCASE) WHERE status <> 'deleted';
CREATE UNIQUE INDEX users_display_name_norm_live ON users(display_name_norm) WHERE status <> 'deleted';

ALTER TABLE registration_codes ADD COLUMN preset_position_id TEXT NULL REFERENCES positions(id);

CREATE TABLE reimbursements_v21 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0 AND amount_minor <= 100000000),
  currency TEXT NOT NULL DEFAULT 'GBP' CHECK (length(currency) = 3 AND currency = upper(currency)),
  expense_date TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('transport','meals','lodging','supplies','other','charging','fuel')),
  receipt_file_id TEXT REFERENCES files(id),
  status TEXT NOT NULL CHECK (status IN ('submitted','approved','rejected','void')),
  decided_by TEXT REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO reimbursements_v21(id, user_id, amount_minor, currency, expense_date, description, category, receipt_file_id, status, decided_by, decided_at, decision_note, version, created_at, updated_at)
SELECT id, user_id, amount_minor, currency, expense_date, description, category, receipt_file_id, status, decided_by, decided_at, decision_note, version, created_at, updated_at FROM reimbursements;
DROP TABLE reimbursements;
ALTER TABLE reimbursements_v21 RENAME TO reimbursements;
CREATE INDEX reimbursements_user_created ON reimbursements(user_id, created_at);
CREATE INDEX reimbursements_status ON reimbursements(status);
`,
  },
];
