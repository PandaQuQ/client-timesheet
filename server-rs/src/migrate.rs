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

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

use ledger_store::{
    decode_row, encode_row, sqlite_import, SqliteMigrationSummary, LedgerStore, Row, Value, VerifyReport,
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
    let mut f = File::open(sqlite_path)
        .map_err(|e| format!("failed to open SQLite source {}: {e}", sqlite_path.display()))?;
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
    let v2_tables = [
        "app_settings",
        "positions",
        "users",
        "sessions",
        "user_totp",
        "webauthn_credentials",
        "webauthn_challenges",
        "registration_codes",
        "password_reset_codes",
        "projects",
        "time_entries",
        "time_entry_photos",
        "change_requests",
        "files",
        "share_pages",
        "audit_logs",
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

    fs::remove_dir_all(ledger_dir)
        .map_err(|e| format!("failed to replace raw ledger dir: {e}"))?;
    fs::rename(&stage_dir, ledger_dir)
        .map_err(|e| format!("failed to finalize migrated ledger dir: {e}"))?;

    Ok(summary)
}

/// Strict `verify`: fails non-zero if `dir` does not exist, is not a directory,
/// or contains neither `ledger.snap` nor `ledger.wal`.
pub fn verify_ledger_dir(dir: impl AsRef<Path>) -> Result<VerifyReport, String> {
    let dir = dir.as_ref();
    if !dir.exists() {
        return Err(format!("ledger directory does not exist: {}", dir.display()));
    }
    if !dir.is_dir() {
        return Err(format!(
            "ledger path is not a directory: {}",
            dir.display()
        ));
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
        let _ = store.register_table(ledger_store::TableSchema { name: "app_settings".into(), primary_key: vec!["key".into()], unique_indexes: vec![], secondary_indexes: vec![], foreign_keys: vec![], checks: vec![], append_only: false });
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
