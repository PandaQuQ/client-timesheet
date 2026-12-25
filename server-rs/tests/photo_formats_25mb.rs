//! Verify 50 MiB file upload cap, 55 MiB HTTP upload body cap (with 8 MiB kept on JSON routes),
//! and expanded magic-byte MIME detection (JPEG, PNG, WebP, HEIC, HEIF, AVIF, GIF, BMP, PDF; no SVG).

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{csrf_token_for, hash_password, new_id};
use timesheet_server::http::{spawn_server, Request};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::routes::files::{sniff_magic_mime, MAX_FILE_BYTES};
use timesheet_server::routes::positions::IMAGE_RECEIPT_MIMES;
use timesheet_server::state::AppState;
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

fn open_test_state(prefix: &str) -> (Arc<AppState>, PathBuf) {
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
    (Arc::new(AppState::open(cfg).expect("open AppState")), dir)
}

fn seed_user_and_session(state: &AppState) -> (String, String) {
    let id = new_id();
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(id));
    u.insert("email".into(), Value::Text("photo@example.com".into()));
    u.insert("display_name".into(), Value::Text("Photo User".into()));
    u.insert("display_name_norm".into(), Value::Text("photo user".into()));
    u.insert("role".into(), Value::Text("employee".into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert("password_hash".into(), Value::Text(hash_password("Passw0rd1234!")));
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("session_timeout_hours".into(), Value::Null);
    u.insert("mfa_required".into(), Value::Int(0));
    u.insert("created_at".into(), Value::Text(now.clone()));
    u.insert("updated_at".into(), Value::Text(now));

    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("users", u.clone()).unwrap();
    tx.commit().unwrap();

    let (raw, hash, _cookie) = state.create_session(&mut store, &u, "active").unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    (raw, csrf)
}

fn ftyp_box(major: &[u8; 4], compat: &[&[u8; 4]]) -> Vec<u8> {
    let size = (16 + compat.len() * 4) as u32;
    let mut out = Vec::with_capacity(size as usize);
    out.extend_from_slice(&size.to_be_bytes());
    out.extend_from_slice(b"ftyp");
    out.extend_from_slice(major);
    out.extend_from_slice(&0u32.to_be_bytes());
    for c in compat {
        out.extend_from_slice(*c);
    }
    out
}

fn build_multipart(boundary: &str, filename: &str, data: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(data.len() + 256);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}

#[test]
fn sniff_magic_mime_covers_all_supported_formats_and_blocks_svg_and_video() {
    assert_eq!(sniff_magic_mime(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00]), Some("image/png"));
    assert_eq!(sniff_magic_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
    assert_eq!(sniff_magic_mime(b"RIFF\x00\x00\x00\x00WEBP"), Some("image/webp"));
    assert_eq!(sniff_magic_mime(b"GIF87a\x01\x00"), Some("image/gif"));
    assert_eq!(sniff_magic_mime(b"GIF89a\x01\x00"), Some("image/gif"));
    assert_eq!(sniff_magic_mime(b"BM\x36\x00\x00\x00"), Some("image/bmp"));
    assert_eq!(sniff_magic_mime(&ftyp_box(b"heic", &[b"mif1", b"heic"])), Some("image/heic"));
    assert_eq!(sniff_magic_mime(&ftyp_box(b"mif1", &[b"heic"])), Some("image/heic"));
    assert_eq!(sniff_magic_mime(&ftyp_box(b"mif1", &[b"msf1"])), Some("image/heif"));
    assert_eq!(sniff_magic_mime(&ftyp_box(b"avif", &[b"mif1", b"avif"])), Some("image/avif"));
    assert_eq!(sniff_magic_mime(&ftyp_box(b"mif1", &[b"avis"])), Some("image/avif"));
    assert_eq!(sniff_magic_mime(b"%PDF-1.7\n"), Some("application/pdf"));
    // PDF with UTF-8 BOM
    let mut bom_pdf = vec![0xEF, 0xBB, 0xBF];
    bom_pdf.extend_from_slice(b"%PDF-1.4\n");
    assert_eq!(sniff_magic_mime(&bom_pdf), Some("application/pdf"));
    // PDF with leading whitespace / spooler bytes within first 1024 bytes (ISO 32000)
    let mut padded_pdf = vec![b' '; 512];
    padded_pdf.extend_from_slice(b"%PDF-2.0\n");
    assert_eq!(sniff_magic_mime(&padded_pdf), Some("application/pdf"));
    // PDF header beyond 1024 bytes must be rejected
    let mut too_far_pdf = vec![b' '; 1024];
    too_far_pdf.extend_from_slice(b"%PDF-1.7\n");
    assert_eq!(sniff_magic_mime(&too_far_pdf), None);
    // HTML/SVG polyglot embedding %PDF- must still be rejected
    assert_eq!(sniff_magic_mime(b"<svg><!-- %PDF-1.7 --></svg>"), None);
    assert_eq!(sniff_magic_mime(b"\xEF\xBB\xBF  <html>%PDF-1.7</html>"), None);

    // Disallowed formats
    assert_eq!(sniff_magic_mime(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"), None);
    assert_eq!(sniff_magic_mime(b"<html><script>alert(1)</script></html>"), None);
    assert_eq!(sniff_magic_mime(&ftyp_box(b"mp42", &[b"isom", b"mp41"])), None);
    assert_eq!(sniff_magic_mime(b"plain text"), None);

    // Receipt image MIME list includes the new image formats (and excludes PDF)
    for m in ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif", "image/gif", "image/bmp"] {
        assert!(IMAGE_RECEIPT_MIMES.contains(&m), "missing {m} in IMAGE_RECEIPT_MIMES");
    }
    assert!(!IMAGE_RECEIPT_MIMES.contains(&"application/pdf"));
    assert!(!IMAGE_RECEIPT_MIMES.contains(&"image/svg+xml"));
}

#[test]
fn post_file_allows_heic_and_over_8mb_up_to_50mb_while_json_routes_stay_at_8mb() {
    assert_eq!(MAX_FILE_BYTES, 50 * 1024 * 1024);
    let (state, dir) = open_test_state("photo_formats_25mb");
    let (cookie, csrf) = seed_user_and_session(&state);

    // 1. Direct dispatch: HEIC upload succeeds
    let boundary = "----TestBoundaryHEIC";
    let heic_bytes = ftyp_box(b"heic", &[b"mif1", b"heic"]);
    let mp_heic = build_multipart(boundary, "IMG_0001.HEIC", &heic_bytes);
    let mut headers = BTreeMap::new();
    headers.insert("content-type".into(), format!("multipart/form-data; boundary={boundary}"));
    headers.insert("origin".into(), ORIGIN.into());
    headers.insert("x-csrf-token".into(), csrf.clone());
    let mut cookies = BTreeMap::new();
    cookies.insert("sid".into(), cookie.clone());

    let req = Request {
        method: "POST".into(),
        path: "/api/files".into(),
        query: BTreeMap::new(),
        headers: headers.clone(),
        cookies: cookies.clone(),
        body: mp_heic,
        peer_ip: "127.0.0.1".into(),
    };
    let resp = dispatch(&state, &req);
    assert_eq!(resp.status, 201);
    let j = parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap();
    assert_eq!(j.get("mime").and_then(JsonValue::as_str), Some("image/heic"));
    assert!(j.get("mimeType").is_none());

    // 2. Direct dispatch: 50 MiB + 1 byte returns 413 file_too_large
    let mut oversized = vec![0u8; MAX_FILE_BYTES + 1];
    oversized[0] = 0xFF;
    oversized[1] = 0xD8;
    oversized[2] = 0xFF;
    let mp_big = build_multipart(boundary, "huge.jpg", &oversized);
    let req_big = Request {
        method: "POST".into(),
        path: "/api/files".into(),
        query: BTreeMap::new(),
        headers,
        cookies,
        body: mp_big,
        peer_ip: "127.0.0.1".into(),
    };
    let resp_big = dispatch(&state, &req_big);
    assert_eq!(resp_big.status, 413);
    let j_big = parse_json(std::str::from_utf8(&resp_big.body).unwrap()).unwrap();
    assert_eq!(j_big.get("error").and_then(|e| e.get("code")).and_then(JsonValue::as_str), Some("file_too_large"));

    // 3. Real TCP HTTP: 9 MiB JPEG succeeds on POST /api/files, while 9 MiB JSON on POST /api/auth/login gets 413
    let st = Arc::clone(&state);
    let handle = spawn_server("127.0.0.1:0", Arc::new(move |r: &Request| dispatch(&st, r))).unwrap();

    // 3a. 9 MiB upload to POST /api/files -> 201
    let mut nine_mb_jpg = vec![0u8; 9 * 1024 * 1024];
    nine_mb_jpg[0] = 0xFF;
    nine_mb_jpg[1] = 0xD8;
    nine_mb_jpg[2] = 0xFF;
    let mp_9m = build_multipart(boundary, "iphone_9mb.jpg", &nine_mb_jpg);
    let mut stream = TcpStream::connect(handle.addr).unwrap();
    let head = format!(
        "POST /api/files HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {ORIGIN}\r\nCookie: sid={cookie}\r\nX-CSRF-Token: {csrf}\r\nContent-Type: multipart/form-data; boundary={boundary}\r\nContent-Length: {}\r\n\r\n",
        mp_9m.len()
    );
    stream.write_all(head.as_bytes()).unwrap();
    stream.write_all(&mp_9m).unwrap();
    let mut raw_resp = String::new();
    stream.read_to_string(&mut raw_resp).unwrap();
    assert!(raw_resp.starts_with("HTTP/1.1 201"), "expected 201 for 9 MiB upload, got: {}", &raw_resp[..raw_resp.len().min(120)]);

    // 3b. 9 MiB Content-Length on non-upload JSON route -> 413 Payload Too Large immediately
    let mut stream2 = TcpStream::connect(handle.addr).unwrap();
    let head2 = format!(
        "POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
        9 * 1024 * 1024
    );
    stream2.write_all(head2.as_bytes()).unwrap();
    let mut raw_resp2 = String::new();
    stream2.read_to_string(&mut raw_resp2).unwrap();
    assert!(raw_resp2.starts_with("HTTP/1.1 413"), "expected 413 on non-upload route >8 MiB, got: {}", &raw_resp2[..raw_resp2.len().min(120)]);

    let _ = fs::remove_dir_all(&dir);
}
