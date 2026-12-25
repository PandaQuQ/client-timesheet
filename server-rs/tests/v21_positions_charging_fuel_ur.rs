use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{hash_password, new_id};
use timesheet_server::http::Request;
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::time::now_iso;
use timesheet_server::trusted_proxies::TrustedProxies;

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let p = std::env::temp_dir().join(format!("ct-rs-v21-{tag}-{nanos}"));
    fs::create_dir_all(&p).unwrap();
    p
}

fn make_req(
    method: &str,
    path: &str,
    cookie: Option<&str>,
    csrf: Option<&str>,
    body: Vec<u8>,
) -> Request {
    let (clean_path, query_str) = match path.split_once('?') {
        Some((p, q)) => (p.to_string(), Some(q)),
        None => (path.to_string(), None),
    };
    let mut query = BTreeMap::new();
    if let Some(q) = query_str {
        for pair in q.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                query.insert(k.to_string(), v.to_string());
            }
        }
    }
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
        path: clean_path,
        query,
        headers,
        cookies,
        body,
        peer_ip: "127.0.0.1".into(),
    }
}

fn seed_user_and_session(state: &AppState, email: &str, role: &str) -> (String, String, String) {
    let uid = new_id();
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(uid.clone()));
    u.insert("email".into(), Value::Text(email.into()));
    u.insert("display_name".into(), Value::Text(email.into()));
    u.insert("role".into(), Value::Text(role.into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert(
        "password_hash".into(),
        Value::Text(hash_password("StrongPass!2026")),
    );
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("session_timeout_hours".into(), Value::Null);
    u.insert("position_id".into(), Value::Null);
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

fn seed_file(state: &AppState, owner_id: &str, mime: &str) -> String {
    let fid = new_id();
    let mut f = Row::new();
    f.insert("id".into(), Value::Text(fid.clone()));
    f.insert("owner_user_id".into(), Value::Text(owner_id.into()));
    f.insert("mime_type".into(), Value::Text(mime.into()));
    f.insert("size_bytes".into(), Value::Int(64));
    f.insert("created_at".into(), Value::Text(now_iso()));
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("files", f).unwrap();
    tx.commit().unwrap();
    state.sync_wal_len();
    fid
}

fn json_body(resp: &timesheet_server::http::Response) -> JsonValue {
    parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap()
}

#[test]
fn v21_positions_crud_preset_ur_and_charging_fuel_dual_validation() {
    let dir = temp_dir("e2e");
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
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
        webauthn_rp_name: "工时账本".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
    };
    let state = Arc::new(AppState::open(cfg).unwrap());

    let (_admin_id, admin_cookie, admin_csrf) =
        seed_user_and_session(&state, "admin@example.test", "admin");
    let (drv_id, drv_cookie, drv_csrf) =
        seed_user_and_session(&state, "driver@example.test", "employee");
    let (eng_id, eng_cookie, eng_csrf) =
        seed_user_and_session(&state, "eng@example.test", "employee");

    // 1. 3 built-in positions seeded idempotently
    let r = dispatch(
        &state,
        &make_req(
            "GET",
            "/api/admin/positions",
            Some(&admin_cookie),
            None,
            vec![],
        ),
    );
    assert_eq!(r.status, 200);
    let body = json_body(&r);
    let JsonValue::Array(positions) = body.get("positions").unwrap() else {
        panic!("expected array");
    };
    assert_eq!(positions.len(), 3);
    let driver_pos = positions
        .iter()
        .find(|p| p.get("code").and_then(JsonValue::as_str) == Some("driver_safety"))
        .unwrap();
    assert_eq!(
        driver_pos.get("allowChargingFuel"),
        Some(&JsonValue::Bool(true))
    );
    assert_eq!(
        driver_pos
            .get("nameI18n")
            .and_then(|m| m.get("ur"))
            .and_then(JsonValue::as_str),
        Some("ڈرائیور / سیفٹی آپریٹر")
    );
    let driver_pos_id = driver_pos
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let test_eng_id = positions
        .iter()
        .find(|p| p.get("code").and_then(JsonValue::as_str) == Some("test_engineer"))
        .unwrap()
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // Employee blocked on admin positions
    let emp_r = dispatch(
        &state,
        &make_req(
            "GET",
            "/api/admin/positions",
            Some(&eng_cookie),
            None,
            vec![],
        ),
    );
    assert_eq!(emp_r.status, 404);

    // Create custom position & reject duplicate name_norm
    let create_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/admin/positions",
            Some(&admin_cookie),
            Some(&admin_csrf),
            r#"{"name":"Fleet Ops","nameI18n":{"ur":"فلیٹ آپس"},"allowChargingFuel":true}"#
                .as_bytes()
                .to_vec(),
        ),
    );
    assert_eq!(create_r.status, 201);
    let created_id = json_body(&create_r)
        .get("position")
        .and_then(|p| p.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    let dup_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/admin/positions",
            Some(&admin_cookie),
            Some(&admin_csrf),
            br#"{"name":"  fleet   ops "}"#.to_vec(),
        ),
    );
    assert_eq!(dup_r.status, 409);
    assert_eq!(
        json_body(&dup_r)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("position_name_taken")
    );

    // Archive custom position -> includeArchived=0 hides it -> cannot assign archived -> restore works
    let arch_r = dispatch(
        &state,
        &make_req(
            "PATCH",
            &format!("/api/admin/positions/{created_id}"),
            Some(&admin_cookie),
            Some(&admin_csrf),
            br#"{"archived":true}"#.to_vec(),
        ),
    );
    assert_eq!(arch_r.status, 200);
    let active_only = dispatch(
        &state,
        &make_req(
            "GET",
            "/api/admin/positions?includeArchived=0",
            Some(&admin_cookie),
            None,
            vec![],
        ),
    );
    let ao = json_body(&active_only);
    let JsonValue::Array(ao_arr) = ao.get("positions").unwrap() else {
        panic!("expected array");
    };
    assert_eq!(ao_arr.len(), 3);

    let bad_assign = dispatch(
        &state,
        &make_req(
            "PATCH",
            &format!("/api/users/{eng_id}"),
            Some(&admin_cookie),
            Some(&admin_csrf),
            format!(r#"{{"positionId":"{created_id}"}}"#).into_bytes(),
        ),
    );
    assert_eq!(bad_assign.status, 409);
    assert_eq!(
        json_body(&bad_assign)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("position_archived")
    );

    // 2. Registration code preset inheritance + ur locale
    let code_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/registration-codes",
            Some(&admin_cookie),
            Some(&admin_csrf),
            format!(r#"{{"presetPositionId":"{driver_pos_id}"}}"#).into_bytes(),
        ),
    );
    assert_eq!(code_r.status, 201);
    let raw_code = json_body(&code_r)
        .get("code")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    let reg_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/auth/register",
            None,
            None,
            format!(
                r#"{{"code":"{raw_code}","email":"newdrv@example.test","displayName":"New Driver","password":"StrongPassword!2026"}}"#
            )
            .into_bytes(),
        ),
    );
    assert_eq!(reg_r.status, 201);
    assert_eq!(
        json_body(&reg_r)
            .get("user")
            .and_then(|u| u.get("positionId"))
            .and_then(JsonValue::as_str),
        Some(driver_pos_id.as_str())
    );

    // Assign positions to drv & eng; set ur locale on eng
    assert_eq!(
        dispatch(
            &state,
            &make_req(
                "PATCH",
                &format!("/api/users/{drv_id}"),
                Some(&admin_cookie),
                Some(&admin_csrf),
                format!(r#"{{"positionId":"{driver_pos_id}"}}"#).into_bytes(),
            ),
        )
        .status,
        200
    );
    assert_eq!(
        dispatch(
            &state,
            &make_req(
                "PATCH",
                &format!("/api/users/{eng_id}"),
                Some(&admin_cookie),
                Some(&admin_csrf),
                format!(r#"{{"positionId":"{test_eng_id}"}}"#).into_bytes(),
            ),
        )
        .status,
        200
    );
    let ur_r = dispatch(
        &state,
        &make_req(
            "PATCH",
            "/api/me/preferences",
            Some(&eng_cookie),
            Some(&eng_csrf),
            br#"{"locale":"ur"}"#.to_vec(),
        ),
    );
    assert_eq!(ur_r.status, 200);
    let me_r = dispatch(
        &state,
        &make_req("GET", "/api/me", Some(&eng_cookie), None, vec![]),
    );
    let me_b = json_body(&me_r);
    assert_eq!(
        me_b.get("preferences")
            .and_then(|p| p.get("locale"))
            .and_then(JsonValue::as_str),
        Some("ur")
    );
    assert_eq!(
        me_b.get("user")
            .and_then(|u| u.get("positionId"))
            .and_then(JsonValue::as_str),
        Some(test_eng_id.as_str())
    );

    // 3. Dual validation for charging / fuel reimbursements
    let drv_png = seed_file(&state, &drv_id, "image/png");
    let drv_pdf = seed_file(&state, &drv_id, "application/pdf");
    let eng_png = seed_file(&state, &eng_id, "image/png");

    // Non-driver -> 403 position_reimbursement_not_allowed
    let denied = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&eng_cookie),
            Some(&eng_csrf),
            format!(r#"{{"amountMinor":1200,"currency":"GBP","category":"charging","description":"ev charging","receiptFileId":"{eng_png}"}}"#).into_bytes(),
        ),
    );
    assert_eq!(denied.status, 403);
    assert_eq!(
        json_body(&denied)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("position_reimbursement_not_allowed")
    );

    // Driver missing image -> 422 receiptFileId
    let no_img = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            br#"{"amountMinor":3500,"currency":"GBP","category":"fuel","description":"petrol"}"#
                .to_vec(),
        ),
    );
    assert_eq!(no_img.status, 422);
    assert_eq!(
        json_body(&no_img)
            .get("error")
            .and_then(|e| e.get("details"))
            .and_then(|d| d.get("field"))
            .and_then(JsonValue::as_str),
        Some("receiptFileId")
    );

    // v2.5: Driver PDF receipt -> 201 (charging/fuel allow PDF alongside images)
    let pdf_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(r#"{{"amountMinor":3500,"currency":"GBP","category":"charging","description":"ev charging","receiptFileId":"{drv_pdf}"}}"#).into_bytes(),
        ),
    );
    assert_eq!(pdf_r.status, 201);

    // Driver PNG receipt -> 201
    let ok_r = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/reimbursements",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(r#"{{"amountMinor":3500,"currency":"GBP","category":"charging","description":"ev charging","receiptFileId":"{drv_png}"}}"#).into_bytes(),
        ),
    );
    assert_eq!(ok_r.status, 201);
    let reimb_id = json_body(&ok_r)
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // Admin cannot clear receipt on charging reimbursement -> 422
    let bad_patch = dispatch(
        &state,
        &make_req(
            "PATCH",
            &format!("/api/admin/reimbursements/{reimb_id}"),
            Some(&admin_cookie),
            Some(&admin_csrf),
            br#"{"receiptFileId":null}"#.to_vec(),
        ),
    );
    assert_eq!(bad_patch.status, 422);

    // Change request clearing receipt on charging reimbursement -> 422
    let bad_cr = dispatch(
        &state,
        &make_req(
            "POST",
            "/api/change-requests",
            Some(&drv_cookie),
            Some(&drv_csrf),
            format!(
                r#"{{"targetKind":"reimbursement","targetId":"{reimb_id}","reason":"drop receipt","proposedDiff":{{"receiptFileId":null}}}}"#
            )
            .into_bytes(),
        ),
    );
    assert_eq!(bad_cr.status, 422);

    let _ = fs::remove_dir_all(&dir);
}
