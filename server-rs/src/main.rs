use std::env;
use std::path::PathBuf;
use std::process;
use std::sync::Arc;

use timesheet_server::config::AppConfig;
use timesheet_server::http::serve_blocking;
use timesheet_server::migrate::{export_v2_sqlite, import_v1_sqlite, verify_ledger_dir};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::worklog_import::{import_worklog_settlements, WorklogImportOptions};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("serve");

    // Offline migration & verification subcommands do not require HTTP server config.
    match cmd {
        "sqlite-import" => {
            if args.len() < 3 {
                eprintln!("usage: timesheet-server sqlite-import <sqlite-path> <ledger-dir>");
                process::exit(2);
            }
            match import_v1_sqlite(&args[1], &args[2]) {
                Ok(summary) => {
                    println!("sqlite-import ok ({} tables):", summary.tables.len());
                    for t in &summary.tables {
                        println!("  {}\trows={}\tsha256={}", t.table, t.rows, t.sha256);
                    }
                    return;
                }
                Err(e) => {
                    eprintln!("sqlite-import failed: {e}");
                    process::exit(1);
                }
            }
        }
        "sqlite-export" => {
            if args.len() < 3 {
                eprintln!("usage: timesheet-server sqlite-export <ledger-dir> <sqlite-path>");
                process::exit(2);
            }
            match export_v2_sqlite(&args[1], &args[2]) {
                Ok(summary) => {
                    println!("sqlite-export ok ({} tables):", summary.tables.len());
                    for t in &summary.tables {
                        println!("  {}\trows={}\tsha256={}", t.table, t.rows, t.sha256);
                    }
                    return;
                }
                Err(e) => {
                    eprintln!("sqlite-export failed: {e}");
                    process::exit(1);
                }
            }
        }
        "import-worklog-settlements" => {
            if args.len() < 5 {
                eprintln!(
                    "usage: timesheet-server import-worklog-settlements <worklog-db> <worklog-receipts-dir> <ledger-dir> <files-dir> --user-id <id> [--dry-run] [--skip-undone]"
                );
                process::exit(2);
            }
            let mut user_id: Option<String> = None;
            let mut dry_run = false;
            let mut skip_undone = false;
            let mut i = 5;
            while i < args.len() {
                match args[i].as_str() {
                    "--user-id" => {
                        i += 1;
                        if i >= args.len() {
                            eprintln!("--user-id requires a value");
                            process::exit(2);
                        }
                        user_id = Some(args[i].clone());
                    }
                    "--dry-run" => dry_run = true,
                    "--skip-undone" => skip_undone = true,
                    other => {
                        eprintln!("unknown flag: {other}");
                        process::exit(2);
                    }
                }
                i += 1;
            }
            let Some(user_id) = user_id else {
                eprintln!("--user-id <id> is required");
                process::exit(2);
            };
            let opts = WorklogImportOptions {
                worklog_db: PathBuf::from(&args[1]),
                worklog_receipts_dir: PathBuf::from(&args[2]),
                ledger_dir: PathBuf::from(&args[3]),
                files_dir: PathBuf::from(&args[4]),
                user_id,
                dry_run,
                skip_undone,
            };
            match import_worklog_settlements(&opts) {
                Ok(s) => {
                    let mode = if s.dry_run { "DRY-RUN" } else { "APPLIED" };
                    println!(
                        "import-worklog-settlements {mode} ok (user_id={}): active_batches={} undone_batches={} skipped_undone={}",
                        s.user_id, s.active_batches, s.undone_batches, s.skipped_undone_batches
                    );
                    for b in &s.batches {
                        let st = b
                            .undone_at
                            .as_deref()
                            .map(|u| format!("UNDONE({u})"))
                            .unwrap_or_else(|| "ACTIVE".to_string());
                        println!(
                            "  #{} ({}) {}..{} [{}] te_lines={} reimb_lines={} wl_time={:.2} reimb={:.2}{}",
                            b.worklog_settlement_id,
                            b.settlement_id,
                            b.from_date,
                            b.to_date,
                            st,
                            b.time_entry_lines,
                            b.reimbursement_lines,
                            b.worklog_time_minor as f64 / 100.0,
                            b.reimbursement_minor as f64 / 100.0,
                            if b.already_existed { " (existing)" } else { "" }
                        );
                    }
                    println!(
                        "  settlements: +{} / skipped={} | te_lines: +{} | te_locked: {} | reimbs: +{} / skipped={} | reimb_lines: +{} | files: +{} / skipped={}",
                        s.settlements_inserted,
                        s.settlements_skipped,
                        s.time_entry_lines_inserted,
                        s.time_entries_locked,
                        s.reimbursements_inserted,
                        s.reimbursements_skipped,
                        s.reimbursement_lines_inserted,
                        s.files_copied,
                        s.files_skipped
                    );
                    println!(
                        "  active totals: worklog_time={:.2} + reimb={:.2} = {:.2}",
                        s.active_worklog_time_minor as f64 / 100.0,
                        s.active_reimbursement_minor as f64 / 100.0,
                        (s.active_worklog_time_minor + s.active_reimbursement_minor) as f64 / 100.0
                    );
                    return;
                }
                Err(e) => {
                    eprintln!("import-worklog-settlements failed: {e}");
                    process::exit(1);
                }
            }
        }
        "verify" => {
            let dir = args
                .get(1)
                .map(PathBuf::from)
                .or_else(|| env::var("LEDGER_DIR").ok().map(PathBuf::from))
                .unwrap_or_else(|| PathBuf::from("data/ledger"));
            match verify_ledger_dir(&dir) {
                Ok(report) => {
                    println!(
                        "verify ok: dir={} snapshot_pages={} wal_frames={} last_lsn={}",
                        dir.display(),
                        report.snapshot_pages,
                        report.wal_committed_frames,
                        report.last_lsn
                    );
                    return;
                }
                Err(e) => {
                    eprintln!("verify failed: {e}");
                    process::exit(1);
                }
            }
        }
        _ => {}
    }

    let config = match AppConfig::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("invalid config: {e}");
            process::exit(1);
        }
    };
    let state = match AppState::open(config) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            eprintln!("failed to open ledger-store: {e}");
            process::exit(1);
        }
    };

    match cmd {
        "serve" => {
            let bind = format!("{}:{}", state.config.host, state.config.port);
            eprintln!("timesheet-server listening on http://{bind}");
            let st = Arc::clone(&state);
            if let Err(e) = serve_blocking(
                &bind,
                Arc::new(move |req: &timesheet_server::http::Request| dispatch(&st, req)),
            ) {
                eprintln!("server error: {e}");
                process::exit(1);
            }
        }
        "bootstrap-admin" => {
            let Some(email) = parse_email_arg(&args[1..]) else {
                eprintln!("usage: timesheet-server bootstrap-admin --email <email>");
                process::exit(2);
            };
            match state.bootstrap_admin(email) {
                Ok(code) => println!("Bootstrap admin registration code for {email}:\n{code}"),
                Err(e) => {
                    eprintln!("bootstrap-admin failed: {e}");
                    process::exit(1);
                }
            }
        }
        "reset-mfa" => {
            let Some(email) = parse_email_arg(&args[1..]) else {
                eprintln!("usage: timesheet-server reset-mfa --email <email>");
                process::exit(2);
            };
            match state.reset_mfa(email) {
                Ok(()) => println!("MFA reset for {email}"),
                Err(e) => {
                    eprintln!("reset-mfa failed: {e}");
                    process::exit(1);
                }
            }
        }
        other => {
            eprintln!("unknown subcommand: {other}");
            process::exit(2);
        }
    }
}

fn parse_email_arg(rest: &[String]) -> Option<&str> {
    if rest.len() >= 2 && rest[0] == "--email" {
        return Some(rest[1].as_str());
    }
    if let Some(first) = rest.first() {
        if let Some(v) = first.strip_prefix("--email=") {
            return Some(v);
        }
        return Some(first.as_str());
    }
    None
}
