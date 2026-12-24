//! Contract v2.1: GET /api/config download URLs (harmonyDownloadUrl, ubuntuDownloadUrl)
//! and install-package downloads (.apk / .hap / .click) served from STATIC_DIR.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use timesheet_server::config::{parse_app_download_url, AppConfig};
use timesheet_server::crypto::sha256_bytes;
use timesheet_server::http::{Request, Response};
use timesheet_server::json::parse_json;
use timesheet_server::routes::dispatch;
use timesheet_server::state::AppState;

/// Environment variables are process-wide; serialize tests that change them.
static ENV_LOCK: Mutex<()> = Mutex::new(());


fn unique_dir(prefix: &str) -> PathBuf {
    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("{prefix}-{}-{n}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hdr<'a>(r: &'a Response, name: &str) -> Option<&'a str> {
    r.headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn get(state: &AppState, path: &str) -> Response {
    dispatch(
        state,
        &Request {
            method: "GET".into(),
            path: path.into(),
            query: Default::default(),
            headers: Default::default(),
            body: Vec::new(),
            cookies: Default::default(),
            peer_ip: "127.0.0.1".into(),
        },
    )
}

fn config_from_env_in(dir: &Path) -> AppConfig {
    let saved: Vec<(&str, Option<String>)> = ["LEDGER_DIR", "DATA_DIR", "FILES_DIR", "STATIC_DIR"]
        .iter()
        .map(|k| (*k, std::env::var(k).ok()))
        .collect();
    std::env::set_var("LEDGER_DIR", dir.join("ledger"));
    std::env::set_var("FILES_DIR", dir.join("files"));
    std::env::set_var("STATIC_DIR", dir.join("static"));
    let cfg = AppConfig::from_env().expect("config from env");
    for (k, v) in saved {
        match v {
            Some(v) => std::env::set_var(k, v),
            None => std::env::remove_var(k),
        }
    }
    cfg
}

fn set_or_remove(key: &str, value: Option<&str>) {
    match value {
        Some(v) => std::env::set_var(key, v),
        None => std::env::remove_var(key),
    }
}

fn config_body(state: &AppState) -> serde_like::Obj {
    let r = get(state, "/api/config");
    assert_eq!(r.status, 200);
    serde_like::Obj(String::from_utf8(r.body.clone()).unwrap())
}

/// Minimal JSON field reader for the flat /api/config object (string or null).
mod serde_like {
    pub struct Obj(pub String);
    impl Obj {
        pub fn field(&self, name: &str) -> Option<Option<String>> {
            let key = format!("\"{name}\":");
            let start = self.0.find(&key)? + key.len();
            let rest = self.0[start..].trim_start();
            if rest.starts_with("null") {
                return Some(None);
            }
            let rest = rest.strip_prefix('"')?;
            let end = rest.find('"')?;
            Some(Some(rest[..end].to_string()))
        }
    }
}

#[test]
fn download_url_parser_matches_app_download_url_rules() {
    for bad in [
        None,
        Some(""),
        Some("   "),
        Some("http://timesheet.example.com/download/a.hap"),
        Some("javascript:alert(1)"),
        Some("https://user:pass@timesheet.example.com/a.hap"),
        Some("https://timesheet.example.com/a.hap\nX"),
        Some("https://"),
        Some("/download/a.click"),
    ] {
        assert_eq!(parse_app_download_url(bad), None, "{bad:?}");
    }
    assert_eq!(
        parse_app_download_url(Some(" https://timesheet.example.com/download/a.hap ")),
        Some("https://timesheet.example.com/download/a.hap".into())
    );
}

#[test]
fn config_reads_harmony_and_ubuntu_download_urls_from_env() {
    let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = unique_dir("ct-dl-env");
    let saved = ["APP_DOWNLOAD_URL", "HARMONY_DOWNLOAD_URL", "UBUNTU_DOWNLOAD_URL"]
        .map(|k| (k, std::env::var(k).ok()));

    let cases: [(Option<&str>, Option<&str>, Option<&str>); 5] = [
        (
            Some("https://timesheet.example.com/download/uksev-timesheet.apk"),
            Some("https://timesheet.example.com/download/entry-default-signed.hap"),
            Some("https://timesheet.example.com/download/uksev.timesheet_2.0.0_all.click"),
        ),
        (Some("https://timesheet.example.com/app.apk"), None, None),
        (
            None,
            Some("http://timesheet.example.com/a.hap"),
            Some("https://u:p@timesheet.example.com/a.click"),
        ),
        (Some("http://insecure.example/app.apk"), Some(""), Some("javascript:alert(1)")),
        (None, None, None),
    ];
    for (app, harmony, ubuntu) in cases {
        set_or_remove("APP_DOWNLOAD_URL", app);
        set_or_remove("HARMONY_DOWNLOAD_URL", harmony);
        set_or_remove("UBUNTU_DOWNLOAD_URL", ubuntu);
        let cfg = config_from_env_in(&dir);
        let state = AppState::open(cfg).unwrap();
        let body = config_body(&state);
        let expect = |v: Option<&str>| parse_app_download_url(v);
        assert_eq!(body.field("appDownloadUrl"), Some(expect(app)), "app {app:?}");
        assert_eq!(
            body.field("harmonyDownloadUrl"),
            Some(expect(harmony)),
            "harmony {harmony:?}"
        );
        assert_eq!(
            body.field("ubuntuDownloadUrl"),
            Some(expect(ubuntu)),
            "ubuntu {ubuntu:?}"
        );
    }

    for (k, v) in saved {
        set_or_remove(k, v.as_deref());
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn config_returns_fields_set_on_state_and_keeps_app_download_url() {
    let dir = unique_dir("ct-dl-state");
    let mut cfg = {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        for k in ["APP_DOWNLOAD_URL", "HARMONY_DOWNLOAD_URL", "UBUNTU_DOWNLOAD_URL"] {
            std::env::remove_var(k);
        }
        config_from_env_in(&dir)
    };
    cfg.app_download_url = Some("https://timesheet.example.com/download/app.apk".into());
    cfg.harmony_download_url = Some("https://timesheet.example.com/download/app.hap".into());
    cfg.ubuntu_download_url = None;
    let state = AppState::open(cfg).unwrap();
    let r = get(&state, "/api/config");
    let json = parse_json(std::str::from_utf8(&r.body).unwrap()).unwrap();
    let text = json.to_json_string();
    assert!(text.contains("\"appDownloadUrl\":\"https://timesheet.example.com/download/app.apk\""), "{text}");
    assert!(text.contains("\"harmonyDownloadUrl\":\"https://timesheet.example.com/download/app.hap\""), "{text}");
    assert!(text.contains("\"ubuntuDownloadUrl\":null"), "{text}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn install_packages_download_with_headers_and_exact_bytes() {
    let dir = unique_dir("ct-dl-static");
    let static_dir = dir.join("static");
    fs::create_dir_all(static_dir.join("download")).unwrap();
    // Temporary stand-in for the signed APK: ZIP local-file header followed by binary bytes.
    let apk: Vec<u8> = b"PK\x03\x04"
        .iter()
        .copied()
        .chain((0u16..4096).map(|i| (i.wrapping_mul(31) % 256) as u8))
        .collect();
    let apk_sha256 = hex(&sha256_bytes(&apk));
    fs::write(static_dir.join("download/uksev-timesheet.apk"), &apk).unwrap();
    fs::write(static_dir.join("download/entry-default-signed.hap"), b"hap-bytes").unwrap();
    fs::write(static_dir.join("download/uksev.click"), b"click-bytes").unwrap();
    fs::write(static_dir.join("manifest.webmanifest"), b"{}").unwrap();
    fs::write(dir.join("secret.apk"), b"outside").unwrap();

    let mut cfg = {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        config_from_env_in(&dir)
    };
    cfg.static_dir = static_dir;
    let state = AppState::open(cfg).unwrap();

    let r = get(&state, "/download/uksev-timesheet.apk");
    assert_eq!(r.status, 200);
    assert_eq!(hdr(&r, "content-type"), Some("application/vnd.android.package-archive"));
    assert_eq!(
        hdr(&r, "content-disposition"),
        Some("attachment; filename=\"uksev-timesheet.apk\"")
    );
    assert_eq!(r.body, apk);
    assert_eq!(hex(&sha256_bytes(&r.body)), apk_sha256);

    let h = get(&state, "/download/entry-default-signed.hap");
    assert_eq!(h.status, 200);
    assert_eq!(hdr(&h, "content-type"), Some("application/octet-stream"));
    assert_eq!(
        hdr(&h, "content-disposition"),
        Some("attachment; filename=\"entry-default-signed.hap\"")
    );
    assert_eq!(h.body, b"hap-bytes");

    let c = get(&state, "/download/uksev.click");
    assert_eq!(c.status, 200);
    assert_eq!(hdr(&c, "content-type"), Some("application/octet-stream"));
    assert_eq!(
        hdr(&c, "content-disposition"),
        Some("attachment; filename=\"uksev.click\"")
    );

    let m = get(&state, "/manifest.webmanifest");
    assert_eq!(m.status, 200);
    assert_eq!(hdr(&m, "content-disposition"), None);

    for bad in [
        "/download/../secret.apk",
        "/download/%2e%2e/secret.apk",
        "/../secret.apk",
        "/download/missing.apk",
    ] {
        let t = get(&state, bad);
        assert_eq!(t.status, 404, "{bad}");
        assert_ne!(t.body, b"outside");
    }
    let _ = fs::remove_dir_all(&dir);
}
