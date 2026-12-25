//! v2.5 contract tests:
//! 1. Time-entry soft-void:
//!    - `POST /api/time-entries/:id/self-void` works past the old 15-minute window
//!    - `DELETE /api/time-entries/:id` works for owner and admin, rejects non-owner with 404
//!    - Archived project returns 409 `project_archived` on self-void, admin void, and DELETE
//! 2. Multi-receipt reimbursements (max 10, backward-compatible with legacy single `receipt_file_id`):
//!    - `POST /api/reimbursements` with `receiptFileIds` (mixed PNG + PDF, including `charging`/`fuel`)
//!    - `GET /api/reimbursements` and `GET /api/reimbursements/:id` return `receipts: [{id, mime, sizeBytes}]`
//!      plus legacy `receiptFileId` + `receipt` pointing to first receipt
//!    - Legacy single-receipt row (only `receipt_file_id`, no `receipt_file_ids_json`) reads as 1-element `receipts`
//!    - >10 receipts rejected with 422 `validation_failed { field: "receiptFileIds" }`
//!    - `PATCH /api/admin/reimbursements/:id` updates `receiptFileIds`
//!    - Unowned receipt file ID rejected with 422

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
use timesheet_server::time::now_iso;
use timesheet_server::trusted_proxies::TrustedProxies;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn fresh_state(tag: &str) -> (Arc<AppState>, PathBuf) {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ct-rs-v25-{tag}-{nanos}-{n}"));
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
    (Arc::new(AppState::open(cfg).unwrap()), dir)
}

fn make_req(
    method: &str,
    path: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    body: Vec<u8>,
) -> Request {
    let mut headers = BTreeMap::new();
    headers.insert("origin".into(), "https://timesheet.example.com".into());
    headers.insert("content-type".into(), "application/json".into());
    let mut cookies = BTreeMap::new();
    if let Some(c) = cookie {
        headers.insert("cookie".into(), c.to_string());
        if let Some((k, v)) = c.split_once('=') {
            cookies.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    if let Some(t) = csrf {
        headers.insert("x-csrf-token".into(), t.to_string());
    }
    Request {
        method: method.to_string(),
        path: path.to_string(),
        query: BTreeMap::new(),
        headers,
        cookies,
        body,
        peer_ip: "127.0.0.1".into(),
    }
}

fn json_body(resp: &Response) -> JsonValue {
    parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap()
}

fn arr_of(v: &JsonValue) -> &[JsonValue] {
    match v {
        JsonValue::Array(a) => a.as_slice(),
        other => panic!("expected JsonValue::Array, got {:?}", other),
    }
}

fn seed_user_and_session(
    state: &AppState,
    email: &str,
    role: &str,
    position_id: Option<&str>,
) -> (String, String, String) {
    let uid = new_id();
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(uid.clone()));
    u.insert("email".into(), Value::Text(email.into()));
    u.insert("display_name".into(), Value::Text(email.into()));
    u.insert("role".into(), Value::Text(role.into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert("password_hash".into(), Value::Text(hash_password("StrongPass!2026")));
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("session_timeout_hours".into(), Value::Null);
    u.insert(
        "position_id".into(),
        position_id.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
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
    (uid, cookie_pair, csrf)
}

fn seed_file(state: &AppState, owner_id: &str, mime: &str, size_bytes: i64) -> String {
    let fid = new_id();
    let mut f = Row::new();
    f.insert("id".into(), Value::Text(fid.clone()));
    f.insert("owner_user_id".into(), Value::Text(owner_id.into()));
    f.insert("mime_type".into(), Value::Text(mime.into()));
    f.insert("size_bytes".into(), Value::Int(size_bytes));
    f.insert("created_at".into(), Value::Text(now_iso()));
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("files", f).unwrap();
    tx.commit().unwrap();
    state.sync_wal_len();
    fid
}

#[test]
fn self_void_past_15min_and_delete_permissions_and_archived_guard() {
    let (state, dir) = fresh_state("void");
    let (_admin_id, admin_cookie, admin_csrf) =
        seed_user_and_session(&state, "admin@test.local", "admin", None);
    let (emp1_id, emp1_cookie, emp1_csrf) =
        seed_user_and_session(&state, "emp1@test.local", "employee", None);
    let (_emp2_id, emp2_cookie, emp2_csrf) =
        seed_user_and_session(&state, "emp2@test.local", "employee", None);

    let active_pid = "proj_active".to_string();
    let archived_pid = "proj_archived".to_string();
    let now = now_iso();
    {
        let mut store = state.lock_store();
        let mut p1 = Row::new();
        p1.insert("id".into(), Value::Text(active_pid.clone()));
        p1.insert("name".into(), Value::Text("Active".into()));
        p1.insert("archived_at".into(), Value::Null);
        p1.insert("created_at".into(), Value::Text(now.clone()));

        let mut p2 = Row::new();
        p2.insert("id".into(), Value::Text(archived_pid.clone()));
        p2.insert("name".into(), Value::Text("Archived".into()));
        p2.insert("archived_at".into(), Value::Text(now.clone()));
        p2.insert("created_at".into(), Value::Text(now.clone()));

        let mut tx = store.begin_write();
        tx.put_row("projects", p1).unwrap();
        tx.put_row("projects", p2).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }

    for (eid, pid) in [("te_1", &active_pid), ("te_2", &active_pid), ("te_3", &archived_pid)] {
        let mut store = state.lock_store();
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(eid.into()));
        row.insert("user_id".into(), Value::Text(emp1_id.clone()));
        row.insert("project_id".into(), Value::Text(pid.clone()));
        row.insert("started_at".into(), Value::Text("2025-01-01T09:00:00Z".into()));
        row.insert("ended_at".into(), Value::Text("2025-01-01T17:00:00Z".into()));
        row.insert("status".into(), Value::Text("closed".into()));
        row.insert("version".into(), Value::Int(1));
        row.insert("created_at".into(), Value::Text("2025-01-01T09:00:00Z".into()));
        row.insert("updated_at".into(), Value::Text("2025-01-01T17:00:00Z".into()));
        let mut tx = store.begin_write();
        tx.put_row("time_entries", row).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }

    // 1. emp1 self-voids te_1 (>1 year old, way past 15m) -> 200 void
    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/time-entries/te_1/self-void",
            Some(&emp1_cookie),
            Some(&emp1_csrf),
            br#"{"expectedVersion":1}"#.to_vec(),
        ),
    );
    assert_eq!(r.status, 200, "self-void past 15m must succeed: {}", String::from_utf8_lossy(&r.body));
    assert_eq!(json_body(&r).get("status").and_then(JsonValue::as_str), Some("void"));

    // 2. emp2 tries to DELETE emp1's te_2 -> 404
    let r = dispatch(
        &state,
        &make_req("DELETE", "/api/time-entries/te_2", Some(&emp2_cookie), Some(&emp2_csrf), vec![]),
    );
    assert_eq!(r.status, 404);

    // 3. admin DELETEs emp1's te_2 -> 200 void
    let r = dispatch(
        &state,
        &make_req("DELETE", "/api/time-entries/te_2", Some(&admin_cookie), Some(&admin_csrf), vec![]),
    );
    assert_eq!(r.status, 200);
    assert_eq!(json_body(&r).get("status").and_then(JsonValue::as_str), Some("void"));

    // 4. Archived project te_3: self-void, admin void, and DELETE all return 409 project_archived
    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/time-entries/te_3/self-void",
            Some(&emp1_cookie),
            Some(&emp1_csrf),
            br#"{"expectedVersion":1}"#.to_vec(),
        ),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        json_body(&r).get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("project_archived")
    );

    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/admin/time-entries/te_3/void",
            Some(&admin_cookie),
            Some(&admin_csrf),
            br#"{"reason":"cleanup"}"#.to_vec(),
        ),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        json_body(&r).get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("project_archived")
    );

    let r = dispatch(
        &state,
        &make_req("DELETE", "/api/time-entries/te_3", Some(&admin_cookie), Some(&admin_csrf), vec![]),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        json_body(&r).get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("project_archived")
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn multi_receipt_reimbursements_and_legacy_compat() {
    let (state, dir) = fresh_state("multi");
    let (_admin_id, admin_cookie, admin_csrf) =
        seed_user_and_session(&state, "admin@test.local", "admin", None);
    let (drv_id, drv_cookie, drv_csrf) = seed_user_and_session(
        &state,
        "drv@test.local",
        "employee",
        Some("pos_driver_safety"),
    );
    let (other_id, _other_cookie, _other_csrf) =
        seed_user_and_session(&state, "other@test.local", "employee", None);

    let f_png = seed_file(&state, &drv_id, "image/png", 1024);
    let f_pdf = seed_file(&state, &drv_id, "application/pdf", 2048);
    let f_other = seed_file(&state, &other_id, "image/jpeg", 512);

    // 1. Create `charging` reimbursement with mixed PNG + PDF via `receiptFileIds` -> 201
    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(
                r#"{{"amountMinor":4500,"currency":"GBP","category":"charging","description":"supercharger","receiptFileIds":["{f_png}","{f_pdf}"]}}"#
            )
            .into_bytes(),
        ),
    );
    assert_eq!(r.status, 201, "multi-receipt charging failed: {}", String::from_utf8_lossy(&r.body));
    let j = json_body(&r);
    let reimb = j.get("reimbursement").unwrap();
    let rid = reimb.get("id").and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(reimb.get("receiptFileId").and_then(JsonValue::as_str), Some(f_png.as_str()));
    let receipts = arr_of(reimb.get("receipts").unwrap());
    assert_eq!(receipts.len(), 2);
    assert_eq!(receipts[0].get("id").and_then(JsonValue::as_str), Some(f_png.as_str()));
    assert_eq!(receipts[0].get("mime").and_then(JsonValue::as_str), Some("image/png"));
    assert_eq!(receipts[1].get("id").and_then(JsonValue::as_str), Some(f_pdf.as_str()));
    assert_eq!(receipts[1].get("mime").and_then(JsonValue::as_str), Some("application/pdf"));

    // 2. GET detail returns full receipts array
    let r = dispatch(
        &state,
        &make_req("GET", &format!("/api/reimbursements/{rid}"), Some(&drv_cookie), None, vec![]),
    );
    assert_eq!(r.status, 200);
    assert_eq!(arr_of(json_body(&r).get("receipts").unwrap()).len(), 2);

    // 3. >10 receipts -> 422 validation_failed { field: "receiptFileIds" }
    let mut eleven = Vec::new();
    for _ in 0..11 {
        eleven.push(format!("\"{}\"", seed_file(&state, &drv_id, "image/png", 100)));
    }
    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(
                r#"{{"amountMinor":1000,"currency":"GBP","category":"meals","description":"too many","receiptFileIds":[{}]}}"#,
                eleven.join(",")
            )
            .into_bytes(),
        ),
    );
    assert_eq!(r.status, 422);
    assert_eq!(
        json_body(&r)
            .get("error")
            .and_then(|e| e.get("details"))
            .and_then(|d| d.get("field"))
            .and_then(JsonValue::as_str),
        Some("receiptFileIds")
    );

    // 4. Foreign user's file ID -> 422
    let r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(
                r#"{{"amountMinor":1000,"currency":"GBP","category":"meals","description":"stolen","receiptFileIds":["{f_other}"]}}"#
            )
            .into_bytes(),
        ),
    );
    assert_eq!(r.status, 422);

    // 5. Legacy single-receipt row (only `receipt_file_id`, no `receipt_file_ids_json`) reads as 1-element `receipts`
    let legacy_id = "reimb_legacy_1";
    {
        let mut store = state.lock_store();
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(legacy_id.into()));
        row.insert("user_id".into(), Value::Text(drv_id.clone()));
        row.insert("amount_minor".into(), Value::Int(999));
        row.insert("currency".into(), Value::Text("GBP".into()));
        row.insert("category".into(), Value::Text("meals".into()));
        row.insert("description".into(), Value::Text("legacy row".into()));
        row.insert("incurred_on".into(), Value::Text("2025-12-01".into()));
        row.insert("receipt_file_id".into(), Value::Text(f_png.clone()));
        row.insert("status".into(), Value::Text("pending".into()));
        row.insert("created_at".into(), Value::Text("2025-12-01T10:00:00Z".into()));
        row.insert("updated_at".into(), Value::Text("2025-12-01T10:00:00Z".into()));
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }
    let r = dispatch(
        &state,
        &make_req("GET", &format!("/api/reimbursements/{legacy_id}"), Some(&drv_cookie), None, vec![]),
    );
    assert_eq!(r.status, 200);
    let lj = json_body(&r);
    assert_eq!(lj.get("receiptFileId").and_then(JsonValue::as_str), Some(f_png.as_str()));
    let lrec = arr_of(lj.get("receipts").unwrap());
    assert_eq!(lrec.len(), 1);
    assert_eq!(lrec[0].get("id").and_then(JsonValue::as_str), Some(f_png.as_str()));

    // 6. Admin PATCH updates receiptFileIds on existing reimbursement -> first receipt shifts to f_pdf
    let r = dispatch(
        &state,
        &make_req(
            "PATCH",
            &format!("/api/admin/reimbursements/{rid}"),
            Some(&admin_cookie),
            Some(&admin_csrf),
            format!(r#"{{"receiptFileIds":["{f_pdf}"]}}"#).into_bytes(),
        ),
    );
    assert_eq!(r.status, 200, "admin patch failed: {}", String::from_utf8_lossy(&r.body));
    let pj = json_body(&r);
    let pr = pj.get("reimbursement").unwrap();
    assert_eq!(pr.get("receiptFileId").and_then(JsonValue::as_str), Some(f_pdf.as_str()));
    assert_eq!(arr_of(pr.get("receipts").unwrap()).len(), 1);

    let _ = fs::remove_dir_all(&dir);
}
