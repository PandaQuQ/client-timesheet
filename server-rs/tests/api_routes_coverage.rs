//! P0 regression: verify every contract API endpoint is registered in `server-rs`
//! (no missing-route 404s) and matches v1.15 Node semantics for read/write/permission behavior.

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
use timesheet_server::time::{format_iso, now_iso, now_unix_secs};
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
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("session_timeout_hours".into(), Value::Null);
    u.insert(
        "mfa_required".into(),
        Value::Int(if role == "admin" { 1 } else { 0 }),
    );
    u.insert("created_at".into(), Value::Text(now.clone()));
    u.insert("updated_at".into(), Value::Text(now));

    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("users", u.clone()).unwrap();
    tx.commit().unwrap();
    u
}

struct SessionCreds {
    cookie_token: String,
    csrf: String,
}

fn create_user_session(state: &AppState, user: &Row, sess_state: &str) -> SessionCreds {
    let mut store = state.lock_store();
    let (raw, hash, _cookie) = state.create_session(&mut store, user, sess_state).unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    SessionCreds {
        cookie_token: raw,
        csrf,
    }
}

fn build_req(
    method: &str,
    path_and_query: &str,
    sess: Option<&SessionCreds>,
    body: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Request {
    let (path, query_str) = match path_and_query.split_once('?') {
        Some((p, q)) => (p.to_string(), Some(q)),
        None => (path_and_query.to_string(), None),
    };
    let mut query = BTreeMap::new();
    if let Some(qs) = query_str {
        for pair in qs.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                query.insert(k.to_string(), v.to_string());
            }
        }
    }
    let mut headers = BTreeMap::new();
    let mut cookies = BTreeMap::new();
    headers.insert("origin".into(), ORIGIN.into());
    headers.insert("content-type".into(), "application/json".into());
    if let Some(s) = sess {
        cookies.insert("sid".into(), s.cookie_token.clone());
        headers.insert("x-csrf-token".into(), s.csrf.clone());
    }
    for (k, v) in extra_headers {
        headers.insert(k.to_ascii_lowercase(), (*v).to_string());
    }
    Request {
        method: method.to_string(),
        path,
        query,
        headers,
        cookies,
        body: body.unwrap_or("").as_bytes().to_vec(),
        peer_ip: "127.0.0.1".into(),
    }
}

fn resp_json(resp: &Response) -> JsonValue {
    let s = std::str::from_utf8(&resp.body).unwrap_or("");
    parse_json(s).unwrap_or_else(|e| panic!("invalid json ({e}): status={} body={s}", resp.status))
}

#[test]
fn unauthenticated_reads_return_401_not_404() {
    let (state, _dir) = open_test_state("unauth-401");
    let endpoints = [
        ("GET", "/api/clock/status"),
        ("GET", "/api/time-entries"),
        ("GET", "/api/time-entries/some-id"),
        ("GET", "/api/reimbursements"),
        ("GET", "/api/reimbursements/some-id"),
        ("GET", "/api/change-requests"),
        ("GET", "/api/change-requests/some-id"),
        ("GET", "/api/share-pages"),
        ("GET", "/api/me/totals?from=2026-12-01&to=2026-12-19"),
        ("GET", "/api/me"),
        ("GET", "/api/auth/me"),
        ("GET", "/api/projects"),
        ("GET", "/api/admin/projects"),
        ("GET", "/api/admin/totals?from=2026-12-01&to=2026-12-19"),
        ("GET", "/api/admin/settings"),
        ("GET", "/api/admin/settings/timezones"),
        ("GET", "/api/admin/positions"),
        ("GET", "/api/admin/audit-log"),
        ("GET", "/api/users"),
        ("GET", "/api/registration-codes"),
    ];
    for (method, path) in endpoints {
        let resp = dispatch(&state, &build_req(method, path, None, None, &[]));
        assert_eq!(
            resp.status,
            401,
            "{method} {path} unauthenticated must return 401, got {} body={}",
            resp.status,
            String::from_utf8_lossy(&resp.body)
        );
    }
}

#[test]
fn every_contract_route_is_registered_and_works() {
    let (state, _dir) = open_test_state("all-routes");
    let admin = seed_user(
        &state,
        "admin@example.com",
        "Admin User",
        "admin",
        "AdminPass123456!",
    );
    let emp = seed_user(
        &state,
        "emp@example.com",
        "Emp User",
        "employee",
        "EmpPass123456!",
    );
    let emp2 = seed_user(
        &state,
        "emp2@example.com",
        "Emp Two",
        "employee",
        "Emp2Pass123456!",
    );

    let admin_id = row_str(&admin, "id").to_string();
    let emp_id = row_str(&emp, "id").to_string();
    let emp2_id = row_str(&emp2, "id").to_string();

    let admin_sess = create_user_session(&state, &admin, "active");
    let emp_sess = create_user_session(&state, &emp, "active");
    let emp2_sess = create_user_session(&state, &emp2, "active");

    // 1. Config & Me
    assert_eq!(
        dispatch(&state, &build_req("GET", "/api/config", None, None, &[])).status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/me", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/auth/me", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                "/api/me",
                Some(&emp_sess),
                Some(r#"{"displayName":"Emp Renamed","timezone":"Europe/London"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                "/api/me/preferences",
                Some(&emp_sess),
                Some(r#"{"locale":"en-GB"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // 2. Settings & Timezones
    let r_set = dispatch(
        &state,
        &build_req("GET", "/api/admin/settings", Some(&admin_sess), None, &[]),
    );
    assert_eq!(r_set.status, 200);
    assert_eq!(
        resp_json(&r_set)
            .get("ledgerTimezone")
            .and_then(JsonValue::as_str),
        Some("Europe/London")
    );

    let r_tz = dispatch(
        &state,
        &build_req(
            "GET",
            "/api/admin/settings/timezones",
            Some(&admin_sess),
            None,
            &[],
        ),
    );
    assert_eq!(r_tz.status, 200);
    assert!(
        matches!(resp_json(&r_tz).get("timezones"), Some(JsonValue::Array(a)) if !a.is_empty())
    );

    let r_patch_set = dispatch(
        &state,
        &build_req(
            "PATCH",
            "/api/admin/settings",
            Some(&admin_sess),
            Some(r#"{"ledgerTimezone":"Europe/London"}"#),
            &[],
        ),
    );
    assert_eq!(r_patch_set.status, 200);

    // 3. Positions
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/admin/positions", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );
    let r_pos = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/admin/positions",
            Some(&admin_sess),
            Some(r#"{"name":"Technician"}"#),
            &[],
        ),
    );
    assert_eq!(r_pos.status, 201);
    let pos_id = resp_json(&r_pos)
        .get("position")
        .and_then(|p| p.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/admin/positions/{pos_id}"),
                Some(&admin_sess),
                Some(r#"{"name":"Senior Tech"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // 4. Projects (GET /api/projects, GET /api/admin/projects?status=..., POST, PATCH, PUT members)
    let r_proj = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/admin/projects",
            Some(&admin_sess),
            Some(r#"{"name":"Alpha Site","description":"Main"}"#),
            &[],
        ),
    );
    assert_eq!(r_proj.status, 201);
    let proj_id = resp_json(&r_proj)
        .get("project")
        .and_then(|p| p.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PUT",
                &format!("/api/admin/projects/{proj_id}/members"),
                Some(&admin_sess),
                Some(&format!(r#"{{"userIds":["{emp_id}"]}}"#)),
                &[]
            )
        )
        .status,
        200
    );

    let r_emp_proj = dispatch(
        &state,
        &build_req("GET", "/api/projects", Some(&emp_sess), None, &[]),
    );
    assert_eq!(r_emp_proj.status, 200);
    assert_eq!(
        resp_json(&r_emp_proj)
            .get("defaultProjectId")
            .and_then(JsonValue::as_str),
        Some(proj_id.as_str())
    );

    for status_q in ["active", "archived", "all"] {
        let r = dispatch(
            &state,
            &build_req(
                "GET",
                &format!("/api/admin/projects?status={status_q}"),
                Some(&admin_sess),
                None,
                &[],
            ),
        );
        assert_eq!(r.status, 200, "GET /api/admin/projects?status={status_q}");
    }
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                "/api/admin/projects?status=bogus",
                Some(&admin_sess),
                None,
                &[]
            )
        )
        .status,
        422
    );

    // Archive and restore via PATCH /api/admin/projects/:id
    let r_arch = dispatch(
        &state,
        &build_req(
            "PATCH",
            &format!("/api/admin/projects/{proj_id}"),
            Some(&admin_sess),
            Some(r#"{"status":"archived"}"#),
            &[],
        ),
    );
    assert_eq!(r_arch.status, 200);
    assert_eq!(
        resp_json(&r_arch)
            .get("project")
            .and_then(|p| p.get("status"))
            .and_then(JsonValue::as_str),
        Some("archived")
    );

    let r_arch_list = dispatch(
        &state,
        &build_req(
            "GET",
            "/api/admin/projects?status=archived",
            Some(&admin_sess),
            None,
            &[],
        ),
    );
    assert_eq!(r_arch_list.status, 200);
    assert!(
        matches!(resp_json(&r_arch_list).get("projects"), Some(JsonValue::Array(a)) if a.len() == 1)
    );

    let r_restore = dispatch(
        &state,
        &build_req(
            "PATCH",
            &format!("/api/admin/projects/{proj_id}"),
            Some(&admin_sess),
            Some(r#"{"status":"active"}"#),
            &[],
        ),
    );
    assert_eq!(r_restore.status, 200);

    // 5. Clock (GET status, POST in, POST out)
    let r_cs = dispatch(
        &state,
        &build_req("GET", "/api/clock/status", Some(&emp_sess), None, &[]),
    );
    assert_eq!(r_cs.status, 200);
    assert!(resp_json(&r_cs).get("open").is_some_and(JsonValue::is_null));

    // Missing idempotency key -> 400
    assert_eq!(
        dispatch(
            &state,
            &build_req("POST", "/api/clock/in", Some(&emp_sess), Some("{}"), &[])
        )
        .status,
        400
    );

    let now_s = now_unix_secs();
    let ten_min_ago = format_iso(now_s - 600);
    let r_cin = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/clock/in",
            Some(&emp_sess),
            Some(&format!(
                r#"{{"projectId":"{proj_id}","at":"{ten_min_ago}","note":"morning"}}"#
            )),
            &[("Idempotency-Key", "cin-1")],
        ),
    );
    assert_eq!(
        r_cin.status,
        201,
        "clock/in body={}",
        String::from_utf8_lossy(&r_cin.body)
    );
    let clock_entry_id = resp_json(&r_cin)
        .get("entry")
        .and_then(|e| e.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // Idempotent replay
    let r_cin_replay = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/clock/in",
            Some(&emp_sess),
            Some(&format!(
                r#"{{"projectId":"{proj_id}","at":"{ten_min_ago}","note":"morning"}}"#
            )),
            &[("Idempotency-Key", "cin-1")],
        ),
    );
    assert_eq!(r_cin_replay.status, 201);

    // Clock out
    let r_cout = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/clock/out",
            Some(&emp_sess),
            Some("{}"),
            &[("Idempotency-Key", "cout-1")],
        ),
    );
    assert_eq!(
        r_cout.status,
        200,
        "clock/out body={}",
        String::from_utf8_lossy(&r_cout.body)
    );

    // 6. Time entries (GET list, GET :id, POST manual, POST self-void, POST/PATCH/void admin)
    let r_te_list = dispatch(
        &state,
        &build_req("GET", "/api/time-entries", Some(&emp_sess), None, &[]),
    );
    assert_eq!(r_te_list.status, 200);
    assert!(
        matches!(resp_json(&r_te_list).get("items"), Some(JsonValue::Array(a)) if a.len() == 1)
    );

    // Employee trying to read another user's entries -> 404
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                &format!("/api/time-entries?userId={admin_id}"),
                Some(&emp_sess),
                None,
                &[]
            )
        )
        .status,
        404
    );

    let r_te_get = dispatch(
        &state,
        &build_req(
            "GET",
            &format!("/api/time-entries/{clock_entry_id}"),
            Some(&emp_sess),
            None,
            &[],
        ),
    );
    assert_eq!(r_te_get.status, 200);

    // Manual entry
    let r_manual = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/time-entries/manual",
            Some(&emp_sess),
            Some(&format!(
                r#"{{"projectId":"{proj_id}","startedAt":"2026-12-10T09:00:00Z","endedAt":"2026-12-10T11:00:00Z","note":"past"}}"#
            )),
            &[("Idempotency-Key", "man-1")],
        ),
    );
    assert_eq!(
        r_manual.status,
        201,
        "manual body={}",
        String::from_utf8_lossy(&r_manual.body)
    );

    // Self-void clock entry (within 15 min window)
    let r_sv = dispatch(
        &state,
        &build_req(
            "POST",
            &format!("/api/time-entries/{clock_entry_id}/self-void"),
            Some(&emp_sess),
            Some(r#"{"expectedVersion":2}"#),
            &[],
        ),
    );
    assert_eq!(
        r_sv.status,
        200,
        "self-void body={}",
        String::from_utf8_lossy(&r_sv.body)
    );

    // Admin time entry create, patch, void
    let r_ate = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/admin/time-entries",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"userId":"{emp_id}","projectId":"{proj_id}","startedAt":"2026-12-11T08:00:00Z","endedAt":"2026-12-11T10:00:00Z","reason":"admin add"}}"#
            )),
            &[],
        ),
    );
    assert_eq!(
        r_ate.status,
        201,
        "admin te create body={}",
        String::from_utf8_lossy(&r_ate.body)
    );
    let ate_id = resp_json(&r_ate)
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/admin/time-entries/{ate_id}"),
                Some(&admin_sess),
                Some(r#"{"note":"edited","reason":"fix note"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/time-entries/{ate_id}"),
                Some(&admin_sess),
                Some(r#"{"startedAt":"2026-12-11T08:00:00Z","endedAt":"2026-12-11T10:30:00Z"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/admin/time-entries/{ate_id}/void"),
                Some(&admin_sess),
                Some(r#"{"reason":"duplicate"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // 7. Totals (GET /api/me/totals and GET /api/admin/totals)
    let r_me_tot = dispatch(
        &state,
        &build_req(
            "GET",
            "/api/me/totals?from=2026-12-10&to=2026-12-10",
            Some(&emp_sess),
            None,
            &[],
        ),
    );
    assert_eq!(r_me_tot.status, 200);
    assert_eq!(
        resp_json(&r_me_tot)
            .get("grandTotalMinutes")
            .and_then(JsonValue::as_i64),
        Some(120)
    );

    let r_adm_tot = dispatch(
        &state,
        &build_req(
            "GET",
            &format!("/api/admin/totals?from=2026-12-10&to=2026-12-10&userIds={emp_id}"),
            Some(&admin_sess),
            None,
            &[],
        ),
    );
    assert_eq!(r_adm_tot.status, 200);
    assert_eq!(
        resp_json(&r_adm_tot)
            .get("grandTotalMinutes")
            .and_then(JsonValue::as_i64),
        Some(120)
    );

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                "/api/me/totals?from=2026-12-12&to=2026-12-10",
                Some(&emp_sess),
                None,
                &[]
            )
        )
        .status,
        422
    );

    // 8. Reimbursements (POST, GET list, GET :id, PATCH, POST decision, POST :id/change-request)
    let r_reimb = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/reimbursements",
            Some(&emp_sess),
            Some(
                r#"{"amountMinor":1500,"currency":"GBP","category":"meals","description":"train meal","expenseDate":"2026-12-10"}"#,
            ),
            &[],
        ),
    );
    assert_eq!(
        r_reimb.status,
        201,
        "post reimb body={}",
        String::from_utf8_lossy(&r_reimb.body)
    );
    let reimb_id = resp_json(&r_reimb)
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/reimbursements", Some(&emp_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                &format!("/api/reimbursements/{reimb_id}"),
                Some(&emp_sess),
                None,
                &[]
            )
        )
        .status,
        200
    );
    // Other employee cannot read it -> 404
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                &format!("/api/reimbursements/{reimb_id}"),
                Some(&emp2_sess),
                None,
                &[]
            )
        )
        .status,
        404
    );

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/reimbursements/{reimb_id}"),
                Some(&admin_sess),
                Some(r#"{"description":"train ticket"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/admin/reimbursements/{reimb_id}"),
                Some(&admin_sess),
                Some(r#"{"description":"train return"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/admin/reimbursements/{reimb_id}/decision"),
                Some(&admin_sess),
                Some(r#"{"decision":"approved","note":"ok"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // 9. Change requests (POST, GET list, GET :id, POST withdraw, POST reject, POST approve, POST /api/reimbursements/:id/change-request)
    let r_cr1 = dispatch(
        &state,
        &build_req(
            "POST",
            &format!("/api/reimbursements/{reimb_id}/change-request"),
            Some(&emp_sess),
            Some(r#"{"proposedDiff":{"description":"updated train"},"reason":"typo"}"#),
            &[],
        ),
    );
    assert_eq!(
        r_cr1.status,
        201,
        "reimb cr body={}",
        String::from_utf8_lossy(&r_cr1.body)
    );
    let cr1_id = resp_json(&r_cr1)
        .get("changeRequest")
        .and_then(|c| c.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/change-requests", Some(&emp_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                &format!("/api/change-requests/{cr1_id}"),
                Some(&emp_sess),
                None,
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/change-requests/{cr1_id}/withdraw"),
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        200
    );

    // Second CR to test reject
    let r_cr2 = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/change-requests",
            Some(&emp_sess),
            Some(&format!(
                r#"{{"targetKind":"reimbursement","targetId":"{reimb_id}","op":"update","proposedDiff":{{"description":"again"}},"reason":"fix"}}"#
            )),
            &[],
        ),
    );
    assert_eq!(r_cr2.status, 201);
    let cr2_id = resp_json(&r_cr2)
        .get("changeRequest")
        .and_then(|c| c.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/change-requests/{cr2_id}/reject"),
                Some(&admin_sess),
                Some(r#"{"note":"no need"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // Third CR to test approve
    let r_cr3 = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/change-requests",
            Some(&emp_sess),
            Some(&format!(
                r#"{{"targetKind":"reimbursement","targetId":"{reimb_id}","op":"update","proposedDiff":{{"description":"final"}},"reason":"fix"}}"#
            )),
            &[],
        ),
    );
    assert_eq!(r_cr3.status, 201);
    let cr3_id = resp_json(&r_cr3)
        .get("changeRequest")
        .and_then(|c| c.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/change-requests/{cr3_id}/approve"),
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        200
    );

    // 10. Share pages (POST, GET list, PATCH :id, POST :id/revoke, GET /api/share/:token, GET /api/share/:token/photos/:photoId)
    let r_sp = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/share-pages",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"title":"Client Q4","from":"2026-12-01","to":"2026-12-31","userIds":["{emp_id}"],"projectIds":["{proj_id}"],"showPhotos":false}}"#
            )),
            &[],
        ),
    );
    assert_eq!(r_sp.status, 201);
    let sp_id = resp_json(&r_sp)
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let sp_tok = resp_json(&r_sp)
        .get("token")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/share-pages", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", &format!("/api/share/{sp_tok}"), None, None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/share-pages/{sp_id}"),
                Some(&admin_sess),
                Some(r#"{"title":"Client Q4 Updated"}"#),
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/share-pages/{sp_id}/revoke"),
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        204
    );

    // 11. Registration codes, Users, Password reset, MFA reset, Sessions revoke, Audit log
    let r_rc = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/registration-codes",
            Some(&admin_sess),
            Some(r#"{"role":"employee"}"#),
            &[],
        ),
    );
    assert_eq!(r_rc.status, 201);
    let rc_id = resp_json(&r_rc)
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let rc_code = resp_json(&r_rc)
        .get("code")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                "/api/registration-codes",
                Some(&admin_sess),
                None,
                &[]
            )
        )
        .status,
        200
    );
    let r_check = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/auth/register/check",
            None,
            Some(&format!(r#"{{"code":"{rc_code}","turnstileToken":"ok"}}"#)),
            &[],
        ),
    );
    assert_eq!(r_check.status, 200);
    assert_eq!(
        resp_json(&r_check).get("kind").and_then(JsonValue::as_str),
        Some("signup")
    );

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/registration-codes/{rc_id}/revoke"),
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        204
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "DELETE",
                &format!("/api/registration-codes/{rc_id}"),
                Some(&admin_sess),
                None,
                &[]
            )
        )
        .status,
        204
    );

    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/users", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "PATCH",
                &format!("/api/users/{emp2_id}"),
                Some(&admin_sess),
                Some(r#"{"displayName":"Emp Two B"}"#),
                &[]
            )
        )
        .status,
        200
    );

    // Password reset code + reset flow
    let r_prc = dispatch(
        &state,
        &build_req(
            "POST",
            &format!("/api/users/{emp2_id}/password-reset-code"),
            Some(&admin_sess),
            Some("{}"),
            &[],
        ),
    );
    assert_eq!(r_prc.status, 201);
    let prc_code = resp_json(&r_prc)
        .get("code")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        dispatch(
            &state,
            &build_req("POST", "/api/auth/password/reset", None, Some(&format!(r#"{{"code":"{prc_code}","newPassword":"BrandNewPass12345!","turnstileToken":"ok"}}"#)), &[])
        ).status,
        204
    );

    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/users/{emp2_id}/sessions/revoke"),
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        204
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                &format!("/api/users/{emp2_id}/mfa/reset"),
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        204
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "DELETE",
                &format!("/api/users/{emp2_id}"),
                Some(&admin_sess),
                None,
                &[]
            )
        )
        .status,
        204
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/admin/audit-log", Some(&admin_sess), None, &[])
        )
        .status,
        200
    );

    // 12. Auth & MFA endpoints (confirm none returns 404 due to missing route)
    assert_eq!(
        dispatch(
            &state,
            &build_req("GET", "/api/auth/session", Some(&emp_sess), None, &[])
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/password",
                Some(&emp_sess),
                Some(r#"{"currentPassword":"EmpPass123456!","newPassword":"EmpNewPass123456!"}"#),
                &[]
            )
        )
        .status,
        204
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "GET",
                "/api/auth/webauthn/credentials",
                Some(&emp_sess),
                None,
                &[]
            )
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/webauthn/register/options",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        200
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/webauthn/register/verify",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/webauthn/authenticate/options",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/webauthn/authenticate/verify",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/totp/enroll",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/totp/confirm",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/mfa/totp",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/mfa/recovery",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/recovery-codes/regenerate",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req("DELETE", "/api/auth/totp", Some(&emp_sess), None, &[])
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req("POST", "/api/files", Some(&emp_sess), Some(""), &[])
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req("POST", "/api/auth/login", None, Some("{}"), &[])
        )
        .status,
        404
    );
    assert_ne!(
        dispatch(
            &state,
            &build_req("POST", "/api/auth/register", None, Some("{}"), &[])
        )
        .status,
        404
    );
    assert_eq!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/logout-all",
                Some(&emp_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        204
    );
    assert!(matches!(
        dispatch(
            &state,
            &build_req(
                "POST",
                "/api/auth/logout",
                Some(&admin_sess),
                Some("{}"),
                &[]
            )
        )
        .status,
        200 | 204
    ));
}
