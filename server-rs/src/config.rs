//! Server configuration loaded from environment variables (matches `server/config.ts`).

use std::env;
use std::path::PathBuf;

use crate::crypto::{base64url_encode, decode_key_32, random_hex};
use crate::trusted_proxies::TrustedProxies;
use crate::turnstile::origin_hostname;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub production: bool,
    pub host: String,
    pub port: u16,
    pub app_name: String,
    pub app_origin: String,
    pub csrf_hmac_key: Vec<u8>,
    pub totp_enc_key: [u8; 32],
    pub turnstile_site_key: String,
    pub turnstile_secret: Option<String>,
    pub turnstile_verify_url: Option<String>,
    pub trusted_proxies: TrustedProxies,
    pub webauthn_rp_id: String,
    pub webauthn_rp_name: String,
    /// Optional Android APK package name for Digital Asset Links (`ANDROID_APK_PACKAGE`).
    pub android_apk_package: Option<String>,
    /// Optional Android APK signing cert SHA-256 fingerprints (`ANDROID_APK_SHA256`, normalized `XX:XX:...`).
    pub android_apk_sha256: Vec<String>,
    pub app_download_url: Option<String>,
    /// Signed HarmonyOS NEXT HAP download URL (HARMONY_DOWNLOAD_URL), contract v2.1.
    pub harmony_download_url: Option<String>,
    /// Ubuntu Touch .click package download URL (UBUNTU_DOWNLOAD_URL), contract v2.1.
    pub ubuntu_download_url: Option<String>,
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
            .unwrap_or_else(|| "MKPM 账本".into());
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
        let totp_enc_key = match env::var("TOTP_ENC_KEY") {
            Ok(v) if !v.trim().is_empty() => decode_key_32(&v)
                .ok_or_else(|| "TOTP_ENC_KEY must decode to 32 bytes (64 hex chars or base64)".to_string())?,
            _ => {
                if production {
                    eprintln!("[timesheet-server] warning: TOTP_ENC_KEY not set; deriving fallback key from CSRF_HMAC_KEY");
                }
                crate::crypto::sha256_bytes(&csrf_key)
            }
        };
        let turnstile_site_key = env::var("TURNSTILE_SITE_KEY").unwrap_or_default();
        let turnstile_secret = env::var("TURNSTILE_SECRET")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if !turnstile_site_key.trim().is_empty() && turnstile_secret.is_none() {
            return Err("TURNSTILE_SECRET is required when TURNSTILE_SITE_KEY is set".into());
        }
        let turnstile_verify_url = env::var("TURNSTILE_VERIFY_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let trusted_proxies_raw =
            env::var("TRUSTED_PROXIES").unwrap_or_else(|_| "127.0.0.1,::1".into());
        let trusted_proxies = TrustedProxies::parse(&trusted_proxies_raw)?;

        let webauthn_rp_id = match env::var("WEBAUTHN_RP_ID") {
            Ok(v) if !v.trim().is_empty() => v.trim().to_string(),
            _ => match origin_hostname(&app_origin) {
                Some(host) => {
                    if production {
                        eprintln!(
                            "[timesheet-server] warning: WEBAUTHN_RP_ID not set; deriving {host} from APP_ORIGIN"
                        );
                    }
                    host
                }
                None if production => {
                    return Err("WEBAUTHN_RP_ID is required when APP_ORIGIN has no hostname".into());
                }
                None => "localhost".into(),
            },
        };
        let webauthn_rp_name = env::var("WEBAUTHN_RP_NAME")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| app_name.clone());
        let android_apk_package =
            parse_android_package_name(env::var("ANDROID_APK_PACKAGE").ok().as_deref())?;
        let android_apk_sha256 =
            parse_android_sha256_list(env::var("ANDROID_APK_SHA256").ok().as_deref())?;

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
            totp_enc_key,
            turnstile_site_key,
            turnstile_secret,
            turnstile_verify_url,
            trusted_proxies,
            webauthn_rp_id,
            webauthn_rp_name,
            android_apk_package,
            android_apk_sha256,
            app_download_url: parse_app_download_url(env::var("APP_DOWNLOAD_URL").ok().as_deref()),
            harmony_download_url: parse_app_download_url(
                env::var("HARMONY_DOWNLOAD_URL").ok().as_deref(),
            ),
            ubuntu_download_url: parse_app_download_url(
                env::var("UBUNTU_DOWNLOAD_URL").ok().as_deref(),
            ),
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

    /// Returns every origin accepted in WebAuthn `clientDataJSON.origin`:
    /// the web `APP_ORIGIN` plus `android:apk-key-hash:<base64url_nopad>` for each configured APK SHA-256.
    pub fn allowed_webauthn_origins(&self) -> Vec<String> {
        let mut out = Vec::with_capacity(1 + self.android_apk_sha256.len());
        out.push(self.app_origin.clone());
        for fp in &self.android_apk_sha256 {
            if let Some(origin) = android_apk_key_hash_origin(fp) {
                out.push(origin);
            }
        }
        out
    }

    pub fn is_allowed_webauthn_origin(&self, origin: &str) -> bool {
        if origin == self.app_origin {
            return true;
        }
        self.android_apk_sha256
            .iter()
            .filter_map(|fp| android_apk_key_hash_origin(fp))
            .any(|allowed| allowed == origin)
    }
}

pub fn parse_android_package_name(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = raw else { return Ok(None) };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > 255 || !trimmed.contains('.') {
        return Err("ANDROID_APK_PACKAGE must be a valid Android package name".into());
    }
    for seg in trimmed.split('.') {
        let mut chars = seg.chars();
        let Some(first) = chars.next() else {
            return Err("ANDROID_APK_PACKAGE contains an empty segment".into());
        };
        if !first.is_ascii_alphabetic()
            || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err("ANDROID_APK_PACKAGE contains invalid characters".into());
        }
    }
    Ok(Some(trimmed.to_string()))
}

pub fn normalize_android_sha256(raw: &str) -> Result<String, String> {
    let hex_only: String = raw
        .chars()
        .filter(|c| !c.is_ascii_whitespace() && *c != ':')
        .collect();
    if hex_only.len() != 64 || !hex_only.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("ANDROID_APK_SHA256 entries must be 32-byte SHA-256 hex fingerprints".into());
    }
    let upper = hex_only.to_ascii_uppercase();
    let mut out = String::with_capacity(95);
    for i in 0..32 {
        if i > 0 {
            out.push(':');
        }
        out.push_str(&upper[i * 2..i * 2 + 2]);
    }
    Ok(out)
}

pub fn parse_android_sha256_list(raw: Option<&str>) -> Result<Vec<String>, String> {
    let Some(raw) = raw else { return Ok(Vec::new()) };
    let mut out = Vec::new();
    for part in raw.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let norm = normalize_android_sha256(trimmed)?;
        if !out.contains(&norm) {
            out.push(norm);
        }
    }
    Ok(out)
}

/// Convert a SHA-256 hex fingerprint (colon-separated or plain 64 hex chars) into
/// `android:apk-key-hash:<base64url_nopad>` as sent by Android Credential Manager / WebAuthn.
pub fn android_apk_key_hash_origin(fingerprint: &str) -> Option<String> {
    let hex_only: String = fingerprint
        .chars()
        .filter(|c| !c.is_ascii_whitespace() && *c != ':')
        .collect();
    if hex_only.len() != 64 {
        return None;
    }
    let mut bytes = [0u8; 32];
    for i in 0..32 {
        bytes[i] = u8::from_str_radix(&hex_only[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(format!("android:apk-key-hash:{}", base64url_encode(&bytes)))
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
    use super::{android_apk_key_hash_origin, parse_android_package_name, parse_android_sha256_list, parse_app_download_url};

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
            parse_app_download_url(Some("https://github.com/PandaQuQ/client-timesheet/releases/latest")),
            Some("https://github.com/PandaQuQ/client-timesheet/releases/latest".into())
        );
    }

    #[test]
    fn parses_android_apk_package_and_sha256_and_derives_webauthn_origins() {
        assert_eq!(parse_android_package_name(None).unwrap(), None);
        assert_eq!(parse_android_package_name(Some("  ")).unwrap(), None);
        assert_eq!(
            parse_android_package_name(Some("uk.co.uksev.timesheet")).unwrap(),
            Some("uk.co.uksev.timesheet".into())
        );
        assert!(parse_android_package_name(Some("nodot")).is_err());
        assert!(parse_android_package_name(Some("com.bad..pkg")).is_err());

        let fp1 = "aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99";
        let fp2 = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        let list = parse_android_sha256_list(Some(&format!(" {fp1} , {fp2} , {fp1} "))).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(
            list[0],
            "AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99"
        );
        assert_eq!(
            list[1],
            "00:01:02:03:04:05:06:07:08:09:0A:0B:0C:0D:0E:0F:10:11:12:13:14:15:16:17:18:19:1A:1B:1C:1D:1E:1F"
        );
        assert!(parse_android_sha256_list(Some("not-hex")).is_err());

        let origin = android_apk_key_hash_origin(&list[1]).unwrap();
        assert_eq!(origin, "android:apk-key-hash:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
    }
}
