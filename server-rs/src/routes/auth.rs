//! Auth, session, TOTP enrollment/verification, and recovery-code routes.

use ledger_store::{Row, Value};

use crate::aes_gcm::{decrypt_totp_secret, encrypt_totp_secret};
use crate::turnstile::{origin_hostname, verify_turnstile};
use crate::crypto::{
    base32_decode, totp_step_matches,
    base32_encode, csrf_token_for, generate_recovery_codes, hash_password, new_id, normalize_code,
    random_bytes, sha256_hex, verify_password,
};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{
    row_i64, row_str, to_session_user_json_with_store, user_mfa_methods, AppState,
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


fn require_turnstile(state: &AppState, req: &Request, json: &JsonValue) -> Result<(), ApiError> {
    let Some(secret) = state.config.turnstile_secret.as_deref() else {
        return Ok(());
    };
    let token = json
        .get("turnstileToken")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let expected_host = origin_hostname(&state.config.app_origin).unwrap_or_default();
    let remote_ip = state.client_ip(req);
    if !verify_turnstile(
        secret,
        &expected_host,
        token,
        &remote_ip,
        state.config.turnstile_verify_url.as_deref(),
    ) {
        return Err(ApiError::new("turnstile_failed"));
    }
    Ok(())
}

fn decrypt_user_totp_secret(state: &AppState, uid: &str, totp_row: &Row) -> Option<Vec<u8>> {
    let secret_enc = row_str(totp_row, "secret_enc");
    if !secret_enc.is_empty() {
        return decrypt_totp_secret(&state.config.totp_enc_key, secret_enc, uid.as_bytes());
    }
    let secret_b32 = row_str(totp_row, "secret_b32");
    if !secret_b32.is_empty() {
        return base32_decode(secret_b32);
    }
    None
}

pub fn post_register(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    require_turnstile(state, req, &json)?;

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
    if row_str(&code_row, "kind") == "password_reset" {
        return Err(ApiError::new("invalid_code"));
    }
    let target_email = row_str(&code_row, "target_email");
    if !target_email.is_empty() && target_email != email {
        return Err(ApiError::new("invalid_code"));
    }

    let role = {
        let r = row_str(&code_row, "preset_role");
        if !r.is_empty() {
            r.to_string()
        } else {
            let r2 = row_str(&code_row, "role");
            if r2.is_empty() {
                "employee".to_string()
            } else {
                r2.to_string()
            }
        }
    };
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
    let preset_pos_id = row_str(&code_row, "preset_position_id");
    user.insert(
        "position_id".into(),
        if preset_pos_id.is_empty() {
            Value::Null
        } else {
            Value::Text(preset_pos_id.to_string())
        },
    );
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
            ("user", to_session_user_json_with_store(Some(&store), &user)),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

pub fn post_login(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    require_turnstile(state, req, &json)?;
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

fn is_totp_active(row: &Row) -> bool {
    (!row_str(row, "confirmed_at").is_empty() || !row_str(row, "verified_at").is_empty())
        && row_str(row, "disabled_at").is_empty()
}

pub fn post_totp_enroll(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["enroll_required", "active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let email = row_str(&authed.user, "email").to_string();
    let secret_raw = random_bytes(20);
    let secret = base32_encode(&secret_raw);
    let secret_enc = encrypt_totp_secret(&state.config.totp_enc_key, &secret_raw, uid.as_bytes());
    let now = now_iso();

    let mut store = state.lock_store();
    let existing = store
        .get_row("user_totp", &[Value::Text(uid.clone())])
        .map_err(|_| ApiError::new("internal_error"))?;
    let row = if let Some(mut active_row) = existing.filter(is_totp_active) {
        // Keep the live TOTP secret intact until post_totp_confirm succeeds.
        active_row.insert("pending_secret_enc".into(), Value::Text(secret_enc));
        active_row.insert("pending_created_at".into(), Value::Text(now));
        active_row
    } else {
        let mut fresh = Row::new();
        fresh.insert("user_id".into(), Value::Text(uid));
        fresh.insert("secret_enc".into(), Value::Text(secret_enc));
        fresh.insert("pending_secret_enc".into(), Value::Null);
        fresh.insert("pending_created_at".into(), Value::Null);
        fresh.insert("confirmed_at".into(), Value::Null);
        fresh.insert("verified_at".into(), Value::Null);
        fresh.insert("disabled_at".into(), Value::Null);
        fresh.insert("last_used_step".into(), Value::Null);
        fresh.insert("created_at".into(), Value::Text(now));
        fresh
    };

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
            ("otpauthUri", JsonValue::from(otpauth_url)),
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
    let pending_enc = row_str(&totp_row, "pending_secret_enc").to_string();
    let (secret_raw, last_step) = if !pending_enc.is_empty() {
        let Some(raw) =
            decrypt_totp_secret(&state.config.totp_enc_key, &pending_enc, uid.as_bytes())
        else {
            return Err(ApiError::new("invalid_mfa_code"));
        };
        (raw, None)
    } else {
        let Some(raw) = decrypt_user_totp_secret(state, &uid, &totp_row) else {
            return Err(ApiError::new("invalid_mfa_code"));
        };
        (raw, row_i64(&totp_row, "last_used_step"))
    };
    let Some(matched_step) = totp_step_matches(&secret_raw, code, now_secs, last_step) else {
        return Err(ApiError::new("invalid_mfa_code"));
    };

    let (was_enrolled, _) = user_mfa_methods(&store, &uid);
    if !pending_enc.is_empty() {
        totp_row.insert("secret_enc".into(), Value::Text(pending_enc));
        totp_row.insert("secret_b32".into(), Value::Null);
        totp_row.insert("pending_secret_enc".into(), Value::Null);
        totp_row.insert("pending_created_at".into(), Value::Null);
    }
    totp_row.insert("confirmed_at".into(), Value::Text(now.clone()));
    totp_row.insert("verified_at".into(), Value::Text(now.clone()));
    totp_row.insert("disabled_at".into(), Value::Null);
    totp_row.insert("last_used_step".into(), Value::Int(matched_step));
    let recovery_codes = if was_enrolled {
        None
    } else {
        Some(generate_recovery_codes())
    };
    {
        let mut tx = store.begin_write();
        tx.put_row("user_totp", totp_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        if let Some(codes) = &recovery_codes {
            for rc in codes {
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
                match recovery_codes {
                    Some(codes) => {
                        JsonValue::Array(codes.into_iter().map(JsonValue::from).collect())
                    }
                    None => JsonValue::Null,
                },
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
    let mut totp_row = store
        .get_row("user_totp", &[Value::Text(uid.clone())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let is_confirmed = (!row_str(&totp_row, "confirmed_at").is_empty()
        || !row_str(&totp_row, "verified_at").is_empty())
        && row_str(&totp_row, "disabled_at").is_empty();
    let Some(secret_raw) = decrypt_user_totp_secret(state, &uid, &totp_row) else {
        return Err(ApiError::new("invalid_mfa_code"));
    };
    let last_step = row_i64(&totp_row, "last_used_step");
    let matched_step = totp_step_matches(&secret_raw, code, now_secs, last_step);
    if !is_confirmed || matched_step.is_none() {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    totp_row.insert("last_used_step".into(), Value::Int(matched_step.unwrap()));

    {
        let mut tx = store.begin_write();
        let _ = tx.put_row("user_totp", totp_row);
        let _ = tx.delete_row("sessions", &[Value::Text(authed.session_id_hash)]);
        let _ = tx.commit();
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

pub fn delete_totp(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let role = row_str(&authed.user, "role");
    let mut store = state.lock_store();

    let Some(mut totp_row) = store
        .get_row("user_totp", &[Value::Text(uid.into())])
        .ok()
        .flatten()
    else {
        return Err(ApiError::new("not_found"));
    };
    if !row_str(&totp_row, "disabled_at").is_empty() {
        return Err(ApiError::new("not_found"));
    }
    if role == "admin" {
        let has_passkey = store
            .query_index_eq(
                "webauthn_credentials",
                "webauthn_user_idx",
                &[Value::Text(uid.into())],
            )
            .unwrap_or_default()
            .into_iter()
            .any(|r| row_str(&r, "revoked_at").is_empty());
        if !has_passkey {
            return Err(ApiError::new("mfa_last_method"));
        }
    }
    totp_row.insert("disabled_at".into(), Value::Text(now_iso()));
    totp_row.insert("pending_secret_enc".into(), Value::Null);
    totp_row.insert("pending_created_at".into(), Value::Null);
    {
        let mut tx = store.begin_write();
        tx.put_row("user_totp", totp_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "mfa.totp_disabled",
        "user",
        uid,
        JsonValue::obj(vec![]),
    );
    Ok(Response::json(200, &JsonValue::obj(vec![("ok", JsonValue::Bool(true))])))
}

pub fn post_register_check(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let raw_code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 100)
        .ok_or_else(|| ApiError::validation("code"))?;
    require_turnstile(state, req, &json)?;

    let code_hash = sha256_hex(normalize_code(raw_code).as_bytes());
    let now = now_iso();
    let store = state.lock_store();
    let row = store
        .query_index_eq(
            "registration_codes",
            "codes_hash_uniq",
            &[Value::Text(code_hash)],
        )
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::new("invalid_code"))?;

    if !row_str(&row, "used_at").is_empty()
        || !row_str(&row, "revoked_at").is_empty()
        || row_str(&row, "expires_at") <= now.as_str()
    {
        return Err(ApiError::new("invalid_code"));
    }

    let kind = row_str(&row, "kind");
    if kind == "password_reset" {
        Ok(Response::json(
            200,
            &JsonValue::obj(vec![("kind", JsonValue::from("password_reset"))]),
        ))
    } else {
        let preset_role = {
            let r = row_str(&row, "preset_role");
            if !r.is_empty() {
                r
            } else {
                let r2 = row_str(&row, "role");
                if r2.is_empty() { "employee" } else { r2 }
            }
        };
        let preset_name = row_str(&row, "preset_display_name");
        Ok(Response::json(
            200,
            &JsonValue::obj(vec![
                ("kind", JsonValue::from("signup")),
                ("presetRole", JsonValue::from(preset_role)),
                (
                    "presetDisplayName",
                    if preset_name.is_empty() {
                        JsonValue::Null
                    } else {
                        JsonValue::from(preset_name)
                    },
                ),
            ]),
        ))
    }
}

pub fn post_password_reset(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let raw_code = json
        .get("code")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 100)
        .ok_or_else(|| ApiError::validation("code"))?;
    let new_password = json
        .get("newPassword")
        .and_then(JsonValue::as_str)
        .filter(|s| s.len() <= 1024)
        .ok_or_else(|| ApiError::validation("newPassword"))?;
    require_turnstile(state, req, &json)?;

    let code_hash = sha256_hex(normalize_code(raw_code).as_bytes());
    let now = now_iso();
    let mut store = state.lock_store();

    let mut code_row = store
        .query_index_eq(
            "registration_codes",
            "codes_hash_uniq",
            &[Value::Text(code_hash)],
        )
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::new("invalid_code"))?;

    let target_uid = row_str(&code_row, "target_user_id").to_string();
    if row_str(&code_row, "kind") != "password_reset"
        || target_uid.is_empty()
        || !row_str(&code_row, "used_at").is_empty()
        || !row_str(&code_row, "revoked_at").is_empty()
        || row_str(&code_row, "expires_at") <= now.as_str()
    {
        return Err(ApiError::new("invalid_code"));
    }

    let mut target = store
        .get_row("users", &[Value::Text(target_uid.clone())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("invalid_code"))?;

    let target_email = row_str(&target, "email");
    if new_password.chars().count() < 12
        || new_password.chars().count() > 128
        || new_password.eq_ignore_ascii_case(target_email)
    {
        return Err(ApiError::new("weak_password"));
    }

    let pw_hash = hash_password(new_password);
    let code_id = row_str(&code_row, "id").to_string();
    code_row.insert("used_at".into(), Value::Text(now.clone()));
    code_row.insert("used_by".into(), Value::Text(target_uid.clone()));
    target.insert("password_hash".into(), Value::Text(pw_hash));
    target.insert("updated_at".into(), Value::Text(now));

    let sessions = store
        .query_index_eq(
            "sessions",
            "sessions_user_idx",
            &[Value::Text(target_uid.clone())],
        )
        .unwrap_or_default();
    let revoked_count = sessions.len() as i64;

    {
        let mut tx = store.begin_write();
        tx.put_row("registration_codes", code_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("users", target)
            .map_err(|_| ApiError::new("internal_error"))?;
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        None,
        "regcode.redeemed",
        "registration_code",
        &code_id,
        JsonValue::obj(vec![
            ("kind", JsonValue::from("password_reset")),
            ("target_user_id", JsonValue::from(target_uid.as_str())),
        ]),
    );
    state.append_audit(
        &mut store,
        None,
        "user.password_reset",
        "user",
        &target_uid,
        JsonValue::obj(vec![("codeId", JsonValue::from(code_id.as_str()))]),
    );
    state.append_audit(
        &mut store,
        None,
        "user.sessions_revoked",
        "user",
        &target_uid,
        JsonValue::obj(vec![
            ("count", JsonValue::Int(revoked_count)),
            ("reason", JsonValue::from("password_reset")),
        ]),
    );

    Ok(Response::no_content())
}

pub fn post_logout_all(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let mut store = state.lock_store();
    let sessions = store
        .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(uid.clone())])
        .unwrap_or_default();
    let count = sessions.len() as i64;
    {
        let mut tx = store.begin_write();
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        let _ = tx.commit();
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(&uid),
        "auth.logout_all",
        "user",
        &uid,
        JsonValue::obj(vec![("count", JsonValue::Int(count))]),
    );
    Ok(Response::no_content().with_cookie(state.clear_session_cookie()))
}

pub fn post_password(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let current = json
        .get("currentPassword")
        .and_then(JsonValue::as_str)
        .filter(|s| s.len() <= 1024)
        .ok_or_else(|| ApiError::validation("currentPassword"))?;
    let next_pw = json
        .get("newPassword")
        .and_then(JsonValue::as_str)
        .filter(|s| s.len() <= 1024)
        .ok_or_else(|| ApiError::validation("newPassword"))?;

    if !verify_password(current, row_str(&authed.user, "password_hash")) {
        return Err(ApiError::new("invalid_credentials"));
    }
    let email = row_str(&authed.user, "email");
    if next_pw.chars().count() < 12
        || next_pw.chars().count() > 128
        || next_pw.eq_ignore_ascii_case(email)
    {
        return Err(ApiError::new("weak_password"));
    }

    let uid = row_str(&authed.user, "id").to_string();
    let pw_hash = hash_password(next_pw);
    let mut updated = authed.user.clone();
    updated.insert("password_hash".into(), Value::Text(pw_hash));
    updated.insert("updated_at".into(), Value::Text(now_iso()));

    let mut store = state.lock_store();
    let sessions = store
        .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(uid.clone())])
        .unwrap_or_default();
    let mut revoked_others = 0i64;
    {
        let mut tx = store.begin_write();
        tx.put_row("users", updated)
            .map_err(|_| ApiError::new("internal_error"))?;
        for s in sessions {
            let h = row_str(&s, "id_hash");
            if h != authed.session_id_hash {
                let _ = tx.delete_row("sessions", &[Value::Text(h.into())]);
                revoked_others += 1;
            }
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "auth.password_changed",
        "user",
        &uid,
        JsonValue::obj(vec![(
            "otherSessionsRevoked",
            JsonValue::Int(revoked_others),
        )]),
    );
    Ok(Response::no_content())
}

pub fn post_recovery_codes_regenerate(
    state: &AppState,
    req: &Request,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let totp_code = json.get("totpCode").and_then(JsonValue::as_str);
    let webauthn_resp = json.get("webauthnResponse");
    if totp_code.is_none() && webauthn_resp.is_none() {
        return Err(ApiError::validation("body"));
    }

    let uid = row_str(&authed.user, "id").to_string();
    let mut store = state.lock_store();

    if let Some(code) = totp_code {
        let now_secs = crate::time::now_unix_secs() as u64;
        let mut totp_row = store
            .get_row("user_totp", &[Value::Text(uid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
        let is_confirmed = (!row_str(&totp_row, "confirmed_at").is_empty()
            || !row_str(&totp_row, "verified_at").is_empty())
            && row_str(&totp_row, "disabled_at").is_empty();
        let Some(secret_raw) = decrypt_user_totp_secret(state, &uid, &totp_row) else {
            return Err(ApiError::new("invalid_mfa_code"));
        };
        let last_step = row_i64(&totp_row, "last_used_step");
        let Some(step) = totp_step_matches(&secret_raw, code.trim(), now_secs, last_step) else {
            return Err(ApiError::new("invalid_mfa_code"));
        };
        if !is_confirmed {
            return Err(ApiError::new("invalid_mfa_code"));
        }
        totp_row.insert("last_used_step".into(), Value::Int(step));
        let mut tx = store.begin_write();
        let _ = tx.put_row("user_totp", totp_row);
        let _ = tx.commit();
        state.sync_wal_len();
    } else if let Some(resp) = webauthn_resp {
        crate::routes::webauthn::verify_user_assertion(state, &mut store, &uid, resp)?;
    }

    let old_codes: Vec<Row> = store
        .scan_rows("recovery_codes")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "user_id") == uid)
        .collect();
    let new_codes = generate_recovery_codes();
    let now = now_iso();
    {
        let mut tx = store.begin_write();
        for old in old_codes {
            let _ = tx.delete_row("recovery_codes", &[Value::Text(row_str(&old, "id").into())]);
        }
        for c in &new_codes {
            let mut r = Row::new();
            r.insert("id".into(), Value::Text(new_id()));
            r.insert("user_id".into(), Value::Text(uid.clone()));
            r.insert(
                "code_hash".into(),
                Value::Text(sha256_hex(normalize_code(c).as_bytes())),
            );
            r.insert("used_at".into(), Value::Null);
            r.insert("created_at".into(), Value::Text(now.clone()));
            tx.put_row("recovery_codes", r)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "mfa.recovery.regenerated",
        "user",
        &uid,
        JsonValue::obj(vec![]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![(
            "recoveryCodes",
            JsonValue::Array(new_codes.into_iter().map(JsonValue::from).collect()),
        )]),
    ))
}
