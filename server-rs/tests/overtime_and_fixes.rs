//! Contract v2.3 overtime flag, GET /api/admin/audit-log contract fields, and GET /api/share/:token full ShareResponse.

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
    u.insert("mfa_required".into(), Value::Int(if role == "admin" { 1 } else { 0 }));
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
    headers.insert("idempotency-key".into(), new_id());
    if let Some(s) = sess {
        cookies.insert("sid".into(), s.cookie_token.clone());
        headers.insert("x-csrf-token".into(), s.csrf.clone());
    }
    Request {
        method: method.to_string(),
        path,
        query,
        headers,
        cookies,
        body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
        peer_ip: "127.0.0.1".into(),
    }
}

fn resp_json(r: &Response) -> JsonValue {
    parse_json(std::str::from_utf8(&r.body).unwrap()).unwrap()
}

fn as_arr(v: &JsonValue) -> &[JsonValue] {
    match v {
        JsonValue::Array(a) => a.as_slice(),
        other => panic!("expected array, got {other:?}"),
    }
}

#[test]
fn overtime_flag_all_routes_validation_audit_and_share_response() {
    let (state, dir) = open_test_state("overtime-e2e");
    let admin = seed_user(&state, "admin@example.com", "Admin", "admin", "AdminPass#2026!");
    let admin_id = row_str(&admin, "id").to_string();
    let admin_sess = create_user_session(&state, &admin, "active");

    // 1. Clock-in validation: non-boolean isOvertime -> 422 { field: "isOvertime" }
    for bad in [
        r#"{"isOvertime":"true"}"#,
        r#"{"isOvertime":1}"#,
        r#"{"isOvertime":null}"#,
    ] {
        let r = dispatch(&state, &build_req("POST", "/api/clock/in", Some(&admin_sess), Some(bad)));
        assert_eq!(r.status, 422, "bad={bad} body={}", String::from_utf8_lossy(&r.body));
        let j = resp_json(&r);
        assert_eq!(j.get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str), Some("validation_failed"));
        assert_eq!(j.get("error").and_then(|e| e.get("details")).and_then(|d| d.get("field")).and_then(JsonValue::as_str), Some("isOvertime"));
    }

    // Clock-in with isOvertime: true -> persists & returns isOvertime: true, then clock out
    let ci = dispatch(
        &state,
        &build_req("POST", "/api/clock/in", Some(&admin_sess), Some(r#"{"isOvertime":true,"note":"urgent"}"#)),
    );
    assert_eq!(ci.status, 201, "ci body={}", String::from_utf8_lossy(&ci.body));
    let ci_j = resp_json(&ci);
    let ci_entry = ci_j.get("entry").unwrap_or(&ci_j);
    assert_eq!(ci_entry.get("isOvertime").and_then(JsonValue::as_bool), Some(true));
    let ci_id = ci_entry.get("id").and_then(JsonValue::as_str).unwrap().to_string();
    // Shift started_at back 1h so clock-out is > started_at even within same test minute.
    {
        let mut store = state.lock_store();
        let mut r = store.get_row("time_entries", &[Value::Text(ci_id.clone())]).unwrap().unwrap();
        r.insert("started_at".into(), Value::Text("2026-12-10T08:00:00Z".into()));
        let mut tx = store.begin_write();
        tx.put_row("time_entries", r).unwrap();
        tx.commit().unwrap();
    }
    let co = dispatch(&state, &build_req("POST", "/api/clock/out", Some(&admin_sess), Some(r#"{}"#)));
    assert_eq!(co.status, 200);
    let co_j = resp_json(&co);
    let co_entry = co_j.get("entry").unwrap_or(&co_j);
    assert_eq!(co_entry.get("isOvertime").and_then(JsonValue::as_bool), Some(true));

    // 2. Manual time entry: default false & explicit true & non-bool 422
    let m_bad = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/time-entries/manual",
            Some(&admin_sess),
            Some(r#"{"startedAt":"2026-12-01T09:00:00Z","endedAt":"2026-12-01T11:00:00Z","isOvertime":"yes"}"#),
        ),
    );
    assert_eq!(m_bad.status, 422);
    assert_eq!(resp_json(&m_bad).get("error").and_then(|e| e.get("details")).and_then(|d| d.get("field")).and_then(JsonValue::as_str), Some("isOvertime"));

    let m_def = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/time-entries/manual",
            Some(&admin_sess),
            Some(r#"{"startedAt":"2026-12-01T09:00:00Z","endedAt":"2026-12-01T11:00:00Z","note":"normal shift"}"#),
        ),
    );
    assert_eq!(m_def.status, 201);
    let m_def_id = resp_json(&m_def).get("entry").and_then(|e| e.get("id")).and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(resp_json(&m_def).get("entry").and_then(|e| e.get("isOvertime")).and_then(JsonValue::as_bool), Some(false));

    let m_ot = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/time-entries/manual",
            Some(&admin_sess),
            Some(r#"{"startedAt":"2026-12-02T09:00:00Z","endedAt":"2026-12-02T11:00:00Z","isOvertime":true,"note":"secret ot note"}"#),
        ),
    );
    assert_eq!(m_ot.status, 201);
    assert_eq!(resp_json(&m_ot).get("entry").and_then(|e| e.get("isOvertime")).and_then(JsonValue::as_bool), Some(true));

    // 3. Admin create + Admin patch (toggle isOvertime, empty-diff 422, non-bool 422)
    let ac = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/admin/time-entries",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"userId":"{admin_id}","startedAt":"2026-12-03T09:00:00Z","endedAt":"2026-12-03T10:30:00Z","isOvertime":true,"reason":"admin backfill"}}"#
            )),
        ),
    );
    assert_eq!(ac.status, 201, "ac body={}", String::from_utf8_lossy(&ac.body));
    let ac_id = resp_json(&ac).get("id").and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(resp_json(&ac).get("isOvertime").and_then(JsonValue::as_bool), Some(true));

    // Patch with SAME isOvertime (true -> true) and no other change -> 422 { field: "body" }
    let ap_noop = dispatch(
        &state,
        &build_req(
            "PATCH",
            &format!("/api/admin/time-entries/{ac_id}"),
            Some(&admin_sess),
            Some(r#"{"isOvertime":true,"reason":"noop"}"#),
        ),
    );
    assert_eq!(ap_noop.status, 422);
    assert_eq!(resp_json(&ap_noop).get("error").and_then(|e| e.get("details")).and_then(|d| d.get("field")).and_then(JsonValue::as_str), Some("body"));

    // Patch with real toggle (true -> false) -> 200
    let ap_ok = dispatch(
        &state,
        &build_req(
            "PATCH",
            &format!("/api/admin/time-entries/{ac_id}"),
            Some(&admin_sess),
            Some(r#"{"isOvertime":false,"reason":"was regular"}"#),
        ),
    );
    assert_eq!(ap_ok.status, 200, "ap_ok body={}", String::from_utf8_lossy(&ap_ok.body));
    assert_eq!(resp_json(&ap_ok).get("isOvertime").and_then(JsonValue::as_bool), Some(false));

    // 4. Change request (time_entry update isOvertime)
    let cr_noop = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/change-requests",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"targetKind":"time_entry","targetId":"{m_def_id}","op":"update","proposedDiff":{{"isOvertime":false}},"reason":"same"}}"#
            )),
        ),
    );
    assert_eq!(cr_noop.status, 422);
    assert_eq!(resp_json(&cr_noop).get("error").and_then(|e| e.get("details")).and_then(|d| d.get("field")).and_then(JsonValue::as_str), Some("body"));

    let cr_bad = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/change-requests",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"targetKind":"time_entry","targetId":"{m_def_id}","op":"update","proposedDiff":{{"isOvertime":null}},"reason":"bad"}}"#
            )),
        ),
    );
    assert_eq!(cr_bad.status, 422);
    assert_eq!(resp_json(&cr_bad).get("error").and_then(|e| e.get("details")).and_then(|d| d.get("field")).and_then(JsonValue::as_str), Some("isOvertime"));

    let cr_ok = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/change-requests",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"targetKind":"time_entry","targetId":"{m_def_id}","op":"update","proposedDiff":{{"isOvertime":true}},"reason":"forgot ot"}}"#
            )),
        ),
    );
    assert_eq!(cr_ok.status, 201, "cr_ok body={}", String::from_utf8_lossy(&cr_ok.body));
    let cr_id = resp_json(&cr_ok).get("changeRequest").and_then(|c| c.get("id")).and_then(JsonValue::as_str).unwrap().to_string();

    let cr_app = dispatch(
        &state,
        &build_req(
            "POST",
            &format!("/api/change-requests/{cr_id}/approve"),
            Some(&admin_sess),
            Some(r#"{}"#),
        ),
    );
    assert_eq!(cr_app.status, 200, "cr_app body={}", String::from_utf8_lossy(&cr_app.body));
    let cr_app_j = resp_json(&cr_app);
    assert_eq!(cr_app_j.get("changeRequest").and_then(|c| c.get("appliedBefore")).and_then(|b| b.get("isOvertime")).and_then(JsonValue::as_bool), Some(false));
    assert_eq!(cr_app_j.get("changeRequest").and_then(|c| c.get("appliedAfter")).and_then(|a| a.get("isOvertime")).and_then(JsonValue::as_bool), Some(true));

    let got_m = dispatch(&state, &build_req("GET", &format!("/api/time-entries/{m_def_id}"), Some(&admin_sess), None));
    assert_eq!(got_m.status, 200);
    assert_eq!(resp_json(&got_m).get("isOvertime").and_then(JsonValue::as_bool), Some(true));

    // 5. Legacy row missing `is_overtime` reads as isOvertime: false
    {
        let mut store = state.lock_store();
        let mut legacy = Row::new();
        legacy.insert("id".into(), Value::Text("legacy-no-ot".into()));
        legacy.insert("user_id".into(), Value::Text(admin_id.clone()));
        legacy.insert("started_at".into(), Value::Text("2026-12-04T09:00:00Z".into()));
        legacy.insert("ended_at".into(), Value::Text("2026-12-04T10:00:00Z".into()));
        legacy.insert("status".into(), Value::Text("closed".into()));
        legacy.insert("source".into(), Value::Text("manual".into()));
        legacy.insert("version".into(), Value::Int(1));
        legacy.insert("created_at".into(), Value::Text("2026-12-04T10:00:00Z".into()));
        legacy.insert("updated_at".into(), Value::Text("2026-12-04T10:00:00Z".into()));
        let mut tx = store.begin_write();
        tx.put_row("time_entries", legacy).unwrap();
        tx.commit().unwrap();
    }
    let got_leg = dispatch(&state, &build_req("GET", "/api/time-entries/legacy-no-ot", Some(&admin_sess), None));
    assert_eq!(got_leg.status, 200);
    assert_eq!(resp_json(&got_leg).get("isOvertime").and_then(JsonValue::as_bool), Some(false));

    // 6. GET /api/admin/audit-log contract: filtering + `at` + `actorKind` + `before`/`after` with isOvertime
    let al = dispatch(
        &state,
        &build_req(
            "GET",
            &format!("/api/admin/audit-log?targetKind=time_entry&targetId={ac_id}&limit=50"),
            Some(&admin_sess),
            None,
        ),
    );
    assert_eq!(al.status, 200);
    let al_j = resp_json(&al);
    let items = as_arr(al_j.get("items").unwrap());
    assert_eq!(items.len(), 2, "must filter to exactly the 2 audit rows for ac_id: {al_j:?}");
    for item in items {
        assert!(item.get("at").and_then(JsonValue::as_str).is_some_and(|s| s.ends_with('Z')));
        assert_eq!(item.get("actorKind").and_then(JsonValue::as_str), Some("user"));
        assert_eq!(item.get("targetKind").and_then(JsonValue::as_str), Some("time_entry"));
        assert_eq!(item.get("targetId").and_then(JsonValue::as_str), Some(ac_id.as_str()));
    }
    let edit_row = items.iter().find(|r| r.get("action").and_then(JsonValue::as_str) == Some("time_entry.admin_edited")).unwrap();
    assert_eq!(edit_row.get("before").and_then(|b| b.get("isOvertime")).and_then(JsonValue::as_bool), Some(true));
    assert_eq!(edit_row.get("after").and_then(|a| a.get("isOvertime")).and_then(JsonValue::as_bool), Some(false));

    let al_ci = dispatch(
        &state,
        &build_req(
            "GET",
            &format!("/api/admin/audit-log?targetKind=time_entry&targetId={ci_id}&limit=50"),
            Some(&admin_sess),
            None,
        ),
    );
    let ci_j = resp_json(&al_ci);
    let ci_audit = as_arr(ci_j.get("items").unwrap())
        .iter()
        .find(|r| r.get("action").and_then(JsonValue::as_str) == Some("time_entry.clock_in"))
        .unwrap();
    assert_eq!(ci_audit.get("after").and_then(|a| a.get("isOvertime")).and_then(JsonValue::as_bool), Some(true));

    // 7. GET /api/share/:token returns FULL ShareResponse contract + bumps access_count + zero note leak
    let sp_create = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/share-pages",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"title":"Dec Overtime Check","from":"2026-12-01","to":"2026-12-04","userIds":["{admin_id}"],"projectIds":[],"showPhotos":false}}"#
            )),
        ),
    );
    assert_eq!(sp_create.status, 201);
    let sp_token = resp_json(&sp_create).get("token").and_then(JsonValue::as_str).unwrap().to_string();

    let sp_pub = dispatch(&state, &build_req("GET", &format!("/api/share/{sp_token}"), None, None));
    assert_eq!(sp_pub.status, 200);
    let sp_str = std::str::from_utf8(&sp_pub.body).unwrap();
    assert!(!sp_str.contains("secret ot note"), "must not leak note on share page");
    let sp_j = resp_json(&sp_pub);
    assert_eq!(sp_j.get("page").and_then(|p| p.get("timezone")).and_then(JsonValue::as_str), Some("Europe/London"));
    assert!(sp_j.get("page").and_then(|p| p.get("generatedAt")).and_then(JsonValue::as_str).is_some_and(|s| s.ends_with('Z')));
    assert_eq!(sp_j.get("totals").and_then(|t| t.get("grandTotalMinutes")).and_then(JsonValue::as_i64), Some(390));
    assert_eq!(as_arr(sp_j.get("totals").unwrap().get("days").unwrap()).len(), 4);
    let u0 = &as_arr(sp_j.get("users").unwrap())[0];
    assert_eq!(u0.get("key").and_then(JsonValue::as_str), Some("u1"));
    assert_eq!(u0.get("totalMinutes").and_then(JsonValue::as_i64), Some(390));
    let u0_days = as_arr(u0.get("days").unwrap());
    let d_ot = u0_days.iter().find(|d| d.get("date").and_then(JsonValue::as_str) == Some("2026-12-02")).unwrap();
    assert_eq!(as_arr(d_ot.get("slices").unwrap())[0].get("isOvertime").and_then(JsonValue::as_bool), Some(true));
    let d_leg = u0_days.iter().find(|d| d.get("date").and_then(JsonValue::as_str) == Some("2026-12-04")).unwrap();
    assert_eq!(as_arr(d_leg.get("slices").unwrap())[0].get("isOvertime").and_then(JsonValue::as_bool), Some(false));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn sqlite_export_import_roundtrip_preserves_all_v2_tables_and_is_overtime() {
    use timesheet_server::migrate::{export_v2_sqlite, import_v1_sqlite, verify_ledger_dir};

    let (state, dir) = open_test_state("roundtrip_all_tables");
    let ledger1 = dir.join("ledger");
    let export_db = dir.join("export.sqlite");
    let ledger2 = dir.join("ledger2");

    let admin_row = seed_user(&state, "rt-admin@example.com", "RT Admin", "admin", "Passw0rd1234!");
    let admin_id = row_str(&admin_row, "id").to_string();
    let admin_sess = create_user_session(&state, &admin_row, "active");

    // Create project with member (populates projects, project_members, audit_log)
    let pr = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/admin/projects",
            Some(&admin_sess),
            Some(&format!(r#"{{"name":"RT Project","memberIds":["{admin_id}"]}}"#)),
        ),
    );
    assert_eq!(pr.status, 201);
    let proj_id = resp_json(&pr).get("project").and_then(|p| p.get("id")).and_then(JsonValue::as_str).unwrap().to_string();

    // Create overtime time_entry
    let te = dispatch(
        &state,
        &build_req(
            "POST",
            "/api/time-entries/manual",
            Some(&admin_sess),
            Some(&format!(
                r#"{{"startedAt":"2026-12-10T09:00:00.000Z","endedAt":"2026-12-10T11:30:00.000Z","projectId":"{proj_id}","note":"rt ot","isOvertime":true}}"#
            )),
        ),
    );
    assert_eq!(te.status, 201);
    let te_id = resp_json(&te).get("entry").and_then(|e| e.get("id")).and_then(JsonValue::as_str).unwrap().to_string();

    // Seed rows in recovery_codes, reimbursements, idempotency_keys, settings, auth_challenges
    {
        let mut store = state.lock_store();
        let mut tx = store.begin_write();

        let mut rc = Row::new();
        rc.insert("id".into(), Value::Text("rc_1".into()));
        rc.insert("user_id".into(), Value::Text(admin_id.clone()));
        rc.insert("code_hash".into(), Value::Text("hash_1".into()));
        rc.insert("used_at".into(), Value::Null);
        rc.insert("created_at".into(), Value::Text("2026-12-10T00:00:00.000Z".into()));
        tx.put_row("recovery_codes", rc).unwrap();

        let mut rb = Row::new();
        rb.insert("id".into(), Value::Text("reimb_1".into()));
        rb.insert("user_id".into(), Value::Text(admin_id.clone()));
        rb.insert("amount_pence".into(), Value::Int(1250));
        rb.insert("status".into(), Value::Text("pending".into()));
        tx.put_row("reimbursements", rb).unwrap();

        let mut ik = Row::new();
        ik.insert("user_id".into(), Value::Text(admin_id.clone()));
        ik.insert("endpoint".into(), Value::Text("/api/test".into()));
        ik.insert("key".into(), Value::Text("ik_1".into()));
        ik.insert("response_json".into(), Value::Text("{}".into()));
        tx.put_row("idempotency_keys", ik).unwrap();

        let mut st = Row::new();
        st.insert("key".into(), Value::Text("site_name".into()));
        st.insert("value".into(), Value::Text("MKPM".into()));
        tx.put_row("settings", st).unwrap();

        let mut ac = Row::new();
        ac.insert("id".into(), Value::Text("ac_1".into()));
        ac.insert("user_id".into(), Value::Text(admin_id.clone()));
        ac.insert("challenge".into(), Value::Text("chal".into()));
        tx.put_row("auth_challenges", ac).unwrap();

        tx.commit().unwrap();
    }

    let audit_count_before = state.lock_store().scan("audit_log").unwrap().len();
    let ik_count_before = state.lock_store().scan("idempotency_keys").unwrap().len();
    assert!(audit_count_before > 0, "audit_log should be non-empty");
    drop(state);

    // Export -> Import -> Verify
    export_v2_sqlite(&ledger1, &export_db).expect("sqlite-export");
    import_v1_sqlite(&export_db, &ledger2).expect("sqlite-import");
    verify_ledger_dir(&ledger2).expect("verify");

    let cfg2 = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        data_dir: ledger2.clone(),
        files_dir: dir.join("files"),
        static_dir: dir.join("static"),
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
    let state2 = AppState::open(cfg2).expect("open ledger2");
    {
        let store2 = state2.lock_store();
        assert_eq!(store2.scan("project_members").unwrap().len(), 1, "project_members preserved");
        assert_eq!(store2.scan("recovery_codes").unwrap().len(), 1, "recovery_codes preserved");
        assert_eq!(store2.scan("reimbursements").unwrap().len(), 1, "reimbursements preserved");
        assert_eq!(store2.scan("audit_log").unwrap().len(), audit_count_before, "audit_log preserved");
        assert_eq!(store2.scan("idempotency_keys").unwrap().len(), ik_count_before, "idempotency_keys preserved");
        assert_eq!(store2.scan("settings").unwrap().len(), 1, "settings preserved");
        assert_eq!(store2.scan("auth_challenges").unwrap().len(), 1, "auth_challenges preserved");

        let te_row = store2.get_row("time_entries", &[Value::Text(te_id)]).unwrap().unwrap();
        assert_eq!(te_row.get("is_overtime"), Some(&Value::Int(1)), "is_overtime preserved");
    }

    let _ = fs::remove_dir_all(&dir);
}
