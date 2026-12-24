//! `/api/config`, `/api/me`, and `/api/me/preferences` routes.

use ledger_store::Value;

use crate::crypto::csrf_token_for;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{
    row_i64, row_str, session_ttl_secs, to_preferences_json, to_session_user_json_with_store,
    user_mfa_methods, AppState,
};
use crate::time::{now_iso, now_unix_secs};

const ALLOWED_LOCALES: &[&str] = &["auto", "zh-CN", "zh-HK", "en-GB", "hi", "ur"];

fn optional_url(url: &Option<String>) -> JsonValue {
    match url {
        Some(u) => JsonValue::from(u.clone()),
        None => JsonValue::Null,
    }
}


pub const PROBE_SERVICE: &str = "client-timesheet";
pub const PROBE_API_VERSION: &str = "2.8.2";

pub fn server_version() -> &'static str {
    match option_env!("APP_VERSION") {
        Some(v) if !v.is_empty() => v,
        _ => env!("CARGO_PKG_VERSION"),
    }
}

pub fn get_probe() -> Response {
    Response::json(
        200,
        &JsonValue::obj(vec![
            ("service", JsonValue::from(PROBE_SERVICE)),
            ("ok", JsonValue::Bool(true)),
            ("version", JsonValue::from(server_version())),
            ("apiVersion", JsonValue::from(PROBE_API_VERSION)),
        ]),
    )
    .with_header("Access-Control-Allow-Origin", "*".into())
    .with_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS".into())
    .with_header("Access-Control-Allow-Headers", "Content-Type, Accept".into())
}

pub fn options_probe() -> Response {
    Response::no_content()
        .with_header("Cache-Control", "no-store".into())
        .with_header("Access-Control-Allow-Origin", "*".into())
        .with_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS".into())
        .with_header("Access-Control-Allow-Headers", "Content-Type, Accept".into())
        .with_header("Access-Control-Max-Age", "600".into())
}

pub fn get_config(state: &AppState) -> Response {
    Response::json(
        200,
        &JsonValue::obj(vec![
            ("turnstileSiteKey", JsonValue::from(state.config.turnstile_site_key.clone())),
            ("appName", JsonValue::from(state.config.app_name.clone())),
            (
                "appDownloadUrl",
                match &state.config.app_download_url {
                    Some(u) => JsonValue::from(u.clone()),
                    None => JsonValue::Null,
                },
            ),
            ("harmonyDownloadUrl", optional_url(&state.config.harmony_download_url)),
            ("ubuntuDownloadUrl", optional_url(&state.config.ubuntu_download_url)),
        ]),
    )
}

pub fn get_me(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let store = state.lock_store();
    let uid = row_str(&authed.user, "id");
    let (enrolled, methods) = user_mfa_methods(&store, uid);
    let recovery_codes_remaining = store
        .query_index_eq(
            "recovery_codes",
            "recovery_user_idx",
            &[Value::Text(uid.to_string())],
        )
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "used_at").is_empty())
        .count() as i64;
    let required = row_i64(&authed.user, "mfa_required").unwrap_or(0) == 1;
    let has_clocked_in = store
        .scan_index_range(
            "time_entries",
            "time_entries_user_start",
            &[Value::Text(uid.to_string()), Value::Text(String::new())],
            &[Value::Text(uid.to_string()), Value::Text("\u{10ffff}".into())],
        )
        .map(|v| !v.is_empty())
        .unwrap_or(false);
    let tz = store
        .get_row("settings", &[Value::Text("ledger_timezone".into())])
        .ok()
        .flatten()
        .map(|r| row_str(&r, "value").to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Europe/London".into());

    let body = JsonValue::obj(vec![
        ("user", to_session_user_json_with_store(Some(&store), &authed.user)),
        (
            "csrfToken",
            JsonValue::from(csrf_token_for(
                &state.config.csrf_hmac_key,
                &authed.session_id_hash,
            )),
        ),
        (
            "mfa",
            JsonValue::obj(vec![
                ("required", JsonValue::Bool(required)),
                ("enrolled", JsonValue::Bool(enrolled)),
                ("methods", JsonValue::Array(methods)),
                ("recoveryCodesRemaining", JsonValue::from(recovery_codes_remaining)),
            ]),
        ),
        (
            "onboarding",
            JsonValue::obj(vec![
                ("mfaDone", JsonValue::Bool(enrolled || !required)),
                ("hasClockedIn", JsonValue::Bool(has_clocked_in)),
            ]),
        ),
        ("ledgerTimezone", JsonValue::from(tz)),
        ("preferences", to_preferences_json(&authed.user)),
    ]);
    Ok(Response::json(200, &body))
}

pub fn patch_me_preferences(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json.as_object().ok_or_else(|| ApiError::validation("body"))?;

    let timeout_field = obj.get("sessionTimeoutHours");
    let locale_field = obj.get("locale");
    if timeout_field.is_none() && locale_field.is_none() {
        return Err(ApiError::validation("body"));
    }

    let mut next_user = authed.user.clone();
    let mut timeout_changed = false;
    let mut locale_changed = false;

    if let Some(v) = timeout_field {
        let next_val = if v.is_null() {
            Value::Null
        } else if let Some(h) = v.as_i64() {
            if !(1..=720).contains(&h) {
                return Err(ApiError::validation("sessionTimeoutHours"));
            }
            Value::Int(h)
        } else {
            return Err(ApiError::validation("sessionTimeoutHours"));
        };
        if next_user.get("session_timeout_hours") != Some(&next_val) {
            next_user.insert("session_timeout_hours".into(), next_val);
            timeout_changed = true;
        }
    }

    if let Some(v) = locale_field {
        let loc = v
            .as_str()
            .filter(|s| ALLOWED_LOCALES.contains(s))
            .ok_or_else(|| ApiError::validation("locale"))?;
        let next_val = Value::Text(loc.to_string());
        if next_user.get("locale") != Some(&next_val) {
            next_user.insert("locale".into(), next_val);
            locale_changed = true;
        }
    }

    if timeout_changed || locale_changed {
        let mut store = state.lock_store();
        let uid = row_str(&next_user, "id").to_string();
        next_user.insert("updated_at".into(), Value::Text(now_iso()));
        let sessions = if timeout_changed {
            store
                .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(uid.clone())])
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        let mut tx = store.begin_write();
        tx.put_row("users", next_user.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        if timeout_changed {
            let now = now_unix_secs();
            let ttl = session_ttl_secs(&next_user, "active");
            for mut s in sessions {
                if row_str(&s, "state") == "active" {
                    let created = row_i64(&s, "created_at").unwrap_or(now);
                    s.insert("expires_at".into(), Value::Int(created + ttl));
                    let _ = tx.put_row("sessions", s);
                }
            }
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();

        if timeout_changed {
            state.append_audit(
                &mut store,
                Some(&uid),
                "user.session_timeout_changed",
                "user",
                &uid,
                to_preferences_json(&next_user),
            );
        }
        if locale_changed {
            state.append_audit(
                &mut store,
                Some(&uid),
                "user.locale_changed",
                "user",
                &uid,
                to_preferences_json(&next_user),
            );
        }
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("preferences", to_preferences_json(&next_user))]),
    ))
}

pub fn patch_me(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json.as_object().ok_or_else(|| ApiError::validation("body"))?;

    let display_name_field = obj.get("displayName");
    let timezone_field = obj.get("timezone");
    if display_name_field.is_none() && timezone_field.is_none() {
        return Err(ApiError::validation("body"));
    }

    let next_name: Option<String> = if let Some(v) = display_name_field {
        let s = v
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.chars().count() <= 200)
            .ok_or_else(|| ApiError::validation("displayName"))?;
        Some(s.to_string())
    } else {
        None
    };

    let next_tz: Option<String> = if let Some(v) = timezone_field {
        let s = v
            .as_str()
            .filter(|s| crate::time::is_valid_user_timezone(s))
            .ok_or_else(|| ApiError::validation("timezone"))?;
        Some(s.to_string())
    } else {
        None
    };

    let mut store = state.lock_store();
    let uid = row_str(&authed.user, "id").to_string();
    let mut updated = authed.user.clone();
    let now = now_iso();

    if let Some(ref name) = next_name {
        let norm = name.to_lowercase();
        if norm != row_str(&authed.user, "display_name_norm") {
            let users = store
                .scan_rows("users")
                .map_err(|_| ApiError::new("internal_error"))?;
            for u in users {
                if row_str(&u, "id") != uid
                    && row_str(&u, "status") != "deleted"
                    && (row_str(&u, "display_name_norm") == norm
                        || row_str(&u, "display_name").trim().to_lowercase() == norm)
                {
                    return Err(ApiError::new("display_name_taken"));
                }
            }
        }
        updated.insert("display_name".into(), Value::Text(name.clone()));
        updated.insert("display_name_norm".into(), Value::Text(norm));
    }
    if let Some(ref tz) = next_tz {
        updated.insert("timezone".into(), Value::Text(tz.clone()));
    }
    updated.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("users", updated.clone()) {
            return match e {
                ledger_store::Error::ConstraintViolation { .. } => {
                    Err(ApiError::new("display_name_taken"))
                }
                _ => Err(ApiError::new("internal_error")),
            };
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "user.profile_updated",
        "user",
        &uid,
        JsonValue::obj(vec![
            ("displayName", JsonValue::from(row_str(&updated, "display_name"))),
            ("timezone", JsonValue::from(row_str(&updated, "timezone"))),
        ]),
    );

    let out = to_session_user_json_with_store(Some(&store), &updated);
    Ok(Response::json(200, &out))
}
