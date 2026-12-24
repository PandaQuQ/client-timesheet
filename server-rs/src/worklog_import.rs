//! Idempotent historical settlement & reimbursement importer from `worklog.db`
//! into a v2.7+ `ledger-store` directory and `files_dir`.
//!
//! Guarantees:
//! - Source `worklog.db` and `<worklog-receipts-dir>` are strictly read-only.
//! - Existing `time_entries` (`wl_seg_<id>`) keep their `project_id` untouched (e.g. `HCT`).
//! - Deterministic IDs (`wl_file_*`, `wl_reimb_*`, `wl_settle_*`, `wl_stel_*`, `wl_srl_*`)
//!   make repeated runs idempotent with zero duplicate records.
//! - `--dry-run` performs full validation and prints exact per-batch & grand totals
//!   without copying any files or writing to `ledger-store`.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{decode_row, sqlite_import, LedgerStore, Row, Value};

use crate::routes::work::write_receipt_ids;
use crate::schema::register_all_tables;
use crate::state::{row_bool, row_i64, row_str};
use crate::time::{now_iso, parse_iso_unix};

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

#[derive(Debug, Clone)]
pub struct WorklogImportOptions {
    pub worklog_db: PathBuf,
    pub worklog_receipts_dir: PathBuf,
    pub ledger_dir: PathBuf,
    pub files_dir: PathBuf,
    pub user_id: String,
    pub dry_run: bool,
    pub skip_undone: bool,
}

#[derive(Debug, Clone)]
pub struct BatchImportSummary {
    pub worklog_settlement_id: i64,
    pub settlement_id: String,
    pub from_date: String,
    pub to_date: String,
    pub created_at: String,
    pub undone_at: Option<String>,
    pub time_entry_lines: usize,
    pub reimbursement_lines: usize,
    pub worklog_time_minor: i64,
    pub reimbursement_minor: i64,
    pub already_existed: bool,
}

#[derive(Debug, Clone)]
pub struct WorklogImportSummary {
    pub dry_run: bool,
    pub user_id: String,
    pub batches: Vec<BatchImportSummary>,
    pub active_batches: usize,
    pub undone_batches: usize,
    pub skipped_undone_batches: usize,
    pub settlements_inserted: usize,
    pub settlements_skipped: usize,
    pub time_entry_lines_inserted: usize,
    pub time_entries_locked: usize,
    pub reimbursements_inserted: usize,
    pub reimbursements_skipped: usize,
    pub reimbursement_lines_inserted: usize,
    pub files_copied: usize,
    pub files_skipped: usize,
    pub active_worklog_time_minor: i64,
    pub active_reimbursement_minor: i64,
}

struct TempDirGuard(PathBuf);
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scan_decoded(store: &LedgerStore, table: &str) -> Result<Vec<Row>, String> {
    let raw = store
        .scan(table)
        .map_err(|e| format!("scan_table_raw({table}) failed: {e}"))?;
    let mut out = Vec::with_capacity(raw.len());
    for (_, val) in raw {
        let row = decode_row(&val).map_err(|e| format!("decode_row({table}) failed: {e}"))?;
        out.push(row);
    }
    Ok(out)
}

fn row_num_f64(row: &Row, key: &str) -> Option<f64> {
    match row.get(key)? {
        Value::Int(i) => Some(*i as f64),
        Value::Text(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn row_opt_i64(row: &Row, key: &str) -> Option<i64> {
    match row.get(key)? {
        Value::Int(i) => Some(*i),
        Value::Text(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

fn minor_from_f64(v: f64) -> i64 {
    (v * 100.0).round() as i64
}

fn entry_duration_minutes(row: &Row) -> i64 {
    if let Some(m) = row_i64(row, "duration_minutes") {
        if m > 0 {
            return m;
        }
    }
    let s = parse_iso_unix(row_str(row, "started_at")).unwrap_or(0);
    let e = parse_iso_unix(row_str(row, "ended_at")).unwrap_or(0);
    if e > s {
        (e - s) / 60
    } else {
        0
    }
}

fn infer_category(description: &str) -> &'static str {
    let lower = description.to_ascii_lowercase();
    if description.contains("打车")
        || description.contains("火车")
        || description.contains("公交")
        || description.contains("地铁")
        || description.contains("机票")
        || lower.contains("taxi")
        || lower.contains("uber")
        || lower.contains("train")
        || lower.contains("bus")
    {
        "transport"
    } else if description.contains("水")
        || description.contains("餐")
        || description.contains("饭")
        || lower.contains("meal")
        || lower.contains("food")
    {
        "meals"
    } else if description.contains("酒店")
        || description.contains("住宿")
        || lower.contains("hotel")
    {
        "lodging"
    } else if description.contains("卷尺")
        || description.contains("工具")
        || lower.contains("tool")
        || lower.contains("suppl")
    {
        "supplies"
    } else {
        "other"
    }
}

#[derive(Debug)]
struct WlSettlement {
    id: i64,
    created_at: String,
    from_date: String,
    to_date: String,
    undone_at: Option<String>,
}

#[derive(Debug)]
struct WlExpense {
    entry_id: i64,
    description: String,
    amount_minor: i64,
    currency: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug)]
struct WlReceipt {
    id: i64,
    original_name: String,
    mime: String,
    storage_key: String,
    created_at: String,
}

pub fn import_worklog_settlements(
    opts: &WorklogImportOptions,
) -> Result<WorklogImportSummary, String> {
    if !opts.worklog_db.exists() {
        return Err(format!(
            "worklog SQLite path does not exist: {}",
            opts.worklog_db.display()
        ));
    }
    let mut header = [0u8; 16];
    let mut f = File::open(&opts.worklog_db)
        .map_err(|e| format!("failed to open {}: {e}", opts.worklog_db.display()))?;
    f.read_exact(&mut header)
        .map_err(|e| format!("failed to read SQLite header: {e}"))?;
    if &header != SQLITE_MAGIC {
        return Err(format!(
            "invalid SQLite file (missing magic header): {}",
            opts.worklog_db.display()
        ));
    }
    if !opts.ledger_dir.exists() {
        return Err(format!(
            "ledger directory does not exist: {}",
            opts.ledger_dir.display()
        ));
    }

    // Stage worklog.db into an isolated temporary directory via pure-Rust sqlite_import.
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let stage_dir =
        std::env::temp_dir().join(format!("ct-worklog-stage-{}-{}", std::process::id(), nanos));
    let _guard = TempDirGuard(stage_dir.clone());
    sqlite_import(&opts.worklog_db, &stage_dir)
        .map_err(|e| format!("failed to read worklog.db via sqlite_import: {e}"))?;
    let wl_store = LedgerStore::open(&stage_dir)
        .map_err(|e| format!("failed to open staged worklog store: {e}"))?;

    // 1. Read worklog tables into memory.
    let mut entry_work_date: BTreeMap<i64, String> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "entries").unwrap_or_default() {
        if let Some(id) = row_opt_i64(&r, "id") {
            let wd = row_str(&r, "work_date").to_string();
            entry_work_date.insert(id, wd);
        }
    }

    let mut entry_segments: BTreeMap<i64, Vec<i64>> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "work_segments").unwrap_or_default() {
        if let (Some(seg_id), Some(eid)) = (row_opt_i64(&r, "id"), row_opt_i64(&r, "entry_id")) {
            entry_segments.entry(eid).or_default().push(seg_id);
        }
    }
    for v in entry_segments.values_mut() {
        v.sort_unstable();
    }

    let mut wl_settlements: Vec<WlSettlement> = Vec::new();
    for r in scan_decoded(&wl_store, "settlements").unwrap_or_default() {
        let Some(id) = row_opt_i64(&r, "id") else {
            continue;
        };
        let undone_raw = row_str(&r, "undone_at").trim().to_string();
        wl_settlements.push(WlSettlement {
            id,
            created_at: row_str(&r, "created_at").to_string(),
            from_date: row_str(&r, "from_date").to_string(),
            to_date: row_str(&r, "to_date").to_string(),
            undone_at: if undone_raw.is_empty() {
                None
            } else {
                Some(undone_raw)
            },
        });
    }
    wl_settlements.sort_by_key(|s| s.id);

    // settlement_id -> (deduped seg_ids, total worklog amount_minor across daily/ot/commute)
    let mut settle_segs: BTreeMap<i64, BTreeSet<i64>> = BTreeMap::new();
    let mut settle_time_minor: BTreeMap<i64, i64> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "settlement_lines").unwrap_or_default() {
        let Some(sid) = row_opt_i64(&r, "settlement_id") else {
            continue;
        };
        let amount_minor = row_num_f64(&r, "amount").map(minor_from_f64).unwrap_or(0);
        *settle_time_minor.entry(sid).or_insert(0) += amount_minor;

        if let Some(seg_id) = row_opt_i64(&r, "segment_id") {
            settle_segs.entry(sid).or_default().insert(seg_id);
        } else if let Some(eid) = row_opt_i64(&r, "entry_id") {
            if let Some(segs) = entry_segments.get(&eid) {
                let set = settle_segs.entry(sid).or_default();
                for &seg_id in segs {
                    set.insert(seg_id);
                }
            } else {
                return Err(format!(
                    "worklog settlement #{sid} references entry_id={eid} with no rows in work_segments"
                ));
            }
        }
    }

    let mut wl_expenses: BTreeMap<i64, WlExpense> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "expenses").unwrap_or_default() {
        let Some(id) = row_opt_i64(&r, "id") else {
            continue;
        };
        let entry_id = row_opt_i64(&r, "entry_id").unwrap_or(0);
        let eff = row_num_f64(&r, "settled_amount")
            .or_else(|| row_num_f64(&r, "amount"))
            .unwrap_or(0.0);
        let currency_raw = row_str(&r, "currency").trim().to_ascii_uppercase();
        let currency = if currency_raw.len() == 3 {
            currency_raw
        } else {
            "GBP".to_string()
        };
        wl_expenses.insert(
            id,
            WlExpense {
                entry_id,
                description: row_str(&r, "description").to_string(),
                amount_minor: minor_from_f64(eff),
                currency,
                created_at: row_str(&r, "created_at").to_string(),
                updated_at: row_str(&r, "updated_at").to_string(),
            },
        );
    }

    let mut expense_receipts: BTreeMap<i64, Vec<WlReceipt>> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "receipts").unwrap_or_default() {
        let Some(id) = row_opt_i64(&r, "id") else {
            continue;
        };
        let Some(expense_id) = row_opt_i64(&r, "expense_id") else {
            continue;
        };
        if row_str(&r, "kind") != "file" {
            continue;
        }
        let storage_key = row_str(&r, "storage_key").trim().to_string();
        if storage_key.is_empty() {
            continue;
        }
        expense_receipts
            .entry(expense_id)
            .or_default()
            .push(WlReceipt {
                id,
                original_name: {
                    let s = row_str(&r, "original_name").trim();
                    if s.is_empty() {
                        storage_key.clone()
                    } else {
                        s.to_string()
                    }
                },
                mime: {
                    let m = row_str(&r, "mime").trim();
                    if m.is_empty() {
                        "application/octet-stream".to_string()
                    } else {
                        m.to_string()
                    }
                },
                storage_key,
                created_at: row_str(&r, "created_at").to_string(),
            });
    }
    for v in expense_receipts.values_mut() {
        v.sort_by_key(|x| x.id);
    }

    // settlement_id -> Vec<(expense_id, amount_minor)>
    let mut settle_expenses: BTreeMap<i64, Vec<(i64, i64)>> = BTreeMap::new();
    for r in scan_decoded(&wl_store, "settlement_expense_lines").unwrap_or_default() {
        let Some(sid) = row_opt_i64(&r, "settlement_id") else {
            continue;
        };
        let Some(eid) = row_opt_i64(&r, "expense_id") else {
            continue;
        };
        let amt = row_num_f64(&r, "amount").map(minor_from_f64).unwrap_or(0);
        settle_expenses.entry(sid).or_default().push((eid, amt));
    }
    for v in settle_expenses.values_mut() {
        v.sort_by_key(|(eid, _)| *eid);
    }
    drop(wl_store);

    // 2. Open target ledger-store and validate target user + existing projects/entries.
    let mut target = LedgerStore::open(&opts.ledger_dir)
        .map_err(|e| format!("failed to open target ledger-store: {e}"))?;
    register_all_tables(&mut target)
        .map_err(|e| format!("failed to register v2 schema on target ledger-store: {e}"))?;

    let user_row = target
        .get_row("users", &[Value::Text(opts.user_id.clone())])
        .map_err(|e| format!("failed to query target user: {e}"))?;
    if user_row.is_none() {
        return Err(format!(
            "target --user-id `{}` not found in target ledger-store",
            opts.user_id
        ));
    }

    let mut project_names: BTreeMap<String, String> = BTreeMap::new();
    for p in scan_decoded(&target, "projects").unwrap_or_default() {
        project_names.insert(
            row_str(&p, "id").to_string(),
            row_str(&p, "name").to_string(),
        );
    }

    // 3. Plan all writes & file copies before mutating anything.
    let mut files_to_copy: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut file_rows_to_put: Vec<Row> = Vec::new();
    let mut reimb_rows_to_put: BTreeMap<String, Row> = BTreeMap::new();
    let mut settle_rows_to_put: Vec<Row> = Vec::new();
    let mut stel_rows_to_put: Vec<Row> = Vec::new();
    let mut srl_rows_to_put: Vec<Row> = Vec::new();
    let mut te_rows_to_update: BTreeMap<String, Row> = BTreeMap::new();

    let mut summary = WorklogImportSummary {
        dry_run: opts.dry_run,
        user_id: opts.user_id.clone(),
        batches: Vec::new(),
        active_batches: 0,
        undone_batches: 0,
        skipped_undone_batches: 0,
        settlements_inserted: 0,
        settlements_skipped: 0,
        time_entry_lines_inserted: 0,
        time_entries_locked: 0,
        reimbursements_inserted: 0,
        reimbursements_skipped: 0,
        reimbursement_lines_inserted: 0,
        files_copied: 0,
        files_skipped: 0,
        active_worklog_time_minor: 0,
        active_reimbursement_minor: 0,
    };

    let mut planned_files: BTreeSet<String> = BTreeSet::new();

    for ws in &wl_settlements {
        let is_undone = ws.undone_at.is_some();
        if is_undone && opts.skip_undone {
            summary.skipped_undone_batches += 1;
            continue;
        }
        if is_undone {
            summary.undone_batches += 1;
        } else {
            summary.active_batches += 1;
        }

        let sid = format!("wl_settle_{}", ws.id);
        let existing_settle = target
            .get_row("settlements", &[Value::Text(sid.clone())])
            .map_err(|e| format!("failed to check settlement {sid}: {e}"))?;
        let already_existed = existing_settle.is_some();
        if already_existed {
            summary.settlements_skipped += 1;
        } else {
            let mut srow = Row::new();
            srow.insert("id".into(), Value::Text(sid.clone()));
            srow.insert("from_date".into(), Value::Text(ws.from_date.clone()));
            srow.insert("to_date".into(), Value::Text(ws.to_date.clone()));
            srow.insert(
                "note".into(),
                Value::Text(format!("worklog 历史结算 #{}", ws.id)),
            );
            srow.insert("created_by".into(), Value::Text(opts.user_id.clone()));
            srow.insert("created_at".into(), Value::Text(ws.created_at.clone()));
            if let Some(ua) = &ws.undone_at {
                srow.insert("undone_at".into(), Value::Text(ua.clone()));
                srow.insert("undone_by".into(), Value::Text(opts.user_id.clone()));
                srow.insert(
                    "undo_reason".into(),
                    Value::Text("worklog 已撤销批次".into()),
                );
            } else {
                srow.insert("undone_at".into(), Value::Null);
                srow.insert("undone_by".into(), Value::Null);
                srow.insert("undo_reason".into(), Value::Null);
            }
            settle_rows_to_put.push(srow);
            summary.settlements_inserted += 1;
        }

        // Time entry lines
        let seg_ids = settle_segs.get(&ws.id).cloned().unwrap_or_default();
        for &seg_id in &seg_ids {
            let te_id = format!("wl_seg_{seg_id}");
            let te_row = if let Some(r) = te_rows_to_update.get(&te_id) {
                r.clone()
            } else {
                target
                    .get_row("time_entries", &[Value::Text(te_id.clone())])
                    .map_err(|e| format!("failed to read time_entry {te_id}: {e}"))?
                    .ok_or_else(|| {
                        format!(
                            "missing time_entry `{te_id}` in target ledger-store (referenced by worklog settlement #{})",
                            ws.id
                        )
                    })?
            };
            let te_uid = row_str(&te_row, "user_id");
            if te_uid != opts.user_id {
                return Err(format!(
                    "time_entry `{te_id}` belongs to `{te_uid}`, expected `{}`",
                    opts.user_id
                ));
            }

            let pid = row_str(&te_row, "project_id").to_string();
            let pname = if pid.is_empty() {
                let legacy = row_str(&te_row, "project");
                if legacy.is_empty() {
                    None
                } else {
                    Some(legacy.to_string())
                }
            } else {
                project_names.get(&pid).cloned()
            };
            let is_ot = row_bool(&te_row, "is_overtime");
            let mins = entry_duration_minutes(&te_row);

            let line_id = format!("wl_stel_{}_{}", ws.id, seg_id);
            let line_exists = target
                .get_row(
                    "settlement_time_entry_lines",
                    &[Value::Text(line_id.clone())],
                )
                .map_err(|e| format!("failed to check line {line_id}: {e}"))?
                .is_some();
            if !line_exists {
                let mut line = Row::new();
                line.insert("id".into(), Value::Text(line_id));
                line.insert("settlement_id".into(), Value::Text(sid.clone()));
                line.insert("time_entry_id".into(), Value::Text(te_id.clone()));
                line.insert("user_id".into(), Value::Text(opts.user_id.clone()));
                line.insert(
                    "project_id".into(),
                    if pid.is_empty() {
                        Value::Null
                    } else {
                        Value::Text(pid)
                    },
                );
                line.insert(
                    "project_name".into(),
                    pname.map(Value::Text).unwrap_or(Value::Null),
                );
                line.insert("is_overtime".into(), Value::Int(if is_ot { 1 } else { 0 }));
                line.insert("duration_minutes".into(), Value::Int(mins));
                stel_rows_to_put.push(line);
                summary.time_entry_lines_inserted += 1;
            }

            // Lock time_entry only for active batches (never touch project_id!).
            if !is_undone && row_str(&te_row, "settled_by_settlement_id") != sid {
                let mut updated = te_row;
                updated.insert("settled_at".into(), Value::Text(ws.created_at.clone()));
                updated.insert("settled_by_settlement_id".into(), Value::Text(sid.clone()));
                te_rows_to_update.insert(te_id, updated);
                summary.time_entries_locked += 1;
            }
        }

        // Reimbursement lines & missing reimbursements + receipts
        let exp_list = settle_expenses.get(&ws.id).cloned().unwrap_or_default();
        let mut batch_reimb_minor = 0i64;
        for (exp_id, line_amt_minor) in &exp_list {
            let exp = wl_expenses.get(exp_id).ok_or_else(|| {
                format!(
                    "worklog settlement #{} references missing expense_id={exp_id}",
                    ws.id
                )
            })?;
            let eff_minor = if *line_amt_minor > 0 {
                *line_amt_minor
            } else {
                exp.amount_minor
            };
            batch_reimb_minor += eff_minor;

            // Receipts -> files table + binary copy
            let mut receipt_ids: Vec<String> = Vec::new();
            if let Some(recs) = expense_receipts.get(exp_id) {
                for rec in recs {
                    let fid = format!("wl_file_{}", rec.id);
                    receipt_ids.push(fid.clone());

                    let src = opts.worklog_receipts_dir.join(&rec.storage_key);
                    if !src.exists() {
                        return Err(format!(
                            "missing worklog receipt file for expense #{exp_id} receipt #{}: {}",
                            rec.id,
                            src.display()
                        ));
                    }
                    let meta = fs::metadata(&src)
                        .map_err(|e| format!("failed to stat {}: {e}", src.display()))?;
                    let dest = opts.files_dir.join(&fid);

                    let file_row_exists = target
                        .get_row("files", &[Value::Text(fid.clone())])
                        .map_err(|e| format!("failed to check file row {fid}: {e}"))?
                        .is_some();

                    if !planned_files.contains(&fid) {
                        planned_files.insert(fid.clone());
                        if dest.exists() && file_row_exists {
                            summary.files_skipped += 1;
                        } else {
                            if !dest.exists() {
                                files_to_copy.push((src, dest));
                            }
                            if !file_row_exists {
                                let mut frow = Row::new();
                                frow.insert("id".into(), Value::Text(fid));
                                frow.insert(
                                    "owner_user_id".into(),
                                    Value::Text(opts.user_id.clone()),
                                );
                                frow.insert(
                                    "filename".into(),
                                    Value::Text(rec.original_name.clone()),
                                );
                                frow.insert("mime_type".into(), Value::Text(rec.mime.clone()));
                                frow.insert("size_bytes".into(), Value::Int(meta.len() as i64));
                                frow.insert(
                                    "created_at".into(),
                                    Value::Text(if rec.created_at.is_empty() {
                                        now_iso()
                                    } else {
                                        rec.created_at.clone()
                                    }),
                                );
                                file_rows_to_put.push(frow);
                            }
                            summary.files_copied += 1;
                        }
                    }
                }
            }

            let reimb_id = format!("wl_reimb_{exp_id}");
            let existing_reimb = target
                .get_row("reimbursements", &[Value::Text(reimb_id.clone())])
                .map_err(|e| format!("failed to check reimbursement {reimb_id}: {e}"))?;
            if let Some(mut rrow) = existing_reimb {
                summary.reimbursements_skipped += 1;
                if !is_undone && row_str(&rrow, "settled_by_settlement_id") != sid {
                    rrow.insert("settled_at".into(), Value::Text(ws.created_at.clone()));
                    rrow.insert("settled_by_settlement_id".into(), Value::Text(sid.clone()));
                    reimb_rows_to_put.insert(reimb_id.clone(), rrow);
                }
            } else if !reimb_rows_to_put.contains_key(&reimb_id) {
                let incurred_on = entry_work_date
                    .get(&exp.entry_id)
                    .cloned()
                    .unwrap_or_else(|| ws.from_date.clone());
                let mut rrow = Row::new();
                rrow.insert("id".into(), Value::Text(reimb_id.clone()));
                rrow.insert("user_id".into(), Value::Text(opts.user_id.clone()));
                rrow.insert("amount_minor".into(), Value::Int(eff_minor));
                rrow.insert("currency".into(), Value::Text(exp.currency.clone()));
                rrow.insert(
                    "category".into(),
                    Value::Text(infer_category(&exp.description).into()),
                );
                rrow.insert("description".into(), Value::Text(exp.description.clone()));
                rrow.insert("incurred_on".into(), Value::Text(incurred_on));
                write_receipt_ids(&mut rrow, &receipt_ids);
                rrow.insert("status".into(), Value::Text("approved".into()));
                rrow.insert("approved_by".into(), Value::Text(opts.user_id.clone()));
                rrow.insert("approved_at".into(), Value::Text(ws.created_at.clone()));
                rrow.insert(
                    "decision_note".into(),
                    Value::Text("从 worklog 历史结算同步".into()),
                );
                rrow.insert(
                    "created_at".into(),
                    Value::Text(if exp.created_at.is_empty() {
                        ws.created_at.clone()
                    } else {
                        exp.created_at.clone()
                    }),
                );
                rrow.insert(
                    "updated_at".into(),
                    Value::Text(if exp.updated_at.is_empty() {
                        ws.created_at.clone()
                    } else {
                        exp.updated_at.clone()
                    }),
                );
                if !is_undone {
                    rrow.insert("settled_at".into(), Value::Text(ws.created_at.clone()));
                    rrow.insert("settled_by_settlement_id".into(), Value::Text(sid.clone()));
                }
                reimb_rows_to_put.insert(reimb_id.clone(), rrow);
                summary.reimbursements_inserted += 1;
            }

            let srl_id = format!("wl_srl_{}_{}", ws.id, exp_id);
            let srl_exists = target
                .get_row(
                    "settlement_reimbursement_lines",
                    &[Value::Text(srl_id.clone())],
                )
                .map_err(|e| format!("failed to check reimbursement line {srl_id}: {e}"))?
                .is_some();
            if !srl_exists {
                let mut line = Row::new();
                line.insert("id".into(), Value::Text(srl_id));
                line.insert("settlement_id".into(), Value::Text(sid.clone()));
                line.insert("reimbursement_id".into(), Value::Text(reimb_id));
                line.insert("user_id".into(), Value::Text(opts.user_id.clone()));
                line.insert("amount_minor".into(), Value::Int(eff_minor));
                line.insert("currency".into(), Value::Text(exp.currency.clone()));
                srl_rows_to_put.push(line);
                summary.reimbursement_lines_inserted += 1;
            }
        }

        let batch_time_minor = *settle_time_minor.get(&ws.id).unwrap_or(&0);
        if !is_undone {
            summary.active_worklog_time_minor += batch_time_minor;
            summary.active_reimbursement_minor += batch_reimb_minor;
        }
        summary.batches.push(BatchImportSummary {
            worklog_settlement_id: ws.id,
            settlement_id: sid,
            from_date: ws.from_date.clone(),
            to_date: ws.to_date.clone(),
            created_at: ws.created_at.clone(),
            undone_at: ws.undone_at.clone(),
            time_entry_lines: seg_ids.len(),
            reimbursement_lines: exp_list.len(),
            worklog_time_minor: batch_time_minor,
            reimbursement_minor: batch_reimb_minor,
            already_existed,
        });
    }

    // 4. Commit only when not dry-run.
    if !opts.dry_run {
        if !files_to_copy.is_empty() {
            fs::create_dir_all(&opts.files_dir).map_err(|e| {
                format!(
                    "failed to create files_dir {}: {e}",
                    opts.files_dir.display()
                )
            })?;
            for (src, dest) in &files_to_copy {
                fs::copy(src, dest).map_err(|e| {
                    format!(
                        "failed to copy receipt {} -> {}: {e}",
                        src.display(),
                        dest.display()
                    )
                })?;
            }
        }

        let has_writes = !file_rows_to_put.is_empty()
            || !reimb_rows_to_put.is_empty()
            || !settle_rows_to_put.is_empty()
            || !stel_rows_to_put.is_empty()
            || !srl_rows_to_put.is_empty()
            || !te_rows_to_update.is_empty();

        if has_writes {
            let mut tx = target.begin_write();
            for row in file_rows_to_put {
                tx.put_row("files", row)
                    .map_err(|e| format!("failed to put files row: {e}"))?;
            }
            for (_, row) in reimb_rows_to_put {
                tx.put_row("reimbursements", row)
                    .map_err(|e| format!("failed to put reimbursements row: {e}"))?;
            }
            for row in settle_rows_to_put {
                tx.put_row("settlements", row)
                    .map_err(|e| format!("failed to put settlements row: {e}"))?;
            }
            for row in stel_rows_to_put {
                tx.put_row("settlement_time_entry_lines", row)
                    .map_err(|e| format!("failed to put settlement_time_entry_lines row: {e}"))?;
            }
            for row in srl_rows_to_put {
                tx.put_row("settlement_reimbursement_lines", row)
                    .map_err(|e| {
                        format!("failed to put settlement_reimbursement_lines row: {e}")
                    })?;
            }
            for (_, row) in te_rows_to_update {
                tx.put_row("time_entries", row)
                    .map_err(|e| format!("failed to update time_entries row: {e}"))?;
            }
            tx.commit()
                .map_err(|e| format!("failed to commit worklog settlement import: {e}"))?;
            target
                .checkpoint()
                .map_err(|e| format!("failed to checkpoint target ledger-store: {e}"))?;
        }
    }

    Ok(summary)
}
