//! Red-team security regression tests for the self-built Rust HTTP server & JSON parser.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use timesheet_server::config::AppConfig;
use timesheet_server::http::spawn_server;
use timesheet_server::json::parse_json;
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;

fn send_raw(addr: std::net::SocketAddr, raw: &[u8]) -> String {
    let mut s = TcpStream::connect(addr).unwrap();
    s.write_all(raw).unwrap();
    s.shutdown(std::net::Shutdown::Write).unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out
}

fn spawn_test_server() -> (std::net::SocketAddr, std::path::PathBuf) {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("ct-rs-sec-{nonce}"));
    std::fs::create_dir_all(&dir).unwrap();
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
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir: dir.join("static"),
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
    let srv = spawn_server(
        "127.0.0.1:0",
        Arc::new(move |req: &timesheet_server::http::Request| dispatch(&state, req)),
    )
    .unwrap();
    (srv.addr, dir)
}

#[test]
fn deeply_nested_json_is_rejected_without_stack_overflow() {
    let deep_array = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
    assert!(parse_json(&deep_array).is_err());

    let deep_obj = format!("{}{}", "{\"a\":".repeat(5_000), "1".to_string() + &"}".repeat(5_000));
    assert!(parse_json(&deep_obj).is_err());
}

#[test]
fn http_smuggling_oversized_alloc_and_header_flood_are_blocked() {
    let (addr, dir) = spawn_test_server();

    // 1. CL.TE dual Content-Length + Transfer-Encoding smuggling -> 400
    let r1 = send_raw(
        addr,
        b"POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
    );
    assert!(r1.starts_with("HTTP/1.1 400"), "expected 400, got: {r1}");

    // 2. Duplicate Content-Length -> 400
    let r2 = send_raw(
        addr,
        b"POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\nContent-Length: 5\r\n\r\n",
    );
    assert!(r2.starts_with("HTTP/1.1 400"), "expected 400, got: {r2}");

    // 3a. Oversized chunk header (64 MiB on /api/files, limit 55 MiB) -> 413 BEFORE allocating
    let r3 = send_raw(
        addr,
        b"POST /api/files HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n4000000\r\n",
    );
    assert!(r3.starts_with("HTTP/1.1 413"), "expected 413, got: {r3}");

    // 3b. Oversized chunk header (16 MiB on non-upload route, limit 8 MiB) -> 413 BEFORE allocating
    let r3b = send_raw(
        addr,
        b"POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\n\r\n1000000\r\n",
    );
    assert!(r3b.starts_with("HTTP/1.1 413"), "expected 413, got: {r3b}");

    // 4. Oversized Content-Length (100 MiB) -> 413 BEFORE allocating
    let r4 = send_raw(
        addr,
        b"POST /api/files HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 104857600\r\n\r\n",
    );
    assert!(r4.starts_with("HTTP/1.1 413"), "expected 413, got: {r4}");

    // 5. Header count flood (> 64 headers) -> 431
    let mut flood = String::from("GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\n");
    for i in 0..80 {
        flood.push_str(&format!("X-H-{i}: v\r\n"));
    }
    flood.push_str("\r\n");
    let r5 = send_raw(addr, flood.as_bytes());
    assert!(r5.starts_with("HTTP/1.1 431"), "expected 431, got: {r5}");

    // 6. Server still healthy & responsive after all hostile probes
    let r6 = send_raw(addr, b"GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    assert!(r6.starts_with("HTTP/1.1 200"), "expected 200, got: {r6}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn static_assets_serve_cleanly_and_block_path_traversal() {
    use std::fs;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("ct-static-sec-{n}"));
    let data_dir = root.join("ledger");
    let files_dir = root.join("files");
    let static_dir = root.join("dist");
    fs::create_dir_all(static_dir.join("assets")).unwrap();
    fs::write(static_dir.join("assets/app-abc123.js"), b"console.log(1);").unwrap();
    fs::write(static_dir.join("manifest.webmanifest"), b"{\"name\":\"test\"}").unwrap();
    fs::write(root.join("secret.txt"), b"top-secret").unwrap();

    let cfg = timesheet_server::config::AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "test".into(),
        app_origin: "http://127.0.0.1".into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir,
        files_dir,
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
    let state = Arc::new(timesheet_server::state::AppState::open(cfg).unwrap());
    let state_clone = Arc::clone(&state);
    let handle = timesheet_server::http::spawn_server(
        "127.0.0.1:0",
        Arc::new(move |req: &timesheet_server::http::Request| timesheet_server::routes::dispatch(&state_clone, req)),
    )
    .unwrap();
    let addr = handle.addr;

    let send_raw = |raw: &str| -> String {
        let mut s = TcpStream::connect(addr).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    };

    let js = send_raw("GET /assets/app-abc123.js HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    assert!(js.starts_with("HTTP/1.1 200"), "asset js failed: {js}");
    assert!(js.contains("application/javascript; charset=utf-8"));
    assert!(js.contains("immutable"));
    assert!(js.contains("console.log(1);"));

    let manifest = send_raw("GET /manifest.webmanifest HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    assert!(manifest.starts_with("HTTP/1.1 200"));
    assert!(manifest.contains("application/manifest+json"));

    let trav = send_raw("GET /../secret.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    assert!(trav.starts_with("HTTP/1.1 404"), "traversal must 404: {trav}");
    assert!(!trav.contains("top-secret"));

    let _ = handle;
    let _ = fs::remove_dir_all(&root);
}
