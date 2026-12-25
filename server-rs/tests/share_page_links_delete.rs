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
use timesheet_server::time::{now_iso, now_unix_secs};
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

fn call(state: &AppState, method: &str, path: &str, sess: Option<&SessionCreds>, body: Option<&str>) -> Response {
    dispatch(state, &build_req(method, path, sess, body, &[]))
}

fn list_item(state: &AppState, admin: &SessionCreds, id: &str) -> Option<JsonValue> {
    let resp = call(state, "GET", "/api/share-pages", Some(admin), None);
    assert_eq!(resp.status, 200);
    let body = resp_json(&resp);
    match body.get("items") {
        Some(JsonValue::Array(items)) => items
            .iter()
            .find(|i| i.get("id").and_then(JsonValue::as_str) == Some(id))
            .cloned(),
        _ => None,
    }
}

#[test]
fn created_share_link_is_visible_in_list_and_patch_and_expires_at_is_returned() {
    let (state, _dir) = open_test_state("share-link");
    let admin = seed_user(&state, "admin@example.com", "Admin", "admin", "AdminPass123456!");
    let admin_sess = create_user_session(&state, &admin, "active");

    let created = call(
        &state,
        "POST",
        "/api/share-pages",
        Some(&admin_sess),
        Some(r#"{"title":"Client","from":"2026-12-01","to":"2026-12-31","userIds":[]}"#),
    );
    assert_eq!(created.status, 201, "{}", String::from_utf8_lossy(&created.body));
    let c = resp_json(&created);
    let id = c.get("id").and_then(JsonValue::as_str).unwrap().to_string();
    let url = c.get("url").and_then(JsonValue::as_str).unwrap().to_string();
    let token = c.get("token").and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(token.len(), 43, "32 random bytes as base64url");
    let expires = c.get("expiresAt").and_then(JsonValue::as_str).expect("creation response has expiresAt");
    assert!(expires.ends_with(":00Z"), "default expiry is on a whole minute: {expires}");
    let exp_secs = timesheet_server::time::parse_iso_unix(expires).unwrap();
    let expected = now_unix_secs() + 30 * 24 * 3600;
    assert!((exp_secs - expected).abs() <= 120, "default expiry is about 30 days ahead");

    let item = list_item(&state, &admin_sess, &id).expect("listed");
    assert_eq!(item.get("shareUrl").and_then(JsonValue::as_str), Some(url.as_str()));
    assert_eq!(item.get("expiresAt").and_then(JsonValue::as_str), Some(expires));
    assert_eq!(item.get("createdBy").and_then(JsonValue::as_str), Some(row_str(&admin, "id")));

    let patched = call(&state, "PATCH", &format!("/api/share-pages/{id}"), Some(&admin_sess), Some(r#"{"title":"Renamed"}"#));
    assert_eq!(patched.status, 200);
    assert_eq!(resp_json(&patched).get("shareUrl").and_then(JsonValue::as_str), Some(url.as_str()));

    // Stored row keeps only the hash and the encrypted token.
    let store = state.lock_store();
    let row = store.get_row("share_pages", &[Value::Text(id.clone())]).unwrap().unwrap();
    assert!(row_str(&row, "token").is_empty());
    let enc = row_str(&row, "token_enc");
    assert!(!enc.is_empty());
    assert!(!enc.contains(&token));
    drop(store);

    assert_eq!(call(&state, "GET", &format!("/api/share/{token}"), None, None).status, 200);

    // Explicit expiry and never-expire.
    let never = call(&state, "POST", "/api/share-pages", Some(&admin_sess),
        Some(r#"{"title":"Never","from":"2026-12-01","to":"2026-12-31","userIds":[],"expiresAt":null}"#));
    assert_eq!(never.status, 201);
    assert!(matches!(resp_json(&never).get("expiresAt"), Some(JsonValue::Null)));

    let fixed = call(&state, "POST", "/api/share-pages", Some(&admin_sess),
        Some(r#"{"title":"Fixed","from":"2026-12-01","to":"2026-12-31","userIds":[],"expiresAt":"2099-01-02T03:04:00Z"}"#));
    assert_eq!(fixed.status, 201);
    assert_eq!(resp_json(&fixed).get("expiresAt").and_then(JsonValue::as_str), Some("2099-01-02T03:04:00Z"));

    for bad in [r#""2099-01-02T03:04:05Z""#, r#""2020-01-02T03:04:00Z""#, r#""tomorrow""#, "123"] {
        let body = format!(r#"{{"title":"Bad","from":"2026-12-01","to":"2026-12-31","userIds":[],"expiresAt":{bad}}}"#);
        let r = call(&state, "POST", "/api/share-pages", Some(&admin_sess), Some(&body));
        assert_eq!(r.status, 422, "expiresAt {bad}");
        assert!(String::from_utf8_lossy(&r.body).contains("expiresAt"), "{}", String::from_utf8_lossy(&r.body));
    }
}

#[test]
fn legacy_share_page_without_token_enc_returns_null_share_url() {
    let (state, _dir) = open_test_state("share-legacy");
    let admin = seed_user(&state, "admin@example.com", "Admin", "admin", "AdminPass123456!");
    let admin_sess = create_user_session(&state, &admin, "active");
    let mut row = Row::new();
    row.insert("id".into(), Value::Text("legacy-share".into()));
    row.insert("token_hash".into(), Value::Text(timesheet_server::crypto::sha256_hex(b"legacy-token")));
    row.insert("title".into(), Value::Text("Legacy".into()));
    row.insert("created_at".into(), Value::Text(now_iso()));
    {
        let mut store = state.lock_store();
        let mut tx = store.begin_write();
        tx.put_row("share_pages", row).unwrap();
        tx.commit().unwrap();
    }
    let item = list_item(&state, &admin_sess, "legacy-share").expect("listed");
    assert!(matches!(item.get("shareUrl"), Some(JsonValue::Null)));
}

#[test]
fn node_encrypted_share_token_is_readable() {
    // Produced by the Node reference implementation (server/shares/share-pages.ts encryptShareToken)
    // with TOTP_ENC_KEY = 32 bytes of 0x22, page id "node-share", and token "NodeToken_abc-123".
    let (state, _dir) = open_test_state("share-node-enc");
    let admin = seed_user(&state, "admin@example.com", "Admin", "admin", "AdminPass123456!");
    let admin_sess = create_user_session(&state, &admin, "active");
    let mut row = Row::new();
    row.insert("id".into(), Value::Text("node-share".into()));
    row.insert("token_hash".into(), Value::Text(timesheet_server::crypto::sha256_hex(b"NodeToken_abc-123")));
    row.insert("token_enc".into(), Value::Text("BwcHBwcHBwcHBwcHxqHQSk/WUqDGfVsixb7niAj90Ss/Rc04PIC83klklm/W".into()));
    row.insert("title".into(), Value::Text("Node".into()));
    row.insert("created_at".into(), Value::Text(now_iso()));
    {
        let mut store = state.lock_store();
        let mut tx = store.begin_write();
        tx.put_row("share_pages", row).unwrap();
        tx.commit().unwrap();
    }
    let item = list_item(&state, &admin_sess, "node-share").expect("listed");
    assert_eq!(
        item.get("shareUrl").and_then(JsonValue::as_str),
        Some("http://127.0.0.1:8787/s/NodeToken_abc-123")
    );
}

#[test]
fn admin_can_delete_active_and_revoked_share_pages() {
    let (state, _dir) = open_test_state("share-delete");
    let admin = seed_user(&state, "admin@example.com", "Admin", "admin", "AdminPass123456!");
    let emp = seed_user(&state, "emp@example.com", "Emp", "employee", "EmpPass123456!");
    let admin_sess = create_user_session(&state, &admin, "active");
    let emp_sess = create_user_session(&state, &emp, "active");

    let make = |title: &str| {
        let body = format!(r#"{{"title":"{title}","from":"2026-12-01","to":"2026-12-31","userIds":[]}}"#);
        let r = call(&state, "POST", "/api/share-pages", Some(&admin_sess), Some(&body));
        assert_eq!(r.status, 201);
        let j = resp_json(&r);
        (
            j.get("id").and_then(JsonValue::as_str).unwrap().to_string(),
            j.get("token").and_then(JsonValue::as_str).unwrap().to_string(),
        )
    };
    let (active_id, active_tok) = make("Active");
    let (revoked_id, revoked_tok) = make("Revoked");
    assert_eq!(call(&state, "POST", &format!("/api/share-pages/{revoked_id}/revoke"), Some(&admin_sess), Some("{}")).status, 204);

    // Employee cannot delete.
    let denied = call(&state, "DELETE", &format!("/api/share-pages/{active_id}"), Some(&emp_sess), None);
    assert_eq!(denied.status, 404, "employee must get 404, got {}", denied.status);
    assert_eq!(
        resp_json(&denied).get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("not_found")
    );
    assert!(list_item(&state, &admin_sess, &active_id).is_some());
    let anon = call(&state, "DELETE", &format!("/api/share-pages/{active_id}"), None, None);
    assert_eq!(anon.status, 401);

    assert_eq!(call(&state, "GET", &format!("/api/share/{active_tok}"), None, None).status, 200);
    let del = call(&state, "DELETE", &format!("/api/share-pages/{active_id}"), Some(&admin_sess), None);
    assert_eq!(del.status, 204);
    assert!(list_item(&state, &admin_sess, &active_id).is_none());
    assert_eq!(call(&state, "GET", &format!("/api/share/{active_tok}"), None, None).status, 404);

    let del_revoked = call(&state, "DELETE", &format!("/api/share-pages/{revoked_id}"), Some(&admin_sess), None);
    assert_eq!(del_revoked.status, 204);
    assert!(list_item(&state, &admin_sess, &revoked_id).is_none());
    assert_eq!(call(&state, "GET", &format!("/api/share/{revoked_tok}"), None, None).status, 404);

    let audits_before_repeat = state.lock_store().scan_rows("audit_log").unwrap().len();
    let repeat = call(&state, "DELETE", &format!("/api/share-pages/{active_id}"), Some(&admin_sess), None);
    assert_eq!(repeat.status, 404);
    assert_eq!(
        resp_json(&repeat).get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("not_found")
    );
    assert_eq!(state.lock_store().scan_rows("audit_log").unwrap().len(), audits_before_repeat);

    let store = state.lock_store();
    let audits = store.scan_rows("audit_log").unwrap();
    let deleted: Vec<_> = audits.iter().filter(|a| row_str(a, "action") == "share.deleted").collect();
    assert_eq!(deleted.len(), 2);
    assert!(deleted.iter().all(|a| row_str(a, "target_kind") == "share_page"));
    for a in &deleted {
        let detail = parse_json(row_str(a, "detail_json")).unwrap();
        let before = detail.get("before").unwrap();
        assert!(before.get("title").and_then(JsonValue::as_str).is_some());
        let status = before.get("status").and_then(JsonValue::as_str).unwrap();
        assert!(matches!(status, "active" | "revoked"));
        assert!(matches!(detail.get("after"), Some(JsonValue::Null)));
        let raw = row_str(a, "detail_json");
        assert!(!raw.contains("token"));
        assert!(!raw.contains(&active_tok) && !raw.contains(&revoked_tok));
    }
}
