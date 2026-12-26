//! End-to-end tests for public share-page scoped Excel + receipts ZIP export,
//! password lock (`POST /api/share/:token/unlock`), cookie invalidation, and
//! anti-abuse rate limiting + security headers.

use std::collections::BTreeMap;
use std::io::Cursor;
use std::sync::Arc;

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{csrf_token_for, hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes;
use timesheet_server::state::AppState;
use timesheet_server::time::now_iso;
use timesheet_server::trusted_proxies::TrustedProxies;

struct Harness {
    state: Arc<AppState>,
    _dir: std::path::PathBuf,
}

impl Harness {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "timesheet-share-export-test-{}-{}",
            std::process::id(),
            new_id()
        ));
        let data_dir = dir.join("ledger");
        let files_dir = dir.join("files");
        let static_dir = dir.join("static");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(&files_dir).unwrap();
        std::fs::create_dir_all(&static_dir).unwrap();
        let cfg = AppConfig {
            production: false,
            host: "127.0.0.1".into(),
            port: 0,
            app_name: "MKPM 账本".into(),
            app_origin: "http://127.0.0.1".into(),
            csrf_hmac_key: vec![0x33; 32],
            totp_enc_key: [0x44; 32],
            turnstile_site_key: String::new(),
            turnstile_secret: None,
            turnstile_verify_url: None,
            trusted_proxies: TrustedProxies::parse("127.0.0.1/32").unwrap(),
            webauthn_rp_id: "127.0.0.1".into(),
            webauthn_rp_name: "MKPM 账本".into(),
            android_apk_package: None,
            android_apk_sha256: vec![],
            app_download_url: None,
            harmony_download_url: None,
            ubuntu_download_url: None,
            data_dir,
            files_dir,
            static_dir,
        };
        let state = Arc::new(AppState::open(cfg).unwrap());
        Harness { state, _dir: dir }
    }

    fn req(&self, method: &str, path: &str, auth: Option<(&str, &str)>, body: Option<&str>) -> Response {
        self.req_with_ip(method, path, auth, body, None)
    }

    fn req_with_ip(
        &self,
        method: &str,
        path: &str,
        auth: Option<(&str, &str)>,
        body: Option<&str>,
        forwarded_for: Option<&str>,
    ) -> Response {
        let mut headers = BTreeMap::new();
        let mut cookies = BTreeMap::new();
        if let Some((cookie_str, csrf)) = auth {
            headers.insert("cookie".into(), cookie_str.to_string());
            for part in cookie_str.split(';') {
                if let Some((k, v)) = part.trim().split_once('=') {
                    cookies.insert(k.trim().to_string(), v.trim().to_string());
                }
            }
            if !csrf.is_empty() {
                headers.insert("x-csrf-token".into(), csrf.to_string());
            }
        }
        if let Some(ip) = forwarded_for {
            headers.insert("cf-connecting-ip".into(), ip.to_string());
        }
        if method != "GET" {
            headers.insert("origin".into(), "http://127.0.0.1".into());
        }
        if body.is_some() {
            headers.insert("content-type".into(), "application/json".into());
        }
        let req = Request {
            method: method.into(),
            path: path.into(),
            query: BTreeMap::new(),
            headers,
            cookies,
            body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
            peer_ip: "127.0.0.1".into(),
        };
        routes::dispatch(&self.state, &req)
    }

    fn put(&self, table: &str, row: Row) {
        let mut store = self.state.lock_store();
        let mut tx = store.begin_write();
        tx.put_row(table, row).unwrap();
        tx.commit().unwrap();
    }

    fn seed_user(&self, email: &str, name: &str, role: &str) -> String {
        let id = new_id();
        let now = now_iso();
        let mut u = Row::new();
        u.insert("id".into(), Value::Text(id.clone()));
        u.insert("email".into(), Value::Text(email.to_lowercase()));
        u.insert("display_name".into(), Value::Text(name.into()));
        u.insert("display_name_norm".into(), Value::Text(name.to_lowercase()));
        u.insert("role".into(), Value::Text(role.into()));
        u.insert("status".into(), Value::Text("active".into()));
        u.insert("password_hash".into(), Value::Text(hash_password("TestPass123!")));
        u.insert("timezone".into(), Value::Text("Europe/London".into()));
        u.insert("locale".into(), Value::Text("auto".into()));
        u.insert("session_timeout_hours".into(), Value::Null);
        u.insert("created_at".into(), Value::Text(now.clone()));
        u.insert("updated_at".into(), Value::Text(now));
        self.put("users", u);
        id
    }

    fn seed_session(&self, user_id: &str) -> (String, String) {
        let mut store = self.state.lock_store();
        let user = store.get_row("users", &[Value::Text(user_id.into())]).unwrap().unwrap();
        let (raw, hash, _cookie) = self.state.create_session(&mut store, &user, "active").unwrap();
        let csrf = csrf_token_for(&self.state.config.csrf_hmac_key, &hash);
        (format!("sid={raw}"), csrf)
    }

    fn seed_project(&self, name: &str) -> String {
        let id = new_id();
        let now = now_iso();
        let mut p = Row::new();
        p.insert("id".into(), Value::Text(id.clone()));
        p.insert("name".into(), Value::Text(name.into()));
        p.insert("status".into(), Value::Text("active".into()));
        p.insert("created_at".into(), Value::Text(now.clone()));
        p.insert("updated_at".into(), Value::Text(now));
        self.put("projects", p);
        id
    }

    fn seed_photo(&self, owner_id: &str, tag: &[u8]) -> String {
        let id = new_id();
        let rel = format!("{id}.jpg");
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        jpeg.extend_from_slice(b"JFIF\0\x01\x01\0\0\x01\0\x01\0\0");
        jpeg.extend_from_slice(tag);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);
        std::fs::write(self.state.config.files_dir.join(&id), &jpeg).unwrap();

        let mut f = Row::new();
        f.insert("id".into(), Value::Text(id.clone()));
        f.insert("user_id".into(), Value::Text(owner_id.into()));
        f.insert("rel_path".into(), Value::Text(rel));
        f.insert("mime".into(), Value::Text("image/jpeg".into()));
        f.insert("size_bytes".into(), Value::Int(jpeg.len() as i64));
        f.insert("created_at".into(), Value::Text(now_iso()));
        self.put("files", f);
        id
    }

    #[allow(clippy::too_many_arguments)]
    fn seed_time_entry(
        &self,
        user_id: &str,
        project_id: &str,
        date: &str,
        mins: i64,
        overtime: bool,
        note: &str,
        photo_id: Option<&str>,
    ) {
        let id = new_id();
        let now = now_iso();
        let mut e = Row::new();
        e.insert("id".into(), Value::Text(id.clone()));
        e.insert("user_id".into(), Value::Text(user_id.into()));
        e.insert("project_id".into(), Value::Text(project_id.into()));
        e.insert("work_date".into(), Value::Text(date.into()));
        e.insert("started_at".into(), Value::Text(format!("{date}T09:00:00Z")));
        e.insert("ended_at".into(), Value::Text(format!("{date}T12:00:00Z")));
        e.insert("duration_minutes".into(), Value::Int(mins));
        e.insert("is_overtime".into(), Value::Int(if overtime { 1 } else { 0 }));
        e.insert("status".into(), Value::Text("completed".into()));
        e.insert("note".into(), Value::Text(note.into()));
        e.insert("created_at".into(), Value::Text(now.clone()));
        e.insert("updated_at".into(), Value::Text(now.clone()));
        self.put("time_entries", e);
        if let Some(pid) = photo_id {
            let mut tp = Row::new();
            tp.insert("id".into(), Value::Text(new_id()));
            tp.insert("time_entry_id".into(), Value::Text(id));
            tp.insert("file_id".into(), Value::Text(pid.into()));
            tp.insert("created_at".into(), Value::Text(now));
            self.put("time_entry_photos", tp);
        }
    }

    fn seed_approved_reimbursement(
        &self,
        user_id: &str,
        project_id: &str,
        date: &str,
        pence: i64,
        note: &str,
        receipt_id: &str,
    ) {
        let id = new_id();
        let now = now_iso();
        let mut r = Row::new();
        r.insert("id".into(), Value::Text(id));
        r.insert("user_id".into(), Value::Text(user_id.into()));
        r.insert("project_id".into(), Value::Text(project_id.into()));
        r.insert("expense_date".into(), Value::Text(date.into()));
        r.insert("amount_pence".into(), Value::Int(pence));
        r.insert("category".into(), Value::Text("travel".into()));
        r.insert("status".into(), Value::Text("approved".into()));
        r.insert("note".into(), Value::Text(note.into()));
        r.insert("receipt_file_id".into(), Value::Text(receipt_id.into()));
        r.insert(
            "receipt_file_ids_json".into(),
            Value::Text(format!(r#"["{receipt_id}"]"#)),
        );
        r.insert("created_at".into(), Value::Text(now.clone()));
        r.insert("updated_at".into(), Value::Text(now));
        self.put("reimbursements", r);
    }
}

fn take_response_bytes(r: Response) -> Vec<u8> {
    if let Some(stream_fn) = r.stream_body {
        let mut buf = Vec::new();
        stream_fn(&mut buf).unwrap();
        buf
    } else {
        r.body
    }
}

fn response_text(r: &Response) -> String {
    String::from_utf8_lossy(&r.body).into_owned()
}

fn response_json(r: &Response) -> JsonValue {
    parse_json(&response_text(r)).expect("valid json response")
}

fn header_val<'a>(r: &'a Response, name: &str) -> Option<&'a str> {
    r.headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn extract_cookie_pair(r: &Response, prefix: &str) -> Option<String> {
    r.cookies.iter().find_map(|c| {
        let first = c.split(';').next()?.trim();
        if first.starts_with(prefix) {
            Some(first.to_string())
        } else {
            None
        }
    })
}

fn parse_zip_entries(zip_bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let mut cur = Cursor::new(zip_bytes);
    let mut out = BTreeMap::new();
    let total = zip_bytes.len();
    while (cur.position() as usize) + 4 <= total {
        let pos = cur.position() as usize;
        let sig = u32::from_le_bytes(zip_bytes[pos..pos + 4].try_into().unwrap());
        if sig != 0x0403_4b50 {
            break;
        }
        let flags = u16::from_le_bytes(zip_bytes[pos + 6..pos + 8].try_into().unwrap());
        let method = u16::from_le_bytes(zip_bytes[pos + 8..pos + 10].try_into().unwrap());
        let comp_size = u32::from_le_bytes(zip_bytes[pos + 18..pos + 22].try_into().unwrap());
        let name_len = u16::from_le_bytes(zip_bytes[pos + 26..pos + 28].try_into().unwrap()) as usize;
        let extra_len = u16::from_le_bytes(zip_bytes[pos + 28..pos + 30].try_into().unwrap()) as usize;
        let name_start = pos + 30;
        let name_end = name_start + name_len;
        let name = String::from_utf8(zip_bytes[name_start..name_end].to_vec()).unwrap();
        let data_start = name_end + extra_len;
        assert_eq!(method, 0, "expected stored ZIP entry for {name}");
        let (data_end, next_pos) = if (flags & 0x0008) != 0 {
            let mut scan = data_start;
            let mut found = None;
            while scan + 16 <= total {
                if zip_bytes[scan..scan + 4] == [0x50, 0x4b, 0x07, 0x08] {
                    let dd_comp = u32::from_le_bytes(
                        zip_bytes[scan + 8..scan + 12].try_into().unwrap(),
                    ) as usize;
                    if scan - data_start == dd_comp {
                        found = Some((scan, scan + 16));
                        break;
                    }
                }
                scan += 1;
            }
            found.expect("data descriptor not found")
        } else {
            let end = data_start + comp_size as usize;
            (end, end)
        };
        out.insert(name, zip_bytes[data_start..data_end].to_vec());
        cur.set_position(next_pos as u64);
    }
    out
}

struct Seeded {
    admin_sid: String,
    admin_csrf: String,
    proj_a: String,
    alice_id: String,
    bob_id: String,
    photo_a_in: String,
}

fn seed_fixture(h: &Harness) -> Seeded {
    let admin_id = h.seed_user("admin@example.com", "Admin", "admin");
    let (admin_sid, admin_csrf) = h.seed_session(&admin_id);
    let proj_a = h.seed_project("Alpha");
    let proj_b = h.seed_project("Beta");
    let alice_id = h.seed_user("alice@example.com", "Alice/Dev:01", "employee");
    let bob_id = h.seed_user("bob@example.com", "Bob", "employee");
    let charlie_id = h.seed_user("charlie@example.com", "Charlie", "employee");

    let photo_a_in = h.seed_photo(&alice_id, b"ALICE-IN-SCOPE-PHOTO");
    let photo_a_reimb = h.seed_photo(&alice_id, b"ALICE-REIMB-PHOTO");
    let photo_b_out = h.seed_photo(&bob_id, b"BOB-OUT-OF-PROJECT-PHOTO");
    let photo_c_out = h.seed_photo(&charlie_id, b"CHARLIE-OUT-OF-MEMBER-PHOTO");

    h.seed_time_entry(&alice_id, &proj_a, "2026-12-10", 180, true, "Alice OT", Some(&photo_a_in));
    h.seed_approved_reimbursement(&alice_id, &proj_a, "2026-12-11", 4250, "Train ticket", &photo_a_reimb);
    h.seed_time_entry(&bob_id, &proj_a, "2026-12-12", 120, false, "Bob in scope", None);
    h.seed_time_entry(&bob_id, &proj_b, "2026-12-12", 90, false, "Bob secret proj B", Some(&photo_b_out));
    h.seed_time_entry(&charlie_id, &proj_a, "2026-12-12", 60, false, "Charlie secret", Some(&photo_c_out));

    Seeded {
        admin_sid,
        admin_csrf,
        proj_a,
        alice_id,
        bob_id,
        photo_a_in,
    }
}

#[test]
fn share_page_export_zip_strict_scope_and_per_member_sheets() {
    let h = Harness::new();
    let f = seed_fixture(&h);
    let admin = Some((f.admin_sid.as_str(), f.admin_csrf.as_str()));

    let r = h.req(
        "POST",
        "/api/share-pages",
        admin,
        Some(&format!(
            r#"{{"title":"Q4 Client Report","from":"2026-12-01","to":"2026-12-31","projectIds":["{}"],"userIds":["{}","{}"],"showPhotos":true}}"#,
            f.proj_a, f.alice_id, f.bob_id
        )),
    );
    assert_eq!(r.status, 201, "create share: {}", response_text(&r));
    let sj = response_json(&r);
    assert_eq!(sj.get("hasPassword").and_then(JsonValue::as_bool), Some(false));
    assert_eq!(sj.get("allowExport").and_then(JsonValue::as_bool), Some(true));
    let share_id = sj.get("id").and_then(JsonValue::as_str).unwrap().to_string();
    let token = sj.get("token").and_then(JsonValue::as_str).unwrap().to_string();

    let r = h.req("GET", &format!("/api/share/{token}/export.zip"), None, None);
    assert_eq!(r.status, 200);
    assert_eq!(header_val(&r, "cache-control"), Some("no-store"));
    assert_eq!(header_val(&r, "x-robots-tag"), Some("noindex, nofollow"));

    let entries = parse_zip_entries(&take_response_bytes(r));
    let xlsx_bytes = entries.get("share.xlsx").expect("share.xlsx missing");
    let receipt_keys: Vec<&String> = entries
        .keys()
        .filter(|k| k.starts_with("receipts/"))
        .collect();
    assert_eq!(receipt_keys.len(), 2, "only 2 in-scope receipts: {receipt_keys:?}");

    let mut all_receipt_bytes = Vec::new();
    for k in &receipt_keys {
        all_receipt_bytes.extend_from_slice(&entries[*k]);
    }
    assert!(all_receipt_bytes.windows(20).any(|w| w == b"ALICE-IN-SCOPE-PHOTO"));
    assert!(all_receipt_bytes.windows(17).any(|w| w == b"ALICE-REIMB-PHOTO"));
    assert!(!all_receipt_bytes.windows(24).any(|w| w == b"BOB-OUT-OF-PROJECT-PHOTO"));
    assert!(!all_receipt_bytes.windows(27).any(|w| w == b"CHARLIE-OUT-OF-MEMBER-PHOTO"));

    let xlsx_entries = parse_zip_entries(xlsx_bytes);
    let wb_xml = String::from_utf8(xlsx_entries["xl/workbook.xml"].clone()).unwrap();
    // Single-month range: share.xlsx = one monthly-template sheet per in-scope employee + 报销明细
    assert!(!wb_xml.contains("name=\"汇总\""));
    assert!(wb_xml.contains("name=\"Alice_Dev_01\""));
    assert!(wb_xml.contains("name=\"Bob\""));
    assert!(wb_xml.contains("name=\"报销明细\""));
    assert!(!wb_xml.contains("Charlie"));

    let sheet1 = String::from_utf8(xlsx_entries["xl/worksheets/sheet1.xml"].clone()).unwrap();
    assert!(sheet1.contains(r#"<c r="F2" s="2" t="inlineStr"><is><t>Alice/Dev:01</t></is></c>"#));
    assert!(sheet1.contains(r#"mergeCells count="20""#));
    assert!(sheet1.contains(r#"tabSelected="1""#));

    let sheet2 = String::from_utf8(xlsx_entries["xl/worksheets/sheet2.xml"].clone()).unwrap();
    assert!(sheet2.contains(r#"<c r="F2" s="2" t="inlineStr"><is><t>Bob</t></is></c>"#));
    assert!(sheet2.contains(r#"mergeCells count="20""#));
    assert!(!sheet2.contains("tabSelected"));

    let sheet3 = String::from_utf8(xlsx_entries["xl/worksheets/sheet3.xml"].clone()).unwrap();
    assert!(sheet3.contains("Invoice 凭证"));
    assert!(sheet3.contains("Train ticket"));
    assert!(sheet3.contains("receipts/"));
    assert!(!xlsx_entries.contains_key("xl/worksheets/sheet4.xml"));

    // Out-of-scope notes / members never leak into share.xlsx
    for xml in [&sheet1, &sheet2, &sheet3] {
        assert!(!xml.contains("Bob secret proj B"));
        assert!(!xml.contains("Charlie"));
    }

    // showPhotos: false excludes receipts
    let r = h.req(
        "PATCH",
        &format!("/api/share-pages/{share_id}"),
        admin,
        Some(r#"{"showPhotos":false}"#),
    );
    assert_eq!(r.status, 200);
    let r = h.req("GET", &format!("/api/share/{token}/export.zip"), None, None);
    assert_eq!(r.status, 200);
    let entries2 = parse_zip_entries(&take_response_bytes(r));
    assert!(entries2.contains_key("share.xlsx"));
    assert!(!entries2.keys().any(|k| k.starts_with("receipts/")));

    // Invalid token -> 404 with security headers
    let r = h.req("GET", "/api/share/does-not-exist/export.zip", None, None);
    assert_eq!(r.status, 404);
    assert_eq!(header_val(&r, "cache-control"), Some("no-store"));
    assert_eq!(header_val(&r, "x-robots-tag"), Some("noindex, nofollow"));
}

#[test]
fn share_page_password_lock_unlock_invalidation_and_rate_limits() {
    let h = Harness::new();
    let f = seed_fixture(&h);
    let admin = Some((f.admin_sid.as_str(), f.admin_csrf.as_str()));

    // 1. Create password-protected share page
    let r = h.req(
        "POST",
        "/api/share-pages",
        admin,
        Some(&format!(
            r#"{{"title":"Locked Report","from":"2026-12-01","to":"2026-12-31","projectIds":["{}"],"userIds":["{}","{}"],"showPhotos":true,"password":"SecretPass123","allowExport":true}}"#,
            f.proj_a, f.alice_id, f.bob_id
        )),
    );
    assert_eq!(r.status, 201, "create locked share: {}", response_text(&r));
    let create_text = response_text(&r);
    assert!(!create_text.contains("SecretPass123"), "must never leak plaintext password");
    assert!(!create_text.contains("$argon2id$"), "must never leak password hash");
    let sj = parse_json(&create_text).unwrap();
    assert_eq!(sj.get("hasPassword").and_then(JsonValue::as_bool), Some(true));
    assert_eq!(sj.get("allowExport").and_then(JsonValue::as_bool), Some(true));
    let share_id = sj.get("id").and_then(JsonValue::as_str).unwrap().to_string();
    let token = sj.get("token").and_then(JsonValue::as_str).unwrap().to_string();

    // Verify list endpoint also returns hasPassword/allowExport without hash
    let list_r = h.req("GET", "/api/share-pages", admin, None);
    assert_eq!(list_r.status, 200);
    let list_text = response_text(&list_r);
    assert!(!list_text.contains("SecretPass123"));
    assert!(!list_text.contains("$argon2id$"));
    assert!(list_text.contains(r#""hasPassword":true"#));
    assert!(list_text.contains(r#""allowExport":true"#));

    // 2. Before unlock: data, photo, and export all return 401 with zero business data leaked
    for path in [
        format!("/api/share/{token}"),
        format!("/api/share/{token}/photos/{}", f.photo_a_in),
        format!("/api/share/{token}/export.zip"),
    ] {
        let resp = h.req("GET", &path, None, None);
        assert_eq!(resp.status, 401, "expected 401 for locked {path}");
        assert_eq!(header_val(&resp, "cache-control"), Some("no-store"));
        assert_eq!(header_val(&resp, "x-robots-tag"), Some("noindex, nofollow"));
        let body = response_text(&resp);
        assert!(body.contains("share_password_required"));
        assert!(!body.contains("Locked Report"));
        assert!(!body.contains("Alice"));
        assert!(!body.contains("Alpha"));
    }

    // 3. Wrong password rate limiting per (IP, token) -> 5 failures then 429 + Retry-After
    for i in 0..5 {
        let resp = h.req_with_ip(
            "POST",
            &format!("/api/share/{token}/unlock"),
            None,
            Some(r#"{"password":"WrongPassword"}"#),
            Some("203.0.113.10"),
        );
        assert_eq!(resp.status, 401, "wrong password attempt {i}");
        assert!(response_text(&resp).contains("invalid_share_password"));
    }
    let rl = h.req_with_ip(
        "POST",
        &format!("/api/share/{token}/unlock"),
        None,
        Some(r#"{"password":"SecretPass123"}"#),
        Some("203.0.113.10"),
    );
    assert_eq!(rl.status, 429, "expected 429 after 5 wrong attempts");
    assert!(header_val(&rl, "retry-after").is_some());

    // 4. Correct password from a clean IP unlocks and issues HttpOnly SameSite=Lax cookie
    let unlock = h.req_with_ip(
        "POST",
        &format!("/api/share/{token}/unlock"),
        None,
        Some(r#"{"password":"SecretPass123"}"#),
        Some("203.0.113.20"),
    );
    assert_eq!(unlock.status, 200, "unlock failed: {}", response_text(&unlock));
    let raw_set_cookie = unlock.cookies.first().expect("unlock cookie missing");
    assert!(raw_set_cookie.contains("HttpOnly"));
    assert!(raw_set_cookie.contains("SameSite=Lax"));
    let unlock_cookie = extract_cookie_pair(&unlock, "share_u_").unwrap();
    let unlocked = Some((unlock_cookie.as_str(), ""));

    // Unlocked data, photo, and export succeed
    let data_r = h.req_with_ip("GET", &format!("/api/share/{token}"), unlocked, None, Some("203.0.113.20"));
    assert_eq!(data_r.status, 200);
    let data_text = response_text(&data_r);
    assert!(data_text.contains(r#""hasPassword":true"#), "data_r: {data_text}");
    assert!(data_text.contains(r#""allowExport":true"#), "data_r: {data_text}");
    assert!(data_text.contains("Locked Report"));

    let photo_r = h.req_with_ip(
        "GET",
        &format!("/api/share/{token}/photos/{}", f.photo_a_in),
        unlocked,
        None,
        Some("203.0.113.20"),
    );
    assert_eq!(photo_r.status, 200);

    let exp_r = h.req_with_ip(
        "GET",
        &format!("/api/share/{token}/export.zip"),
        unlocked,
        None,
        Some("203.0.113.20"),
    );
    assert_eq!(exp_r.status, 200);

    // 5. Disabling allowExport blocks export with 403 while data stays readable
    let r = h.req(
        "PATCH",
        &format!("/api/share-pages/{share_id}"),
        admin,
        Some(r#"{"allowExport":false}"#),
    );
    assert_eq!(r.status, 200);
    let blocked = h.req_with_ip(
        "GET",
        &format!("/api/share/{token}/export.zip"),
        unlocked,
        None,
        Some("203.0.113.20"),
    );
    assert_eq!(blocked.status, 403);
    assert!(response_text(&blocked).contains("share_export_disabled"));
    assert_eq!(
        h.req_with_ip("GET", &format!("/api/share/{token}"), unlocked, None, Some("203.0.113.20")).status,
        200
    );

    // Re-enable allowExport
    assert_eq!(
        h.req(
            "PATCH",
            &format!("/api/share-pages/{share_id}"),
            admin,
            Some(r#"{"allowExport":true}"#),
        )
        .status,
        200
    );

    // 6. Changing password immediately invalidates the old unlock cookie
    let r = h.req(
        "PATCH",
        &format!("/api/share-pages/{share_id}"),
        admin,
        Some(r#"{"password":"NewPassword456"}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        h.req_with_ip("GET", &format!("/api/share/{token}"), unlocked, None, Some("203.0.113.20")).status,
        401,
        "old unlock cookie must be rejected after password change"
    );

    // Unlock with new password works
    let unlock2 = h.req_with_ip(
        "POST",
        &format!("/api/share/{token}/unlock"),
        None,
        Some(r#"{"password":"NewPassword456"}"#),
        Some("203.0.113.30"),
    );
    assert_eq!(unlock2.status, 200);
    let unlock_cookie2 = extract_cookie_pair(&unlock2, "share_u_").unwrap();
    let unlocked2 = Some((unlock_cookie2.as_str(), ""));

    // 7. Export rate limit per (IP, token): 5 allowed, 6th returns 429 + Retry-After
    for i in 0..5 {
        let er = h.req_with_ip(
            "GET",
            &format!("/api/share/{token}/export.zip"),
            unlocked2,
            None,
            Some("203.0.113.30"),
        );
        assert_eq!(er.status, 200, "export {i} should succeed");
    }
    let er6 = h.req_with_ip(
        "GET",
        &format!("/api/share/{token}/export.zip"),
        unlocked2,
        None,
        Some("203.0.113.30"),
    );
    assert_eq!(er6.status, 429, "6th export in window should return 429");
    assert!(header_val(&er6, "retry-after").is_some());

    // 8. Clearing password sets hasPassword: false and unlocks public access
    let r = h.req(
        "PATCH",
        &format!("/api/share-pages/{share_id}"),
        admin,
        Some(r#"{"password":null}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(response_json(&r).get("hasPassword").and_then(JsonValue::as_bool), Some(false));
    assert_eq!(h.req("GET", &format!("/api/share/{token}"), None, None).status, 200);

    // Verify audit logs recorded unlock_failed and exported with real client IPs
    {
        let store = h.state.lock_store();
        let audits = store.scan_rows("audit_log").unwrap_or_default();
        let unlock_fails = audits
            .iter()
            .filter(|a| timesheet_server::state::row_str(a, "action") == "share.unlock_failed")
            .count();
        let exports = audits
            .iter()
            .filter(|a| timesheet_server::state::row_str(a, "action") == "share.exported")
            .count();
        assert!(unlock_fails >= 5, "expected >=5 share.unlock_failed audits, got {unlock_fails}");
        assert!(exports >= 6, "expected >=6 share.exported audits, got {exports}");
    }

    // 9. Revoking share page invalidates everything (404)
    assert_eq!(
        h.req("DELETE", &format!("/api/share-pages/{share_id}"), admin, None).status,
        204
    );
    assert_eq!(
        h.req("GET", &format!("/api/share/{token}"), unlocked2, None).status,
        404
    );
    assert_eq!(
        h.req("GET", &format!("/api/share/{token}/export.zip"), unlocked2, None).status,
        404
    );
}
