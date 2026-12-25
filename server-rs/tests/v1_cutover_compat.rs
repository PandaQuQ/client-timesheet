use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::Arc;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{totp_code_raw, verify_password};
use timesheet_server::http::spawn_server;
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::time::now_unix_secs;
use timesheet_server::trusted_proxies::TrustedProxies;

/// Real `@node-rs/argon2` PHC hash for `"V1LegacyPass!2026"` (m=19456, t=2, p=1).
const REAL_NODE_ARGON2_HASH: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$R9QdUmGvOxSGIxW718rNyw$+Q8iIo7CqV3NT4a/sCzWcL/vRxLiBxcsFr00EbLEftE";

/// Real Node `crypto.createCipheriv("aes-256-gcm")` output for `secretRaw = b"12345678901234567890"`,
/// key = `00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff`, AAD = `"u-v1-admin"`.
const REAL_NODE_TOTP_ENC: &str =
    "AQIDBAUGBwgJCgsMxAE1OxvQpeehO4OWSe4cyEtANpTdIZJ508iK81/bKiREpprH";

const TOTP_TEST_KEY: [u8; 32] = [
    0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
    0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
];

fn unique_dir(prefix: &str) -> std::path::PathBuf {
    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("{prefix}-{}-{n}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

struct HttpResp {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl HttpResp {
    fn json(&self) -> JsonValue {
        parse_json(std::str::from_utf8(&self.body).unwrap()).unwrap()
    }
    fn cookie(&self, name: &str) -> Option<String> {
        for (k, v) in &self.headers {
            if k.eq_ignore_ascii_case("set-cookie") {
                if let Some(first) = v.split(';').next() {
                    if let Some((cn, cv)) = first.split_once('=') {
                        if cn.trim() == name {
                            return Some(cv.trim().to_string());
                        }
                    }
                }
            }
        }
        None
    }
}

fn http_req(
    addr: std::net::SocketAddr,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> HttpResp {
    let mut stream = TcpStream::connect(addr).unwrap();
    let mut raw = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Length: {}\r\n",
        body.len()
    );
    for (k, v) in headers {
        raw.push_str(&format!("{k}: {v}\r\n"));
    }
    raw.push_str("\r\n");
    stream.write_all(raw.as_bytes()).unwrap();
    stream.write_all(body).unwrap();
    let mut buf = Vec::new();
    stream.read_to_end(&mut buf).unwrap();
    let sep = buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("http header separator");
    let head = std::str::from_utf8(&buf[..sep]).unwrap();
    let mut lines = head.split("\r\n");
    let status: u16 = lines
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    let mut hdrs = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            hdrs.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    HttpResp {
        status,
        headers: hdrs,
        body: buf[sep + 4..].to_vec(),
    }
}

fn create_real_v1_sqlite(db_path: &std::path::Path) {
    let script = r#"
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
cur = conn.cursor()
cur.executescript("""
CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    locale TEXT NOT NULL DEFAULT 'zh-CN',
    session_ttl_seconds INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE user_totp (
    user_id TEXT PRIMARY KEY,
    secret_enc TEXT NOT NULL,
    verified_at TEXT,
    disabled_at TEXT,
    last_used_step INTEGER
);
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE time_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    duration_minutes INTEGER,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'closed',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE files (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    mime TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE time_entry_photos (
    time_entry_id TEXT NOT NULL,
    file_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (time_entry_id, file_id)
);
CREATE TABLE share_pages (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    range_start TEXT NOT NULL,
    range_end TEXT NOT NULL,
    show_photos INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    revoked_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE share_page_users (
    share_page_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (share_page_id, user_id)
);
CREATE TABLE share_page_projects (
    share_page_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    PRIMARY KEY (share_page_id, project_id)
);
CREATE TABLE registration_codes (
    id TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL UNIQUE,
    preset_role TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
""")
cur.execute(
    "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("u-v1-admin", "admin@example.com", "Admin V1", sys.argv[2], "admin", "active", "zh-CN", None, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
)
cur.execute(
    "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("u-v1-alice", "alice@example.com", "Alice", sys.argv[2], "employee", "active", "en-GB", None, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
)
cur.execute(
    "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("u-v1-bob", "bob@example.com", "Bob", sys.argv[2], "employee", "active", "en-GB", None, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
)
cur.execute(
    "INSERT INTO user_totp VALUES (?, ?, ?, ?, ?)",
    ("u-v1-admin", sys.argv[3], "2026-12-01T00:05:00Z", None, None),
)
cur.execute(
    "INSERT INTO projects VALUES (?, ?, ?, ?, ?)",
    ("p-active", "HCT", "active", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
)
cur.execute(
    "INSERT INTO projects VALUES (?, ?, ?, ?, ?)",
    ("p-arch", "OldProj", "archived", "2026-12-01T00:00:00Z", "2026-12-05T00:00:00Z"),
)
# Alice allowed entry (overnight 25h!)
cur.execute(
    "INSERT INTO time_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("e-alice-1", "u-v1-alice", "p-active", "2026-12-18T10:31:00Z", "2026-12-19T11:31:00Z", 1500, "overnight", "closed", "2026-12-18T10:31:00Z", "2026-12-19T11:31:00Z"),
)
# Alice void entry (must never leak on share page)
cur.execute(
    "INSERT INTO time_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("e-alice-void", "u-v1-alice", "p-active", "2026-12-17T09:00:00Z", "2026-12-17T10:00:00Z", 60, "voided", "void", "2026-12-17T09:00:00Z", "2026-12-17T10:00:00Z"),
)
# Bob entry (must NOT leak on Alice-only share page!)
cur.execute(
    "INSERT INTO time_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("e-bob-1", "u-v1-bob", "p-active", "2026-12-18T09:00:00Z", "2026-12-18T12:00:00Z", 180, "bob secret", "closed", "2026-12-18T09:00:00Z", "2026-12-18T12:00:00Z"),
)
cur.execute(
    "INSERT INTO files VALUES (?, ?, ?, ?, ?, ?)",
    ("f-alice-photo", "u-v1-alice", "image/png", 12, "files/f-alice-photo", "2026-12-18T10:32:00Z"),
)
cur.execute(
    "INSERT INTO files VALUES (?, ?, ?, ?, ?, ?)",
    ("f-bob-photo", "u-v1-bob", "image/png", 12, "files/f-bob-photo", "2026-12-18T09:05:00Z"),
)
cur.execute(
    "INSERT INTO time_entry_photos VALUES (?, ?, ?)",
    ("e-alice-1", "f-alice-photo", "2026-12-18T10:32:00Z"),
)
cur.execute(
    "INSERT INTO time_entry_photos VALUES (?, ?, ?)",
    ("e-bob-1", "f-bob-photo", "2026-12-18T09:05:00Z"),
)
import hashlib
tok_active = hashlib.sha256(b"share-tok-alice-only").hexdigest()
tok_expired = hashlib.sha256(b"share-tok-expired").hexdigest()
cur.execute(
    "INSERT INTO share_pages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("sp-alice", tok_active, "Alice HCT", "2026-12-15", "2026-12-20", 1, "2099-01-01T00:00:00Z", None, "u-v1-admin", "2026-12-15T00:00:00Z"),
)
cur.execute("INSERT INTO share_page_users VALUES (?, ?)", ("sp-alice", "u-v1-alice"))
cur.execute("INSERT INTO share_page_projects VALUES (?, ?)", ("sp-alice", "p-active"))
cur.execute(
    "INSERT INTO share_pages VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("sp-expired", tok_expired, "Expired", "2026-12-15", "2026-12-20", 1, "2020-01-01T00:00:00Z", None, "u-v1-admin", "2026-12-15T00:00:00Z"),
)
cur.execute("INSERT INTO share_page_users VALUES (?, ?)", ("sp-expired", "u-v1-alice"))
cur.execute("INSERT INTO settings VALUES (?, ?)", ("setup_complete", "1"))
conn.commit()
conn.close()
"#;
    let out = Command::new("python3")
        .arg("-c")
        .arg(script)
        .arg(db_path)
        .arg(REAL_NODE_ARGON2_HASH)
        .arg(REAL_NODE_TOTP_ENC)
        .output()
        .expect("python3 sqlite3");
    assert!(
        out.status.success(),
        "python3 failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn cli_strict_exit_codes_for_missing_and_corrupt_inputs() {
    let bin = env!("CARGO_BIN_EXE_timesheet-server");
    let dir = unique_dir("ct-cli-strict");

    // 1. sqlite-import on missing sqlite path -> non-zero
    let r1 = Command::new(bin)
        .args(["sqlite-import", "/nonexistent/nope.db"])
        .arg(dir.join("out1"))
        .output()
        .unwrap();
    assert!(!r1.status.success(), "missing sqlite file must exit non-zero");

    // 2. sqlite-import on non-SQLite file -> non-zero
    let bogus = dir.join("not-a-db.txt");
    fs::write(&bogus, b"definitely not sqlite").unwrap();
    let r2 = Command::new(bin)
        .arg("sqlite-import")
        .arg(&bogus)
        .arg(dir.join("out2"))
        .output()
        .unwrap();
    assert!(!r2.status.success(), "corrupt sqlite file must exit non-zero");

    // 3. verify on missing dir -> non-zero
    let r3 = Command::new(bin)
        .arg("verify")
        .arg(dir.join("does-not-exist"))
        .output()
        .unwrap();
    assert!(!r3.status.success(), "verify missing dir must exit non-zero");

    // 4. verify on empty dir -> non-zero
    let empty = dir.join("empty-ledger");
    fs::create_dir_all(&empty).unwrap();
    let r4 = Command::new(bin).arg("verify").arg(&empty).output().unwrap();
    assert!(!r4.status.success(), "verify empty dir must exit non-zero");
}

#[test]
fn real_v1_sqlite_cutover_e2e_auth_totp_shares_idor_overnight_edit_and_webauthn() {
    // 0. Sanity-check real Node @node-rs/argon2 PHC hash directly
    assert!(verify_password("V1LegacyPass!2026", REAL_NODE_ARGON2_HASH));
    assert!(!verify_password("WrongPass", REAL_NODE_ARGON2_HASH));

    let bin = env!("CARGO_BIN_EXE_timesheet-server");
    let dir = unique_dir("ct-v1-cutover");
    let v1_db = dir.join("v1.sqlite");
    let ledger_dir = dir.join("ledger");
    let files_dir = dir.join("files");
    let static_dir = dir.join("static");
    fs::create_dir_all(&files_dir).unwrap();
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(files_dir.join("f-alice-photo"), b"\x89PNG\r\n\x1a\nalice").unwrap();
    fs::write(files_dir.join("f-bob-photo"), b"\x89PNG\r\n\x1a\nbob!!").unwrap();

    create_real_v1_sqlite(&v1_db);

    // 1. Run CLI sqlite-import and verify
    let imp = Command::new(bin)
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(
        imp.status.success(),
        "sqlite-import failed: {}",
        String::from_utf8_lossy(&imp.stderr)
    );
    let ver = Command::new(bin)
        .arg("verify")
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(
        ver.status.success(),
        "verify failed: {}",
        String::from_utf8_lossy(&ver.stderr)
    );

    // 2. Boot server against migrated ledger
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
        app_origin: "http://127.0.0.1:8787".into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: ledger_dir,
        files_dir,
        static_dir,
        totp_enc_key: TOTP_TEST_KEY,
        turnstile_secret: None,
        turnstile_verify_url: None,
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: "127.0.0.1".into(),
        webauthn_rp_name: "工时账本".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
    };
    let state = Arc::new(AppState::open(cfg).unwrap());
    let state_clone = Arc::clone(&state);
    let srv = spawn_server("127.0.0.1:0", Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state_clone, req))).unwrap();
    let addr = srv.addr;

    // 3. Public share page: Alice-only share returns ONLY e-alice-1 (not Bob, not void)
    let sp = http_req(addr, "GET", "/api/share/share-tok-alice-only", &[], b"");
    assert_eq!(sp.status, 200, "share page failed: {}", String::from_utf8_lossy(&sp.body));
    let sp_body = std::str::from_utf8(&sp.body).unwrap();
    assert!(sp_body.contains("Alice"), "must contain Alice: {sp_body}");
    assert!(sp_body.contains("\"grandTotalMinutes\":1500"), "must sum Alice's overnight entry to 1500m: {sp_body}");
    assert!(sp_body.contains("\"continuesToNext\":true"), "must mark overnight slice continuesToNext: {sp_body}");
    assert!(sp_body.contains("\"continuesFromPrev\":true"), "must mark overnight slice continuesFromPrev: {sp_body}");
    assert!(!sp_body.contains("overnight"), "must NOT leak private note on public share: {sp_body}");
    assert!(!sp_body.contains("Bob"), "must NOT leak Bob on Alice-only share: {sp_body}");
    assert!(!sp_body.contains("bob secret"), "must NOT leak Bob's entry: {sp_body}");
    assert!(!sp_body.contains("voided"), "must NOT leak voided entry: {sp_body}");

    // 4. Share photo anti-IDOR: Alice's photo -> 200; Bob's photo via Alice's share -> 404!
    let p_ok = http_req(
        addr,
        "GET",
        "/api/share/share-tok-alice-only/photos/f-alice-photo",
        &[],
        b"",
    );
    assert_eq!(p_ok.status, 200);
    assert_eq!(p_ok.body, b"\x89PNG\r\n\x1a\nalice");

    let p_idor = http_req(
        addr,
        "GET",
        "/api/share/share-tok-alice-only/photos/f-bob-photo",
        &[],
        b"",
    );
    assert_eq!(p_idor.status, 404, "Bob's photo must not be readable via Alice's share");

    // 5. Expired share page -> 404
    let sp_exp = http_req(addr, "GET", "/api/share/share-tok-expired", &[], b"");
    assert_eq!(sp_exp.status, 404);

    // 6. v1.15 admin login with real @node-rs/argon2 password + AES-256-GCM TOTP
    let login = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json"), ("CF-Connecting-IP", "203.0.113.55")],
        br#"{"email":"admin@example.com","password":"V1LegacyPass!2026"}"#,
    );
    assert_eq!(login.status, 200, "argon2 login failed: {}", String::from_utf8_lossy(&login.body));
    assert_eq!(login.json().get("state").and_then(JsonValue::as_str), Some("mfa_pending"));
    let sid = login.cookie("sid").expect("sid cookie");
    let csrf = login.json().get("csrfToken").and_then(JsonValue::as_str).unwrap().to_string();

    // Complete TOTP using the raw 20-byte secret encrypted by Node
    let code = totp_code_raw(b"12345678901234567890", now_unix_secs() as u64);
    let totp_body = format!(r#"{{"code":"{code}"}}"#);
    let cookie_hdr = format!("sid={sid}");
    let totp_ok = http_req(
        addr,
        "POST",
        "/api/auth/totp/verify",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie_hdr),
            ("X-CSRF-Token", &csrf), ("Origin", "http://127.0.0.1:8787"),
        ],
        totp_body.as_bytes(),
    );
    assert_eq!(totp_ok.status, 200, "v1 AES-256-GCM TOTP verify failed: {}", String::from_utf8_lossy(&totp_ok.body));
    assert_eq!(totp_ok.json().get("state").and_then(JsonValue::as_str), Some("active"));
    let sid = totp_ok.cookie("sid").unwrap_or(sid);
    let cookie_hdr = format!("sid={sid}");
    let csrf = totp_ok
        .json()
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .map(str::to_string)
        .unwrap_or(csrf);

    // 7. PATCH /api/time-entries/:id with overnight 26h range (no same-day cap)
    let patch_ok = http_req(
        addr,
        "PATCH",
        "/api/time-entries/e-alice-1",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie_hdr),
            ("X-CSRF-Token", &csrf), ("Origin", "http://127.0.0.1:8787"),
        ],
        br#"{"startedAt":"2026-12-18T08:31:00Z","endedAt":"2026-12-19T10:31:00Z","note":"updated overnight"}"#,
    );
    assert_eq!(patch_ok.status, 200, "overnight PATCH failed: {}", String::from_utf8_lossy(&patch_ok.body));
    let patched = patch_ok.json();
    let entry_obj = patched.get("entry").unwrap();
    assert_eq!(entry_obj.get("startedAt").and_then(JsonValue::as_str), Some("2026-12-18T08:31:00Z"));
    assert_eq!(entry_obj.get("endedAt").and_then(JsonValue::as_str), Some("2026-12-19T10:31:00Z"));

    // Reject endedAt <= startedAt
    let patch_bad = http_req(
        addr,
        "PATCH",
        "/api/time-entries/e-alice-1",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie_hdr),
            ("X-CSRF-Token", &csrf), ("Origin", "http://127.0.0.1:8787"),
        ],
        br#"{"startedAt":"2026-12-18T10:31:00Z","endedAt":"2026-12-18T10:30:00Z"}"#,
    );
    assert_eq!(patch_bad.status, 422);

    // 8. WebAuthn routes respond cleanly
    let wa_list = http_req(
        addr,
        "GET",
        "/api/auth/webauthn/credentials",
        &[("Cookie", &cookie_hdr)],
        b"",
    );
    assert_eq!(wa_list.status, 200);
    let wa_reg = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/options",
        &[("Cookie", &cookie_hdr), ("X-CSRF-Token", &csrf), ("Origin", "http://127.0.0.1:8787")],
        b"{}",
    );
    assert_eq!(wa_reg.status, 200);
    assert!(wa_reg.json().get("challenge").and_then(JsonValue::as_str).is_some());

    // 9. DELETE /api/auth/totp disables TOTP cleanly
    let del_totp = http_req(
        addr,
        "DELETE",
        "/api/auth/totp",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie_hdr),
            ("X-CSRF-Token", &csrf), ("Origin", "http://127.0.0.1:8787"),
        ],
        br#"{"currentPassword":"V1LegacyPass!2026"}"#,
    );
    // Sole MFA method cannot be removed (409 mfa_required_for_admin / last_mfa_method)
    assert_eq!(del_totp.status, 409);
}

#[test]
fn turnstile_fail_closed_and_success_with_mock_siteverify() {
    // Spawn a tiny mock Turnstile siteverify server
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mock_addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for stream in listener.incoming().take(2) {
            let mut s = stream.unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let body = if req.contains("good-token") {
                r#"{"success":true,"hostname":"127.0.0.1"}"#
            } else {
                r#"{"success":false,"hostname":"127.0.0.1"}"#
            };
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = s.write_all(resp.as_bytes());
        }
    });

    let dir = unique_dir("ct-turnstile");
    let v1_db = dir.join("v1.sqlite");
    let ledger_dir = dir.join("ledger");
    let files_dir = dir.join("files");
    let static_dir = dir.join("static");
    fs::create_dir_all(&files_dir).unwrap();
    fs::create_dir_all(&static_dir).unwrap();
    create_real_v1_sqlite(&v1_db);
    let imp = Command::new(env!("CARGO_BIN_EXE_timesheet-server"))
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(imp.status.success(), "sqlite-import failed: {}", String::from_utf8_lossy(&imp.stderr));

    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
        app_origin: "http://127.0.0.1:8787".into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: "site-key".into(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: ledger_dir,
        files_dir,
        static_dir,
        totp_enc_key: TOTP_TEST_KEY,
        turnstile_secret: Some("ts-secret".into()),
        turnstile_verify_url: Some(format!("http://{mock_addr}/siteverify")),
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: "127.0.0.1".into(),
        webauthn_rp_name: "工时账本".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
    };
    let state = Arc::new(AppState::open(cfg).unwrap());
    let state_clone = Arc::clone(&state);
    let srv = spawn_server("127.0.0.1:0", Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state_clone, req))).unwrap();
    let addr = srv.addr;

    // Missing token -> 400
    let r_miss = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json")],
        br#"{"email":"alice@example.com","password":"V1LegacyPass!2026"}"#,
    );
    assert_eq!(r_miss.status, 400);

    // Bad token -> 400
    let r_bad = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json")],
        br#"{"email":"alice@example.com","password":"V1LegacyPass!2026","turnstileToken":"bad-token"}"#,
    );
    assert_eq!(r_bad.status, 400);

    // Good token -> 200
    let r_ok = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json")],
        br#"{"email":"alice@example.com","password":"V1LegacyPass!2026","turnstileToken":"good-token"}"#,
    );
    assert_eq!(r_ok.status, 200);
}

#[test]
fn time_entries_one_open_excludes_void_entries_on_import_and_runtime() {
    let tmp = unique_dir("one-open-void");
    let v1_db = tmp.join("v1.db");
    let ledger_dir = tmp.join("ledger");

    // Build a v1.15 SQLite DB where the same user has TWO void entries with ended_at IS NULL
    // plus ONE live open entry with ended_at IS NULL.
    let py = r#"
import sqlite3, sys
conn = sqlite3.connect(sys.argv[1])
conn.executescript("""
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO users VALUES ('u1','u1@example.com','hash','U1','employee','active','2026-12-01T00:00:00Z');
INSERT INTO time_entries VALUES ('te-void-1','u1','2026-12-01T08:00:00Z',NULL,'void','clock','2026-12-01T08:00:00Z','2026-12-01T08:05:00Z');
INSERT INTO time_entries VALUES ('te-void-2','u1','2026-12-02T08:00:00Z',NULL,'void','clock','2026-12-02T08:00:00Z','2026-12-02T08:05:00Z');
INSERT INTO time_entries VALUES ('te-open-1','u1','2026-12-03T08:00:00Z',NULL,'open','clock','2026-12-03T08:00:00Z','2026-12-03T08:00:00Z');
""")
conn.commit()
conn.close()
"#;
    let status = Command::new("python3")
        .arg("-c")
        .arg(py)
        .arg(&v1_db)
        .status()
        .expect("python3 must run");
    assert!(status.success());

    let bin = env!("CARGO_BIN_EXE_timesheet-server");
    let imp = Command::new(bin)
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(
        imp.status.success(),
        "sqlite-import must allow void+open NULL ended_at entries: {}",
        String::from_utf8_lossy(&imp.stderr)
    );

    let ver = Command::new(bin)
        .arg("verify")
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(
        ver.status.success(),
        "verify failed: {}",
        String::from_utf8_lossy(&ver.stderr)
    );

    // Runtime check: a second live open entry for u1 must be rejected,
    // then voiding te-open-1 (setting deleted_at) must allow a new live open entry.
    let mut store = ledger_store::LedgerStore::open(&ledger_dir).unwrap();
    timesheet_server::schema::register_all_tables(&mut store).unwrap();

    let mut dup_open = ledger_store::Row::new();
    dup_open.insert("id".into(), ledger_store::Value::Text("te-open-dup".into()));
    dup_open.insert("user_id".into(), ledger_store::Value::Text("u1".into()));
    dup_open.insert(
        "started_at".into(),
        ledger_store::Value::Text("2026-12-03T09:00:00Z".into()),
    );
    dup_open.insert("ended_at".into(), ledger_store::Value::Null);
    dup_open.insert("deleted_at".into(), ledger_store::Value::Null);
    dup_open.insert("status".into(), ledger_store::Value::Text("open".into()));
    {
        let mut tx = store.begin_write();
        assert!(
            tx.put_row("time_entries", dup_open).is_err(),
            "second live open entry for same user must fail time_entries_one_open"
        );
    }

    // Soft-delete te-open-1 by setting deleted_at.
    let mut existing = store
        .get_row("time_entries", &[ledger_store::Value::Text("te-open-1".into())])
        .unwrap()
        .expect("te-open-1 must exist");
    existing.insert(
        "deleted_at".into(),
        ledger_store::Value::Text("2026-12-03T08:30:00Z".into()),
    );
    existing.insert("status".into(), ledger_store::Value::Text("void".into()));
    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", existing).unwrap();
        tx.commit().unwrap();
    }

    // Now inserting a fresh live open entry for u1 must succeed.
    let mut next_open = ledger_store::Row::new();
    next_open.insert("id".into(), ledger_store::Value::Text("te-open-2".into()));
    next_open.insert("user_id".into(), ledger_store::Value::Text("u1".into()));
    next_open.insert(
        "started_at".into(),
        ledger_store::Value::Text("2026-12-03T09:00:00Z".into()),
    );
    next_open.insert("ended_at".into(), ledger_store::Value::Null);
    next_open.insert("deleted_at".into(), ledger_store::Value::Null);
    next_open.insert("status".into(), ledger_store::Value::Text("open".into()));
    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next_open).unwrap();
        tx.commit().unwrap();
    }
}

#[test]
fn sqlite_export_works_read_only_on_migrated_v2_ledger_without_meta_table() {
    #[cfg(unix)]
    use std::os::unix::fs::PermissionsExt;

    let bin = env!("CARGO_BIN_EXE_timesheet-server");
    let dir = unique_dir("ct-sqlite-export-ro");
    let v1_db = dir.join("v1.sqlite");
    let ledger_dir = dir.join("ledger");
    let exported_db = dir.join("exported.sqlite");

    create_real_v1_sqlite(&v1_db);

    // 1. Migrate v1 SQLite -> v2 ledger (rebuilt without _ledger_sqlite_meta)
    let imp = Command::new(bin)
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(
        imp.status.success(),
        "sqlite-import failed: {}",
        String::from_utf8_lossy(&imp.stderr)
    );

    // 2. Lock down ledger_dir and its files as read-only (simulates Docker `:ro` bind mount)
    #[cfg(unix)]
    {
        for entry in fs::read_dir(&ledger_dir).unwrap() {
            let p = entry.unwrap().path();
            if p.is_file() {
                fs::set_permissions(&p, fs::Permissions::from_mode(0o444)).unwrap();
            }
        }
        fs::set_permissions(&ledger_dir, fs::Permissions::from_mode(0o555)).unwrap();
    }

    // 3. Run CLI sqlite-export against the read-only migrated ledger
    let exp = Command::new(bin)
        .arg("sqlite-export")
        .arg(&ledger_dir)
        .arg(&exported_db)
        .output()
        .unwrap();

    // Restore permissions before assertions/cleanup
    #[cfg(unix)]
    {
        let _ = fs::set_permissions(&ledger_dir, fs::Permissions::from_mode(0o755));
        if let Ok(rd) = fs::read_dir(&ledger_dir) {
            for entry in rd.flatten() {
                let _ = fs::set_permissions(entry.path(), fs::Permissions::from_mode(0o644));
            }
        }
    }

    assert!(
        exp.status.success(),
        "sqlite-export on read-only migrated ledger failed: stdout={} stderr={}",
        String::from_utf8_lossy(&exp.stdout),
        String::from_utf8_lossy(&exp.stderr)
    );
    assert!(exported_db.is_file(), "exported sqlite file must exist");

    // 4. Verify exported SQLite contains real migrated tables & rows
    let check = Command::new("python3")
        .arg("-c")
        .arg(
            "import sqlite3, sys\n\
             conn = sqlite3.connect(sys.argv[1])\n\
             tables = {r[0] for r in conn.execute(\"SELECT name FROM sqlite_master WHERE type='table'\")}\n\
             assert 'users' in tables and 'time_entries' in tables and 'share_pages' in tables and 'positions' in tables, tables\n\
             assert conn.execute('SELECT COUNT(*) FROM users').fetchone()[0] == 3\n\
             assert conn.execute('SELECT COUNT(*) FROM positions').fetchone()[0] == 3\n\
             assert conn.execute('SELECT COUNT(*) FROM time_entries').fetchone()[0] >= 2\n\
             print('sqlite_export_verified_ok')\n",
        )
        .arg(&exported_db)
        .output()
        .unwrap();
    assert!(
        check.status.success(),
        "exported sqlite verification failed: {}",
        String::from_utf8_lossy(&check.stderr)
    );
}
