//! v1.15 SQLite -> v2.0 `ledger-store` migration & strict CLI verification.
//!
//! Performs deterministic field and table conversions so a production v1.15 (v1-v7)
//! SQLite database migrates cleanly with zero password/TOTP/share-page/file regressions:
//! - `share_page_users` / `share_page_projects` -> `share_pages.user_ids_json` / `project_ids_json`
//! - `share_pages.range_start` / `range_end` -> `from_date` / `to_date`
//! - `projects.status = 'archived'` -> `projects.archived_at`
//! - `files.mime` / `storage_key` -> `files.mime_type` / `files.filename`
//! - `time_entry_photos` composite PK `(time_entry_id, file_id)` -> `id` PK
//! - `registration_codes.preset_role` -> `role`
//! - `time_entries.status = 'void'` -> `deleted_at`
//! - `settings` <-> `app_settings` sync

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{
    decode_row, encode_row, sqlite_import, LedgerStore, Row, SqliteMigrationSummary, TableDigest,
    Value, VerifyReport,
};

use crate::json::JsonValue;
use crate::schema::register_all_tables;
use crate::state::{row_i64, row_str};
use crate::time::now_iso;

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// Strict `sqlite-import`: validates source SQLite file before importing, then transforms
/// v1.15 schema rows into v2.0 `ledger-store` format and verifies all indexes/constraints.
pub fn import_v1_sqlite(
    sqlite_path: impl AsRef<Path>,
    ledger_dir: impl AsRef<Path>,
) -> Result<SqliteMigrationSummary, String> {
    let sqlite_path = sqlite_path.as_ref();
    let ledger_dir = ledger_dir.as_ref();

    if !sqlite_path.exists() {
        return Err(format!(
            "SQLite source path does not exist: {}",
            sqlite_path.display()
        ));
    }
    if !sqlite_path.is_file() {
        return Err(format!(
            "SQLite source path is not a regular file: {}",
            sqlite_path.display()
        ));
    }
    let mut header = [0u8; 16];
    let mut f = File::open(sqlite_path).map_err(|e| {
        format!(
            "failed to open SQLite source {}: {e}",
            sqlite_path.display()
        )
    })?;
    f.read_exact(&mut header).map_err(|_| {
        format!(
            "SQLite source {} is too small or unreadable",
            sqlite_path.display()
        )
    })?;
    if &header != SQLITE_MAGIC {
        return Err(format!(
            "file {} is not a valid SQLite 3 database",
            sqlite_path.display()
        ));
    }

    let summary = sqlite_import(sqlite_path, ledger_dir)
        .map_err(|e| format!("ledger-store sqlite_import failed: {e}"))?;

    let mut store = LedgerStore::open(ledger_dir)
        .map_err(|e| format!("failed to reopen imported ledger-store: {e}"))?;
    transform_v1_rows(&mut store)?;
    // Rebuild every v2.0 table cleanly through `register_all_tables` + `tx.put_row`
    // so that ALL primary keys, unique indexes (`users_email_live`, `share_token_uniq`, etc.),
    // and secondary indexes (`time_entries_user_start`, etc.) are 100% populated.
    // Every table registered in `schema::register_all_tables` (users first for FKs).
    let v2_tables = [
        "users",
        "sessions",
        "registration_codes",
        "user_totp",
        "recovery_codes",
        "projects",
        "project_members",
        "time_entries",
        "time_entry_photos",
        "change_requests",
        "reimbursements",
        "share_pages",
        "audit_log",
        "app_settings",
        "files",
        "positions",
        "idempotency_keys",
        "settings",
        "webauthn_credentials",
        "auth_challenges",
    ];
    let mut table_rows: Vec<(&str, Vec<Row>)> = Vec::new();
    for t in v2_tables {
        if let Ok(rows) = scan_decoded(&store, t) {
            table_rows.push((t, rows.into_iter().map(|(_, r)| r).collect()));
        }
    }
    drop(store);

    let stage_dir = ledger_dir.with_file_name(format!(
        "{}.v2stage",
        ledger_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("ledger")
    ));
    let _ = fs::remove_dir_all(&stage_dir);
    let mut v2_store = LedgerStore::open(&stage_dir)
        .map_err(|e| format!("failed to open staged v2 ledger: {e}"))?;
    register_all_tables(&mut v2_store)
        .map_err(|e| format!("v2.0 schema validation failed after migration: {e}"))?;
    for (t, rows) in table_rows {
        if rows.is_empty() {
            continue;
        }
        let mut tx = v2_store.begin_write();
        for row in rows {
            tx.put_row(t, row)
                .map_err(|e| format!("failed to index migrated row in {t}: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit indexed table {t}: {e}"))?;
    }
    v2_store
        .checkpoint()
        .map_err(|e| format!("checkpoint failed after migration: {e}"))?;
    crate::routes::positions::seed_builtin_positions(&mut v2_store)?;
    drop(v2_store);

    fs::remove_dir_all(ledger_dir).map_err(|e| format!("failed to replace raw ledger dir: {e}"))?;
    fs::rename(&stage_dir, ledger_dir)
        .map_err(|e| format!("failed to finalize migrated ledger dir: {e}"))?;

    Ok(summary)
}

/// Strict `verify`: fails non-zero if `dir` does not exist, is not a directory,
/// or contains neither `ledger.snap` nor `ledger.wal`.
pub fn verify_ledger_dir(dir: impl AsRef<Path>) -> Result<VerifyReport, String> {
    let dir = dir.as_ref();
    if !dir.exists() {
        return Err(format!(
            "ledger directory does not exist: {}",
            dir.display()
        ));
    }
    if !dir.is_dir() {
        return Err(format!("ledger path is not a directory: {}", dir.display()));
    }
    let has_snap = dir.join("ledger.snap").is_file();
    let has_wal = dir.join("ledger.wal").is_file();
    if !has_snap && !has_wal {
        return Err(format!(
            "ledger directory {} has neither ledger.snap nor ledger.wal",
            dir.display()
        ));
    }
    LedgerStore::verify_dir(dir).map_err(|e| format!("ledger verify failed: {e}"))
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const PY_EXPORT_SQLITE: &str = r#"
import os, sqlite3, sys

dst = sys.argv[1]
parent = os.path.dirname(os.path.abspath(dst))
if parent:
    os.makedirs(parent, exist_ok=True)
tmp = f"{dst}.tmp.{os.getpid()}"
if os.path.exists(tmp):
    os.remove(tmp)

def decode_val(tok):
    tag, rest = tok.split(":", 1)
    if tag == "N":
        return None
    if tag == "I":
        return int(rest)
    if tag == "T":
        return bytes.fromhex(rest).decode("utf-8")
    if tag == "B":
        return bytes.fromhex(rest)
    raise ValueError(f"unknown tag: {tag}")

conn = sqlite3.connect(tmp)
try:
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode=DELETE")
    cur.execute("PRAGMA synchronous=FULL")
    current_table = None
    current_cols = []
    expected_counts = {}
    for raw_line in sys.stdin:
        line = raw_line.rstrip("\r\n")
        if not line:
            continue
        parts = line.split("\t")
        kind = parts[0]
        if kind == "TABLE":
            current_table = parts[1]
            ddl = bytes.fromhex(parts[2]).decode("utf-8")
            cols_str = parts[3] if len(parts) > 3 else ""
            expected_counts[current_table] = int(parts[4]) if len(parts) > 4 else 0
            current_cols = [c for c in cols_str.split(",") if c]
            cur.execute(ddl)
        elif kind == "ROW":
            vals = [decode_val(tok) for tok in parts[1].split("|")] if len(parts) > 1 and parts[1] else []
            qcols = ",".join('"' + c.replace('"', '""') + '"' for c in current_cols)
            qmarks = ",".join("?" for _ in current_cols)
            qtbl = '"' + current_table.replace('"', '""') + '"'
            cur.execute(f"INSERT INTO {qtbl} ({qcols}) VALUES ({qmarks})", vals)
    conn.commit()
    for tbl, exp in expected_counts.items():
        qtbl = '"' + tbl.replace('"', '""') + '"'
        actual = cur.execute(f"SELECT COUNT(*) FROM {qtbl}").fetchone()[0]
        if actual != exp:
            raise RuntimeError(f"row count mismatch on {tbl}: expected {exp}, got {actual}")
finally:
    conn.close()

os.replace(tmp, dst)
"#;

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn encode_tagged_value(v: &Value) -> String {
    match v {
        Value::Null => "N:".into(),
        Value::Int(i) => format!("I:{i}"),
        Value::Text(s) => format!("T:{}", hex_encode(s.as_bytes())),
        Value::Blob(b) => format!("B:{}", hex_encode(b)),
    }
}

fn quote_sql_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// Read-only `sqlite-export`: verifies `ledger_dir` without writing to it, stages a private
/// read-only copy into a temp directory (so `:ro` mounts and live containers never fail on LOCK
/// or WAL open), and exports every user table directly from `LedgerStore` without requiring
/// `_ledger_sqlite_meta`.
pub fn export_v2_sqlite(
    ledger_dir: impl AsRef<Path>,
    sqlite_path: impl AsRef<Path>,
) -> Result<SqliteMigrationSummary, String> {
    let ledger_dir = ledger_dir.as_ref();
    let sqlite_path = sqlite_path.as_ref();

    // 1. Read-only integrity check first.
    verify_ledger_dir(ledger_dir)?;

    // 2. Copy data files (excluding LOCK / *.tmp) into a private writable temp directory
    //    so `ledger_dir` can be mounted read-only (`:ro`) and never contends with a live server.
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let stage_dir = std::env::temp_dir().join(format!(
        "timesheet-sqlite-export-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&stage_dir)
        .map_err(|e| format!("failed to create export staging dir: {e}"))?;
    let _guard = TempDirGuard(stage_dir.clone());

    let entries = fs::read_dir(ledger_dir)
        .map_err(|e| format!("failed to read ledger dir {}: {e}", ledger_dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("failed to inspect ledger entry: {e}"))?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name == "LOCK" || name.ends_with(".lock") || name.ends_with(".tmp") {
            continue;
        }
        let dst = stage_dir.join(name);
        fs::copy(&path, &dst).map_err(|e| {
            format!(
                "failed to stage ledger file {} for read-only export: {e}",
                path.display()
            )
        })?;
        // Ensure the staged copy is owner-writable (0600) even if the source file was 0444.
        // Explicit mode avoids making the file writable by group or others.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dst, fs::Permissions::from_mode(0o600)).map_err(|e| {
                format!(
                    "failed to set owner permissions on staged ledger file {}: {e}",
                    dst.display()
                )
            })?;
        }
    }

    let store = LedgerStore::open(&stage_dir)
        .map_err(|e| format!("failed to open staged ledger for export: {e}"))?;

    let mut tables: Vec<String> = store
        .table_names()
        .into_iter()
        .filter(|t| !t.starts_with("_ledger_"))
        .collect();
    tables.sort();

    let mut payload = String::new();
    let mut digests = Vec::with_capacity(tables.len());

    for table in tables {
        let raw_rows = store
            .scan(&table)
            .map_err(|e| format!("failed to scan table {table}: {e}"))?;
        let (count, sha256) = store
            .table_hash(&table)
            .map_err(|e| format!("failed to hash table {table}: {e}"))?;

        let mut decoded_rows = Vec::with_capacity(raw_rows.len());
        let mut col_set: BTreeSet<String> = BTreeSet::new();
        for (_k, v_bytes) in raw_rows {
            let row = decode_row(&v_bytes)
                .map_err(|e| format!("failed to decode row in table {table}: {e}"))?;
            for k in row.keys() {
                col_set.insert(k.clone());
            }
            decoded_rows.push(row);
        }

        let mut cols: Vec<String> = Vec::with_capacity(col_set.len().max(1));
        if col_set.is_empty() {
            cols.push("id".to_string());
        } else {
            for preferred in ["id", "key"] {
                if col_set.remove(preferred) {
                    cols.push(preferred.to_string());
                }
            }
            cols.extend(col_set);
        }

        let mut col_defs = Vec::with_capacity(cols.len());
        for col in &cols {
            let mut saw_int = false;
            let mut saw_blob = false;
            let mut saw_text = false;
            for row in &decoded_rows {
                match row.get(col) {
                    Some(Value::Int(_)) => saw_int = true,
                    Some(Value::Blob(_)) => saw_blob = true,
                    Some(Value::Text(_)) => saw_text = true,
                    Some(Value::Null) | None => {}
                }
            }
            let affinity = if saw_int && !saw_text && !saw_blob {
                "INTEGER"
            } else if saw_blob && !saw_text && !saw_int {
                "BLOB"
            } else {
                "TEXT"
            };
            col_defs.push(format!("{} {affinity}", quote_sql_ident(col)));
        }

        let ddl = format!(
            "CREATE TABLE {} ({})",
            quote_sql_ident(&table),
            col_defs.join(", ")
        );
        payload.push_str(&format!(
            "TABLE\t{table}\t{}\t{}\t{count}\n",
            hex_encode(ddl.as_bytes()),
            cols.join(",")
        ));

        for row in &decoded_rows {
            let encoded: Vec<String> = cols
                .iter()
                .map(|c| encode_tagged_value(row.get(c).unwrap_or(&Value::Null)))
                .collect();
            payload.push_str("ROW\t");
            payload.push_str(&encoded.join("|"));
            payload.push('\n');
        }

        digests.push(TableDigest {
            table,
            rows: count,
            sha256,
        });
    }

    let mut child = Command::new("python3")
        .arg("-c")
        .arg(PY_EXPORT_SQLITE)
        .arg(sqlite_path)
        .stdin(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn python3 for sqlite-export: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(payload.as_bytes())
            .map_err(|e| format!("failed to pipe export payload to python3: {e}"))?;
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("failed to wait for python3 sqlite-export: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "sqlite3 export failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    Ok(SqliteMigrationSummary { tables: digests })
}

fn transform_v1_rows(store: &mut LedgerStore) -> Result<(), String> {
    // 1. Collect share_page_users & share_page_projects join tables (if present)
    let mut sp_users: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
    if let Ok(rows) = scan_decoded(store, "share_page_users") {
        for (_, row) in rows {
            let sp_id = row_str(&row, "share_page_id").to_string();
            let uid = row_str(&row, "user_id").to_string();
            let order = row_i64(&row, "sort_order").unwrap_or(0);
            if !sp_id.is_empty() && !uid.is_empty() {
                sp_users.entry(sp_id).or_default().push((order, uid));
            }
        }
    }
    for v in sp_users.values_mut() {
        v.sort_by_key(|(o, _)| *o);
    }

    let mut sp_projects: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
    if let Ok(rows) = scan_decoded(store, "share_page_projects") {
        for (_, row) in rows {
            let sp_id = row_str(&row, "share_page_id").to_string();
            let pid = row_str(&row, "project_id").to_string();
            let order = row_i64(&row, "sort_order").unwrap_or(0);
            if !sp_id.is_empty() && !pid.is_empty() {
                sp_projects.entry(sp_id).or_default().push((order, pid));
            }
        }
    }
    for v in sp_projects.values_mut() {
        v.sort_by_key(|(o, _)| *o);
    }

    // 2. Transform share_pages
    if let Ok(rows) = scan_decoded(store, "share_pages") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            let id = row_str(&row, "id").to_string();
            if row_str(&row, "from_date").is_empty() {
                let rs = row_str(&row, "range_start").to_string();
                if !rs.is_empty() {
                    row.insert("from_date".into(), Value::Text(rs));
                }
            }
            if row_str(&row, "to_date").is_empty() {
                let re = row_str(&row, "range_end").to_string();
                if !re.is_empty() {
                    row.insert("to_date".into(), Value::Text(re));
                }
            }
            if let Some(users) = sp_users.get(&id) {
                let arr = JsonValue::Array(
                    users
                        .iter()
                        .map(|(_, u)| JsonValue::from(u.clone()))
                        .collect(),
                );
                row.insert("user_ids_json".into(), Value::Text(arr.to_json_string()));
            } else if !row.contains_key("user_ids_json") {
                row.insert("user_ids_json".into(), Value::Text("[]".into()));
            }
            if let Some(projects) = sp_projects.get(&id) {
                let arr = JsonValue::Array(
                    projects
                        .iter()
                        .map(|(_, p)| JsonValue::from(p.clone()))
                        .collect(),
                );
                row.insert("project_ids_json".into(), Value::Text(arr.to_json_string()));
            } else if !row.contains_key("project_ids_json") {
                row.insert("project_ids_json".into(), Value::Text("[]".into()));
            }
            tx.put("share_pages", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate share_pages: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit share_pages migration: {e}"))?;
    }

    // 3. Transform projects: status='archived' -> archived_at
    if let Ok(rows) = scan_decoded(store, "projects") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            let status = row_str(&row, "status").to_string();
            let has_archived_at = !row_str(&row, "archived_at").is_empty();
            if status == "archived" && !has_archived_at {
                let ts = if !row_str(&row, "updated_at").is_empty() {
                    row_str(&row, "updated_at").to_string()
                } else if !row_str(&row, "created_at").is_empty() {
                    row_str(&row, "created_at").to_string()
                } else {
                    now_iso()
                };
                row.insert("archived_at".into(), Value::Text(ts));
            } else if !row.contains_key("archived_at") {
                row.insert("archived_at".into(), Value::Null);
            }
            tx.put("projects", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate projects: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit projects migration: {e}"))?;
    }

    // 4. Transform files: mime -> mime_type, storage_key -> filename
    if let Ok(rows) = scan_decoded(store, "files") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            if row_str(&row, "mime_type").is_empty() {
                let mime = row_str(&row, "mime").to_string();
                if !mime.is_empty() {
                    row.insert("mime_type".into(), Value::Text(mime));
                }
            }
            if row_str(&row, "filename").is_empty() {
                let storage_key = row_str(&row, "storage_key").to_string();
                let id = row_str(&row, "id").to_string();
                let name = storage_key
                    .rsplit('/')
                    .next()
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .unwrap_or(id);
                row.insert("filename".into(), Value::Text(name));
            }
            tx.put("files", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate files: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit files migration: {e}"))?;
    }

    // 5. Transform registration_codes: preset_role -> role
    if let Ok(rows) = scan_decoded(store, "registration_codes") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            if row_str(&row, "role").is_empty() {
                let preset = row_str(&row, "preset_role").to_string();
                let role = if preset == "admin" || preset == "employee" {
                    preset
                } else {
                    "employee".to_string()
                };
                row.insert("role".into(), Value::Text(role));
            }
            tx.put("registration_codes", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate registration_codes: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit registration_codes migration: {e}"))?;
    }

    // 6. Transform time_entries: status='void' -> deleted_at
    if let Ok(rows) = scan_decoded(store, "time_entries") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            if row_str(&row, "status") == "void" && row_str(&row, "deleted_at").is_empty() {
                let ts = if !row_str(&row, "updated_at").is_empty() {
                    row_str(&row, "updated_at").to_string()
                } else {
                    now_iso()
                };
                row.insert("deleted_at".into(), Value::Text(ts));
            }
            let is_overtime = match row.get("is_overtime") {
                Some(Value::Int(n)) if *n != 0 => 1,
                _ => 0,
            };
            row.insert("is_overtime".into(), Value::Int(is_overtime));
            tx.put("time_entries", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate time_entries: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit time_entries migration: {e}"))?;
    }

    // 7. Transform time_entry_photos: composite PK (time_entry_id, file_id) -> id PK
    if let Ok(rows) = scan_decoded(store, "time_entry_photos") {
        let needs_rekey = rows.iter().any(|(_, r)| row_str(r, "id").is_empty());
        if needs_rekey {
            let mut new_rows = Vec::with_capacity(rows.len());
            {
                let mut tx = store.begin_write();
                for (raw_key, mut row) in rows {
                    tx.delete("time_entry_photos", raw_key)
                        .map_err(|e| format!("failed to delete legacy photo key: {e}"))?;
                    if row_str(&row, "id").is_empty() {
                        let eid = row_str(&row, "time_entry_id").to_string();
                        let fid = row_str(&row, "file_id").to_string();
                        row.insert("id".into(), Value::Text(format!("{eid}:{fid}")));
                    }
                    new_rows.push(row);
                }
                tx.commit()
                    .map_err(|e| format!("failed to commit legacy photo cleanup: {e}"))?;
            }
            // Register table with `id` PK and insert transformed rows
            store
                .register_table(
                    ledger_store::TableSchema::new("time_entry_photos", vec!["id".into()])
                        .with_secondary_index(
                            "photos_entry_idx",
                            vec!["time_entry_id".into()],
                            None,
                        ),
                )
                .map_err(|e| format!("failed to register time_entry_photos: {e}"))?;
            let mut tx = store.begin_write();
            for row in new_rows {
                tx.put_row("time_entry_photos", row)
                    .map_err(|e| format!("failed to insert migrated photo row: {e}"))?;
            }
            tx.commit()
                .map_err(|e| format!("failed to commit migrated photo rows: {e}"))?;
        }
    }

    // 7b. Transform user_totp: verified_at -> confirmed_at (if confirmed_at missing)
    if let Ok(rows) = scan_decoded(store, "user_totp") {
        let mut tx = store.begin_write();
        for (raw_key, mut row) in rows {
            if row_str(&row, "confirmed_at").is_empty() {
                let va = row_str(&row, "verified_at").to_string();
                if !va.is_empty() {
                    row.insert("confirmed_at".into(), Value::Text(va));
                }
            }
            tx.put("user_totp", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to migrate user_totp: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit user_totp migration: {e}"))?;
    }

    // 8. Sync settings -> app_settings (if settings exists)
    if let Ok(rows) = scan_decoded(store, "settings") {
        let _ = store.register_table(ledger_store::TableSchema {
            name: "app_settings".into(),
            primary_key: vec!["key".into()],
            unique_indexes: vec![],
            secondary_indexes: vec![],
            foreign_keys: vec![],
            checks: vec![],
            append_only: false,
        });
        let mut tx = store.begin_write();
        for (raw_key, row) in rows {
            tx.put("app_settings", raw_key, encode_row(&row))
                .map_err(|e| format!("failed to sync settings -> app_settings: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("failed to commit settings sync: {e}"))?;
    }

    Ok(())
}

fn scan_decoded(store: &LedgerStore, table: &str) -> Result<Vec<(Vec<u8>, Row)>, String> {
    let raw = store.scan(table).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(raw.len());
    for (k, v) in raw {
        let row = decode_row(&v).map_err(|e| format!("decode {table} failed: {e}"))?;
        out.push((k, row));
    }
    Ok(out)
}
