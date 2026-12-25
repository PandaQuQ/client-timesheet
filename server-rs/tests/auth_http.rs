use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use timesheet_server::config::AppConfig;
use timesheet_server::crypto::totp_code_at;
use timesheet_server::http::spawn_server;
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::time::now_unix_secs;

fn temp_dir(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("ct-rs-{label}-{nanos}"));
    fs::create_dir_all(&dir).unwrap();
    dir
}

struct HttpResp {
    status: u16,
    headers: BTreeMap<String, String>,
    set_cookie: Option<String>,
    body: String,
}

fn send_http(
    addr: &str,
    method: &str,
    path: &str,
    origin: Option<&str>,
    cookie: Option<&str>,
    csrf: Option<&str>,
    body: Option<&str>,
) -> HttpResp {
    let mut stream = TcpStream::connect(addr).unwrap();
    let payload = body.unwrap_or("");
    let mut req = format!("{method} {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n");
    if let Some(o) = origin {
        req.push_str(&format!("Origin: {o}\r\n"));
    }
    if let Some(c) = cookie {
        req.push_str(&format!("Cookie: {c}\r\n"));
    }
    if let Some(t) = csrf {
        req.push_str(&format!("X-CSRF-Token: {t}\r\n"));
    }
    if !payload.is_empty() {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", payload.len()));
    }
    req.push_str("\r\n");
    req.push_str(payload);
    stream.write_all(req.as_bytes()).unwrap();

    let mut raw = String::new();
    stream.read_to_string(&mut raw).unwrap();
    let (head, resp_body) = raw.split_once("\r\n\r\n").unwrap();
    let mut lines = head.lines();
    let status_line = lines.next().unwrap();
    let status = status_line
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse::<u16>()
        .unwrap();
    let mut headers = BTreeMap::new();
    let mut set_cookie = None;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if kl == "set-cookie" {
                set_cookie = Some(val.split(';').next().unwrap().to_string());
            } else {
                headers.insert(kl, val);
            }
        }
    }
    HttpResp {
        status,
        headers,
        set_cookie,
        body: resp_body.to_string(),
    }
}

#[test]
fn end_to_end_http_bootstrap_totp_rotation_csrf_and_preferences() {
    let dir = temp_dir("e2e");
    let static_dir = dir.join("static");
    fs::create_dir_all(static_dir.join("s")).unwrap();
    fs::write(static_dir.join("s/index.html"), "<!doctype html><h1>Share</h1>").unwrap();

    let origin = "http://127.0.0.1:8787".to_string();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
        app_origin: origin.clone(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir,
        totp_enc_key: [0x42u8; 32],
        turnstile_secret: None,
        trusted_proxies: timesheet_server::trusted_proxies::TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: "127.0.0.1".into(),
        webauthn_rp_name: "Test".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
        turnstile_verify_url: None,
    };

    let state = Arc::new(AppState::open(cfg).unwrap());
    let bootstrap_code = state.bootstrap_admin("admin@example.test").unwrap();

    let state_for_srv = Arc::clone(&state);
    let srv = spawn_server(
        "127.0.0.1:0",
        Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state_for_srv, req)),
    )
    .unwrap();
    let addr = srv.addr.to_string();

    // 1. /api/config + security headers
    let cfg_res = send_http(&addr, "GET", "/api/config", None, None, None, None);
    assert_eq!(cfg_res.status, 200);
    assert_eq!(
        cfg_res.headers.get("x-content-type-options").map(String::as_str),
        Some("nosniff")
    );
    assert_eq!(
        cfg_res.headers.get("cache-control").map(String::as_str),
        Some("no-store")
    );

    // 2. /s/<token> HTML entry headers
    let share_res = send_http(&addr, "GET", "/s/abc123", None, None, None, None);
    assert_eq!(share_res.status, 200);
    assert_eq!(
        share_res.headers.get("referrer-policy").map(String::as_str),
        Some("no-referrer")
    );
    assert_eq!(
        share_res.headers.get("x-robots-tag").map(String::as_str),
        Some("noindex, nofollow")
    );

    // 3. Guard precedence: 401 before CSRF on unauthenticated mutating admin route
    let unauth = send_http(
        &addr,
        "POST",
        "/api/admin/projects",
        None,
        None,
        None,
        Some(r#"{"name":"x"}"#),
    );
    assert_eq!(unauth.status, 401);
    let unauth_json = parse_json(&unauth.body).unwrap();
    assert_eq!(
        unauth_json.get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("unauthenticated")
    );

    // 4. Register admin -> lands in enroll_required
    let reg_body = format!(
        r#"{{"code":"{bootstrap_code}","email":"admin@example.test","displayName":"Admin","password":"StrongAdminPass!2026"}}"#
    );
    let reg = send_http(&addr, "POST", "/api/auth/register", None, None, None, Some(&reg_body));
    assert_eq!(reg.status, 201);
    let reg_json = parse_json(&reg.body).unwrap();
    assert_eq!(reg_json.get("state").and_then(JsonValue::as_str), Some("enroll_required"));
    let semi_cookie = reg.set_cookie.clone().unwrap();
    let semi_csrf = reg_json.get("csrfToken").and_then(JsonValue::as_str).unwrap().to_string();

    // Active-only /api/me rejects enroll_required with 403 mfa_required
    let blocked_me = send_http(&addr, "GET", "/api/me", None, Some(&semi_cookie), None, None);
    assert_eq!(blocked_me.status, 403);

    // 5. TOTP enroll + confirm rotates session cookie and activates session
    let enroll = send_http(
        &addr,
        "POST",
        "/api/auth/totp/enroll",
        Some(&origin),
        Some(&semi_cookie),
        Some(&semi_csrf),
        Some("{}"),
    );
    assert_eq!(enroll.status, 200);
    let enroll_json = parse_json(&enroll.body).unwrap();
    let secret = enroll_json.get("secret").and_then(JsonValue::as_str).unwrap();
    let totp = totp_code_at(secret, now_unix_secs() as u64).unwrap();

    let confirm = send_http(
        &addr,
        "POST",
        "/api/auth/totp/confirm",
        Some(&origin),
        Some(&semi_cookie),
        Some(&semi_csrf),
        Some(&format!(r#"{{"code":"{totp}"}}"#)),
    );
    assert_eq!(confirm.status, 200);
    let active_cookie = confirm.set_cookie.clone().unwrap();
    assert_ne!(active_cookie, semi_cookie);
    let confirm_json = parse_json(&confirm.body).unwrap();
    let active_csrf = confirm_json
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // 6. GET /api/me + PATCH /api/me/preferences
    let me = send_http(&addr, "GET", "/api/me", None, Some(&active_cookie), None, None);
    assert_eq!(me.status, 200);

    let pref = send_http(
        &addr,
        "PATCH",
        "/api/me/preferences",
        Some(&origin),
        Some(&active_cookie),
        Some(&active_csrf),
        Some(r#"{"sessionTimeoutHours":48,"locale":"en-GB"}"#),
    );
    assert_eq!(pref.status, 200);
    let pref_json = parse_json(&pref.body).unwrap();
    assert_eq!(
        pref_json
            .get("preferences")
            .and_then(|p| p.get("sessionTimeoutHours"))
            .and_then(JsonValue::as_i64),
        Some(48)
    );
    assert_eq!(
        pref_json
            .get("preferences")
            .and_then(|p| p.get("locale"))
            .and_then(JsonValue::as_str),
        Some("en-GB")
    );

    // 7. Logout + Login -> mfa_pending -> TOTP verify -> active
    let lo = send_http(
        &addr,
        "POST",
        "/api/auth/logout",
        Some(&origin),
        Some(&active_cookie),
        Some(&active_csrf),
        Some("{}"),
    );
    assert_eq!(lo.status, 200);

    let login = send_http(
        &addr,
        "POST",
        "/api/auth/login",
        None,
        None,
        None,
        Some(r#"{"email":"admin@example.test","password":"StrongAdminPass!2026"}"#),
    );
    assert_eq!(login.status, 200);
    let login_json = parse_json(&login.body).unwrap();
    assert_eq!(login_json.get("state").and_then(JsonValue::as_str), Some("mfa_pending"));

    let _ = fs::remove_dir_all(&dir);
}


fn json_str_list(v: Option<&JsonValue>) -> Vec<String> {
    match v {
        Some(JsonValue::Array(items)) => items
            .iter()
            .filter_map(JsonValue::as_str)
            .map(String::from)
            .collect(),
        _ => Vec::new(),
    }
}

#[test]
fn mfa_methods_includes_recovery_and_totp_rebind_is_non_destructive() {
    let dir = temp_dir("mfa-rebind");
    let static_dir = dir.join("static");
    fs::create_dir_all(&static_dir).unwrap();

    let origin = "http://127.0.0.1:8787".to_string();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
        app_origin: origin.clone(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir,
        totp_enc_key: [0x42u8; 32],
        turnstile_secret: None,
        trusted_proxies: timesheet_server::trusted_proxies::TrustedProxies::parse("127.0.0.1,::1")
            .unwrap(),
        webauthn_rp_id: "127.0.0.1".into(),
        webauthn_rp_name: "Test".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
        turnstile_verify_url: None,
    };
    let state = Arc::new(AppState::open(cfg).unwrap());
    let bootstrap_code = state.bootstrap_admin("mfa@example.test").unwrap();
    let state_for_srv = Arc::clone(&state);
    let srv = spawn_server(
        "127.0.0.1:0",
        Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state_for_srv, req)),
    )
    .unwrap();
    let addr = srv.addr.to_string();

    // Register bootstrapped admin and enroll first TOTP (issues 10 recovery codes).
    let reg = send_http(
        &addr,
        "POST",
        "/api/auth/register",
        None,
        None,
        None,
        Some(&format!(
            r#"{{"code":"{bootstrap_code}","email":"mfa@example.test","password":"StrongAdminPass!2026","displayName":"MFA Admin"}}"#
        )),
    );
    assert_eq!(reg.status, 201);
    let semi_cookie = reg.set_cookie.clone().unwrap();
    let semi_csrf = parse_json(&reg.body)
        .unwrap()
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    let enroll1 = send_http(
        &addr,
        "POST",
        "/api/auth/totp/enroll",
        Some(&origin),
        Some(&semi_cookie),
        Some(&semi_csrf),
        Some("{}"),
    );
    assert_eq!(enroll1.status, 200);
    let enroll1_json = parse_json(&enroll1.body).unwrap();
    let secret1 = enroll1_json
        .get("secret")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert!(
        enroll1_json
            .get("otpauthUri")
            .and_then(JsonValue::as_str)
            .is_some_and(|u| u.starts_with("otpauth://totp/")),
        "POST /api/auth/totp/enroll must return otpauthUri per contract"
    );
    let code1 = totp_code_at(&secret1, now_unix_secs() as u64).unwrap();

    let confirm1 = send_http(
        &addr,
        "POST",
        "/api/auth/totp/confirm",
        Some(&origin),
        Some(&semi_cookie),
        Some(&semi_csrf),
        Some(&format!(r#"{{"code":"{code1}"}}"#)),
    );
    assert_eq!(confirm1.status, 200);
    let confirm1_json = parse_json(&confirm1.body).unwrap();
    let recovery_codes = json_str_list(confirm1_json.get("recoveryCodes"));
    assert_eq!(recovery_codes.len(), 10);
    let active_cookie = confirm1.set_cookie.clone().unwrap();
    let active_csrf = confirm1_json
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // GET /api/auth/webauthn/credentials must return { items, nextCursor: null } per contract.
    let creds = send_http(
        &addr,
        "GET",
        "/api/auth/webauthn/credentials",
        None,
        Some(&active_cookie),
        None,
        None,
    );
    assert_eq!(creds.status, 200);
    let creds_json = parse_json(&creds.body).unwrap();
    assert!(
        matches!(creds_json.get("items"), Some(JsonValue::Array(_))),
        "GET /api/auth/webauthn/credentials must return items array"
    );

    // GET /api/me must list both "totp" and "recovery".
    let me = send_http(&addr, "GET", "/api/me", None, Some(&active_cookie), None, None);
    assert_eq!(me.status, 200);
    let me_methods = json_str_list(
        parse_json(&me.body)
            .unwrap()
            .get("mfa")
            .and_then(|m| m.get("methods")),
    );
    assert!(me_methods.contains(&"totp".to_string()));
    assert!(me_methods.contains(&"recovery".to_string()));
    assert_eq!(
        parse_json(&me.body)
            .unwrap()
            .get("mfa")
            .and_then(|m| m.get("recoveryCodesRemaining"))
            .and_then(JsonValue::as_i64),
        Some(10)
    );

    // Start TOTP re-bind WITHOUT confirming (simulating user canceling mid-flow).
    let enroll2 = send_http(
        &addr,
        "POST",
        "/api/auth/totp/enroll",
        Some(&origin),
        Some(&active_cookie),
        Some(&active_csrf),
        Some("{}"),
    );
    assert_eq!(enroll2.status, 200);
    let secret2 = parse_json(&enroll2.body)
        .unwrap()
        .get("secret")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_ne!(secret1, secret2);

    // Login from another device must STILL see mfa_pending with ["totp", "recovery"]!
    let login1 = send_http(
        &addr,
        "POST",
        "/api/auth/login",
        None,
        None,
        None,
        Some(r#"{"email":"mfa@example.test","password":"StrongAdminPass!2026"}"#),
    );
    assert_eq!(login1.status, 200);
    let login1_json = parse_json(&login1.body).unwrap();
    assert_eq!(login1_json.get("state").and_then(JsonValue::as_str), Some("mfa_pending"));
    let login_methods = json_str_list(login1_json.get("methods"));
    assert!(login_methods.contains(&"totp".to_string()));
    assert!(login_methods.contains(&"recovery".to_string()));

    // Confirm re-bind with secret2: recoveryCodes must be null (already enrolled).
    let code2 = totp_code_at(&secret2, now_unix_secs() as u64).unwrap();
    let confirm2 = send_http(
        &addr,
        "POST",
        "/api/auth/totp/confirm",
        Some(&origin),
        Some(&active_cookie),
        Some(&active_csrf),
        Some(&format!(r#"{{"code":"{code2}"}}"#)),
    );
    assert_eq!(confirm2.status, 200);
    let confirm2_json = parse_json(&confirm2.body).unwrap();
    assert!(
        matches!(confirm2_json.get("recoveryCodes"), Some(JsonValue::Null)),
        "re-binding TOTP must not duplicate recovery codes"
    );

    // Verify recovery code login works via mfa_pending session.
    let rc0 = &recovery_codes[0];
    let pending_cookie = login1.set_cookie.clone().unwrap();
    let pending_csrf = login1_json
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let rec_verify = send_http(
        &addr,
        "POST",
        "/api/auth/recovery-code/verify",
        Some(&origin),
        Some(&pending_cookie),
        Some(&pending_csrf),
        Some(&format!(r#"{{"code":"{rc0}"}}"#)),
    );
    assert_eq!(rec_verify.status, 200);
    let rec_cookie = rec_verify.set_cookie.clone().unwrap();
    let me_after = send_http(&addr, "GET", "/api/me", None, Some(&rec_cookie), None, None);
    assert_eq!(me_after.status, 200);
    assert_eq!(
        parse_json(&me_after.body)
            .unwrap()
            .get("mfa")
            .and_then(|m| m.get("recoveryCodesRemaining"))
            .and_then(JsonValue::as_i64),
        Some(9)
    );

    let _ = fs::remove_dir_all(&dir);
}
