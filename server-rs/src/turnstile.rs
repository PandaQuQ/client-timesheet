//! Cloudflare Turnstile server-side verification (matches `server/auth/turnstile.ts`).
//!
//! Fail-closed on missing secret, network error, 5s timeout, non-200 status,
//! `success !== true`, or `hostname` mismatch with `APP_ORIGIN`.

use std::io::Write;
use std::process::{Command, Stdio};

use crate::json::{parse_json, JsonValue};

/// Extract the lowercase hostname (without port) from `APP_ORIGIN`.
pub fn origin_hostname(app_origin: &str) -> Option<String> {
    let rest = app_origin
        .strip_prefix("https://")
        .or_else(|| app_origin.strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.is_empty() {
        return None;
    }
    let host = if authority.starts_with('[') {
        authority.split(']').next()?.trim_start_matches('[')
    } else {
        authority.split(':').next()?
    };
    if host.is_empty() {
        None
    } else {
        Some(host.to_ascii_lowercase())
    }
}

/// Verify a Turnstile token against Cloudflare's `siteverify` endpoint.
/// Passes secrets via stdin (`curl --config -`) so `TURNSTILE_SECRET` never appears in argv.
pub fn verify_turnstile(
    secret: &str,
    expected_host: &str,
    token: &str,
    remote_ip: &str,
    verify_url: Option<&str>,
) -> bool {
    let secret = secret.trim();
    let token = token.trim();
    if secret.is_empty() || token.is_empty() || expected_host.is_empty() {
        return false;
    }
    let url = verify_url.unwrap_or("https://challenges.cloudflare.com/turnstile/v0/siteverify");

    let mut child = match Command::new("curl")
        .args(["-sS", "--max-time", "5", "-X", "POST", "--config", "-", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return false,
    };

    if let Some(mut stdin) = child.stdin.take() {
        let form = format!(
            "data-urlencode = \"secret={}\"\ndata-urlencode = \"response={}\"\ndata-urlencode = \"remoteip={}\"\n",
            escape_curl_cfg(secret),
            escape_curl_cfg(token),
            escape_curl_cfg(remote_ip),
        );
        if stdin.write_all(form.as_bytes()).is_err() {
            return false;
        }
    }

    let output = match child.wait_with_output() {
        Ok(o) if o.status.success() => o,
        _ => return false,
    };
    let body = match std::str::from_utf8(&output.stdout) {
        Ok(s) => s,
        Err(_) => return false,
    };
    validate_siteverify_json(body, expected_host)
}

/// Pure JSON validator for Turnstile `siteverify` response (also unit-testable without network).
pub fn validate_siteverify_json(body: &str, expected_host: &str) -> bool {
    let Ok(json) = parse_json(body) else {
        return false;
    };
    let success = matches!(json.get("success"), Some(JsonValue::Bool(true)));
    if !success {
        return false;
    }
    let Some(host) = json.get("hostname").and_then(JsonValue::as_str) else {
        return false;
    };
    host.eq_ignore_ascii_case(expected_host)
}

fn escape_curl_cfg(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\r', '\n'], "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_turnstile_json_and_hostname() {
        assert_eq!(
            origin_hostname("https://timesheet.example.com:8443/path"),
            Some("timesheet.example.com".into())
        );
        assert!(validate_siteverify_json(
            r#"{"success":true,"hostname":"timesheet.example.com"}"#,
            "timesheet.example.com"
        ));
        assert!(!validate_siteverify_json(
            r#"{"success":true,"hostname":"evil.example"}"#,
            "timesheet.example.com"
        ));
        assert!(!validate_siteverify_json(
            r#"{"success":false,"hostname":"timesheet.example.com"}"#,
            "timesheet.example.com"
        ));
        assert!(!validate_siteverify_json("not-json", "timesheet.example.com"));
    }
}
