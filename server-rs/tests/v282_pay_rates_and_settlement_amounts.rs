//! Black-box integration tests for v2.8.2 member×project pay rates,
//! member pay-rate change approval workflow, and settlement pay preview/snapshot amounts.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{csrf_token_for, hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::{row_str, AppState};
use timesheet_server::time::now_iso;
use timesheet_server::trusted_proxies::TrustedProxies;

const ORIGIN: &str = "http://127.0.0.1:8787";

fn unique_dir(prefix: &str) -> PathBuf {
    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("{prefix}-{}-{n}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn open_test_state(prefix: &str) -> (AppState, PathBuf) {
    let dir = unique_dir(prefix);
    let data_dir = dir.join("ledger");
    let files_dir = dir.join("files");
    let static_dir = dir.join("static");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&files_dir).unwrap();
    fs::create_dir_all(&static_dir).unwrap();

    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        data_dir,
        files_dir,
        static_dir,
        app_origin: ORIGIN.into(),
        app_name: "Test Timesheet".into(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        webauthn_rp_id: "127.0.0.1".into(),
        webauthn_rp_name: "Test Timesheet".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
        turnstile_site_key: String::new(),
        turnstile_secret: None,
        turnstile_verify_url: None,
        csrf_hmac_key: vec![0x11; 32],
        totp_enc_key: [0x22; 32],
        trusted_proxies: TrustedProxies::parse("").unwrap(),
    };
    let state = AppState::open(cfg).expect("open test AppState");
    (state, dir)
}

fn put(state: &AppState, table: &str, row: Row) {
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row(table, row).unwrap();
    tx.commit().unwrap();
}

fn seed_user(state: &AppState, email: &str, name: &str, role: &str, pw: &str) -> Row {
    let id = new_id();
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(id));
    u.insert("email".into(), Value::Text(email.to_lowercase()));
    u.insert("display_name".into(), Value::Text(name.into()));
    u.insert("display_name_norm".into(), Value::Text(name.to_lowercase()));
    u.insert("role".into(), Value::Text(role.into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert("password_hash".into(), Value::Text(hash_password(pw)));
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("zh-CN".into()));
    u.insert("session_timeout_hours".into(), Value::Null);
    u.insert(
        "mfa_required".into(),
        Value::Int(if role == "admin" { 1 } else { 0 }),
    );
    u.insert("created_at".into(), Value::Text(now.clone()));
    u.insert("updated_at".into(), Value::Text(now));
    put(state, "users", u.clone());
    u
}

fn seed_project(state: &AppState, name: &str) -> String {
    let pid = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(pid.clone()));
    row.insert("name".into(), Value::Text(name.to_string()));
    row.insert("status".into(), Value::Text("active".into()));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));
    put(state, "projects", row);
    pid
}

fn seed_time_entry(
    state: &AppState,
    user_id: &str,
    project_id: &str,
    started_at: &str,
    ended_at: &str,
    is_overtime: bool,
) -> String {
    let eid = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(eid.clone()));
    row.insert("user_id".into(), Value::Text(user_id.to_string()));
    row.insert("project_id".into(), Value::Text(project_id.to_string()));
    row.insert("started_at".into(), Value::Text(started_at.to_string()));
    row.insert("ended_at".into(), Value::Text(ended_at.to_string()));
    row.insert(
        "is_overtime".into(),
        Value::Int(if is_overtime { 1 } else { 0 }),
    );
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));
    put(state, "time_entries", row);
    eid
}

fn seed_reimbursement(
    state: &AppState,
    user_id: &str,
    project_id: &str,
    expense_date: &str,
    amount_minor: i64,
    currency: &str,
    status: &str,
) -> String {
    let rid = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(rid.clone()));
    row.insert("user_id".into(), Value::Text(user_id.to_string()));
    row.insert("project_id".into(), Value::Text(project_id.to_string()));
    row.insert("expense_date".into(), Value::Text(expense_date.to_string()));
    row.insert("amount_minor".into(), Value::Int(amount_minor));
    row.insert("currency".into(), Value::Text(currency.to_string()));
    row.insert("category".into(), Value::Text("travel".into()));
    row.insert("status".into(), Value::Text(status.to_string()));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));
    put(state, "reimbursements", row);
    rid
}

struct SessionCreds {
    cookie: String,
    csrf: String,
}

fn seed_session(state: &AppState, user: &Row) -> SessionCreds {
    let mut store = state.lock_store();
    let (raw, hash, _cookie) = state.create_session(&mut store, user, "active").unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    SessionCreds { cookie: raw, csrf }
}

fn req_json(
    state: &AppState,
    session: &SessionCreds,
    method: &str,
    path_and_query: &str,
    body: Option<&str>,
) -> (u16, JsonValue) {
    let (path, query) = match path_and_query.split_once('?') {
        Some((p, qs)) => {
            let mut q = BTreeMap::new();
            for pair in qs.split('&').filter(|s| !s.is_empty()) {
                if let Some((k, v)) = pair.split_once('=') {
                    q.insert(k.to_string(), v.to_string());
                }
            }
            (p.to_string(), q)
        }
        None => (path_and_query.to_string(), BTreeMap::new()),
    };
    let mut headers = BTreeMap::new();
    let mut cookies = BTreeMap::new();
    headers.insert("origin".into(), ORIGIN.into());
    headers.insert("content-type".into(), "application/json".into());
    cookies.insert("sid".into(), session.cookie.clone());
    headers.insert("x-csrf-token".into(), session.csrf.clone());
    headers.insert("idempotency-key".into(), format!("idem-{}", new_id()));
    let r = Request {
        method: method.into(),
        path,
        query,
        headers,
        cookies,
        body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
        peer_ip: "127.0.0.1".into(),
    };
    let resp: Response = dispatch(state, &r);
    let parsed = if resp.body.is_empty() {
        JsonValue::Null
    } else {
        parse_json(&String::from_utf8_lossy(&resp.body)).unwrap_or(JsonValue::Null)
    };
    (resp.status, parsed)
}

fn arr_len(v: &JsonValue, key: &str) -> usize {
    match v.get(key) {
        Some(JsonValue::Array(a)) => a.len(),
        other => panic!("expected array for key {key}, got {other:?}"),
    }
}

#[test]
fn v282_pay_rates_approval_workflow_and_settlement_amounts() {
    let (state, dir) = open_test_state("v282-pay-rates");
    let admin_row = seed_user(&state, "admin@test.local", "Admin", "admin", "Pass123456!");
    let member_row = seed_user(
        &state,
        "alice@test.local",
        "Alice",
        "employee",
        "Pass123456!",
    );
    let member_id = row_str(&member_row, "id").to_string();
    let p_daily = seed_project(&state, "Daily Site");
    let p_hourly = seed_project(&state, "Hourly Lab");

    let admin = seed_session(&state, &admin_row);
    let member = seed_session(&state, &member_row);

    // 1. Admin sets daily rate on p_daily (£200/day, £30/h overtime)
    let (st, r) = req_json(
        &state,
        &admin,
        "PUT",
        &format!("/api/admin/users/{member_id}/projects/{p_daily}/pay-rate"),
        Some(
            r#"{"payType":"daily","dailyRateMinor":20000,"hourlyRateMinor":null,"overtimeHourlyRateMinor":3000,"currency":"GBP"}"#,
        ),
    );
    assert_eq!(st, 200, "PUT pay-rate failed: {r:?}");
    let rate_obj = r.get("rate").unwrap();
    assert_eq!(
        rate_obj.get("payType").and_then(|v| v.as_str()),
        Some("daily")
    );
    assert_eq!(
        rate_obj.get("dailyRateMinor").and_then(|v| v.as_i64()),
        Some(20000)
    );
    assert_eq!(
        rate_obj
            .get("overtimeHourlyRateMinor")
            .and_then(|v| v.as_i64()),
        Some(3000)
    );

    let (st, list) = req_json(
        &state,
        &admin,
        "GET",
        &format!("/api/admin/users/{member_id}/pay-rates"),
        None,
    );
    assert_eq!(st, 200);
    assert_eq!(arr_len(&list, "rates"), 1);

    let (st, me) = req_json(&state, &member, "GET", "/api/me/pay-rates", None);
    assert_eq!(st, 200);
    assert_eq!(arr_len(&me, "rates"), 1);
    assert_eq!(arr_len(&me, "pendingRequests"), 0);

    // 2. Member submits pay-rate change request for p_hourly; duplicate returns 409 pay_rate_request_pending
    let req_body = format!(
        r#"{{"projectId":"{p_hourly}","payType":"hourly","dailyRateMinor":null,"hourlyRateMinor":5000,"overtimeHourlyRateMinor":7500,"currency":"GBP","reason":"Lab rate"}}"#
    );
    let (st, created) = req_json(
        &state,
        &member,
        "POST",
        "/api/me/pay-rate-requests",
        Some(&req_body),
    );
    assert_eq!(st, 201, "create pay-rate request failed: {created:?}");
    let req1_id = created
        .get("request")
        .and_then(|v| v.get("id"))
        .and_then(|v| v.as_str())
        .unwrap()
        .to_string();

    let (st, dup) = req_json(
        &state,
        &member,
        "POST",
        "/api/me/pay-rate-requests",
        Some(&req_body),
    );
    assert_eq!(st, 409);
    assert_eq!(
        dup.get("error")
            .and_then(|v| v.get("code"))
            .and_then(|v| v.as_str()),
        Some("pay_rate_request_pending")
    );

    // Admin lists pending requests and rejects req1
    let (st, pending_list) = req_json(
        &state,
        &admin,
        "GET",
        "/api/admin/pay-rate-requests?status=pending",
        None,
    );
    assert_eq!(st, 200);
    assert_eq!(arr_len(&pending_list, "requests"), 1);

    let (st, rej) = req_json(
        &state,
        &admin,
        "POST",
        &format!("/api/admin/pay-rate-requests/{req1_id}/decision"),
        Some(r#"{"decision":"rejected","note":"Too high"}"#),
    );
    assert_eq!(st, 200, "reject failed: {rej:?}");
    assert_eq!(
        rej.get("request")
            .and_then(|v| v.get("status"))
            .and_then(|v| v.as_str()),
        Some("rejected")
    );
    assert!(matches!(rej.get("rate"), Some(JsonValue::Null)));

    // Re-deciding returns 409 pay_rate_request_already_decided
    let (st, already) = req_json(
        &state,
        &admin,
        "POST",
        &format!("/api/admin/pay-rate-requests/{req1_id}/decision"),
        Some(r#"{"decision":"approved"}"#),
    );
    assert_eq!(st, 409);
    assert_eq!(
        already
            .get("error")
            .and_then(|v| v.get("code"))
            .and_then(|v| v.as_str()),
        Some("pay_rate_request_already_decided")
    );

    // 3. Seed work entries & reimbursements:
    // p_daily: 2 regular entries on 2026-12-01 + 1 regular entry on 2026-12-02 (= 2 distinct days * £200 = 40000)
    //          + 1 overtime entry of 90 min (= 1.5h * £30 = 4500)
    // p_hourly: 1 regular entry of 90 min (NO rate yet -> hasMissingRate = true)
    // reimbursements: 1 approved £25 (2500), 1 submitted £10 (1000, excluded from totalPayable)
    seed_time_entry(
        &state,
        &member_id,
        &p_daily,
        "2026-12-01T09:00:00Z",
        "2026-12-01T12:00:00Z",
        false,
    );
    seed_time_entry(
        &state,
        &member_id,
        &p_daily,
        "2026-12-01T13:00:00Z",
        "2026-12-01T17:00:00Z",
        false,
    );
    seed_time_entry(
        &state,
        &member_id,
        &p_daily,
        "2026-12-02T09:00:00Z",
        "2026-12-02T17:00:00Z",
        false,
    );
    seed_time_entry(
        &state,
        &member_id,
        &p_daily,
        "2026-12-02T18:00:00Z",
        "2026-12-02T19:30:00Z",
        true,
    );
    seed_time_entry(
        &state,
        &member_id,
        &p_hourly,
        "2026-12-03T09:00:00Z",
        "2026-12-03T10:30:00Z",
        false,
    );
    seed_reimbursement(
        &state,
        &member_id,
        &p_daily,
        "2026-12-02",
        2500,
        "GBP",
        "approved",
    );
    seed_reimbursement(
        &state,
        &member_id,
        &p_daily,
        "2026-12-02",
        1000,
        "GBP",
        "submitted",
    );

    // Preview before p_hourly rate exists -> hasMissingRate == true
    let (st, prev1) = req_json(
        &state,
        &admin,
        "POST",
        "/api/admin/settlements/preview",
        Some(r#"{"from":"2026-12-01","to":"2026-12-05"}"#),
    );
    assert_eq!(st, 200, "preview1 failed: {prev1:?}");
    let t1 = prev1.get("totals").unwrap();
    assert_eq!(
        t1.get("regularPayByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(40000)
    );
    assert_eq!(
        t1.get("overtimePayByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(4500)
    );
    assert_eq!(
        t1.get("pendingReimbursementByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(1000)
    );
    assert_eq!(
        t1.get("totalPayableByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(47000) // 40000 + 4500 + 2500 (pending 1000 excluded)
    );
    assert_eq!(
        t1.get("hasMissingRate").and_then(|v| v.as_bool()),
        Some(true)
    );

    // 4. Member re-submits p_hourly (£40/h) and admin approves it
    let req2_body = format!(
        r#"{{"projectId":"{p_hourly}","payType":"hourly","dailyRateMinor":null,"hourlyRateMinor":4000,"overtimeHourlyRateMinor":null,"currency":"GBP","reason":"Adjusted"}}"#
    );
    let (st, created2) = req_json(
        &state,
        &member,
        "POST",
        "/api/me/pay-rate-requests",
        Some(&req2_body),
    );
    assert_eq!(st, 201);
    let req2_id = created2
        .get("request")
        .and_then(|v| v.get("id"))
        .and_then(|v| v.as_str())
        .unwrap()
        .to_string();

    let (st, appr) = req_json(
        &state,
        &admin,
        "POST",
        &format!("/api/admin/pay-rate-requests/{req2_id}/decision"),
        Some(r#"{"decision":"approved","note":"Looks good"}"#),
    );
    assert_eq!(st, 200);
    assert_eq!(
        appr.get("rate")
            .and_then(|v| v.get("hourlyRateMinor"))
            .and_then(|v| v.as_i64()),
        Some(4000)
    );

    // Preview now includes p_hourly (90 min * £40/h = 6000) -> regularPay = 46000, totalPayable = 53000, hasMissingRate = false
    let (st, prev2) = req_json(
        &state,
        &admin,
        "POST",
        "/api/admin/settlements/preview",
        Some(r#"{"from":"2026-12-01","to":"2026-12-05"}"#),
    );
    assert_eq!(st, 200);
    let t2 = prev2.get("totals").unwrap();
    assert_eq!(
        t2.get("regularPayByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(46000)
    );
    assert_eq!(
        t2.get("totalPayableByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(53000)
    );
    assert_eq!(
        t2.get("hasMissingRate").and_then(|v| v.as_bool()),
        Some(false)
    );

    // 5. Confirm settlement -> snapshot preserves rates even after admin deletes pay rates
    let (st, confirmed) = req_json(
        &state,
        &admin,
        "POST",
        "/api/admin/settlements",
        Some(r#"{"from":"2026-12-01","to":"2026-12-05","note":"Dec batch"}"#),
    );
    assert_eq!(st, 201, "confirm failed: {confirmed:?}");
    let sid = confirmed
        .get("settlement")
        .and_then(|v| v.get("id"))
        .and_then(|v| v.as_str())
        .unwrap()
        .to_string();

    // Delete both pay rates (204)
    let (st, _) = req_json(
        &state,
        &admin,
        "DELETE",
        &format!("/api/admin/users/{member_id}/projects/{p_daily}/pay-rate"),
        None,
    );
    assert_eq!(st, 204);
    let (st, _) = req_json(
        &state,
        &admin,
        "DELETE",
        &format!("/api/admin/users/{member_id}/projects/{p_hourly}/pay-rate"),
        None,
    );
    assert_eq!(st, 204);

    // Fetch confirmed settlement snapshot -> still 46000 / 4500 / 53000 / hasMissingRate=false
    let (st, detail) = req_json(
        &state,
        &admin,
        "GET",
        &format!("/api/admin/settlements/{sid}"),
        None,
    );
    assert_eq!(st, 200);
    let dt = detail
        .get("settlement")
        .and_then(|v| v.get("totals"))
        .unwrap();
    assert_eq!(
        dt.get("regularPayByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(46000)
    );
    assert_eq!(
        dt.get("overtimePayByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(4500)
    );
    assert_eq!(
        dt.get("totalPayableByCurrency")
            .and_then(|v| v.get("GBP"))
            .and_then(|v| v.as_i64()),
        Some(53000)
    );
    assert_eq!(
        dt.get("hasMissingRate").and_then(|v| v.as_bool()),
        Some(false)
    );

    // Verify all 4 audit actions were written
    let audits = state.lock_store().scan_rows("audit_log").unwrap();
    let actions: Vec<String> = audits
        .iter()
        .map(|r| row_str(r, "action").to_string())
        .collect();
    for expected in [
        "pay_rate.updated",
        "pay_rate.requested",
        "pay_rate.rejected",
        "pay_rate.approved",
    ] {
        assert!(
            actions.iter().any(|a| a == expected),
            "missing audit action {expected} in {actions:?}"
        );
    }

    let _ = fs::remove_dir_all(&dir);
}
