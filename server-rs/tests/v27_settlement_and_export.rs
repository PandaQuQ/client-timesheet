//! Black-box integration tests for v2.7 multi-user settlements, record lock enforcement,
//! undo recomputation, employee slicing, and streaming ZIP + 5-sheet `.xlsx` exports.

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
    u.insert("locale".into(), Value::Text("zh-CN".into()));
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
    cookie: String,
    csrf: String,
}

fn seed_session(state: &AppState, user: &Row) -> SessionCreds {
    let mut store = state.lock_store();
    let (raw, hash, _cookie) = state.create_session(&mut store, user, "active").unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    SessionCreds { cookie: raw, csrf }
}

fn seed_file(state: &AppState, owner_id: &str, mime: &str, bytes: &[u8]) -> String {
    let fid = new_id();
    fs::write(state.config.files_dir.join(&fid), bytes).unwrap();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(fid.clone()));
    row.insert("owner_user_id".into(), Value::Text(owner_id.into()));
    row.insert("filename".into(), Value::Text("upload.bin".into()));
    row.insert("mime_type".into(), Value::Text(mime.into()));
    row.insert("size_bytes".into(), Value::Int(bytes.len() as i64));
    row.insert("created_at".into(), Value::Text(now_iso()));
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("files", row).unwrap();
    tx.commit().unwrap();
    fid
}

fn req(
    state: &AppState,
    method: &str,
    path_and_query: &str,
    session: Option<&SessionCreds>,
    body: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Response {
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
    if let Some(s) = session {
        cookies.insert("sid".into(), s.cookie.clone());
        headers.insert("x-csrf-token".into(), s.csrf.clone());
    }
    for (k, v) in extra_headers {
        headers.insert(k.to_ascii_lowercase(), (*v).into());
    }
    let r = Request {
        method: method.into(),
        path,
        query,
        headers,
        cookies,
        body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
        peer_ip: "127.0.0.1".into(),
    };
    dispatch(state, &r)
}

fn json_of(resp: &Response) -> JsonValue {
    parse_json(std::str::from_utf8(&resp.body).unwrap()).expect("valid json")
}

fn bytes_of(resp: Response) -> Vec<u8> {
    if let Some(stream_fn) = resp.stream_body {
        let mut out = Vec::new();
        stream_fn(&mut out).expect("stream body");
        out
    } else {
        resp.body
    }
}

/// Minimal central-directory reader to list entry filenames & verify ZIP structure.
fn list_zip_entries(zip: &[u8]) -> Vec<String> {
    assert!(zip.len() >= 22, "zip too short");
    assert_eq!(&zip[0..4], b"PK\x03\x04");
    let eocd_pos = zip
        .windows(4)
        .rposition(|w| w == b"PK\x05\x06")
        .expect("EOCD signature");
    let cd_count = u16::from_le_bytes([zip[eocd_pos + 10], zip[eocd_pos + 11]]) as usize;
    let cd_off = u32::from_le_bytes([
        zip[eocd_pos + 16],
        zip[eocd_pos + 17],
        zip[eocd_pos + 18],
        zip[eocd_pos + 19],
    ]) as usize;
    let mut pos = cd_off;
    let mut names = Vec::with_capacity(cd_count);
    for _ in 0..cd_count {
        assert_eq!(&zip[pos..pos + 4], b"PK\x01\x02");
        let name_len = u16::from_le_bytes([zip[pos + 28], zip[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([zip[pos + 30], zip[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([zip[pos + 32], zip[pos + 33]]) as usize;
        let name = std::str::from_utf8(&zip[pos + 46..pos + 46 + name_len])
            .unwrap()
            .to_string();
        names.push(name);
        pos += 46 + name_len + extra_len + comment_len;
    }
    names
}

#[test]
fn v27_multi_user_settlement_locks_undo_and_streaming_zip_export() {
    let (state, dir) = open_test_state("ct-v27");
    let admin = seed_user(
        &state,
        "admin@test.local",
        "Admin",
        "admin",
        "AdminPass!12345",
    );
    let alice = seed_user(
        &state,
        "alice@test.local",
        "Alice",
        "employee",
        "AlicePass!12345",
    );
    let bob = seed_user(&state, "bob@test.local", "Bob", "employee", "BobPass!12345");
    let alice_id = row_str(&alice, "id").to_string();
    let bob_id = row_str(&bob, "id").to_string();
    let admin_sess = seed_session(&state, &admin);
    let alice_sess = seed_session(&state, &alice);
    let bob_sess = seed_session(&state, &bob);

    // Create project A and assign Alice & Bob
    let r_proj = req(
        &state,
        "POST",
        "/api/admin/projects",
        Some(&admin_sess),
        Some(r#"{"name":"Site Alpha"}"#),
        &[],
    );
    assert_eq!(r_proj.status, 201);
    let proj_a = json_of(&r_proj)
        .get("project")
        .and_then(|p| p.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let r_mem = req(
        &state,
        "PUT",
        &format!("/api/admin/projects/{proj_a}/members"),
        Some(&admin_sess),
        Some(&format!(r#"{{"userIds":["{alice_id}","{bob_id}"]}}"#)),
        &[],
    );
    assert_eq!(r_mem.status, 200);

    // Seed photo (JPEG magic) and receipt (PNG magic)
    let alice_photo = seed_file(
        &state,
        &alice_id,
        "image/jpeg",
        b"\xFF\xD8\xFF\xE0fakejpegdata",
    );
    let alice_receipt = seed_file(
        &state,
        &alice_id,
        "image/png",
        b"\x89PNG\r\n\x1a\nfakepngdata",
    );
    let bob_receipt = seed_file(&state, &bob_id, "application/pdf", b"%PDF-1.4\nfakepdf");

    // Seed Alice regular entry (120m) + overtime entry (60m) on 2026-12-10
    let r_a1 = req(
        &state,
        "POST",
        "/api/time-entries/manual",
        Some(&alice_sess),
        Some(&format!(
            r#"{{"startedAt":"2026-12-10T09:00:00Z","endedAt":"2026-12-10T11:00:00Z","projectId":"{proj_a}","note":"morning","photoFileIds":["{alice_photo}"]}}"#
        )),
        &[],
    );
    assert_eq!(r_a1.status, 201);
    let a1_id = json_of(&r_a1)
        .get("entry")
        .and_then(|e| e.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    // Attach clock-in photo via admin patch (also verifies photo export T-prefix)
    assert_eq!(
        req(
            &state,
            "PATCH",
            &format!("/api/admin/time-entries/{a1_id}"),
            Some(&admin_sess),
            Some(&format!(
                r#"{{"photoFileIds":["{alice_photo}"],"reason":"attach site photo"}}"#
            )),
            &[],
        )
        .status,
        200
    );

    let r_a2 = req(
        &state,
        "POST",
        "/api/time-entries/manual",
        Some(&alice_sess),
        Some(&format!(
            r#"{{"startedAt":"2026-12-10T18:00:00Z","endedAt":"2026-12-10T19:00:00Z","projectId":"{proj_a}","isOvertime":true,"note":"ot"}}"#
        )),
        &[],
    );
    assert_eq!(r_a2.status, 201);
    let a2_id = json_of(&r_a2)
        .get("entry")
        .and_then(|e| e.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // Seed Bob regular entry (90m) on 2026-12-11
    let r_b1 = req(
        &state,
        "POST",
        "/api/time-entries/manual",
        Some(&bob_sess),
        Some(&format!(
            r#"{{"startedAt":"2026-12-11T10:00:00Z","endedAt":"2026-12-11T11:30:00Z","projectId":"{proj_a}","note":"bob shift"}}"#
        )),
        &[],
    );
    assert_eq!(r_b1.status, 201);

    // Seed approved reimbursements in 2 currencies (Alice GBP 2500, Bob CNY 18000) + 1 submitted reimbursement
    let r_ra = req(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&alice_sess),
        Some(&format!(
            r#"{{"amountMinor":2500,"currency":"GBP","category":"meals","description":"client lunch","expenseDate":"2026-12-10","receiptFileIds":["{alice_receipt}"]}}"#
        )),
        &[],
    );
    assert_eq!(r_ra.status, 201);
    let ra_id = json_of(&r_ra)
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        req(
            &state,
            "POST",
            &format!("/api/admin/reimbursements/{ra_id}/decision"),
            Some(&admin_sess),
            Some(r#"{"decision":"approve"}"#),
            &[]
        )
        .status,
        200
    );

    let r_rb = req(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&bob_sess),
        Some(&format!(
            r#"{{"amountMinor":18000,"currency":"CNY","category":"meals","description":"dinner","expenseDate":"2026-12-11","receiptFileIds":["{bob_receipt}"]}}"#
        )),
        &[],
    );
    assert_eq!(r_rb.status, 201);
    let rb_id = json_of(&r_rb)
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        req(
            &state,
            "POST",
            &format!("/api/admin/reimbursements/{rb_id}/decision"),
            Some(&admin_sess),
            Some(r#"{"decision":"approve"}"#),
            &[]
        )
        .status,
        200
    );

    // Pending (submitted) reimbursement for Alice -> should show in pendingReimbursementCount
    assert_eq!(
        req(
            &state,
            "POST",
            "/api/reimbursements",
            Some(&alice_sess),
            Some(r#"{"amountMinor":500,"currency":"GBP","category":"other","description":"pending","expenseDate":"2026-12-10"}"#),
            &[],
        ).status,
        201
    );

    // 1. Employee cannot access /api/admin/settlements* or /api/admin/exports/* -> 404 not_found
    assert_eq!(
        req(
            &state,
            "POST",
            "/api/admin/settlements/preview",
            Some(&alice_sess),
            Some(r#"{"from":"2026-12-01","to":"2026-12-31"}"#),
            &[]
        )
        .status,
        404
    );
    assert_eq!(
        req(
            &state,
            "GET",
            "/api/admin/settlements",
            Some(&alice_sess),
            None,
            &[]
        )
        .status,
        404
    );
    assert_eq!(
        req(
            &state,
            "POST",
            "/api/admin/exports/settlement.zip",
            Some(&alice_sess),
            Some(r#"{"from":"2026-12-01","to":"2026-12-31"}"#),
            &[]
        )
        .status,
        404
    );

    // 2. Preview with selective choice (withhold Alice's overtime)
    let r_prev = req(
        &state,
        "POST",
        "/api/admin/settlements/preview",
        Some(&admin_sess),
        Some(&format!(
            r#"{{"from":"2026-12-01","to":"2026-12-31","choices":[{{"userId":"{alice_id}","projects":[{{"projectId":"{proj_a}","includeRegular":true,"includeOvertime":false}}],"includeReimbursements":true}}]}}"#
        )),
        &[],
    );
    assert_eq!(r_prev.status, 200);
    let prev = json_of(&r_prev);
    assert_eq!(
        prev.get("pendingReimbursementCount")
            .and_then(JsonValue::as_i64),
        Some(1)
    );
    let tot = prev.get("totals").unwrap();
    assert_eq!(
        tot.get("regularMinutes").and_then(JsonValue::as_i64),
        Some(210)
    ); // 120 + 90
    assert_eq!(
        tot.get("overtimeMinutes").and_then(JsonValue::as_i64),
        Some(0)
    );
    assert_eq!(
        tot.get("withheldOvertimeMinutes")
            .and_then(JsonValue::as_i64),
        Some(60)
    );
    let cur = tot.get("reimbursementByCurrency").unwrap();
    assert_eq!(cur.get("GBP").and_then(JsonValue::as_i64), Some(2500));
    assert_eq!(cur.get("CNY").and_then(JsonValue::as_i64), Some(18000));

    // 3. Confirm without Idempotency-Key -> 400 idempotency_key_required
    let r_noidem = req(
        &state,
        "POST",
        "/api/admin/settlements",
        Some(&admin_sess),
        Some(r#"{"from":"2026-12-01","to":"2026-12-31"}"#),
        &[],
    );
    assert_eq!(r_noidem.status, 400);
    assert_eq!(
        json_of(&r_noidem)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("idempotency_key_required")
    );

    // 4. Confirm with Idempotency-Key (withholding Alice overtime so a2 stays unsettled!)
    let confirm_body = format!(
        r#"{{"from":"2026-12-01","to":"2026-12-31","note":"Dec batch 1","choices":[{{"userId":"{alice_id}","projects":[{{"projectId":"{proj_a}","includeRegular":true,"includeOvertime":false}}],"includeReimbursements":true}}]}}"#
    );
    let r_conf = req(
        &state,
        "POST",
        "/api/admin/settlements",
        Some(&admin_sess),
        Some(&confirm_body),
        &[("Idempotency-Key", "settle-dec-1")],
    );
    assert_eq!(r_conf.status, 201);
    let sid1 = json_of(&r_conf)
        .get("settlement")
        .and_then(|s| s.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    // Idempotent replay returns same settlement id
    let r_replay = req(
        &state,
        "POST",
        "/api/admin/settlements",
        Some(&admin_sess),
        Some(&confirm_body),
        &[("Idempotency-Key", "settle-dec-1")],
    );
    assert_eq!(r_replay.status, 201);
    assert_eq!(
        json_of(&r_replay)
            .get("settlement")
            .and_then(|s| s.get("id"))
            .and_then(JsonValue::as_str),
        Some(sid1.as_str())
    );

    // 5. Verify TimeEntry & Reimbursement settled flags + lock enforcement (409 record_settled)
    let r_entries = req(
        &state,
        "GET",
        "/api/time-entries?from=2026-12-01&to=2026-12-31",
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_entries.status, 200);
    let entries_json = json_of(&r_entries);
    let items = match entries_json.get("items") {
        Some(JsonValue::Array(v)) => v,
        _ => panic!("entries not array"),
    };
    let e1 = items
        .iter()
        .find(|e| e.get("id").and_then(JsonValue::as_str) == Some(a1_id.as_str()))
        .unwrap();
    assert_eq!(e1.get("settled").and_then(JsonValue::as_bool), Some(true));
    assert_eq!(
        e1.get("settlementId").and_then(JsonValue::as_str),
        Some(sid1.as_str())
    );
    assert_eq!(
        e1.get("canDirectEdit").and_then(JsonValue::as_bool),
        Some(false)
    );

    // a2 (withheld overtime) must still be unsettled
    let e2 = items
        .iter()
        .find(|e| e.get("id").and_then(JsonValue::as_str) == Some(a2_id.as_str()))
        .unwrap();
    assert_eq!(e2.get("settled").and_then(JsonValue::as_bool), Some(false));

    // Lock checks across all mutation routes -> 409 record_settled
    for r in [
        req(
            &state,
            "PATCH",
            &format!("/api/time-entries/{a1_id}"),
            Some(&alice_sess),
            Some(r#"{"note":"hack"}"#),
            &[],
        ),
        req(
            &state,
            "POST",
            &format!("/api/time-entries/{a1_id}/self-void"),
            Some(&alice_sess),
            Some(r#"{"expectedVersion":1}"#),
            &[],
        ),
        req(
            &state,
            "DELETE",
            &format!("/api/time-entries/{a1_id}"),
            Some(&alice_sess),
            None,
            &[],
        ),
        req(
            &state,
            "POST",
            "/api/change-requests",
            Some(&alice_sess),
            Some(&format!(
                r#"{{"targetKind":"time_entry","targetId":"{a1_id}","operation":"update","proposedDiff":{{"note":"x"}},"reason":"test"}}"#
            )),
            &[],
        ),
        req(
            &state,
            "PATCH",
            &format!("/api/admin/time-entries/{a1_id}"),
            Some(&admin_sess),
            Some(r#"{"note":"admin edit","reason":"fix"}"#),
            &[],
        ),
        req(
            &state,
            "POST",
            &format!("/api/admin/time-entries/{a1_id}/void"),
            Some(&admin_sess),
            Some(r#"{"reason":"void"}"#),
            &[],
        ),
        req(
            &state,
            "PATCH",
            &format!("/api/admin/reimbursements/{ra_id}"),
            Some(&admin_sess),
            Some(r#"{"description":"edit"}"#),
            &[],
        ),
        req(
            &state,
            "POST",
            &format!("/api/admin/reimbursements/{ra_id}/decision"),
            Some(&admin_sess),
            Some(r#"{"decision":"reject"}"#),
            &[],
        ),
    ] {
        assert_eq!(
            r.status,
            409,
            "expected 409 record_settled, got {} body={}",
            r.status,
            String::from_utf8_lossy(&r.body)
        );
        assert_eq!(
            json_of(&r)
                .get("error")
                .and_then(|e| e.get("code"))
                .and_then(JsonValue::as_str),
            Some("record_settled")
        );
    }

    // 6. Employee /api/me/settlements strictly slices to caller (Alice sees only Alice, zero Bob)
    let r_me_list = req(
        &state,
        "GET",
        "/api/me/settlements",
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_me_list.status, 200);
    let me_body = String::from_utf8_lossy(&r_me_list.body);
    assert!(me_body.contains("Alice"));
    assert!(
        !me_body.contains("Bob"),
        "employee settlement list leaked other user: {me_body}"
    );

    // 6b. v2.7.2 Settlement detail endpoint returns full timeEntries & reimbursements (with receipts),
    //     keeping backward-compatible timeEntryIds/reimbursementIds and strict /api/me user slicing.
    let r_adm_detail = req(
        &state,
        "GET",
        &format!("/api/admin/settlements/{sid1}"),
        Some(&admin_sess),
        None,
        &[],
    );
    assert_eq!(r_adm_detail.status, 200);
    let adm_det = json_of(&r_adm_detail);
    let adm_tes = adm_det
        .get("timeEntries")
        .and_then(|v| match v {
            JsonValue::Array(a) => Some(a),
            _ => None,
        })
        .expect("admin detail must include timeEntries[]");
    let adm_rbs = adm_det
        .get("reimbursements")
        .and_then(|v| match v {
            JsonValue::Array(a) => Some(a),
            _ => None,
        })
        .expect("admin detail must include reimbursements[]");
    assert_eq!(
        adm_tes.len(),
        adm_det
            .get("timeEntryIds")
            .and_then(|v| match v {
                JsonValue::Array(a) => Some(a),
                _ => None,
            })
            .unwrap()
            .len()
    );
    assert_eq!(
        adm_rbs.len(),
        adm_det
            .get("reimbursementIds")
            .and_then(|v| match v {
                JsonValue::Array(a) => Some(a),
                _ => None,
            })
            .unwrap()
            .len()
    );
    assert!(adm_tes
        .iter()
        .any(|t| t.get("userDisplayName").and_then(JsonValue::as_str) == Some("Alice")));
    assert!(adm_tes
        .iter()
        .any(|t| t.get("userDisplayName").and_then(JsonValue::as_str) == Some("Bob")));
    assert!(adm_rbs.iter().any(|r| {
        r.get("userDisplayName").and_then(JsonValue::as_str) == Some("Bob")
            && r.get("receiptCount").and_then(JsonValue::as_i64) == Some(1)
            && r.get("receipts")
                .and_then(|v| match v {
                    JsonValue::Array(a) => Some(a),
                    _ => None,
                })
                .is_some_and(|arr| {
                    arr.len() == 1
                        && arr[0].get("mime").and_then(JsonValue::as_str) == Some("application/pdf")
                })
    }));

    let r_me_detail = req(
        &state,
        "GET",
        &format!("/api/me/settlements/{sid1}"),
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_me_detail.status, 200);
    let me_det = json_of(&r_me_detail);
    let me_tes = me_det
        .get("timeEntries")
        .and_then(|v| match v {
            JsonValue::Array(a) => Some(a),
            _ => None,
        })
        .expect("me detail must include timeEntries[]");
    let me_rbs = me_det
        .get("reimbursements")
        .and_then(|v| match v {
            JsonValue::Array(a) => Some(a),
            _ => None,
        })
        .expect("me detail must include reimbursements[]");
    assert!(!me_tes.is_empty());
    assert!(!me_rbs.is_empty());
    assert!(me_tes
        .iter()
        .all(|t| t.get("userDisplayName").and_then(JsonValue::as_str) == Some("Alice")));
    assert!(me_rbs
        .iter()
        .all(|r| r.get("userDisplayName").and_then(JsonValue::as_str) == Some("Alice")));
    let me_det_raw = String::from_utf8_lossy(&r_me_detail.body);
    assert!(
        !me_det_raw.contains("Bob"),
        "me settlement detail leaked Bob: {me_det_raw}"
    );
    assert!(
        !me_det_raw.contains("application/pdf"),
        "me settlement detail leaked Bob's PDF receipt"
    );

    // 7. Streaming ZIP export (admin & employee slice & missing-files.txt)
    let r_zip_adm = req(
        &state,
        "GET",
        &format!("/api/admin/settlements/{sid1}/export.zip"),
        Some(&admin_sess),
        None,
        &[],
    );
    assert_eq!(r_zip_adm.status, 200);
    let zip_adm_bytes = bytes_of(r_zip_adm);
    let adm_entries = list_zip_entries(&zip_adm_bytes);
    assert!(adm_entries.contains(&"settlement.xlsx".to_string()));
    assert!(
        adm_entries
            .iter()
            .any(|n| n == "receipts/R20261210-01-a.png"),
        "missing alice png receipt: {adm_entries:?}"
    );
    assert!(
        adm_entries
            .iter()
            .any(|n| n == "receipts/R20261211-01-a.pdf"),
        "missing bob pdf receipt: {adm_entries:?}"
    );
    assert!(
        adm_entries
            .iter()
            .any(|n| n == "attachments/T20261210-01-a.jpg"),
        "missing alice jpg photo: {adm_entries:?}"
    );

    // Employee /api/me/settlements/:id/export.zip must NOT include Bob's pdf receipt
    let r_zip_me = req(
        &state,
        "GET",
        &format!("/api/me/settlements/{sid1}/export.zip"),
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_zip_me.status, 200);
    let me_entries = list_zip_entries(&bytes_of(r_zip_me));
    assert!(me_entries
        .iter()
        .any(|n| n == "receipts/R20261210-01-a.png"));
    assert!(
        !me_entries.iter().any(|n| n.ends_with(".pdf")),
        "employee export leaked bob receipt: {me_entries:?}"
    );

    // Employee POST /api/me/exports/settlement.zip ignores caller-supplied bob userId
    let r_zip_me_post = req(
        &state,
        "POST",
        "/api/me/exports/settlement.zip",
        Some(&alice_sess),
        Some(&format!(
            r#"{{"from":"2026-12-01","to":"2026-12-31","userIds":["{bob_id}"]}}"#
        )),
        &[],
    );
    assert_eq!(r_zip_me_post.status, 200);
    let me_post_entries = list_zip_entries(&bytes_of(r_zip_me_post));
    assert!(!me_post_entries.iter().any(|n| n.ends_with(".pdf")));

    // Delete Alice's receipt on disk -> export still succeeds 200 and includes missing-files.txt
    fs::remove_file(state.config.files_dir.join(&alice_receipt)).unwrap();
    let r_zip_missing = req(
        &state,
        "GET",
        &format!("/api/admin/settlements/{sid1}/export.zip"),
        Some(&admin_sess),
        None,
        &[],
    );
    assert_eq!(r_zip_missing.status, 200);
    let missing_entries = list_zip_entries(&bytes_of(r_zip_missing));
    assert!(
        missing_entries.contains(&"missing-files.txt".to_string()),
        "expected missing-files.txt: {missing_entries:?}"
    );

    // 8. Undo settlement -> unlocks records; repeat undo & export undone -> 409 settlement_already_undone
    let r_undo = req(
        &state,
        "POST",
        &format!("/api/admin/settlements/{sid1}/undo"),
        Some(&admin_sess),
        Some(r#"{"reason":"recalculate"}"#),
        &[],
    );
    assert_eq!(r_undo.status, 200);
    assert!(json_of(&r_undo)
        .get("settlement")
        .and_then(|s| s.get("undoneAt"))
        .and_then(JsonValue::as_str)
        .is_some());

    // Record is unlocked again
    let r_after = req(
        &state,
        "GET",
        "/api/time-entries?from=2026-12-01&to=2026-12-31",
        Some(&alice_sess),
        None,
        &[],
    );
    let after_json = json_of(&r_after);
    let after_items = match after_json.get("items") {
        Some(JsonValue::Array(v)) => v,
        _ => panic!("entries not array"),
    };
    let e1_after = after_items
        .iter()
        .find(|e| e.get("id").and_then(JsonValue::as_str) == Some(a1_id.as_str()))
        .unwrap();
    assert_eq!(
        e1_after.get("settled").and_then(JsonValue::as_bool),
        Some(false)
    );

    // Repeat undo -> 409 settlement_already_undone
    let r_undo2 = req(
        &state,
        "POST",
        &format!("/api/admin/settlements/{sid1}/undo"),
        Some(&admin_sess),
        Some("{}"),
        &[],
    );
    assert_eq!(r_undo2.status, 409);
    assert_eq!(
        json_of(&r_undo2)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("settlement_already_undone")
    );

    // Export undone settlement -> 409 settlement_already_undone
    let r_exp_undone = req(
        &state,
        "GET",
        &format!("/api/admin/settlements/{sid1}/export.zip"),
        Some(&admin_sess),
        None,
        &[],
    );
    assert_eq!(r_exp_undone.status, 409);
    assert_eq!(
        json_of(&r_exp_undone)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("settlement_already_undone")
    );

    // Verify audit log contains settlement.confirmed & settlement.undone
    let r_audit = req(
        &state,
        "GET",
        "/api/admin/audit-log?limit=50",
        Some(&admin_sess),
        None,
        &[],
    );
    let audit_str = String::from_utf8_lossy(&r_audit.body);
    assert!(audit_str.contains("settlement.confirmed"));
    assert!(audit_str.contains("settlement.undone"));

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn v271_member_self_settlement_and_isolation() {
    let (state, dir) = open_test_state("ct-v271");
    let admin_row = seed_user(
        &state,
        "admin271@test.local",
        "Admin",
        "admin",
        "AdminPass!12345",
    );
    let alice_row = seed_user(
        &state,
        "alice271@test.local",
        "Alice",
        "employee",
        "AlicePass!12345",
    );
    let bob_row = seed_user(
        &state,
        "bob271@test.local",
        "Bob",
        "employee",
        "BobPass!12345",
    );
    let admin = row_str(&admin_row, "id").to_string();
    let alice = row_str(&alice_row, "id").to_string();
    let bob = row_str(&bob_row, "id").to_string();

    let admin_sess = seed_session(&state, &admin_row);
    let alice_sess = seed_session(&state, &alice_row);
    let bob_sess = seed_session(&state, &bob_row);

    // Seed one project + 2 entries for Alice (different dates) and 1 entry for Bob.
    let r_proj = req(
        &state,
        "POST",
        "/api/admin/projects",
        Some(&admin_sess),
        Some(r#"{"name":"Proj271"}"#),
        &[],
    );
    assert_eq!(r_proj.status, 201);
    let proj_id = json_of(&r_proj)
        .get("project")
        .and_then(|p| p.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let r_mem = req(
        &state,
        "PUT",
        &format!("/api/admin/projects/{proj_id}/members"),
        Some(&admin_sess),
        Some(&format!(r#"{{"userIds":["{alice}","{bob}"]}}"#)),
        &[],
    );
    assert_eq!(r_mem.status, 200);

    for (sess, date) in [
        (&alice_sess, "2026-12-01"),
        (&alice_sess, "2026-12-02"),
        (&bob_sess, "2026-12-01"),
    ] {
        let body = format!(
            r#"{{"startedAt":"{date}T09:00:00Z","endedAt":"{date}T13:00:00Z","projectId":"{proj_id}","note":"work"}}"#
        );
        let r_add = req(
            &state,
            "POST",
            "/api/time-entries/manual",
            Some(sess),
            Some(&body),
            &[],
        );
        assert_eq!(r_add.status, 201);
    }

    // 1. Member calling /api/admin/settlements/preview -> 404 not_found
    let r_admin_deny = req(
        &state,
        "POST",
        "/api/admin/settlements/preview",
        Some(&alice_sess),
        Some(r#"{"from":"2026-12-01","to":"2026-12-05"}"#),
        &[],
    );
    assert_eq!(r_admin_deny.status, 404);

    // 2. Alice previews /api/me/settlements/preview even passing Bob's userId -> forced to Alice only
    let prev_body = format!(r#"{{"from":"2026-12-01","to":"2026-12-01","userIds":["{bob}"]}}"#);
    let r_prev = req(
        &state,
        "POST",
        "/api/me/settlements/preview",
        Some(&alice_sess),
        Some(&prev_body),
        &[],
    );
    assert_eq!(r_prev.status, 200);
    let prev_json = json_of(&r_prev);
    let prev_users = match prev_json.get("byUser") {
        Some(JsonValue::Array(v)) => v,
        _ => panic!("byUser not array"),
    };
    assert_eq!(prev_users.len(), 1);
    assert_eq!(
        prev_users[0].get("userId").and_then(JsonValue::as_str),
        Some(alice.as_str())
    );

    // 3. Alice confirms without Idempotency-Key -> 400 idempotency_key_required
    let r_no_idem = req(
        &state,
        "POST",
        "/api/me/settlements",
        Some(&alice_sess),
        Some(&prev_body),
        &[],
    );
    assert_eq!(r_no_idem.status, 400);
    assert_eq!(
        json_of(&r_no_idem)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("idempotency_key_required")
    );

    // 4. Alice confirms her own 2026-12-01 settlement (even with Bob in userIds/choices) -> 201, only Alice settled
    let confirm_body = format!(
        r#"{{"from":"2026-12-01","to":"2026-12-01","userIds":["{bob}"],"note":"alice self","choices":[{{"userId":"{bob}","includeReimbursements":true}}]}}"#
    );
    let r_self = req(
        &state,
        "POST",
        "/api/me/settlements",
        Some(&alice_sess),
        Some(&confirm_body),
        &[("idempotency-key", "alice-self-1")],
    );
    assert_eq!(r_self.status, 201);
    let self_s = json_of(&r_self);
    let self_rec = self_s.get("settlement").unwrap();
    let self_sid = self_rec
        .get("id")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        self_rec.get("createdBy").and_then(JsonValue::as_str),
        Some(alice.as_str())
    );
    assert_eq!(
        self_rec.get("canUndo").and_then(JsonValue::as_bool),
        Some(true)
    );

    // Idempotent replay returns same settlement id
    let r_replay = req(
        &state,
        "POST",
        "/api/me/settlements",
        Some(&alice_sess),
        Some(&confirm_body),
        &[("idempotency-key", "alice-self-1")],
    );
    assert_eq!(r_replay.status, 201);
    assert_eq!(
        json_of(&r_replay)
            .get("settlement")
            .and_then(|s| s.get("id"))
            .and_then(JsonValue::as_str),
        Some(self_sid.as_str())
    );

    // 5. GET /api/me/settlements/:id: Alice gets 200 with canUndo=true; Bob gets 404
    let r_alice_det = req(
        &state,
        "GET",
        &format!("/api/me/settlements/{self_sid}"),
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_alice_det.status, 200);
    assert_eq!(
        json_of(&r_alice_det)
            .get("settlement")
            .and_then(|s| s.get("canUndo"))
            .and_then(JsonValue::as_bool),
        Some(true)
    );

    let r_bob_det = req(
        &state,
        "GET",
        &format!("/api/me/settlements/{self_sid}"),
        Some(&bob_sess),
        None,
        &[],
    );
    assert_eq!(r_bob_det.status, 404);

    // Bob trying to undo Alice's settlement -> 404 not_found
    let r_bob_undo = req(
        &state,
        "POST",
        &format!("/api/me/settlements/{self_sid}/undo"),
        Some(&bob_sess),
        Some("{}"),
        &[],
    );
    assert_eq!(r_bob_undo.status, 404);

    // 6. Admin creates a multi-user settlement covering Alice (Dec 2) + Bob (Dec 1)
    let r_admin_s = req(
        &state,
        "POST",
        "/api/admin/settlements",
        Some(&admin_sess),
        Some(r#"{"from":"2026-12-01","to":"2026-12-02","note":"admin batch"}"#),
        &[("idempotency-key", "admin-batch-271")],
    );
    assert_eq!(r_admin_s.status, 201);
    let admin_sid = json_of(&r_admin_s)
        .get("settlement")
        .and_then(|s| s.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        json_of(&r_admin_s)
            .get("settlement")
            .and_then(|s| s.get("createdBy"))
            .and_then(JsonValue::as_str),
        Some(admin.as_str())
    );
    assert_eq!(
        json_of(&r_admin_s)
            .get("settlement")
            .and_then(|s| s.get("canUndo"))
            .and_then(JsonValue::as_bool),
        Some(true)
    );

    // Alice views admin batch via /api/me/settlements/:id -> 200, sliced to Alice only, canUndo=false
    let r_alice_admin_det = req(
        &state,
        "GET",
        &format!("/api/me/settlements/{admin_sid}"),
        Some(&alice_sess),
        None,
        &[],
    );
    assert_eq!(r_alice_admin_det.status, 200);
    let aad = json_of(&r_alice_admin_det);
    assert_eq!(
        aad.get("settlement")
            .and_then(|s| s.get("canUndo"))
            .and_then(JsonValue::as_bool),
        Some(false)
    );
    let aad_users = match aad.get("settlement").and_then(|s| s.get("byUser")) {
        Some(JsonValue::Array(v)) => v,
        _ => panic!("byUser not array"),
    };
    assert_eq!(aad_users.len(), 1);
    assert_eq!(
        aad_users[0].get("userId").and_then(JsonValue::as_str),
        Some(alice.as_str())
    );

    // Alice trying to undo admin batch -> 403 forbidden
    let r_alice_undo_admin = req(
        &state,
        "POST",
        &format!("/api/me/settlements/{admin_sid}/undo"),
        Some(&alice_sess),
        Some(r#"{"reason":"nope"}"#),
        &[],
    );
    assert_eq!(r_alice_undo_admin.status, 403);
    assert_eq!(
        json_of(&r_alice_undo_admin)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("forbidden")
    );

    // 7. Alice undoes her own self-created settlement -> 200, canUndo=false; second undo -> 409
    let r_alice_undo_self = req(
        &state,
        "POST",
        &format!("/api/me/settlements/{self_sid}/undo"),
        Some(&alice_sess),
        Some(r#"{"reason":"fix mistake"}"#),
        &[],
    );
    assert_eq!(r_alice_undo_self.status, 200);
    assert_eq!(
        json_of(&r_alice_undo_self)
            .get("settlement")
            .and_then(|s| s.get("canUndo"))
            .and_then(JsonValue::as_bool),
        Some(false)
    );

    let r_alice_undo_again = req(
        &state,
        "POST",
        &format!("/api/me/settlements/{self_sid}/undo"),
        Some(&alice_sess),
        Some("{}"),
        &[],
    );
    assert_eq!(r_alice_undo_again.status, 409);
    assert_eq!(
        json_of(&r_alice_undo_again)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("settlement_already_undone")
    );

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn v282_submitted_reimbursement_filter_self_approve_and_pending_currency() {
    let (state, dir) = open_test_state("v282-reimb");
    let admin = seed_user(
        &state,
        "admin@test.local",
        "Admin",
        "admin",
        "StrongPass!123",
    );
    let admin_id = row_str(&admin, "id").to_string();
    let admin_sess = seed_session(&state, &admin);
    let receipt_id = seed_file(&state, &admin_id, "image/png", b"\x89PNG\r\n\x1a\nfake");

    // 1. Admin submits own reimbursement via POST /api/reimbursements
    let r_create = req(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&admin_sess),
        Some(&format!(
            r#"{{"amountMinor":1848,"currency":"GBP","category":"meals","description":"site meal","expenseDate":"2026-12-23","receiptFileIds":["{receipt_id}"]}}"#
        )),
        &[],
    );
    assert_eq!(r_create.status, 201);
    let created = json_of(&r_create);
    let reimb_id = created
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        created
            .get("reimbursement")
            .and_then(|r| r.get("status"))
            .and_then(JsonValue::as_str),
        Some("submitted")
    );

    // Also seed a legacy "pending" reimbursement row to verify backwards-compatible normalization
    let legacy_id = new_id();
    {
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(legacy_id.clone()));
        row.insert("user_id".into(), Value::Text(admin_id.clone()));
        row.insert("amount_minor".into(), Value::Int(1295));
        row.insert("currency".into(), Value::Text("GBP".into()));
        row.insert("category".into(), Value::Text("transport".into()));
        row.insert("description".into(), Value::Text("legacy taxi".into()));
        row.insert("incurred_on".into(), Value::Text("2026-12-23".into()));
        row.insert("status".into(), Value::Text("pending".into()));
        row.insert("created_at".into(), Value::Text(now_iso()));
        row.insert("updated_at".into(), Value::Text(now_iso()));
        let mut store = state.lock_store();
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row).unwrap();
        tx.commit().unwrap();
    }

    // 2. GET /api/reimbursements?status=submitted returns BOTH new ("submitted") and legacy ("pending")
    let r_list = req(
        &state,
        "GET",
        "/api/reimbursements?status=submitted",
        Some(&admin_sess),
        None,
        &[],
    );
    assert_eq!(r_list.status, 200);
    let items = match json_of(&r_list).get("items") {
        Some(JsonValue::Array(v)) => v.clone(),
        _ => panic!("items not array"),
    };
    assert_eq!(items.len(), 2);

    // 3. Settlement preview reports pendingReimbursementByCurrency (top-level, totals, byUser)
    //    and excludes them from approved reimbursementByCurrency / selectedReimbursementCount.
    let r_prev = req(
        &state,
        "POST",
        "/api/admin/settlements/preview",
        Some(&admin_sess),
        Some(r#"{"from":"2026-12-13","to":"2026-12-24"}"#),
        &[],
    );
    assert_eq!(r_prev.status, 200);
    let prev = json_of(&r_prev);
    assert_eq!(
        prev.get("pendingReimbursementCount")
            .and_then(JsonValue::as_i64),
        Some(2)
    );
    assert_eq!(
        prev.get("pendingReimbursementByCurrency")
            .and_then(|m| m.get("GBP"))
            .and_then(JsonValue::as_i64),
        Some(3143)
    );
    assert_eq!(
        prev.get("totals")
            .and_then(|t| t.get("pendingReimbursementByCurrency"))
            .and_then(|m| m.get("GBP"))
            .and_then(JsonValue::as_i64),
        Some(3143)
    );
    assert_eq!(
        prev.get("totals")
            .and_then(|t| t.get("selectedReimbursementCount"))
            .and_then(JsonValue::as_i64),
        Some(0)
    );
    let by_user = match prev.get("byUser") {
        Some(JsonValue::Array(v)) => v,
        _ => panic!("byUser not array"),
    };
    assert_eq!(by_user.len(), 1);
    assert_eq!(
        by_user[0]
            .get("pendingReimbursementCount")
            .and_then(JsonValue::as_i64),
        Some(2)
    );
    assert_eq!(
        by_user[0]
            .get("pendingReimbursementByCurrency")
            .and_then(|m| m.get("GBP"))
            .and_then(JsonValue::as_i64),
        Some(3143)
    );

    // 4. Admin can self-approve their own submitted reimbursement
    let r_approve = req(
        &state,
        "POST",
        &format!("/api/admin/reimbursements/{reimb_id}/decision"),
        Some(&admin_sess),
        Some(r#"{"decision":"approve","note":"ok"}"#),
        &[],
    );
    assert_eq!(r_approve.status, 200);
    assert_eq!(
        json_of(&r_approve)
            .get("status")
            .and_then(JsonValue::as_str),
        Some("approved")
    );

    let _ = fs::remove_dir_all(dir);
}
