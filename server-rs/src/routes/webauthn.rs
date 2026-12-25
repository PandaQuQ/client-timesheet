//! WebAuthn / Passkey routes aligned with `server/routes/mfa.ts` and `server/mfa/webauthn.ts`.
//!
//! Routes:
//! - `GET /api/auth/webauthn/credentials`
//! - `DELETE /api/auth/webauthn/credentials/:id`
//! - `POST /api/auth/webauthn/register/options`
//! - `POST /api/auth/webauthn/register/verify`
//! - `POST /api/auth/webauthn/authenticate/options`
//! - `POST /api/auth/webauthn/authenticate/verify`

use ledger_store::{Row, Value};

use crate::crypto::{
    base64url_decode, base64url_encode, constant_time_eq, csrf_token_for, generate_recovery_codes,
    new_id, normalize_code, random_bytes, sha256, sha256_hex,
};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_i64, row_str, user_mfa_methods, AppState};
use crate::time::{format_iso, now_iso, now_unix_secs, parse_iso_unix};
use crate::webauthn_crypto::{
    attestation_auth_data, check_authenticator_data, parse_attested_credential, verify_signature,
};

const CHALLENGE_TTL_SECS: i64 = 300;

pub fn get_assetlinks(state: &AppState) -> Response {
    let body = match (
        state.config.android_apk_package.as_deref(),
        state.config.android_apk_sha256.is_empty(),
    ) {
        (Some(package_name), false) => JsonValue::Array(vec![JsonValue::obj(vec![
            (
                "relation",
                JsonValue::Array(vec![
                    JsonValue::from("delegate_permission/common.handle_all_urls"),
                    JsonValue::from("delegate_permission/common.get_login_creds"),
                ]),
            ),
            (
                "target",
                JsonValue::obj(vec![
                    ("namespace", JsonValue::from("android_app")),
                    ("package_name", JsonValue::from(package_name)),
                    (
                        "sha256_cert_fingerprints",
                        JsonValue::Array(
                            state
                                .config
                                .android_apk_sha256
                                .iter()
                                .cloned()
                                .map(JsonValue::from)
                                .collect(),
                        ),
                    ),
                ]),
            ),
        ])]),
        _ => JsonValue::Array(Vec::new()),
    };
    Response::json(200, &body).with_header("Cache-Control", "public, max-age=300".into())
}

pub fn get_credentials(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let store = state.lock_store();

    let mut creds: Vec<JsonValue> = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(uid.into())],
        )
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "revoked_at").is_empty())
        .map(|r| {
            let transports = parse_json(row_str(&r, "transports"))
                .ok()
                .filter(|v| matches!(v, JsonValue::Array(_)))
                .unwrap_or_else(|| JsonValue::Array(vec![]));
            let last_used = row_str(&r, "last_used_at");
            JsonValue::obj(vec![
                ("id", JsonValue::from(row_str(&r, "id"))),
                ("name", JsonValue::from(row_str(&r, "name"))),
                ("transports", transports),
                ("createdAt", JsonValue::from(row_str(&r, "created_at"))),
                (
                    "lastUsedAt",
                    if last_used.is_empty() {
                        JsonValue::Null
                    } else {
                        JsonValue::from(last_used)
                    },
                ),
            ])
        })
        .collect();
    creds.sort_by(|a, b| {
        let ta = a.get("createdAt").and_then(JsonValue::as_str).unwrap_or("");
        let tb = b.get("createdAt").and_then(JsonValue::as_str).unwrap_or("");
        ta.cmp(tb)
    });

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("items", JsonValue::Array(creds)),
            ("nextCursor", JsonValue::Null),
        ]),
    ))
}

pub fn delete_credential(state: &AppState, req: &Request, cred_id: &str) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let role = row_str(&authed.user, "role");

    let mut store = state.lock_store();
    let Some(mut row) = store
        .get_row("webauthn_credentials", &[Value::Text(cred_id.into())])
        .ok()
        .flatten()
    else {
        return Err(ApiError::new("not_found"));
    };
    if row_str(&row, "user_id") != uid || !row_str(&row, "revoked_at").is_empty() {
        return Err(ApiError::new("not_found"));
    }

    // Prevent removing the last MFA method for an admin
    if role == "admin" {
        let live_passkeys = store
            .query_index_eq(
                "webauthn_credentials",
                "webauthn_user_idx",
                &[Value::Text(uid.into())],
            )
            .unwrap_or_default()
            .into_iter()
            .filter(|r| row_str(r, "revoked_at").is_empty())
            .count();
        let has_totp = store
            .get_row("user_totp", &[Value::Text(uid.into())])
            .ok()
            .flatten()
            .is_some_and(|t| !row_str(&t, "verified_at").is_empty() && row_str(&t, "disabled_at").is_empty());
        if live_passkeys <= 1 && !has_totp {
            return Err(ApiError::new("mfa_last_method"));
        }
    }

    row.insert("revoked_at".into(), Value::Text(now_iso()));
    {
        let mut tx = store.begin_write();
        tx.put_row("webauthn_credentials", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "mfa.webauthn_revoked",
        "webauthn_credential",
        cred_id,
        JsonValue::obj(vec![]),
    );
    Ok(Response::json(200, &JsonValue::obj(vec![("ok", JsonValue::Bool(true))])))
}

pub fn post_register_options(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active", "mfa_pending", "enroll_required"])?;
    let uid = row_str(&authed.user, "id");
    let email = row_str(&authed.user, "email");
    let display_name = row_str(&authed.user, "display_name");

    let challenge = base64url_encode(&random_bytes(32));
    let challenge_id = new_id();
    let expires_at = format_iso(now_unix_secs() + CHALLENGE_TTL_SECS);

    let mut store = state.lock_store();
    let exclude: Vec<JsonValue> = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(uid.into())],
        )
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "revoked_at").is_empty())
        .filter_map(|r| credential_id_b64(&r))
        .map(|cid| {
            JsonValue::obj(vec![
                ("id", JsonValue::from(cid)),
                ("type", JsonValue::from("public-key")),
            ])
        })
        .collect();

    let mut ch_row = Row::new();
    ch_row.insert("id".into(), Value::Text(challenge_id));
    ch_row.insert("user_id".into(), Value::Text(uid.into()));
    ch_row.insert("purpose".into(), Value::Text("webauthn_register".into()));
    ch_row.insert("challenge".into(), Value::Text(challenge.clone()));
    ch_row.insert("expires_at".into(), Value::Text(expires_at));
    ch_row.insert("consumed_at".into(), Value::Null);
    {
        let mut tx = store.begin_write();
        tx.put_row("auth_challenges", ch_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let options = JsonValue::obj(vec![
        (
            "rp",
            JsonValue::obj(vec![
                ("id", JsonValue::from(state.config.webauthn_rp_id.clone())),
                ("name", JsonValue::from(state.config.webauthn_rp_name.clone())),
            ]),
        ),
        (
            "user",
            JsonValue::obj(vec![
                ("id", JsonValue::from(base64url_encode(uid.as_bytes()))),
                ("name", JsonValue::from(email)),
                ("displayName", JsonValue::from(display_name)),
            ]),
        ),
        ("challenge", JsonValue::from(challenge)),
        (
            "pubKeyCredParams",
            JsonValue::Array(vec![
                JsonValue::obj(vec![
                    ("alg", JsonValue::Int(-7)),
                    ("type", JsonValue::from("public-key")),
                ]),
                JsonValue::obj(vec![
                    ("alg", JsonValue::Int(-257)),
                    ("type", JsonValue::from("public-key")),
                ]),
            ]),
        ),
        ("excludeCredentials", JsonValue::Array(exclude)),
        (
            "authenticatorSelection",
            JsonValue::obj(vec![
                ("residentKey", JsonValue::from("preferred")),
                ("userVerification", JsonValue::from("required")),
            ]),
        ),
        ("attestation", JsonValue::from("none")),
        ("timeout", JsonValue::Int(CHALLENGE_TTL_SECS * 1000)),
    ]);

    Ok(Response::json(200, &options))
}

pub fn post_register_verify(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active", "mfa_pending", "enroll_required"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let name = json
        .get("name")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 80)
        .unwrap_or("Passkey");
    let resp_obj = json.get("response").ok_or_else(|| ApiError::validation("response"))?;
    let cred_id_b64 = resp_obj
        .get("id")
        .and_then(JsonValue::as_str)
        .or_else(|| resp_obj.get("rawId").and_then(JsonValue::as_str))
        .ok_or_else(|| ApiError::validation("response.id"))?;
    let cred_id_bytes = base64url_decode(cred_id_b64).ok_or_else(|| ApiError::validation("response.id"))?;

    let inner = resp_obj
        .get("response")
        .ok_or_else(|| ApiError::validation("response.response"))?;
    let client_data_b64 = inner
        .get("clientDataJSON")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("clientDataJSON"))?;
    let client_data_bytes =
        base64url_decode(client_data_b64).ok_or_else(|| ApiError::validation("clientDataJSON"))?;
    let client_data_str =
        std::str::from_utf8(&client_data_bytes).map_err(|_| ApiError::validation("clientDataJSON"))?;
    let client_data =
        parse_json(client_data_str).map_err(|_| ApiError::validation("clientDataJSON"))?;

    if client_data.get("type").and_then(JsonValue::as_str) != Some("webauthn.create") {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    if !client_data.get("origin").and_then(JsonValue::as_str).is_some_and(|o| state.config.is_allowed_webauthn_origin(o)) {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    let challenge = client_data
        .get("challenge")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    // The browser sends the credential public key inside the CBOR `attestationObject`.
    let attestation_object = inner
        .get("attestationObject")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let auth_data =
        attestation_auth_data(&attestation_object).ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let attested = parse_attested_credential(&auth_data, &state.config.webauthn_rp_id)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    if !constant_time_eq(&attested.credential_id, &cred_id_bytes) {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    let pub_key_bytes = attested.public_key;
    let initial_sign_count = attested.sign_count as i64;
    let transports = inner
        .get("transports")
        .filter(|v| matches!(v, JsonValue::Array(_)))
        .map(JsonValue::to_json_string)
        .unwrap_or_else(|| "[]".into());

    let mut store = state.lock_store();
    consume_challenge(&mut store, uid, "webauthn_register", challenge)?;
    let (was_enrolled, _) = user_mfa_methods(&store, uid);

    // A live credential with the same credential id cannot be registered twice.
    let duplicate = store
        .scan_rows("webauthn_credentials")
        .unwrap_or_default()
        .into_iter()
        .any(|r| {
            row_str(&r, "revoked_at").is_empty()
                && match r.get("credential_id") {
                    Some(Value::Blob(b)) => constant_time_eq(b, &cred_id_bytes),
                    Some(Value::Text(t)) => {
                        base64url_decode(t).is_some_and(|b| constant_time_eq(&b, &cred_id_bytes))
                    }
                    _ => false,
                }
        });
    if duplicate {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.into()));
    row.insert("credential_id".into(), Value::Blob(cred_id_bytes));
    row.insert("public_key".into(), Value::Blob(pub_key_bytes));
    row.insert("sign_count".into(), Value::Int(initial_sign_count));
    row.insert("transports".into(), Value::Text(transports));
    row.insert("name".into(), Value::Text(name.into()));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("last_used_at".into(), Value::Null);
    row.insert("revoked_at".into(), Value::Null);

    // Recovery codes are issued only when this passkey is the user's first second factor.
    let first_factor = !was_enrolled;
    let recovery_codes = if first_factor {
        Some(generate_recovery_codes())
    } else {
        None
    };
    let old_recovery_ids: Vec<String> = if first_factor {
        store
            .query_index_eq("recovery_codes", "recovery_user_idx", &[Value::Text(uid.into())])
            .unwrap_or_default()
            .iter()
            .map(|r| row_str(r, "id").to_string())
            .collect()
    } else {
        Vec::new()
    };

    // Sessions that are upgraded to active get a new token, against session fixation.
    let upgrade = authed.state == "enroll_required" || authed.state == "mfa_pending";
    {
        let mut tx = store.begin_write();
        tx.put_row("webauthn_credentials", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        for old_id in &old_recovery_ids {
            tx.delete_row("recovery_codes", &[Value::Text(old_id.clone())])
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        if let Some(codes) = &recovery_codes {
            for rc in codes {
                let mut r = Row::new();
                r.insert("id".into(), Value::Text(new_id()));
                r.insert("user_id".into(), Value::Text(uid.into()));
                r.insert(
                    "code_hash".into(),
                    Value::Text(sha256_hex(normalize_code(rc).as_bytes())),
                );
                r.insert("used_at".into(), Value::Null);
                tx.put_row("recovery_codes", r)
                    .map_err(|_| ApiError::new("internal_error"))?;
            }
        }
        if upgrade {
            tx.delete_row("sessions", &[Value::Text(authed.session_id_hash.clone())])
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "mfa.webauthn_registered",
        "webauthn_credential",
        &id,
        JsonValue::obj(vec![
            ("name", JsonValue::from(name)),
            ("firstFactor", JsonValue::Bool(first_factor)),
        ]),
    );

    let recovery_json = match recovery_codes {
        Some(codes) => JsonValue::Array(codes.into_iter().map(JsonValue::from).collect()),
        None => JsonValue::Null,
    };

    let (csrf, cookie) = if upgrade {
        let (_raw, new_hash, cookie) = state.create_session(&mut store, &authed.user, "active")?;
        (csrf_token_for(&state.config.csrf_hmac_key, &new_hash), Some(cookie))
    } else {
        (
            csrf_token_for(&state.config.csrf_hmac_key, &authed.session_id_hash),
            None,
        )
    };

    let response = Response::json(
        200,
        &JsonValue::obj(vec![
            ("id", JsonValue::from(id)),
            ("createdAt", JsonValue::from(now)),
            ("recoveryCodes", recovery_json),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    );
    Ok(match cookie {
        Some(cookie) => response.with_cookie(cookie),
        None => response,
    })
}

pub fn post_authenticate_options(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["mfa_pending", "active"])?;
    let uid = row_str(&authed.user, "id");

    let challenge = base64url_encode(&random_bytes(32));
    let challenge_id = new_id();
    let expires_at = format_iso(now_unix_secs() + CHALLENGE_TTL_SECS);

    let mut store = state.lock_store();
    let allow: Vec<JsonValue> = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(uid.into())],
        )
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "revoked_at").is_empty())
        .filter_map(|r| credential_id_b64(&r))
        .map(|cid| {
            JsonValue::obj(vec![
                ("id", JsonValue::from(cid)),
                ("type", JsonValue::from("public-key")),
            ])
        })
        .collect();
    if allow.is_empty() {
        return Err(ApiError::new("mfa_not_enrolled"));
    }

    let mut ch_row = Row::new();
    ch_row.insert("id".into(), Value::Text(challenge_id));
    ch_row.insert("user_id".into(), Value::Text(uid.into()));
    ch_row.insert("purpose".into(), Value::Text("webauthn_auth".into()));
    ch_row.insert("challenge".into(), Value::Text(challenge.clone()));
    ch_row.insert("expires_at".into(), Value::Text(expires_at));
    ch_row.insert("consumed_at".into(), Value::Null);
    {
        let mut tx = store.begin_write();
        tx.put_row("auth_challenges", ch_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let options = JsonValue::obj(vec![
        ("challenge", JsonValue::from(challenge)),
        ("rpId", JsonValue::from(state.config.webauthn_rp_id.clone())),
        ("allowCredentials", JsonValue::Array(allow)),
        ("userVerification", JsonValue::from("required")),
        ("timeout", JsonValue::Int(CHALLENGE_TTL_SECS * 1000)),
    ]);

    Ok(Response::json(200, &options))
}

pub fn post_authenticate_verify(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["mfa_pending"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let resp_obj = json.get("response").ok_or_else(|| ApiError::validation("response"))?;
    let cred_id_b64 = resp_obj
        .get("id")
        .and_then(JsonValue::as_str)
        .or_else(|| resp_obj.get("rawId").and_then(JsonValue::as_str))
        .ok_or_else(|| ApiError::validation("response.id"))?;
    let cred_id_bytes = base64url_decode(cred_id_b64).ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let inner = resp_obj
        .get("response")
        .ok_or_else(|| ApiError::validation("response.response"))?;
    let client_data_bytes = inner
        .get("clientDataJSON")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let auth_data = inner
        .get("authenticatorData")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let signature = inner
        .get("signature")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let client_data_str =
        std::str::from_utf8(&client_data_bytes).map_err(|_| ApiError::new("invalid_mfa_code"))?;
    let client_data = parse_json(client_data_str).map_err(|_| ApiError::new("invalid_mfa_code"))?;
    if client_data.get("type").and_then(JsonValue::as_str) != Some("webauthn.get") {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    if !client_data.get("origin").and_then(JsonValue::as_str).is_some_and(|o| state.config.is_allowed_webauthn_origin(o)) {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    let challenge = client_data
        .get("challenge")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let new_sign_count = check_authenticator_data(&auth_data, &state.config.webauthn_rp_id)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let mut store = state.lock_store();
    consume_challenge(&mut store, uid, "webauthn_auth", challenge)?;

    let mut cred = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(uid.into())],
        )
        .unwrap_or_default()
        .into_iter()
        .find(|r| {
            row_str(r, "revoked_at").is_empty()
                && match r.get("credential_id") {
                    Some(Value::Blob(b)) => constant_time_eq(b, &cred_id_bytes),
                    Some(Value::Text(t)) => base64url_decode(t)
                        .is_some_and(|b| constant_time_eq(&b, &cred_id_bytes)),
                    _ => false,
                }
        })
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let old_sign_count = row_i64(&cred, "sign_count").unwrap_or(0);
    if new_sign_count > 0 && old_sign_count > 0 && (new_sign_count as i64) <= old_sign_count {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    // Verify cryptographic signature over `authenticatorData || sha256(clientDataJSON)`
    let pub_key: Vec<u8> = match cred.get("public_key") {
        Some(Value::Blob(b)) if !b.is_empty() => b.clone(),
        Some(Value::Text(t)) if !t.is_empty() => {
            base64url_decode(t).ok_or_else(|| ApiError::new("invalid_mfa_code"))?
        }
        _ => return Err(ApiError::new("invalid_mfa_code")),
    };
    let mut signed_data = Vec::with_capacity(auth_data.len() + 32);
    signed_data.extend_from_slice(&auth_data);
    signed_data.extend_from_slice(&sha256(&client_data_bytes));
    if !verify_signature(&pub_key, &signed_data, &signature) {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    cred.insert("sign_count".into(), Value::Int(new_sign_count as i64));
    cred.insert("last_used_at".into(), Value::Text(now_iso()));
    {
        let mut tx = store.begin_write();
        tx.put_row("webauthn_credentials", cred)
            .map_err(|_| ApiError::new("internal_error"))?;
        // Drop the mfa_pending session; a fresh active session is issued below.
        tx.delete_row("sessions", &[Value::Text(authed.session_id_hash.clone())])
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "mfa.webauthn_verified",
        "user",
        uid,
        JsonValue::obj(vec![]),
    );
    let (_raw, new_hash, cookie) = state.create_session(&mut store, &authed.user, "active")?;
    let csrf = crate::crypto::csrf_token_for(&state.config.csrf_hmac_key, &new_hash);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("state", JsonValue::from("active")),
            ("csrfToken", JsonValue::from(csrf)),
        ]),
    )
    .with_cookie(cookie))
}

fn consume_challenge(
    store: &mut ledger_store::LedgerStore,
    uid: &str,
    purpose: &str,
    challenge: &str,
) -> Result<(), ApiError> {
    let now = now_unix_secs();
    let Some(mut row) = store
        .scan_rows("auth_challenges")
        .unwrap_or_default()
        .into_iter()
        .find(|r| {
            row_str(r, "user_id") == uid
                && row_str(r, "purpose") == purpose
                && row_str(r, "consumed_at").is_empty()
                && constant_time_eq(row_str(r, "challenge").as_bytes(), challenge.as_bytes())
        })
    else {
        return Err(ApiError::new("invalid_mfa_code"));
    };
    let exp = parse_iso_unix(row_str(&row, "expires_at")).unwrap_or(0);
    if exp <= now {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    row.insert("consumed_at".into(), Value::Text(now_iso()));
    let mut tx = store.begin_write();
    tx.put_row("auth_challenges", row)
        .map_err(|_| ApiError::new("internal_error"))?;
    tx.commit().map_err(|_| ApiError::new("internal_error"))?;
    Ok(())
}

fn credential_id_b64(row: &Row) -> Option<String> {
    match row.get("credential_id") {
        Some(Value::Blob(b)) if !b.is_empty() => Some(base64url_encode(b)),
        Some(Value::Text(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    }
}

/// Verify a WebAuthn assertion for an already-authenticated active user (e.g., recovery-code regeneration).
pub fn verify_user_assertion(
    state: &AppState,
    store: &mut ledger_store::LedgerStore,
    uid: &str,
    resp_obj: &JsonValue,
) -> Result<(), ApiError> {
    let cred_id_b64 = resp_obj
        .get("id")
        .and_then(JsonValue::as_str)
        .or_else(|| resp_obj.get("rawId").and_then(JsonValue::as_str))
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let cred_id_bytes =
        base64url_decode(cred_id_b64).ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let inner = resp_obj
        .get("response")
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let client_data_bytes = inner
        .get("clientDataJSON")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let auth_data = inner
        .get("authenticatorData")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;
    let signature = inner
        .get("signature")
        .and_then(JsonValue::as_str)
        .and_then(base64url_decode)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let client_data_str =
        std::str::from_utf8(&client_data_bytes).map_err(|_| ApiError::new("invalid_mfa_code"))?;
    let client_data = parse_json(client_data_str).map_err(|_| ApiError::new("invalid_mfa_code"))?;
    if client_data.get("type").and_then(JsonValue::as_str) != Some("webauthn.get") {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    if !client_data.get("origin").and_then(JsonValue::as_str).is_some_and(|o| state.config.is_allowed_webauthn_origin(o)) {
        return Err(ApiError::new("invalid_mfa_code"));
    }
    let challenge = client_data
        .get("challenge")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let new_sign_count = check_authenticator_data(&auth_data, &state.config.webauthn_rp_id)
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    consume_challenge(store, uid, "webauthn_auth", challenge)?;

    let mut cred = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(uid.into())],
        )
        .unwrap_or_default()
        .into_iter()
        .find(|r| {
            row_str(r, "revoked_at").is_empty()
                && match r.get("credential_id") {
                    Some(Value::Blob(b)) => constant_time_eq(b, &cred_id_bytes),
                    Some(Value::Text(t)) => {
                        base64url_decode(t).is_some_and(|b| constant_time_eq(&b, &cred_id_bytes))
                    }
                    _ => false,
                }
        })
        .ok_or_else(|| ApiError::new("invalid_mfa_code"))?;

    let old_sign_count = row_i64(&cred, "sign_count").unwrap_or(0);
    if new_sign_count > 0 && old_sign_count > 0 && (new_sign_count as i64) <= old_sign_count {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    let pub_key: Vec<u8> = match cred.get("public_key") {
        Some(Value::Blob(b)) if !b.is_empty() => b.clone(),
        Some(Value::Text(t)) if !t.is_empty() => {
            base64url_decode(t).ok_or_else(|| ApiError::new("invalid_mfa_code"))?
        }
        _ => return Err(ApiError::new("invalid_mfa_code")),
    };

    let mut signed_data = Vec::with_capacity(auth_data.len() + 32);
    signed_data.extend_from_slice(&auth_data);
    signed_data.extend_from_slice(&crate::crypto::sha256_bytes(&client_data_bytes));
    if !verify_signature(&pub_key, &signed_data, &signature) {
        return Err(ApiError::new("invalid_mfa_code"));
    }

    cred.insert("sign_count".into(), Value::Int(new_sign_count as i64));
    cred.insert("last_used_at".into(), Value::Text(now_iso()));
    let mut tx = store.begin_write();
    let _ = tx.put_row("webauthn_credentials", cred);
    let _ = tx.commit();
    state.sync_wal_len();
    Ok(())
}
