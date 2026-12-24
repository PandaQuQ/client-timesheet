use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use ledger_store::{LedgerStore, Row, Value};
use timesheet_server::schema::register_all_tables;
use timesheet_server::state::row_str;
use timesheet_server::worklog_import::{import_worklog_settlements, WorklogImportOptions};

static SEQ: AtomicU64 = AtomicU64::new(1);

fn temp_dir(prefix: &str) -> PathBuf {
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let d = std::env::temp_dir().join(format!("{prefix}-{}-{n}", std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    d
}

fn create_worklog_sqlite_fixture(db_path: &Path, receipts_dir: &Path) {
    fs::create_dir_all(receipts_dir).unwrap();
    fs::write(receipts_dir.join("r1.jpg"), b"\xff\xd8\xff\xe0jpeg1").unwrap();
    fs::write(receipts_dir.join("r4a.pdf"), b"%PDF-1.4\n1").unwrap();
    fs::write(receipts_dir.join("r4b.pdf"), b"%PDF-1.4\n2").unwrap();
    fs::write(receipts_dir.join("r4c.pdf"), b"%PDF-1.4\n3").unwrap();

    let py = r#"
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
cur = con.cursor()
cur.executescript("""
CREATE TABLE entries (
  id INTEGER PRIMARY KEY,
  work_date TEXT NOT NULL,
  project_id INTEGER NOT NULL
);
CREATE TABLE work_segments (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER,
  overtime INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE settlements (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  undone_at TEXT
);
CREATE TABLE settlement_lines (
  id INTEGER PRIMARY KEY,
  settlement_id INTEGER NOT NULL,
  entry_id INTEGER NOT NULL,
  segment_id INTEGER,
  project_id INTEGER NOT NULL,
  project_name TEXT NOT NULL,
  component TEXT NOT NULL,
  amount REAL NOT NULL
);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GBP',
  settled INTEGER NOT NULL DEFAULT 1,
  settled_amount REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  expense_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  size INTEGER,
  storage_key TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE settlement_expense_lines (
  id INTEGER PRIMARY KEY,
  settlement_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  entry_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  project_name TEXT NOT NULL,
  amount REAL NOT NULL
);

INSERT INTO entries (id, work_date, project_id) VALUES
  (10, '2026-10-10', 5),
  (11, '2026-11-05', 5),
  (12, '2026-12-03', 5);

INSERT INTO work_segments (id, entry_id, start_min, end_min, overtime) VALUES
  (1, 10, 540, 1020, 0),
  (2, 11, 540, 1020, 0),
  (3, 12, 540, 660, 1);

-- Batch #2 undone, Batch #3 active (replaces #2, segment_id NULL -> expand entry_id 10),
-- Batch #7 active (explicit segment_id 3 + multi-PDF expense #4 + zero-receipt expense #2)
INSERT INTO settlements (id, created_at, from_date, to_date, undone_at) VALUES
  (2, '2026-10-15T08:00:00Z', '2026-10-01', '2026-10-15', '2026-10-15T08:43:17Z'),
  (3, '2026-10-15T09:00:00Z', '2026-10-01', '2026-10-15', NULL),
  (7, '2026-12-05T10:00:00Z', '2026-11-01', '2026-12-05', NULL);

INSERT INTO settlement_lines (id, settlement_id, entry_id, segment_id, project_id, project_name, component, amount) VALUES
  (1, 2, 10, NULL, 5, '智驾新程', 'daily', 100.0),
  (2, 3, 10, NULL, 5, '智驾新程', 'daily', 100.0),
  (3, 3, 10, NULL, 5, '智驾新程', 'commute', 12.5),
  (4, 7, 11, NULL, 5, '智驾新程', 'daily', 150.0),
  (5, 7, 12, 3,    5, '智驾新程', 'ot',    45.0);

INSERT INTO expenses (id, entry_id, description, amount, currency, settled, settled_amount, created_at, updated_at) VALUES
  (1, 11, '卷尺', 2.50, 'GBP', 1, 2.50, '2026-11-05T12:00:00Z', '2026-11-05T12:00:00Z'),
  (2, 11, '之前买的水', 10.47, 'GBP', 1, 10.47, '2026-11-19T12:00:00Z', '2026-11-19T12:00:00Z'),
  (4, 12, '打车三次', 36.80, 'GBP', 1, 36.80, '2026-12-03T18:00:00Z', '2026-12-03T18:00:00Z');

INSERT INTO receipts (id, expense_id, kind, original_name, mime, size, storage_key, created_at) VALUES
  (1, 1, 'file', 'tape.jpg', 'image/jpeg', 9, 'r1.jpg', '2026-11-05T12:00:00Z'),
  (41, 4, 'file', 'taxi1.pdf', 'application/pdf', 10, 'r4a.pdf', '2026-12-03T18:00:00Z'),
  (42, 4, 'file', 'taxi2.pdf', 'application/pdf', 10, 'r4b.pdf', '2026-12-03T18:01:00Z'),
  (43, 4, 'file', 'taxi3.pdf', 'application/pdf', 10, 'r4c.pdf', '2026-12-03T18:02:00Z');

INSERT INTO settlement_expense_lines (id, settlement_id, expense_id, entry_id, project_id, project_name, amount) VALUES
  (1, 7, 1, 11, 5, '智驾新程', 2.50),
  (2, 7, 2, 11, 5, '智驾新程', 10.47),
  (3, 7, 4, 12, 5, '智驾新程', 36.80);
""")
con.commit()
con.close()
"#;
    let status = Command::new("python3")
        .args(["-c", py, db_path.to_str().unwrap()])
        .status()
        .expect("python3 must be available to build sqlite fixture");
    assert!(status.success());
}

#[test]
fn import_worklog_settlements_dry_run_apply_hct_preservation_and_idempotency() {
    let root = temp_dir("ct-wl-import");
    let wl_db = root.join("worklog.db");
    let wl_receipts = root.join("wl_receipts");
    let ledger_dir = root.join("ledger");
    let files_dir = root.join("files");
    create_worklog_sqlite_fixture(&wl_db, &wl_receipts);

    let uid = "01M9RHQ08KT0HHN5X9FK9CNZT8";
    let hct_pid = "01MA711DYNEJ1VNTP9BJNX2TT4";

    // Seed target ledger with Panda user, HCT project, and wl_seg_1..3 under HCT.
    {
        let mut store = LedgerStore::open(&ledger_dir).unwrap();
        register_all_tables(&mut store).unwrap();
        let mut tx = store.begin_write();

        let mut u = Row::new();
        u.insert("id".into(), Value::Text(uid.into()));
        u.insert("email".into(), Value::Text("panda@test.local".into()));
        u.insert("display_name".into(), Value::Text("Panda".into()));
        u.insert("role".into(), Value::Text("admin".into()));
        u.insert("status".into(), Value::Text("active".into()));
        tx.put_row("users", u).unwrap();

        let mut p = Row::new();
        p.insert("id".into(), Value::Text(hct_pid.into()));
        p.insert("name".into(), Value::Text("HCT".into()));
        p.insert("name_norm".into(), Value::Text("hct".into()));
        tx.put_row("projects", p).unwrap();

        for (seg_id, started, ended, ot) in [
            (1, "2026-10-10T09:00:00Z", "2026-10-10T17:00:00Z", 0),
            (2, "2026-11-05T09:00:00Z", "2026-11-05T17:00:00Z", 0),
            (3, "2026-12-03T09:00:00Z", "2026-12-03T11:00:00Z", 1),
        ] {
            let mut te = Row::new();
            te.insert("id".into(), Value::Text(format!("wl_seg_{seg_id}")));
            te.insert("user_id".into(), Value::Text(uid.into()));
            te.insert("project_id".into(), Value::Text(hct_pid.into()));
            te.insert("started_at".into(), Value::Text(started.into()));
            te.insert("ended_at".into(), Value::Text(ended.into()));
            te.insert("is_overtime".into(), Value::Int(ot));
            tx.put_row("time_entries", te).unwrap();
        }
        tx.commit().unwrap();
        store.checkpoint().unwrap();
    }

    let base_opts = WorklogImportOptions {
        worklog_db: wl_db,
        worklog_receipts_dir: wl_receipts,
        ledger_dir: ledger_dir.clone(),
        files_dir: files_dir.clone(),
        user_id: uid.to_string(),
        dry_run: true,
        skip_undone: false,
    };

    // 1. Dry-run: reports exact counts & totals, writes nothing.
    let dry = import_worklog_settlements(&base_opts).unwrap();
    assert!(dry.dry_run);
    assert_eq!(dry.active_batches, 2);
    assert_eq!(dry.undone_batches, 1);
    assert_eq!(dry.settlements_inserted, 3);
    assert_eq!(dry.time_entries_locked, 3);
    assert_eq!(dry.reimbursements_inserted, 3);
    assert_eq!(dry.files_copied, 4);
    assert_eq!(dry.active_worklog_time_minor, 30750); // 100 + 12.5 + 150 + 45
    assert_eq!(dry.active_reimbursement_minor, 4977); // 2.50 + 10.47 + 36.80
    assert!(!files_dir.exists());

    // 2. Apply: writes settlements, multi-PDF receipts, locks active time_entries, preserves HCT.
    let mut apply_opts = base_opts.clone();
    apply_opts.dry_run = false;
    let applied = import_worklog_settlements(&apply_opts).unwrap();
    assert!(!applied.dry_run);
    assert_eq!(applied.settlements_inserted, 3);
    assert_eq!(applied.files_copied, 4);
    assert!(files_dir.join("wl_file_41").exists());
    assert!(files_dir.join("wl_file_42").exists());
    assert!(files_dir.join("wl_file_43").exists());

    {
        let mut store = LedgerStore::open(&ledger_dir).unwrap();
        register_all_tables(&mut store).unwrap();

        // HCT project_id preserved and wl_seg_1 locked to active wl_settle_3 (NOT undone wl_settle_2)
        let te1 = store
            .get_row("time_entries", &[Value::Text("wl_seg_1".into())])
            .unwrap()
            .unwrap();
        assert_eq!(row_str(&te1, "project_id"), hct_pid);
        assert_eq!(row_str(&te1, "settled_by_settlement_id"), "wl_settle_3");

        // Undone batch #2 has undone_at preserved
        let s2 = store
            .get_row("settlements", &[Value::Text("wl_settle_2".into())])
            .unwrap()
            .unwrap();
        assert_eq!(row_str(&s2, "undone_at"), "2026-10-15T08:43:17Z");

        // Multi-PDF reimbursement #4 has all 3 receipt file IDs
        let r4 = store
            .get_row("reimbursements", &[Value::Text("wl_reimb_4".into())])
            .unwrap()
            .unwrap();
        assert_eq!(
            row_str(&r4, "receipt_file_ids_json"),
            r#"["wl_file_41","wl_file_42","wl_file_43"]"#
        );
        assert_eq!(row_str(&r4, "settled_by_settlement_id"), "wl_settle_7");
        assert_eq!(row_str(&r4, "category"), "transport");
        assert_eq!(row_str(&r4, "incurred_on"), "2026-12-03");
    }

    // 3. Re-run (idempotency): zero new inserts, zero re-copies, zero re-locks.
    let rerun = import_worklog_settlements(&apply_opts).unwrap();
    assert_eq!(rerun.settlements_inserted, 0);
    assert_eq!(rerun.settlements_skipped, 3);
    assert_eq!(rerun.time_entry_lines_inserted, 0);
    assert_eq!(rerun.time_entries_locked, 0);
    assert_eq!(rerun.reimbursements_inserted, 0);
    assert_eq!(rerun.reimbursements_skipped, 3);
    assert_eq!(rerun.reimbursement_lines_inserted, 0);
    assert_eq!(rerun.files_copied, 0);
    assert_eq!(rerun.files_skipped, 4);

    let _ = fs::remove_dir_all(root);
}
