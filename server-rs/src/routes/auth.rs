//! Auth, session, TOTP enrollment/verification, and recovery-code routes.

use ledger_store::{Row, Value};

use crate::crypto::{
    base32_encode, csrf_token_for, generate_recovery_codes, hash_password, new_id, normalize_code,
    random_bytes, sha256_hex, verify_password, verify_totp,
};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{
    row_i64, row_str, to_session_user_json, user_mfa_methods, AppState,
};
use crate::time::now_iso;

const ALL_STATES: &[&str] = &["mfa_pending", "enroll_required", "active"];

pub fn get_session(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, ALL_STATES)?;
    let methods = if authed.state == "mfa_pending" {
        let store = state.lock_store();
        user_mfa_methods(&store, row_str(&authed.user, "id")).1
    } else {
        Vec::new()
    };
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &authed.session_id_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("state", JsonValue::from(authed.state)),
            ("methods", JsonValue::Array(methods)),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    ))
}

pub fn post_register(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let raw_code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("code"))?;
    let email = json
        .get("email")
        .and_then(JsonValue::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.contains('@') && s.len() <= 254)
        .ok_or_else(|| ApiError::validation("email"))?;
    let display_name = json
        .get("displayName")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 200)
        .ok_or_else(|| ApiError::validation("displayName"))?;
    let password = json
        .get("password")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("password"))?;
    if password.len() < 12 || password.len() > 128 || password.eq_ignore_ascii_case(&email) {
        return Err(ApiError::new("weak_password"));
    }
    let timezone = json
        .get("timezone")
        .and_then(JsonValue::as_str)
        .unwrap_or("Europe/London");

    let code_hash = sha256_hex(normalize_code(raw_code).as_bytes());
    let now = now_iso();

    let mut store = state.lock_store();
    let codes = store
        .query_index_eq("registration_codes", "codes_hash_uniq", &[Value::Text(code_hash)])
        .map_err(|_| ApiError::new("internal_error"))?;
    let mut code_row = codes
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::new("invalid_code"))?;

    if !row_str(&code_row, "used_at").is_empty()
        || !row_str(&code_row, "revoked_at").is_empty()
        || row_str(&code_row, "expires_at") <= now.as_str()
    {
        return Err(ApiError::new("invalid_code"));
    }
    let target_email = row_str(&code_row, "target_email");
    if !target_email.is_empty() && target_email != email {
        return Err(ApiError::new("invalid_code"));
    }

    let role = row_str(&code_row, "role").to_string();
    let mfa_required = if role == "admin" { 1i64 } else { 0i64 };
    let uid = new_id();
    let mut user = Row::new();
    user.insert("id".into(), Value::Text(uid.clone()));
    user.insert("email".into(), Value::Text(email));
    user.insert("display_name".into(), Value::Text(display_name.to_string()));
    user.insert("role".into(), Value::Text(role.clone()));
    user.insert("status".into(), Value::Text("active".into()));
    user.insert("password_hash".into(), Value::Text(hash_password(password)));
    user.insert("timezone".into(), Value::Text(timezone.to_string()));
    user.insert("locale".into(), Value::Text("zh-CN".into()));
    user.insert("session_timeout_hours".into(), Value::Null);
    user.insert("mfa_required".into(), Value::Int(mfa_required));
    user.insert("created_at".into(), Value::Text(now.clone()));
    user.insert("updated_at".into(), Value::Text(now.clone()));

    code_row.insert("used_at".into(), Value::Text(now));
    code_row.insert("target_user_id".into(), Value::Text(uid.clone()));

    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("users", user.clone()) {
            return match e {
                ledger_store::Error::ConstraintViolation { constraint, .. }
                    if constraint == "users_email_live" =>
                {
                    Err(ApiError::new("email_taken"))
                }
                _ => Err(ApiError::new("internal_error")),
            };
        }
        tx.put_row("registration_codes", code_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let session_state = if mfa_required == 1 {
        "enroll_required"
    } else {
        "active"
    };
    let (_raw, id_hash, cookie) = state.create_session(&mut store, &user, session_state)?;
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &id_hash);
    state.append_audit(
        &mut store,
        Some(&uid),
        "auth.registered",
        "user",
        &uid,
        JsonValue::obj(vec![("role", JsonValue::from(role))]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![
            ("state", JsonValue::from(session_state)),
            (
                "session",
                JsonValue::obj(vec![
                    ("state", JsonValue::from(session_state)),
                    ("csrfToken", JsonValue::from(csrf.clone())),
                ]),
            ),
            ("user", to_session_user_json(&user)),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

pub fn post_login(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let email = json
        .get("email")
        .and_then(JsonValue::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .ok_or_else(|| ApiError::validation("email"))?;
    let password = json
        .get("password")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("password"))?;

    let mut store = state.lock_store();
    let users = store
        .query_index_eq("users", "users_email_live", &[Value::Text(email)])
        .map_err(|_| ApiError::new("internal_error"))?;
    let user = users
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::new("invalid_credentials"))?;
    if row_str(&user, "status") != "active"
        || !verify_password(password, row_str(&user, "password_hash"))
    {
        return Err(ApiError::new("invalid_credentials"));
    }

    let uid = row_str(&user, "id").to_string();
    let (enrolled, methods) = user_mfa_methods(&store, &uid);
    let required = row_i64(&user, "mfa_required").unwrap_or(0) == 1;
    let sess_state = if enrolled {
        "mfa_pending"
    } else if required {
        "enroll_required"
    } else {
        "active"
    };

    let (_raw, id_hash, cookie) = state.create_session(&mut store, &user, sess_state)?;
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &id_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("state", JsonValue::from(sess_state)),
            (
                "methods",
                JsonValue::Array(if sess_state == "mfa_pending" {
                    methods
                } else {
                    Vec::new()
                }),
            ),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

pub fn post_logout(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, ALL_STATES)?;
    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    let _ = tx.delete_row("sessions", &[Value::Text(authed.session_id_hash)]);
    let _ = tx.commit();
    Ok(Response::json(200, &JsonValue::obj(vec![("ok", JsonValue::Bool(true))]))
        .with_cookie(state.clear_session_cookie()))
}

pub fn post_totp_enroll(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["enroll_required", "active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let email = row_str(&authed.user, "email").to_string();
    let secret = base32_encode(&random_bytes(20));

    let mut row = Row::new();
    row.insert("user_id".into(), Value::Text(uid));
    row.insert("secret_b32".into(), Value::Text(secret.clone()));
    row.insert("confirmed_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now_iso()));

    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("user_totp", row)
        .map_err(|_| ApiError::new("internal_error"))?;
    tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();

    let otpauth_url = format!(
        "otpauth://totp/{}:{email}?secret={secret}&issuer={}",
        state.config.app_name, state.config.app_name
    );
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("secret", JsonValue::from(secret)),
            ("otpauthUrl", JsonValue::from(otpauth_url)),
        ]),
    ))
}

pub fn post_totp_confirm(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["enroll_required", "active"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("code"))?;

    let uid = row_str(&authed.user, "id").to_string();
    let now_secs = crate::time::now_unix_secs() as u64;
    let now = now_iso();

    let mut store = state.lock_store();
    let mut totp_row = store
        .get_row("user_totp", &[Value::Text(uid.clone())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    if !verify_totp(row_str(&totp_row, "secret_b32"), code, now_secs) {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    totp_row.insert("confirmed_at".into(), Value::Text(now.clone()));
    let recovery_codes = generate_recovery_codes();
    {
        let mut tx = store.begin_write();
        tx.put_row("user_totp", totp_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        for rc in &recovery_codes {
            let mut r = Row::new();
            r.insert("id".into(), Value::Text(new_id()));
            r.insert("user_id".into(), Value::Text(uid.clone()));
            r.insert(
                "code_hash".into(),
                Value::Text(sha256_hex(normalize_code(rc).as_bytes())),
            );
            r.insert("used_at".into(), Value::Null);
            tx.put_row("recovery_codes", r)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        // Rotate session: delete old semi-session and issue fresh active session.
        let _ = tx.delete_row("sessions", &[Value::Text(authed.session_id_hash)]);
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let (_raw, new_hash, cookie) = state.create_session(&mut store, &authed.user, "active")?;
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &new_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("confirmedAt", JsonValue::from(now)),
            (
                "recoveryCodes",
                JsonValue::Array(recovery_codes.into_iter().map(JsonValue::from).collect()),
            ),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

pub fn post_totp_verify(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["mfa_pending"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("code"))?;

    let uid = row_str(&authed.user, "id").to_string();
    let now_secs = crate::time::now_unix_secs() as u64;

    let mut store = state.lock_store();
    let totp_row = store
        .get_row("user_totp", &[Value::Text(uid)])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    if row_str(&totp_row, "confirmed_at").is_empty()
        || !verify_totp(row_str(&totp_row, "secret_b32"), code, now_secs)
    {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    {
        let mut tx = store.begin_write();
        let _ = tx.delete_row("sessions", &[Value::Text(authed.session_id_hash)]);
        let _ = tx.commit();
    }
    let (_raw, new_hash, cookie) = state.create_session(&mut store, &authed.user, "active")?;
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &new_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("state", JsonValue::from("active")),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

pub fn post_recovery_verify(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["mfa_pending"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("code"))?;
    let want_hash = sha256_hex(normalize_code(code).as_bytes());
    let uid = row_str(&authed.user, "id").to_string();

    let mut store = state.lock_store();
    let rows = store
        .query_index_eq("recovery_codes", "recovery_user_idx", &[Value::Text(uid)])
        .map_err(|_| ApiError::new("internal_error"))?;
    let mut matched = rows
        .into_iter()
        .find(|r| row_str(r, "used_at").is_empty() && row_str(r, "code_hash") == want_hash)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    matched.insert("used_at".into(), Value::Text(now_iso()));
    {
        let mut tx = store.begin_write();
        tx.put_row("recovery_codes", matched)
            .map_err(|_| ApiError::new("internal_error"))?;
        let _ = tx.delete_row("sessions", &[Value::Text(authed.session_id_hash)]);
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    let (_raw, new_hash, cookie) = state.create_session(&mut store, &authed.user, "active")?;
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &new_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("state", JsonValue::from("active")),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}
