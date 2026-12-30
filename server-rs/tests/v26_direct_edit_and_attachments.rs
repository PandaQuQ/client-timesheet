//! v2.6 contract tests:
//! 1. Same-day direct edit (`PATCH /api/time-entries/:id`) for employees without approval:
//!    - `canDirectEdit` is true for today's active entry, false for yesterday's
//!    - Optional `reason`, `photoFileIds` (images only, 0..=3), `attachmentFileIds` (images + PDF, 0..=10)
//!    - Returns `200 { entry, revision }`, increments `version`, writes `time_entry.self_edited` audit + `entry_revisions`
//!    - Rejects non-today entry and moving `startedAt` off today with `409 direct_edit_not_allowed`
//!    - Rejects other user's entry with `404 not_found`, void entry with `422`, archived project with `409 project_archived`,
//!      unassigned project with `403 project_not_assigned`, pending CR with `409 change_request_pending`
//! 2. Cross-day change requests (`POST /api/change-requests` & `POST /api/change-requests/:id/approve`):
//!    - `attachmentFileIds` (images + PDF) + `proposedDiff.photoFileIds` (images)
//!    - `ChangeRequest.attachments` populated; approval writes `entry_revisions` (`kind: "change_request"`) and updates photos
//! 3. Admin direct edit (`PATCH /api/admin/time-entries/:id` & `PATCH /api/admin/reimbursements/:id`):
//!    - Records `entry_revisions` (`kind: "admin_edit"`) with admin-uploaded PDF attachment
//!    - Target owner can download admin-uploaded linked attachment via `GET /api/files/:id` (`200`),
//!      while unrelated third user gets `404 not_found` on both `GET /api/files/:id` and `GET /api/*/revisions`.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::time::{floor_minute, format_iso, now_iso, now_unix_secs};
use timesheet_server::trusted_proxies::TrustedProxies;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn fresh_state(tag: &str) -> (Arc<AppState>, PathBuf) {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ct-rs-v26-{tag}-{nanos}-{n}"));
    fs::create_dir_all(&dir).unwrap();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "MKPM 账本".into(),
        app_origin: "https://timesheet.example.com".into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir: dir.join("static"),
        totp_enc_key: [7u8; 32],
        turnstile_secret: None,
        turnstile_verify_url: None,
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: "timesheet.example.com".into(),
        webauthn_rp_name: "MKPM 账本".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
    };
    (Arc::new(AppState::open(cfg).expect("open state")), dir)
}

fn seed_user_and_session(state: &AppState, email: &str, role: &str, name: &str) -> (String, String, String) {
    let id = new_id();
    let pw = hash_password("TestPass123!@#");
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(id.clone()));
    u.insert("email".into(), Value::Text(email.into()));
    u.insert("display_name".into(), Value::Text(name.into()));
    u.insert("password_hash".into(), Value::Text(pw));
    u.insert("role".into(), Value::Text(role.into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("mfa_required".into(), Value::Int(0));
    u.insert("created_at".into(), Value::Text(now.clone()));
    u.insert("updated_at".into(), Value::Text(now));
    let mut store = state.lock_store();
    {
        let mut tx = store.begin_write();
        tx.put_row("users", u.clone()).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }
    let (_raw, id_hash, cookie) = state.create_session(&mut store, &u, "active").unwrap();
    let cookie_pair = cookie.split(';').next().unwrap().to_string();
    let csrf = timesheet_server::crypto::csrf_token_for(&state.config.csrf_hmac_key, &id_hash);
    (id, cookie_pair, csrf)
}

fn arr_of(v: &JsonValue) -> &[JsonValue] {
    match v {
        JsonValue::Array(a) => a.as_slice(),
        other => panic!("expected JsonValue::Array, got {:?}", other),
    }
}

fn cookie_map(cookie: &str) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    if let Some((k, v)) = cookie.split_once('=') {
        m.insert(k.trim().to_string(), v.trim().to_string());
    }
    m
}

fn api(
    state: &AppState,
    method: &str,
    path: &str,
    cookie: &str,
    csrf: &str,
    body: &str,
) -> Response {
    let mut headers = BTreeMap::new();
    headers.insert("origin".into(), "https://timesheet.example.com".into());
    headers.insert("cookie".into(), cookie.into());
    if !csrf.is_empty() {
        headers.insert("x-csrf-token".into(), csrf.into());
    }
    if !body.is_empty() {
        headers.insert("content-type".into(), "application/json".into());
    }
    dispatch(
        state,
        &Request {
            method: method.into(),
            path: path.into(),
            query: BTreeMap::new(),
            headers,
            cookies: cookie_map(cookie),
            body: body.as_bytes().to_vec(),
            peer_ip: "127.0.0.1".into(),
        },
    )
}

fn upload_file(state: &AppState, cookie: &str, csrf: &str, filename: &str, bytes: &[u8]) -> String {
    let boundary = "----V26Boundary";
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let mut headers = BTreeMap::new();
    headers.insert("origin".into(), "https://timesheet.example.com".into());
    headers.insert("cookie".into(), cookie.into());
    headers.insert("x-csrf-token".into(), csrf.into());
    headers.insert(
        "content-type".into(),
        format!("multipart/form-data; boundary={boundary}"),
    );
    let resp = dispatch(
        state,
        &Request {
            method: "POST".into(),
            path: "/api/files".into(),
            query: BTreeMap::new(),
            headers,
            cookies: cookie_map(cookie),
            body,
            peer_ip: "127.0.0.1".into(),
        },
    );
    assert_eq!(resp.status, 201, "upload failed: {}", String::from_utf8_lossy(&resp.body));
    let j = parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap();
    j.get("id").and_then(JsonValue::as_str).unwrap().to_string()
}

fn png_bytes() -> Vec<u8> {
    vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0]
}

fn pdf_bytes() -> Vec<u8> {
    b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n".to_vec()
}

fn seed_project(state: &AppState, name: &str, archived: bool, members: &[&str]) -> String {
    let pid = new_id();
    let now = now_iso();
    let mut p = Row::new();
    p.insert("id".into(), Value::Text(pid.clone()));
    p.insert("name".into(), Value::Text(name.into()));
    p.insert("status".into(), Value::Text(if archived { "archived" } else { "active" }.into()));
    p.insert("archived_at".into(), if archived { Value::Text(now.clone()) } else { Value::Null });
    p.insert("created_at".into(), Value::Text(now.clone()));
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("projects", p).unwrap();
    for uid in members {
        let mut pm = Row::new();
        pm.insert("project_id".into(), Value::Text(pid.clone()));
        pm.insert("user_id".into(), Value::Text((*uid).into()));
        pm.insert("assigned_at".into(), Value::Text(now.clone()));
        tx.put_row("project_members", pm).unwrap();
    }
    tx.commit().unwrap();
    pid
}

fn seed_entry(
    state: &AppState,
    user_id: &str,
    project_id: Option<&str>,
    started_at: &str,
    ended_at: &str,
    status: &str,
) -> String {
    let id = new_id();
    let mut r = Row::new();
    r.insert("id".into(), Value::Text(id.clone()));
    r.insert("user_id".into(), Value::Text(user_id.into()));
    r.insert(
        "project_id".into(),
        project_id.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    r.insert("started_at".into(), Value::Text(started_at.into()));
    r.insert("ended_at".into(), Value::Text(ended_at.into()));
    r.insert("note".into(), Value::Text("initial".into()));
    r.insert("status".into(), Value::Text(status.into()));
    r.insert("version".into(), Value::Int(1));
    r.insert("created_at".into(), Value::Text(now_iso()));
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("time_entries", r).unwrap();
    tx.commit().unwrap();
    id
}

fn err_code(resp: &Response) -> String {
    let j = parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap();
    j.get("error")
        .and_then(|e| e.get("code"))
        .and_then(JsonValue::as_str)
        .unwrap_or("")
        .to_string()
}

#[test]
fn same_day_direct_edit_rules_and_revisions() {
    let (state, dir) = fresh_state("direct-edit");
    let (_admin_id, _admin_cookie, _admin_csrf) = seed_user_and_session(&state, "admin@test.local", "admin", "Admin");
    let (emp_id, emp_cookie, emp_csrf) = seed_user_and_session(&state, "alice@test.local", "employee", "Alice");
    let (bob_id, bob_cookie, bob_csrf) = seed_user_and_session(&state, "bob@test.local", "employee", "Bob");

    let proj_active = seed_project(&state, "Site A", false, &[&emp_id]);
    let proj_unassigned = seed_project(&state, "Site B", false, &[&bob_id]);
    let proj_archived = seed_project(&state, "Old Site", true, &[&emp_id]);

    let now_min = floor_minute(now_unix_secs());
    // Ensure today's entry is strictly earlier today (at least 10m ago, clamped to today 00:00Z if near midnight).
    let day_start = now_min - now_min.rem_euclid(86_400);
    let today_start = (now_min - 600).max(day_start);
    let today_end = (today_start + 300).min(now_min);
    let yest_start = day_start - 7200;
    let yest_end = day_start - 3600;

    let today_id = seed_entry(
        &state,
        &emp_id,
        Some(&proj_active),
        &format_iso(today_start),
        &format_iso(today_end),
        "closed",
    );
    let yest_id = seed_entry(
        &state,
        &emp_id,
        Some(&proj_active),
        &format_iso(yest_start),
        &format_iso(yest_end),
        "closed",
    );
    // Place archived_id in a non-overlapping same-day slot even right after 00:00 UTC
    let (arch_start, arch_end) = if today_start >= day_start + 1800 {
        (today_start - 1800, today_start - 1200)
    } else {
        (today_end + 60, today_end + 120)
    };
    let archived_id = seed_entry(
        &state,
        &emp_id,
        Some(&proj_archived),
        &format_iso(arch_start),
        &format_iso(arch_end),
        "closed",
    );
    let void_id = seed_entry(
        &state,
        &emp_id,
        Some(&proj_active),
        &format_iso(today_start),
        &format_iso(today_end),
        "void",
    );

    // 1. canDirectEdit flag
    let r_today = api(&state, "GET", &format!("/api/time-entries/{today_id}"), &emp_cookie, "", "");
    assert_eq!(r_today.status, 200);
    let j_today = parse_json(std::str::from_utf8(&r_today.body).unwrap()).unwrap();
    assert_eq!(j_today.get("canDirectEdit").and_then(JsonValue::as_bool), Some(true));

    let r_yest = api(&state, "GET", &format!("/api/time-entries/{yest_id}"), &emp_cookie, "", "");
    let j_yest = parse_json(std::str::from_utf8(&r_yest.body).unwrap()).unwrap();
    assert_eq!(j_yest.get("canDirectEdit").and_then(JsonValue::as_bool), Some(false));

    // 2. Upload photo (PNG) + proof attachment (PDF)
    let img_id = upload_file(&state, &emp_cookie, &emp_csrf, "clock.png", &png_bytes());
    let pdf_id = upload_file(&state, &emp_cookie, &emp_csrf, "proof.pdf", &pdf_bytes());

    // PDF rejected in photoFileIds
    let r_bad_photo = api(
        &state,
        "PATCH",
        &format!("/api/time-entries/{today_id}"),
        &emp_cookie,
        &emp_csrf,
        &format!(r#"{{"photoFileIds":["{pdf_id}"]}}"#),
    );
    assert_eq!(r_bad_photo.status, 422);

    // Same-day direct edit succeeds without reason, with photo + PDF attachment
    let r_ok = api(
        &state,
        "PATCH",
        &format!("/api/time-entries/{today_id}"),
        &emp_cookie,
        &emp_csrf,
        &format!(r#"{{"note":"updated same-day","photoFileIds":["{img_id}"],"attachmentFileIds":["{pdf_id}"]}}"#),
    );
    assert_eq!(r_ok.status, 200, "direct edit failed: {}", String::from_utf8_lossy(&r_ok.body));
    let j_ok = parse_json(std::str::from_utf8(&r_ok.body).unwrap()).unwrap();
    assert_eq!(j_ok.get("entry").and_then(|e| e.get("version")).and_then(JsonValue::as_i64), Some(2));
    assert_eq!(j_ok.get("revision").and_then(|r| r.get("kind")).and_then(JsonValue::as_str), Some("direct_edit"));
    assert_eq!(
        arr_of(j_ok.get("revision").unwrap().get("attachments").unwrap()).len(),
        1
    );

    // GET /api/time-entries/:id/revisions returns the revision for owner, 404 for Bob
    let r_revs = api(&state, "GET", &format!("/api/time-entries/{today_id}/revisions"), &emp_cookie, "", "");
    assert_eq!(r_revs.status, 200);
    let j_revs = parse_json(std::str::from_utf8(&r_revs.body).unwrap()).unwrap();
    let items = arr_of(j_revs.get("items").unwrap());
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].get("kind").and_then(JsonValue::as_str), Some("direct_edit"));
    assert_eq!(
        arr_of(items[0].get("attachments").unwrap())[0]
            .get("filename")
            .and_then(JsonValue::as_str),
        Some("proof.pdf")
    );

    let r_bob_revs = api(&state, "GET", &format!("/api/time-entries/{today_id}/revisions"), &bob_cookie, "", "");
    assert_eq!(r_bob_revs.status, 404);

    // 3. Guardrails:
    // Bob editing Alice's entry -> 404
    let r_other = api(&state, "PATCH", &format!("/api/time-entries/{today_id}"), &bob_cookie, &bob_csrf, r#"{"note":"hijack"}"#);
    assert_eq!(r_other.status, 404);

    // Moving startedAt off today -> 409 direct_edit_not_allowed
    let r_move_yest = api(
        &state,
        "PATCH",
        &format!("/api/time-entries/{today_id}"),
        &emp_cookie,
        &emp_csrf,
        &format!(r#"{{"startedAt":"{}"}}"#, format_iso(yest_start)),
    );
    assert_eq!(r_move_yest.status, 409);
    assert_eq!(err_code(&r_move_yest), "direct_edit_not_allowed");

    // Editing yesterday's entry -> 409 direct_edit_not_allowed
    let r_yest_edit = api(&state, "PATCH", &format!("/api/time-entries/{yest_id}"), &emp_cookie, &emp_csrf, r#"{"note":"past"}"#);
    assert_eq!(r_yest_edit.status, 409);
    assert_eq!(err_code(&r_yest_edit), "direct_edit_not_allowed");

    // Void entry -> 422
    let r_void = api(&state, "PATCH", &format!("/api/time-entries/{void_id}"), &emp_cookie, &emp_csrf, r#"{"note":"x"}"#);
    assert_eq!(r_void.status, 422);

    // Archived project -> 409 project_archived
    let r_arch = api(&state, "PATCH", &format!("/api/time-entries/{archived_id}"), &emp_cookie, &emp_csrf, r#"{"note":"x"}"#);
    assert_eq!(r_arch.status, 409);
    assert_eq!(err_code(&r_arch), "project_archived");

    // Switching to unassigned project -> 403 project_not_assigned
    let r_unassigned = api(
        &state,
        "PATCH",
        &format!("/api/time-entries/{today_id}"),
        &emp_cookie,
        &emp_csrf,
        &format!(r#"{{"projectId":"{proj_unassigned}"}}"#),
    );
    assert_eq!(r_unassigned.status, 403);
    assert_eq!(err_code(&r_unassigned), "project_not_assigned");

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn change_request_and_admin_edit_attachments_and_file_acl() {
    let (state, dir) = fresh_state("cr-admin-att");
    let (_admin_id, admin_cookie, admin_csrf) = seed_user_and_session(&state, "admin@test.local", "admin", "Admin");
    let (emp_id, emp_cookie, emp_csrf) = seed_user_and_session(&state, "alice@test.local", "employee", "Alice");
    let (_bob_id, bob_cookie, _) = seed_user_and_session(&state, "bob@test.local", "employee", "Bob");

    let proj = seed_project(&state, "Site A", false, &[&emp_id]);
    let now_min = floor_minute(now_unix_secs());
    let day_start = now_min - now_min.rem_euclid(86_400);
    let yest_id = seed_entry(
        &state,
        &emp_id,
        Some(&proj),
        &format_iso(day_start - 7200),
        &format_iso(day_start - 3600),
        "closed",
    );

    // Employee uploads photo + PDF and submits cross-day change request
    let img_id = upload_file(&state, &emp_cookie, &emp_csrf, "seg.png", &png_bytes());
    let cr_pdf_id = upload_file(&state, &emp_cookie, &emp_csrf, "cr-proof.pdf", &pdf_bytes());
    let r_cr = api(
        &state,
        "POST",
        "/api/change-requests",
        &emp_cookie,
        &emp_csrf,
        &format!(
            r#"{{"targetKind":"time_entry","targetId":"{yest_id}","op":"update","proposedDiff":{{"note":"fixed past","photoFileIds":["{img_id}"]}},"reason":"forgot photo","attachmentFileIds":["{cr_pdf_id}"]}}"#
        ),
    );
    assert_eq!(r_cr.status, 201, "cr create failed: {}", String::from_utf8_lossy(&r_cr.body));
    let j_cr = parse_json(std::str::from_utf8(&r_cr.body).unwrap()).unwrap();
    let cr_id = j_cr.get("changeRequest").and_then(|c| c.get("id")).and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(
        arr_of(j_cr.get("changeRequest").unwrap().get("attachments").unwrap()).len(),
        1
    );

    // Admin approves -> creates revision with kind "change_request" and replaces photos
    let r_app = api(
        &state,
        "POST",
        &format!("/api/change-requests/{cr_id}/approve"),
        &admin_cookie,
        &admin_csrf,
        "{}",
    );
    assert_eq!(r_app.status, 200);

    // Admin uploads a PDF and directly edits Alice's time entry
    let admin_pdf_id = upload_file(&state, &admin_cookie, &admin_csrf, "admin-note.pdf", &pdf_bytes());
    let r_admin_edit = api(
        &state,
        "PATCH",
        &format!("/api/admin/time-entries/{yest_id}"),
        &admin_cookie,
        &admin_csrf,
        &format!(r#"{{"note":"admin adjusted","reason":"audit fix","attachmentFileIds":["{admin_pdf_id}"]}}"#),
    );
    assert_eq!(r_admin_edit.status, 200);

    // Alice (owner) sees both revisions AND can download admin's PDF via GET /api/files/:id
    let r_revs = api(&state, "GET", &format!("/api/time-entries/{yest_id}/revisions"), &emp_cookie, "", "");
    assert_eq!(r_revs.status, 200);
    let j_revs = parse_json(std::str::from_utf8(&r_revs.body).unwrap()).unwrap();
    let items = arr_of(j_revs.get("items").unwrap());
    assert_eq!(items.len(), 2);

    let r_dl_owner = api(&state, "GET", &format!("/api/files/{admin_pdf_id}"), &emp_cookie, "", "");
    assert_eq!(r_dl_owner.status, 200, "owner must be able to read admin-linked revision attachment");

    // Bob (unrelated user) gets 404 on admin's PDF
    let r_dl_bob = api(&state, "GET", &format!("/api/files/{admin_pdf_id}"), &bob_cookie, "", "");
    assert_eq!(r_dl_bob.status, 404);

    // Reimbursement admin edit + revision endpoint
    let r_reimb = api(
        &state,
        "POST",
        "/api/reimbursements",
        &emp_cookie,
        &emp_csrf,
        r#"{"amountMinor":1200,"currency":"GBP","category":"meals","expenseDate":"2026-12-24","description":"lunch"}"#,
    );
    assert_eq!(r_reimb.status, 201);
    let j_reimb = parse_json(std::str::from_utf8(&r_reimb.body).unwrap()).unwrap();
    let reimb_id = j_reimb.get("reimbursement").and_then(|r| r.get("id")).and_then(JsonValue::as_str).unwrap().to_string();

    let r_reimb_patch = api(
        &state,
        "PATCH",
        &format!("/api/admin/reimbursements/{reimb_id}"),
        &admin_cookie,
        &admin_csrf,
        &format!(r#"{{"amountMinor":1500,"reason":"receipt check","attachmentFileIds":["{admin_pdf_id}"]}}"#),
    );
    assert_eq!(r_reimb_patch.status, 200);

    let r_reimb_revs = api(&state, "GET", &format!("/api/reimbursements/{reimb_id}/revisions"), &emp_cookie, "", "");
    assert_eq!(r_reimb_revs.status, 200);
    let j_reimb_revs = parse_json(std::str::from_utf8(&r_reimb_revs.body).unwrap()).unwrap();
    assert_eq!(arr_of(j_reimb_revs.get("items").unwrap()).len(), 1);

    let r_reimb_bob = api(&state, "GET", &format!("/api/reimbursements/{reimb_id}/revisions"), &bob_cookie, "", "");
    assert_eq!(r_reimb_bob.status, 404);

    let _ = fs::remove_dir_all(dir);
}


const CORRECTION_START: &str = "2026-01-12T09:00:00Z";
const CORRECTION_END: &str = "2026-01-12T17:00:00Z";

struct CorrectionFixture {
    state: Arc<AppState>,
    dir: PathBuf,
    emp_cookie: String,
    emp_csrf: String,
    admin_cookie: String,
    admin_csrf: String,
    entry_id: String,
}

impl CorrectionFixture {
    fn new(tag: &str) -> Self {
        let (state, dir) = fresh_state(tag);
        let (_, admin_cookie, admin_csrf) =
            seed_user_and_session(&state, "admin@example.com", "admin", "Admin");
        let (emp_id, emp_cookie, emp_csrf) =
            seed_user_and_session(&state, "employee@example.com", "employee", "Employee");
        let entry_id = seed_entry(&state, &emp_id, None, CORRECTION_START, CORRECTION_END, "closed");
        {
            let mut store = state.lock_store();
            let mut row = store
                .get_row("time_entries", &[Value::Text(entry_id.clone())])
                .unwrap()
                .unwrap();
            row.insert("is_overtime".into(), Value::Int(0));
            let mut tx = store.begin_write();
            tx.put_row("time_entries", row).unwrap();
            tx.commit().unwrap();
        }
        Self { state, dir, emp_cookie, emp_csrf, admin_cookie, admin_csrf, entry_id }
    }

    fn json(resp: &Response) -> JsonValue {
        parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap()
    }

    fn submit(&self, diff: &str, attachments: &str, reason: &str) -> Response {
        let entry_id = &self.entry_id;
        api(
            &self.state,
            "POST",
            "/api/change-requests",
            &self.emp_cookie,
            &self.emp_csrf,
            &format!(
                r#"{{"targetKind":"time_entry","targetId":"{entry_id}","op":"update","proposedDiff":{diff},"reason":"{reason}","attachmentFileIds":{attachments}}}"#
            ),
        )
    }

    fn upload(&self) -> String {
        upload_file(&self.state, &self.emp_cookie, &self.emp_csrf, "correction.pdf", &pdf_bytes())
    }

    fn approve(&self, resp: &Response) {
        assert_eq!(resp.status, 201, "correction failed: {}", String::from_utf8_lossy(&resp.body));
        let j = Self::json(resp);
        let id = j.get("changeRequest").and_then(|c| c.get("id")).and_then(JsonValue::as_str).unwrap();
        let approved = api(
            &self.state,
            "POST",
            &format!("/api/change-requests/{id}/approve"),
            &self.admin_cookie,
            &self.admin_csrf,
            "{}",
        );
        assert_eq!(approved.status, 200, "approval failed: {}", String::from_utf8_lossy(&approved.body));
    }

    fn entry(&self) -> JsonValue {
        let r = api(
            &self.state,
            "GET",
            &format!("/api/time-entries/{}", self.entry_id),
            &self.emp_cookie,
            "",
            "",
        );
        assert_eq!(r.status, 200);
        Self::json(&r)
    }

    fn assert_entry(&self, start: &str, end: &str, overtime: bool) {
        let e = self.entry();
        assert_eq!(e.get("startedAt").and_then(JsonValue::as_str), Some(start));
        assert_eq!(e.get("endedAt").and_then(JsonValue::as_str), Some(end));
        assert_eq!(e.get("durationMinutes").and_then(JsonValue::as_i64), Some(480));
        assert_eq!(e.get("isOvertime").and_then(JsonValue::as_bool), Some(overtime));
    }

    fn revision_items(&self) -> Vec<JsonValue> {
        let r = api(
            &self.state,
            "GET",
            &format!("/api/time-entries/{}/revisions", self.entry_id),
            &self.emp_cookie,
            "",
            "",
        );
        assert_eq!(r.status, 200);
        arr_of(Self::json(&r).get("items").unwrap()).to_vec()
    }

    fn assert_no_change(&self, r: &Response) {
        assert_eq!(r.status, 422, "unexpected response: {}", String::from_utf8_lossy(&r.body));
        let j = Self::json(r);
        let error = j.get("error").unwrap();
        assert_eq!(error.get("code").and_then(JsonValue::as_str), Some("validation_failed"));
        assert_eq!(error.get("message").and_then(JsonValue::as_str), Some("输入不合法"));
        assert_eq!(
            error.get("details").and_then(|d| d.get("field")).and_then(JsonValue::as_str),
            Some("body")
        );
    }

    fn pending_is_absent(&self) {
        let r = api(&self.state, "GET", "/api/change-requests", &self.emp_cookie, "", "");
        assert_eq!(r.status, 200);
        assert!(arr_of(Self::json(&r).get("items").unwrap()).is_empty());
    }
}

impl Drop for CorrectionFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn correction_same_duration_work_type_change_is_accepted() {
    let f = CorrectionFixture::new("correction-overtime");
    f.assert_entry(CORRECTION_START, CORRECTION_END, false);
    let diff = format!(
        r#"{{"startedAt":"{CORRECTION_START}","endedAt":"{CORRECTION_END}","isOvertime":true}}"#
    );
    f.approve(&f.submit(&diff, "[]", "change work type"));
    f.assert_entry(CORRECTION_START, CORRECTION_END, true);
}

#[test]
fn correction_same_duration_shifted_times_are_accepted() {
    let f = CorrectionFixture::new("correction-shift");
    let start = "2026-01-12T10:00:00Z";
    let end = "2026-01-12T18:00:00Z";
    let diff = format!(r#"{{"startedAt":"{start}","endedAt":"{end}","isOvertime":false}}"#);
    f.approve(&f.submit(&diff, "[]", "change times"));
    f.assert_entry(start, end, false);
}

#[test]
fn correction_attachment_only_change_is_accepted() {
    let f = CorrectionFixture::new("correction-attachment");
    let attachment = f.upload();
    let diff = format!(
        r#"{{"startedAt":"{CORRECTION_START}","endedAt":"{CORRECTION_END}","isOvertime":false}}"#
    );
    let r = f.submit(&diff, &format!(r#"["{attachment}"]"#), "add attachment");
    f.approve(&r);
    f.assert_entry(CORRECTION_START, CORRECTION_END, false);
    let revisions = f.revision_items();
    assert_eq!(revisions.len(), 1);
    let attachments = arr_of(revisions[0].get("attachments").unwrap());
    assert_eq!(attachments.len(), 1);
}

#[test]
fn correction_identical_record_is_rejected_as_unchanged() {
    let f = CorrectionFixture::new("correction-identical");
    let diff = format!(
        r#"{{"startedAt":"{CORRECTION_START}","endedAt":"{CORRECTION_END}","isOvertime":false}}"#
    );
    f.assert_no_change(&f.submit(&diff, "[]", "nothing to change"));
    f.assert_no_change(&f.submit("{}", "[]", "only a different reason"));
    f.pending_is_absent();
    f.assert_entry(CORRECTION_START, CORRECTION_END, false);
    assert!(f.revision_items().is_empty());
}

#[test]
fn direct_edit_same_duration_changes_and_unchanged_rejection() {
    let f = CorrectionFixture::new("direct-correction");
    let patch = |body: &str| {
        api(
            &f.state,
            "PATCH",
            &format!("/api/time-entries/{}", f.entry_id),
            &f.admin_cookie,
            &f.admin_csrf,
            body,
        )
    };
    let identical = format!(
        r#"{{"startedAt":"{CORRECTION_START}","endedAt":"{CORRECTION_END}","isOvertime":false,"reason":"only a reason"}}"#
    );
    f.assert_no_change(&patch(&identical));

    let check = |r: Response| {
        assert_eq!(r.status, 200, "direct edit failed: {}", String::from_utf8_lossy(&r.body));
    };
    check(patch(r#"{"isOvertime":true}"#));
    f.assert_entry(CORRECTION_START, CORRECTION_END, true);

    let start = "2026-01-12T10:00:00Z";
    let end = "2026-01-12T18:00:00Z";
    check(patch(&format!(r#"{{"startedAt":"{start}","endedAt":"{end}"}}"#)));
    f.assert_entry(start, end, true);

    let admin_attachment =
        upload_file(&f.state, &f.admin_cookie, &f.admin_csrf, "direct.pdf", &pdf_bytes());
    check(patch(&format!(r#"{{"attachmentFileIds":["{admin_attachment}"]}}"#)));
    f.assert_entry(start, end, true);
    assert_eq!(f.revision_items().len(), 3);
}
