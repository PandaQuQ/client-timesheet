//! P0 regression: passkey two-step verification on the Rust backend.
//!
//! - A v1.15 SQLite database whose `webauthn_credentials.public_key` is a COSE key
//!   (as stored by `@simplewebauthn/server`) is migrated, and passkey login succeeds.
//! - Signature verification runs in-process, so it does not depend on an `openssl` binary.
//! - A newly registered passkey stores the COSE key from `attestationObject` and can log in.
//! - Successful verification returns `{ state: "active", csrfToken }` and rotates the session cookie.

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{base64url_encode, sha256};
use timesheet_server::http::spawn_server;
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::trusted_proxies::TrustedProxies;

const REAL_NODE_ARGON2_HASH: &str =
    "$argon2id$v=19$m=19456,t=2,p=1$R9QdUmGvOxSGIxW718rNyw$+Q8iIo7CqV3NT4a/sCzWcL/vRxLiBxcsFr00EbLEftE";
const ORIGIN: &str = "http://127.0.0.1:8787";
const RP_ID: &str = "127.0.0.1";
const CRED_ID: &[u8] = b"v1-passkey-credential-id";

fn unique_dir(prefix: &str) -> PathBuf {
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

fn openssl(dir: &Path, args: &[&str]) -> Vec<u8> {
    let out = Command::new("openssl")
        .args(args)
        .current_dir(dir)
        .output()
        .expect("openssl is used only to create test keys and signatures");
    assert!(
        out.status.success(),
        "openssl {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout
}

struct TestKey {
    /// COSE_Key (EC2, P-256, ES256), the format v1.15 stored.
    cose: Vec<u8>,
    /// DER SubjectPublicKeyInfo.
    spki: Vec<u8>,
}

fn generate_key(dir: &Path, name: &str) -> TestKey {
    let pem = format!("{name}.pem");
    let der = format!("{name}.der");
    openssl(dir, &["ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", &pem]);
    openssl(dir, &["ec", "-in", &pem, "-pubout", "-outform", "DER", "-out", &der]);
    let spki = fs::read(dir.join(&der)).unwrap();
    let text = String::from_utf8(openssl(dir, &["ec", "-in", &pem, "-pubout", "-text", "-noout"])).unwrap();
    let pub_hex: String = text
        .lines()
        .skip_while(|l| !l.trim_start().starts_with("pub:"))
        .skip(1)
        .take_while(|l| l.starts_with("    "))
        .flat_map(|l| l.trim().chars())
        .filter(|c| *c != ':')
        .collect();
    let point: Vec<u8> = (0..pub_hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&pub_hex[i..i + 2], 16).unwrap())
        .collect();
    assert_eq!(point.len(), 65, "uncompressed P-256 point");
    assert_eq!(point[0], 0x04);
    // COSE_Key map with 5 entries: 1: 2, 3: -7, -1: 1, -2: x, -3: y
    let mut cose = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
    cose.extend_from_slice(&point[1..33]);
    cose.extend_from_slice(&[0x22, 0x58, 0x20]);
    cose.extend_from_slice(&point[33..65]);
    TestKey { cose, spki }
}

fn sign(dir: &Path, name: &str, data: &[u8]) -> Vec<u8> {
    let data_file = format!("{name}-signed.bin");
    fs::write(dir.join(&data_file), data).unwrap();
    openssl(
        dir,
        &["dgst", "-sha256", "-sign", &format!("{name}.pem"), &data_file],
    )
}

fn cbor_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
    if bytes.len() < 24 {
        out.push(0x40 | bytes.len() as u8);
    } else if bytes.len() < 256 {
        out.extend_from_slice(&[0x58, bytes.len() as u8]);
    } else {
        out.push(0x59);
        out.extend_from_slice(&(bytes.len() as u16).to_be_bytes());
    }
    out.extend_from_slice(bytes);
}

fn cbor_text(out: &mut Vec<u8>, text: &str) {
    out.push(0x60 | text.len() as u8);
    out.extend_from_slice(text.as_bytes());
}

fn registration_auth_data(cred_id: &[u8], cose: &[u8]) -> Vec<u8> {
    let mut d = sha256(RP_ID.as_bytes()).to_vec();
    d.push(0x01 | 0x04 | 0x40); // UP | UV | AT
    d.extend_from_slice(&0u32.to_be_bytes());
    d.extend_from_slice(&[0u8; 16]); // AAGUID
    d.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
    d.extend_from_slice(cred_id);
    d.extend_from_slice(cose);
    d
}

fn attestation_object(auth_data: &[u8]) -> Vec<u8> {
    let mut o = vec![0xa3];
    cbor_text(&mut o, "fmt");
    cbor_text(&mut o, "none");
    cbor_text(&mut o, "attStmt");
    o.push(0xa0);
    cbor_text(&mut o, "authData");
    cbor_bytes(&mut o, auth_data);
    o
}

fn assertion_auth_data(counter: u32, flags: u8) -> Vec<u8> {
    let mut d = sha256(RP_ID.as_bytes()).to_vec();
    d.push(flags);
    d.extend_from_slice(&counter.to_be_bytes());
    d
}

fn create_v1_sqlite(db_path: &Path, cose: &[u8]) {
    let cose_hex: String = cose.iter().map(|b| format!("{b:02x}")).collect();
    let cred_hex: String = CRED_ID.iter().map(|b| format!("{b:02x}")).collect();
    let script = format!(
        r#"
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
CREATE TABLE webauthn_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    credential_id BLOB NOT NULL UNIQUE,
    public_key BLOB NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    transports TEXT,
    name TEXT,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
);
""")
cur.execute(
    "INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("u-v1-admin", "admin@example.com", "Admin V1", {hash:?}, "admin", "active", "zh-CN", None, "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z"),
)
cur.execute(
    "INSERT INTO webauthn_credentials VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ("wa-v1", "u-v1-admin", bytes.fromhex("{cred_hex}"), bytes.fromhex("{cose_hex}"), 0, '["internal"]', "Phone", "2026-12-01T00:05:00Z", None, None),
)
conn.commit()
conn.close()
"#,
        hash = REAL_NODE_ARGON2_HASH,
    );
    let out = Command::new("python3")
        .arg("-c")
        .arg(script)
        .arg(db_path)
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

fn start(
    ledger_dir: &Path,
    dir: &Path,
) -> (
    Arc<AppState>,
    std::net::SocketAddr,
    timesheet_server::http::ServerHandle,
) {
    let files_dir = dir.join("files");
    let static_dir = dir.join("static");
    fs::create_dir_all(&files_dir).unwrap();
    fs::create_dir_all(&static_dir).unwrap();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "工时账本".into(),
        app_origin: ORIGIN.into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: ledger_dir.to_path_buf(),
        files_dir,
        static_dir,
        totp_enc_key: [7u8; 32],
        turnstile_secret: None,
        turnstile_verify_url: None,
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: RP_ID.into(),
        webauthn_rp_name: "工时账本".into(),
    };
    let state = Arc::new(AppState::open(cfg).unwrap());
    let state_clone = Arc::clone(&state);
    let srv = spawn_server(
        "127.0.0.1:0",
        Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state_clone, req)),
    )
    .unwrap();
    let addr = srv.addr;
    (state, addr, srv)
}

fn login(addr: std::net::SocketAddr) -> (String, String) {
    let login = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json"), ("Origin", ORIGIN)],
        br#"{"email":"admin@example.com","password":"V1LegacyPass!2026"}"#,
    );
    assert_eq!(login.status, 200, "login: {}", String::from_utf8_lossy(&login.body));
    assert_eq!(
        login.json().get("state").and_then(JsonValue::as_str),
        Some("mfa_pending")
    );
    let sid = login.cookie("sid").expect("sid cookie");
    let csrf = login
        .json()
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    (sid, csrf)
}

fn authenticate_options(addr: std::net::SocketAddr, sid: &str, csrf: &str) -> String {
    let cookie = format!("sid={sid}");
    let opts = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/authenticate/options",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie),
            ("X-CSRF-Token", csrf),
            ("Origin", ORIGIN),
        ],
        b"{}",
    );
    assert_eq!(opts.status, 200, "options: {}", String::from_utf8_lossy(&opts.body));
    let json = opts.json();
    let options = json.get("options").unwrap();
    let allow = match options.get("allowCredentials") {
        Some(JsonValue::Array(a)) => a,
        _ => panic!("allowCredentials missing"),
    };
    assert!(
        allow.iter().any(|c| c.get("id").and_then(JsonValue::as_str) == Some(base64url_encode(CRED_ID).as_str())),
        "migrated credential id must be offered"
    );
    options
        .get("challenge")
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string()
}

fn assertion_body(
    dir: &Path,
    key_name: &str,
    cred_id: &[u8],
    challenge: &str,
    counter: u32,
    flags: u8,
    tamper: bool,
) -> String {
    let client_data = format!(
        r#"{{"type":"webauthn.get","challenge":"{challenge}","origin":"{ORIGIN}","crossOrigin":false}}"#
    );
    let auth_data = assertion_auth_data(counter, flags);
    let mut signed = auth_data.clone();
    signed.extend_from_slice(&sha256(client_data.as_bytes()));
    let mut signature = sign(dir, key_name, &signed);
    if tamper {
        let last = signature.len() - 1;
        signature[last] ^= 0x01;
    }
    format!(
        r#"{{"response":{{"id":"{id}","rawId":"{id}","type":"public-key","response":{{"clientDataJSON":"{cd}","authenticatorData":"{ad}","signature":"{sig}","userHandle":null}}}}}}"#,
        id = base64url_encode(cred_id),
        cd = base64url_encode(client_data.as_bytes()),
        ad = base64url_encode(&auth_data),
        sig = base64url_encode(&signature),
    )
}

fn post_verify(addr: std::net::SocketAddr, sid: &str, csrf: &str, body: &str) -> HttpResp {
    let cookie = format!("sid={sid}");
    http_req(
        addr,
        "POST",
        "/api/auth/webauthn/authenticate/verify",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie),
            ("X-CSRF-Token", csrf),
            ("Origin", ORIGIN),
        ],
        body.as_bytes(),
    )
}

fn assert_success_contract(resp: &HttpResp, old_sid: &str) -> String {
    assert_eq!(
        resp.status,
        200,
        "passkey verify failed: {}",
        String::from_utf8_lossy(&resp.body)
    );
    let json = resp.json();
    assert_eq!(json.get("state").and_then(JsonValue::as_str), Some("active"));
    let csrf = json
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .expect("csrfToken in MfaResponse");
    assert!(!csrf.is_empty());
    assert!(json.get("ok").is_none());
    let new_sid = resp.cookie("sid").expect("rotated session cookie");
    assert_ne!(new_sid, old_sid, "session cookie must rotate");
    new_sid
}

#[test]
fn migrated_v1_cose_passkey_completes_two_step_verification() {
    let dir = unique_dir("ct-passkey-v1");
    let key = generate_key(&dir, "v1key");
    let v1_db = dir.join("v1.sqlite");
    let ledger_dir = dir.join("ledger");
    create_v1_sqlite(&v1_db, &key.cose);

    let imp = Command::new(env!("CARGO_BIN_EXE_timesheet-server"))
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(imp.status.success(), "sqlite-import: {}", String::from_utf8_lossy(&imp.stderr));

    let (_state, addr, _srv) = start(&ledger_dir, &dir);

    // Tampered signature is rejected and does not activate the session.
    let (sid, csrf) = login(addr);
    let challenge = authenticate_options(addr, &sid, &csrf);
    let bad = assertion_body(&dir, "v1key", CRED_ID, &challenge, 1, 0x05, true);
    let bad_resp = post_verify(addr, &sid, &csrf, &bad);
    assert_eq!(
        bad_resp.status,
        401,
        "failed passkey verification must be 401, not 500: {}",
        String::from_utf8_lossy(&bad_resp.body)
    );
    assert_eq!(
        bad_resp.json().get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str),
        Some("invalid_mfa_code")
    );

    // Missing user verification is rejected.
    let (sid, csrf) = login(addr);
    let challenge = authenticate_options(addr, &sid, &csrf);
    let no_uv = assertion_body(&dir, "v1key", CRED_ID, &challenge, 1, 0x01, false);
    assert_ne!(post_verify(addr, &sid, &csrf, &no_uv).status, 200);

    // Valid assertion from the migrated COSE credential succeeds.
    let (sid, csrf) = login(addr);
    let challenge = authenticate_options(addr, &sid, &csrf);
    let good = assertion_body(&dir, "v1key", CRED_ID, &challenge, 2, 0x05, false);
    let ok = post_verify(addr, &sid, &csrf, &good);
    let new_sid = assert_success_contract(&ok, &sid);

    let cookie = format!("sid={new_sid}");
    let me = http_req(addr, "GET", "/api/me", &[("Cookie", &cookie)], b"");
    assert_eq!(me.status, 200, "new session must be active: {}", String::from_utf8_lossy(&me.body));

    // The old mfa_pending cookie no longer works.
    let old_cookie = format!("sid={sid}");
    let old = http_req(addr, "GET", "/api/me", &[("Cookie", &old_cookie)], b"");
    assert_eq!(old.status, 401);

    // Replaying the same assertion fails.
    let (sid2, csrf2) = login(addr);
    let replay = post_verify(addr, &sid2, &csrf2, &good);
    assert_ne!(replay.status, 200);
}

#[test]
fn spki_public_key_is_verified_in_process() {
    use timesheet_server::webauthn_crypto::{parse_public_key, verify_signature, PublicKey};
    let dir = unique_dir("ct-passkey-spki");
    let key = generate_key(&dir, "spki");
    assert!(matches!(parse_public_key(&key.spki), Some(PublicKey::P256(_))));
    assert!(matches!(parse_public_key(&key.cose), Some(PublicKey::P256(_))));
    let data = b"authenticator data and client data hash";
    let sig = sign(&dir, "spki", data);
    assert!(verify_signature(&key.spki, data, &sig));
    assert!(verify_signature(&key.cose, data, &sig));
    assert!(!verify_signature(&key.cose, b"other data", &sig));
    assert!(!verify_signature(&[], data, &sig));
}

#[test]
fn webauthn_verification_does_not_spawn_openssl() {
    let src = include_str!("../src/routes/webauthn.rs");
    assert!(!src.contains("Command::new(\"openssl\")"));
    let crypto = include_str!("../src/webauthn_crypto.rs");
    assert!(!crypto.contains("Command::new"));
}

#[test]
fn newly_registered_passkey_stores_attestation_key_and_logs_in() {
    let dir = unique_dir("ct-passkey-register");
    let old = generate_key(&dir, "v1key");
    let new_key = generate_key(&dir, "newkey");
    let v1_db = dir.join("v1.sqlite");
    let ledger_dir = dir.join("ledger");
    create_v1_sqlite(&v1_db, &old.cose);
    let imp = Command::new(env!("CARGO_BIN_EXE_timesheet-server"))
        .arg("sqlite-import")
        .arg(&v1_db)
        .arg(&ledger_dir)
        .output()
        .unwrap();
    assert!(imp.status.success());
    let (state, addr, _srv) = start(&ledger_dir, &dir);

    // Become active with the migrated passkey.
    let (sid, csrf) = login(addr);
    let challenge = authenticate_options(addr, &sid, &csrf);
    let good = assertion_body(&dir, "v1key", CRED_ID, &challenge, 1, 0x05, false);
    let active_sid = assert_success_contract(&post_verify(addr, &sid, &csrf, &good), &sid);
    let cookie = format!("sid={active_sid}");
    let me = http_req(addr, "GET", "/api/me", &[("Cookie", &cookie)], b"");
    let active_csrf = me
        .json()
        .get("csrfToken")
        .and_then(JsonValue::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| {
            let body = String::from_utf8_lossy(&me.body).to_string();
            panic!("csrfToken missing from /api/me: {body}")
        });

    let reg_opts = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/options",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie),
            ("X-CSRF-Token", &active_csrf),
            ("Origin", ORIGIN),
        ],
        b"{}",
    );
    assert_eq!(reg_opts.status, 200, "{}", String::from_utf8_lossy(&reg_opts.body));
    let reg_challenge = reg_opts
        .json()
        .get("options")
        .and_then(|o| o.get("challenge"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();

    let new_cred_id = b"newly-registered-passkey";
    let client_data = format!(
        r#"{{"type":"webauthn.create","challenge":"{reg_challenge}","origin":"{ORIGIN}","crossOrigin":false}}"#
    );
    let att = attestation_object(&registration_auth_data(new_cred_id, &new_key.cose));
    let reg_body = format!(
        r#"{{"name":"Laptop","response":{{"id":"{id}","rawId":"{id}","type":"public-key","response":{{"clientDataJSON":"{cd}","attestationObject":"{att}","transports":["internal"]}}}}}}"#,
        id = base64url_encode(new_cred_id),
        cd = base64url_encode(client_data.as_bytes()),
        att = base64url_encode(&att),
    );
    let reg = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/verify",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie),
            ("X-CSRF-Token", &active_csrf),
            ("Origin", ORIGIN),
        ],
        reg_body.as_bytes(),
    );
    assert_eq!(reg.status, 200, "register: {}", String::from_utf8_lossy(&reg.body));
    let reg_json = reg.json();
    if let JsonValue::Object(fields) = &reg_json {
        let mut keys: Vec<&str> = fields.keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, ["createdAt", "csrfToken", "id", "recoveryCodes"], "register/verify response must match the contract");
    } else {
        panic!("register/verify response is not an object");
    }
    assert!(!reg_json.get("id").and_then(JsonValue::as_str).unwrap_or("").is_empty());
    assert!(!reg_json.get("createdAt").and_then(JsonValue::as_str).unwrap_or("").is_empty());
    // The user already had a passkey, so this is not the first second factor.
    assert!(matches!(reg_json.get("recoveryCodes"), Some(JsonValue::Null)));
    // The session was already active, so its token and CSRF token stay the same.
    assert_eq!(
        reg_json.get("csrfToken").and_then(JsonValue::as_str),
        Some(active_csrf.as_str())
    );
    assert!(reg.cookie("sid").is_none(), "an active session must not be rotated by adding a passkey");

    {
        let store = state.lock_store();
        let rows = store.scan_rows("webauthn_credentials").unwrap();
        let stored = rows
            .iter()
            .find(|r| matches!(r.get("credential_id"), Some(ledger_store::Value::Blob(b)) if b == new_cred_id))
            .expect("registered credential stored");
        match stored.get("public_key") {
            Some(ledger_store::Value::Blob(b)) => assert_eq!(b, &new_key.cose, "stored key must be the COSE key from attestationObject"),
            other => panic!("public_key not stored as blob: {other:?}"),
        }
    }

    // Log in with the newly registered passkey.
    let (sid, csrf) = login(addr);
    let cookie_pending = format!("sid={sid}");
    let opts = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/authenticate/options",
        &[
            ("Content-Type", "application/json"),
            ("Cookie", &cookie_pending),
            ("X-CSRF-Token", &csrf),
            ("Origin", ORIGIN),
        ],
        b"{}",
    );
    assert_eq!(opts.status, 200);
    let challenge = opts
        .json()
        .get("options")
        .and_then(|o| o.get("challenge"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let body = assertion_body(&dir, "newkey", new_cred_id, &challenge, 1, 0x05, false);
    assert_success_contract(&post_verify(addr, &sid, &csrf, &body), &sid);
}
