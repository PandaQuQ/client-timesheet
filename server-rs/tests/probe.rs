//! Integration tests for `GET /api/probe` and `OPTIONS /api/probe`:
//! anonymous server identification, version reporting, no-store caching,
//! cross-origin probing headers, and zero sensitive fields.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use timesheet_server::config::AppConfig;
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes;
use timesheet_server::state::AppState;

static SEQ: AtomicU64 = AtomicU64::new(0);
static ENV_LOCK: Mutex<()> = Mutex::new(());

fn temp_dir(tag: &str) -> PathBuf {
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "ct-probe-{tag}-{}-{n}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn make_state(dir: &Path) -> AppState {
    let _guard = ENV_LOCK.lock().unwrap();
    let static_dir = dir.join("static");
    fs::create_dir_all(&static_dir).unwrap();
    let saved: Vec<(&str, Option<String>)> = [
        "LEDGER_DIR",
        "FILES_DIR",
        "STATIC_DIR",
        "APP_ORIGIN",
        "TURNSTILE_SITE_KEY",
        "TURNSTILE_SECRET",
    ]
    .iter()
    .map(|k| (*k, std::env::var(k).ok()))
    .collect();

    std::env::set_var("LEDGER_DIR", dir.join("ledger"));
    std::env::set_var("FILES_DIR", dir.join("files"));
    std::env::set_var("STATIC_DIR", &static_dir);
    std::env::set_var("APP_ORIGIN", "https://timesheet.example.com");
    std::env::set_var("TURNSTILE_SITE_KEY", "site-key-should-never-appear");
    std::env::set_var("TURNSTILE_SECRET", "secret-should-never-appear");

    let cfg = AppConfig::from_env().expect("config from env");
    for (k, v) in saved {
        match v {
            Some(val) => std::env::set_var(k, val),
            None => std::env::remove_var(k),
        }
    }
    AppState::open(cfg).expect("open state")
}

fn header_ci<'a>(resp: &'a Response, name: &str) -> Option<&'a str> {
    resp.headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

#[test]
fn get_probe_returns_identity_version_cors_and_no_sensitive_fields() {
    let dir = temp_dir("get");
    let state = make_state(&dir);

    let mut headers = BTreeMap::new();
    headers.insert("origin".into(), "http://192.168.1.50:8080".into());
    let req = Request {
        method: "GET".into(),
        path: "/api/probe".into(),
        query: BTreeMap::new(),
        headers,
        body: Vec::new(),
        cookies: BTreeMap::new(),
        peer_ip: "192.168.1.50".into(),
    };

    let resp = routes::dispatch(&state, &req);
    assert_eq!(resp.status, 200);
    assert_eq!(header_ci(&resp, "Cache-Control"), Some("no-store"));
    assert_eq!(header_ci(&resp, "Access-Control-Allow-Origin"), Some("*"));
    assert_eq!(
        header_ci(&resp, "Access-Control-Allow-Methods"),
        Some("GET, HEAD, OPTIONS")
    );
    assert_eq!(header_ci(&resp, "Access-Control-Allow-Credentials"), None);
    assert!(resp.cookies.is_empty());

    let body_text = String::from_utf8(resp.body).unwrap();
    assert!(!body_text.contains("secret-should-never-appear"));
    assert!(!body_text.contains("site-key-should-never-appear"));
    assert!(!body_text.contains("timesheet.example.com"));

    let json = parse_json(&body_text).unwrap();
    let obj = json.as_object().expect("json object");
    assert_eq!(obj.len(), 4, "probe payload must contain exactly 4 keys: {body_text}");
    assert_eq!(
        json.get("service").and_then(JsonValue::as_str),
        Some("client-timesheet")
    );
    assert_eq!(json.get("ok").and_then(JsonValue::as_bool), Some(true));
    assert_eq!(
        json.get("version").and_then(JsonValue::as_str),
        Some(env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(
        json.get("apiVersion").and_then(JsonValue::as_str),
        Some("2.8.2")
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn options_probe_returns_204_with_cors_preflight_headers() {
    let dir = temp_dir("opt");
    let state = make_state(&dir);

    let mut headers = BTreeMap::new();
    headers.insert("origin".into(), "capacitor://localhost".into());
    let req = Request {
        method: "OPTIONS".into(),
        path: "/api/probe".into(),
        query: BTreeMap::new(),
        headers,
        body: Vec::new(),
        cookies: BTreeMap::new(),
        peer_ip: "127.0.0.1".into(),
    };

    let resp = routes::dispatch(&state, &req);
    assert_eq!(resp.status, 204);
    assert!(resp.body.is_empty());
    assert_eq!(header_ci(&resp, "Cache-Control"), Some("no-store"));
    assert_eq!(header_ci(&resp, "Access-Control-Allow-Origin"), Some("*"));
    assert_eq!(
        header_ci(&resp, "Access-Control-Allow-Methods"),
        Some("GET, HEAD, OPTIONS")
    );
    assert_eq!(header_ci(&resp, "Access-Control-Allow-Credentials"), None);

    let _ = fs::remove_dir_all(&dir);
}
