//! Integration tests for Android Digital Asset Links (`GET /.well-known/assetlinks.json`)
//! and WebAuthn `android:apk-key-hash:<base64url_nopad>` origin validation.

use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
use timesheet_server::config::{
    android_apk_key_hash_origin, parse_android_sha256_list, AppConfig,
};
use timesheet_server::crypto::{base64url_encode, sha256};
use timesheet_server::http::{spawn_server, ServerHandle};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;
use timesheet_server::trusted_proxies::TrustedProxies;

fn as_arr(v: &JsonValue) -> &[JsonValue] {
    match v {
        JsonValue::Array(a) => a,
        _ => panic!("expected json array, got {v:?}"),
    }
}

const ORIGIN: &str = "http://127.0.0.1:8787";
const RP_ID: &str = "127.0.0.1";
const PKG_NAME: &str = "uk.co.uksev.timesheet";
const SHA256_HEX_1: &str = "00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF";
const SHA256_HEX_2: &str = "ff:ee:dd:cc:bb:aa:99:88:77:66:55:44:33:22:11:00:ff:ee:dd:cc:bb:aa:99:88:77:66:55:44:33:22:11:00";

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
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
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

fn cbor_uint(out: &mut Vec<u8>, major: u8, v: usize) {
    if v < 24 {
        out.push((major << 5) | (v as u8));
    } else if v < 256 {
        out.push((major << 5) | 24);
        out.push(v as u8);
    } else {
        out.push((major << 5) | 25);
        out.extend_from_slice(&(v as u16).to_be_bytes());
    }
}

fn cbor_bytes(out: &mut Vec<u8>, b: &[u8]) {
    cbor_uint(out, 2, b.len());
    out.extend_from_slice(b);
}

fn cbor_text(out: &mut Vec<u8>, s: &str) {
    cbor_uint(out, 3, s.len());
    out.extend_from_slice(s.as_bytes());
}

fn cose_ec2_key(x: &[u8], y: &[u8]) -> Vec<u8> {
    let mut out = vec![0xa5];
    out.extend_from_slice(&[0x01, 0x02]); // kty: EC2
    out.extend_from_slice(&[0x03, 0x26]); // alg: ES256 (-7)
    out.extend_from_slice(&[0x20, 0x01]); // crv: P-256 (1)
    out.push(0x21); // -2: x
    cbor_bytes(&mut out, x);
    out.push(0x22); // -3: y
    cbor_bytes(&mut out, y);
    out
}

fn registration_auth_data(cred_id: &[u8], cose: &[u8]) -> Vec<u8> {
    let mut d = sha256(RP_ID.as_bytes()).to_vec();
    d.push(0x01 | 0x04 | 0x40); // UP | UV | AT
    d.extend_from_slice(&0u32.to_be_bytes());
    d.extend_from_slice(&[0u8; 16]);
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

fn assertion_auth_data(counter: u32) -> Vec<u8> {
    let mut d = sha256(RP_ID.as_bytes()).to_vec();
    d.push(0x01 | 0x04); // UP | UV
    d.extend_from_slice(&counter.to_be_bytes());
    d
}

fn start_server(
    dir: &Path,
    android_apk_package: Option<String>,
    android_apk_sha256: Vec<String>,
) -> (std::net::SocketAddr, ServerHandle, Arc<AppState>) {
    let static_dir = dir.join("static");
    fs::create_dir_all(&static_dir).unwrap();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "MKPM 账本".into(),
        app_origin: ORIGIN.into(),
        csrf_hmac_key: [0x11; 32].to_vec(),
        totp_enc_key: [0x22; 32],
        turnstile_site_key: String::new(),
        turnstile_secret: None,
        turnstile_verify_url: None,
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: RP_ID.into(),
        webauthn_rp_name: "MKPM 账本".into(),
        android_apk_package,
        android_apk_sha256,
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir,
    };
    let state = Arc::new(AppState::open(cfg).unwrap());
    let s = Arc::clone(&state);
    let handle = spawn_server("127.0.0.1:0", Arc::new(move |req: &timesheet_server::http::Request| dispatch(&s, req))).unwrap();
    (handle.addr, handle, state)
}

#[test]
fn assetlinks_returns_empty_array_when_unconfigured() {
    let dir = unique_dir("assetlinks-empty");
    let (addr, _srv, _state) = start_server(&dir, None, Vec::new());

    let resp = http_req(addr, "GET", "/.well-known/assetlinks.json", &[], b"");
    assert_eq!(resp.status, 200);
    assert!(resp
        .header("content-type")
        .unwrap_or("")
        .contains("application/json"));
    assert_eq!(as_arr(&resp.json()).len(), 0);

    let post_resp = http_req(addr, "POST", "/.well-known/assetlinks.json", &[], b"");
    assert_eq!(post_resp.status, 405);
}

#[test]
fn assetlinks_and_android_apk_origin_passkey_register_and_authenticate() {
    let dir = unique_dir("assetlinks-android-passkey");
    let fps = parse_android_sha256_list(Some(&format!("{SHA256_HEX_1}, {SHA256_HEX_2}"))).unwrap();
    let android_origin = android_apk_key_hash_origin(&fps[0]).unwrap();
    let (addr, _srv, state) = start_server(&dir, Some(PKG_NAME.into()), fps.clone());

    // 1. Verify GET /.well-known/assetlinks.json payload
    let resp = http_req(addr, "GET", "/.well-known/assetlinks.json", &[], b"");
    assert_eq!(resp.status, 200);
    let entries = resp.json();
    let arr = as_arr(&entries);
    assert_eq!(arr.len(), 1);
    let rels: Vec<&str> = as_arr(arr[0].get("relation").unwrap())
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert!(rels.contains(&"delegate_permission/common.handle_all_urls"));
    assert!(rels.contains(&"delegate_permission/common.get_login_creds"));
    let target = arr[0].get("target").unwrap();
    assert_eq!(target.get("namespace").and_then(JsonValue::as_str), Some("android_app"));
    assert_eq!(target.get("package_name").and_then(JsonValue::as_str), Some(PKG_NAME));
    let served_fps: Vec<&str> = as_arr(target.get("sha256_cert_fingerprints").unwrap())
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(served_fps, vec![fps[0].as_str(), fps[1].as_str()]);

    // 2. Register first admin user via /api/auth/register
    let code = state.bootstrap_admin("android@example.com").unwrap();
    let reg_body = format!(
        r#"{{"code":"{code}","email":"android@example.com","password":"Password123!","displayName":"Android User"}}"#
    );
    let reg = http_req(
        addr,
        "POST",
        "/api/auth/register",
        &[("Content-Type", "application/json")],
        reg_body.as_bytes(),
    );
    assert_eq!(reg.status, 201, "{}", String::from_utf8_lossy(&reg.body));
    let sid = reg.cookie("sid").unwrap();
    let csrf = reg.json().get("csrfToken").unwrap().as_str().unwrap().to_string();

    // 3. Generate ECDSA P-256 passkey keypair in-process with ring
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
    let keypair =
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng).unwrap();
    let pub_bytes = keypair.public_key().as_ref();
    assert_eq!(pub_bytes.len(), 65);
    assert_eq!(pub_bytes[0], 0x04);
    let cose = cose_ec2_key(&pub_bytes[1..33], &pub_bytes[33..65]);
    let cred_id = b"android-apk-cred-1";
    let cred_id_b64 = base64url_encode(cred_id);

    // 4. Reject unknown android:apk-key-hash origin during registration
    let opt = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/options",
        &[
            ("Cookie", &format!("sid={sid}")),
            ("X-CSRF-Token", &csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        b"{}",
    );
    assert_eq!(opt.status, 200);
    let bad_challenge = opt.json().get("challenge").unwrap().as_str().unwrap().to_string();
    let bad_cdj = format!(
        r#"{{"type":"webauthn.create","challenge":"{bad_challenge}","origin":"android:apk-key-hash:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}}"#
    );
    let att_obj = attestation_object(&registration_auth_data(cred_id, &cose));
    let bad_verify_body = JsonValue::obj(vec![
        ("name", JsonValue::from("Android Phone")),
        (
            "response",
            JsonValue::obj(vec![
                ("id", JsonValue::from(cred_id_b64.clone())),
                (
                    "response",
                    JsonValue::obj(vec![
                        ("clientDataJSON", JsonValue::from(base64url_encode(bad_cdj.as_bytes()))),
                        ("attestationObject", JsonValue::from(base64url_encode(&att_obj))),
                    ]),
                ),
            ]),
        ),
    ])
    .to_json_string();
    let bad_ver = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/verify",
        &[
            ("Cookie", &format!("sid={sid}")),
            ("X-CSRF-Token", &csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        bad_verify_body.as_bytes(),
    );
    assert_eq!(bad_ver.status, 401);

    // 5. Register passkey using configured android:apk-key-hash origin
    let opt2 = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/options",
        &[
            ("Cookie", &format!("sid={sid}")),
            ("X-CSRF-Token", &csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        b"{}",
    );
    assert_eq!(opt2.status, 200);
    let challenge = opt2.json().get("challenge").unwrap().as_str().unwrap().to_string();
    let cdj = format!(
        r#"{{"type":"webauthn.create","challenge":"{challenge}","origin":"{android_origin}"}}"#
    );
    let verify_body = JsonValue::obj(vec![
        ("name", JsonValue::from("Android Phone")),
        (
            "response",
            JsonValue::obj(vec![
                ("id", JsonValue::from(cred_id_b64.clone())),
                (
                    "response",
                    JsonValue::obj(vec![
                        ("clientDataJSON", JsonValue::from(base64url_encode(cdj.as_bytes()))),
                        ("attestationObject", JsonValue::from(base64url_encode(&att_obj))),
                    ]),
                ),
            ]),
        ),
    ])
    .to_json_string();
    let ver = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/register/verify",
        &[
            ("Cookie", &format!("sid={sid}")),
            ("X-CSRF-Token", &csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        verify_body.as_bytes(),
    );
    assert_eq!(ver.status, 200, "{}", String::from_utf8_lossy(&ver.body));

    // 6. Log in to obtain mfa_pending session, then authenticate with Android APK origin
    let login = http_req(
        addr,
        "POST",
        "/api/auth/login",
        &[("Content-Type", "application/json")],
        br#"{"email":"android@example.com","password":"Password123!"}"#,
    );
    assert_eq!(login.status, 200);
    let login_json = login.json();
    assert_eq!(login_json.get("state").and_then(JsonValue::as_str), Some("mfa_pending"));
    let pending_sid = login.cookie("sid").unwrap();
    let pending_csrf = login_json.get("csrfToken").unwrap().as_str().unwrap().to_string();

    let auth_opt = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/authenticate/options",
        &[
            ("Cookie", &format!("sid={pending_sid}")),
            ("X-CSRF-Token", &pending_csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        b"{}",
    );
    assert_eq!(auth_opt.status, 200);
    let auth_challenge = auth_opt.json().get("challenge").unwrap().as_str().unwrap().to_string();
    let auth_cdj = format!(
        r#"{{"type":"webauthn.get","challenge":"{auth_challenge}","origin":"{android_origin}"}}"#
    );
    let auth_data = assertion_auth_data(1);
    let mut signed_payload = auth_data.clone();
    signed_payload.extend_from_slice(&sha256(auth_cdj.as_bytes()));
    let sig = keypair.sign(&rng, &signed_payload).unwrap();

    let auth_verify_body = JsonValue::obj(vec![(
        "response",
        JsonValue::obj(vec![
            ("id", JsonValue::from(cred_id_b64)),
            (
                "response",
                JsonValue::obj(vec![
                    ("clientDataJSON", JsonValue::from(base64url_encode(auth_cdj.as_bytes()))),
                    ("authenticatorData", JsonValue::from(base64url_encode(&auth_data))),
                    ("signature", JsonValue::from(base64url_encode(sig.as_ref()))),
                ]),
            ),
        ]),
    )])
    .to_json_string();
    let auth_ver = http_req(
        addr,
        "POST",
        "/api/auth/webauthn/authenticate/verify",
        &[
            ("Cookie", &format!("sid={pending_sid}")),
            ("X-CSRF-Token", &pending_csrf),
            ("Origin", ORIGIN),
            ("Content-Type", "application/json"),
        ],
        auth_verify_body.as_bytes(),
    );
    assert_eq!(auth_ver.status, 200, "{}", String::from_utf8_lossy(&auth_ver.body));
    assert_eq!(
        auth_ver.json().get("state").and_then(JsonValue::as_str),
        Some("active")
    );
}
