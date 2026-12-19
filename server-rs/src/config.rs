//! Server configuration loaded from environment variables (matches `server/config.ts`).

use std::env;
use std::path::PathBuf;

use crate::crypto::random_hex;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub production: bool,
    pub host: String,
    pub port: u16,
    pub app_name: String,
    pub app_origin: String,
    pub csrf_hmac_key: Vec<u8>,
    pub turnstile_site_key: String,
    pub app_download_url: Option<String>,
    pub data_dir: PathBuf,
    pub files_dir: PathBuf,
    pub static_dir: PathBuf,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let production = env::var("NODE_ENV").ok().as_deref() == Some("production");
        let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
        let port = env::var("PORT")
            .ok()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(8787);
        let app_name = env::var("APP_NAME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "工时账本".into());
        let app_origin = env::var("APP_ORIGIN")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("http://{host}:{port}"))
            .trim_end_matches('/')
            .to_string();
        if production && !app_origin.starts_with("https://") {
            return Err("APP_ORIGIN must be https in production".into());
        }
        let csrf_key = match env::var("CSRF_HMAC_KEY") {
            Ok(v) if v.trim().len() >= 32 => v.trim().as_bytes().to_vec(),
            _ if production => return Err("CSRF_HMAC_KEY is required in production".into()),
            _ => random_hex(32).into_bytes(),
        };
        let data_dir = env::var("LEDGER_DIR")
            .or_else(|_| env::var("DATABASE_PATH").map(|p| format!("{p}.ledger")))
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("data/ledger"));
        let files_dir = env::var("FILES_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("files"));
        let static_dir = env::var("STATIC_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("dist"));

        Ok(Self {
            production,
            host,
            port,
            app_name,
            app_origin,
            csrf_hmac_key: csrf_key,
            turnstile_site_key: env::var("TURNSTILE_SITE_KEY").unwrap_or_default(),
            app_download_url: parse_app_download_url(env::var("APP_DOWNLOAD_URL").ok().as_deref()),
            data_dir,
            files_dir,
            static_dir,
        })
    }

    pub fn session_cookie_name(&self) -> &'static str {
        if self.production {
            "__Host-sid"
        } else {
            "sid"
        }
    }
}

/// Allow only clean `https://` URLs with a non-empty host and no userinfo/whitespace/control chars.
pub fn parse_app_download_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty()
        || !trimmed.starts_with("https://")
        || trimmed
            .bytes()
            .any(|b| b <= 0x20 || b == 0x7f || b == b'\\')
    {
        return None;
    }
    let rest = &trimmed["https://".len()..];
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let host = authority.split(':').next().unwrap_or("");
    if host.is_empty() {
        return None;
    }
    Some(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::parse_app_download_url;

    #[test]
    fn validates_https_only_app_download_url() {
        assert_eq!(parse_app_download_url(None), None);
        assert_eq!(parse_app_download_url(Some("")), None);
        assert_eq!(parse_app_download_url(Some("   ")), None);
        assert_eq!(parse_app_download_url(Some("http://example.com/app.apk")), None);
        assert_eq!(parse_app_download_url(Some("javascript:alert(1)")), None);
        assert_eq!(parse_app_download_url(Some("https://user:pass@example.com/app.apk")), None);
        assert_eq!(parse_app_download_url(Some("https://example.com/app.apk\nX")), None);
        assert_eq!(parse_app_download_url(Some("https://")), None);
        assert_eq!(
            parse_app_download_url(Some("  https://github.com/PandaQuQ/client-timesheet/releases/latest/download/app.apk  ")),
            Some("https://github.com/PandaQuQ/client-timesheet/releases/latest/download/app.apk".into())
        );
    }
}
