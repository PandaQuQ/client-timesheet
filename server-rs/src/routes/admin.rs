//! Admin routes: registration codes, user management, audit log, and settings.

use ledger_store::{Row, Value};

use crate::crypto::{generate_human_code, new_id, normalize_code, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::positions::{assert_assignable_position, lookup_position_brief};
use crate::state::{row_str, AppState};
use crate::time::{format_iso, now_iso, now_unix_secs};

pub fn post_registration_code(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = if body_str.trim().is_empty() {
        JsonValue::obj(vec![])
    } else {
        parse_json(body_str).map_err(|_| ApiError::validation("body"))?
    };

    let role_field = if json.get("presetRole").is_some() {
        "presetRole"
    } else {
        "role"
    };
    let role = match json.get("presetRole").or_else(|| json.get("role")) {
        None | Some(JsonValue::Null) => "employee",
        Some(JsonValue::String(s)) if matches!(s.as_str(), "admin" | "employee") => s.as_str(),
        Some(_) => return Err(ApiError::validation(role_field)),
    };
    let kind = match json.get("kind") {
        None | Some(JsonValue::Null) => "signup",
        Some(JsonValue::String(s)) if matches!(s.as_str(), "signup" | "invite") => "signup",
        Some(_) => return Err(ApiError::validation("kind")),
    };
    let target_email = json
        .get("targetEmail")
        .or_else(|| json.get("email"))
        .and_then(JsonValue::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let preset_display_name: Option<String> = match json.get("presetDisplayName") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else if trimmed.len() > 200 {
                return Err(ApiError::validation("presetDisplayName"));
            } else {
                Some(trimmed.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("presetDisplayName")),
    };
    let note: Option<String> = match json.get("note") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else if trimmed.len() > 500 {
                return Err(ApiError::validation("note"));
            } else {
                Some(trimmed.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("note")),
    };
    let ttl_hours = json
        .get("expiresInHours")
        .and_then(JsonValue::as_i64)
        .unwrap_or(72)
        .clamp(1, 720);
    let preset_position_id: Option<String> = match json.get("presetPositionId") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) if !s.trim().is_empty() && s.len() <= 64 => {
            Some(s.trim().to_string())
        }
        Some(_) => return Err(ApiError::validation("presetPositionId")),
    };

    let id = new_id();
    let raw_code = generate_human_code();
    let code_hash = sha256_hex(normalize_code(&raw_code).as_bytes());
    let now = now_unix_secs();
    let created_at = format_iso(now);
    let expires_at = format_iso(now + ttl_hours * 3600);

    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("code_hash".into(), Value::Text(code_hash));
    row.insert("kind".into(), Value::Text(kind.into()));
    row.insert("role".into(), Value::Text(role.into()));
    row.insert("preset_role".into(), Value::Text(role.into()));
    row.insert(
        "preset_display_name".into(),
        preset_display_name
            .clone()
            .map(Value::Text)
            .unwrap_or(Value::Null),
    );
    row.insert(
        "note".into(),
        note.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "created_by".into(),
        Value::Text(row_str(&authed.user, "id").into()),
    );
    row.insert(
        "target_email".into(),
        target_email
            .clone()
            .map(Value::Text)
            .unwrap_or(Value::Null),
    );
    row.insert("target_user_id".into(), Value::Null);
    row.insert(
        "preset_position_id".into(),
        preset_position_id
            .clone()
            .map(Value::Text)
            .unwrap_or(Value::Null),
    );
    row.insert("created_at".into(), Value::Text(created_at.clone()));
    row.insert("expires_at".into(), Value::Text(expires_at.clone()));
    row.insert("used_at".into(), Value::Null);
    row.insert("revoked_at".into(), Value::Null);

    let mut store = state.lock_store();
    if let Some(ref pname) = preset_display_name {
        let existing_users = store
            .scan_rows("users")
            .map_err(|_| ApiError::new("internal_error"))?;
        if existing_users
            .iter()
            .any(|u| row_str(u, "status") != "deleted" && row_str(u, "display_name") == pname.as_str())
        {
            return Err(ApiError::new("display_name_taken"));
        }
    }
    assert_assignable_position(&store, preset_position_id.as_deref())?;
    let preset_pos_brief = preset_position_id
        .as_deref()
        .map(|pid| lookup_position_brief(&store, pid))
        .unwrap_or(JsonValue::Null);
    {
        let mut tx = store.begin_write();
        tx.put_row("registration_codes", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "regcode.created",
        "registration_code",
        &id,
        JsonValue::obj(vec![
            ("role", JsonValue::from(role)),
            ("presetRole", JsonValue::from(role)),
        ]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![
            ("id", JsonValue::from(id)),
            ("code", JsonValue::from(raw_code)),
            ("kind", JsonValue::from(kind)),
            ("role", JsonValue::from(role)),
            ("presetRole", JsonValue::from(role)),
            (
                "presetDisplayName",
                preset_display_name
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            ("note", note.map(JsonValue::from).unwrap_or(JsonValue::Null)),
            (
                "targetEmail",
                target_email.map(JsonValue::from).unwrap_or(JsonValue::Null),
            ),
            (
                "presetPositionId",
                preset_position_id
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            ("presetPosition", preset_pos_brief),
            ("createdAt", JsonValue::from(created_at)),
            ("expiresAt", JsonValue::from(expires_at)),
        ]),
    ))
}

pub fn get_registration_codes(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let filter_kind = req.query.get("kind").map(String::as_str).filter(|s| !s.is_empty());
    if let Some(k) = filter_kind {
        if !matches!(k, "signup" | "password_reset") {
            return Err(ApiError::validation("kind"));
        }
    }
    let filter_status = req
        .query
        .get("status")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    if let Some(st) = filter_status {
        if !matches!(st, "active" | "used" | "expired" | "revoked") {
            return Err(ApiError::validation("status"));
        }
    }

    let store = state.lock_store();
    let rows = store
        .scan_rows("registration_codes")
        .map_err(|_| ApiError::new("internal_error"))?;
    let now = now_iso();

    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let raw_kind = row_str(&row, "kind");
        let kind = if raw_kind == "password_reset" {
            "password_reset"
        } else {
            "signup"
        };
        if let Some(k) = filter_kind {
            if kind != k {
                continue;
            }
        }
        let used_at = row_str(&row, "used_at");
        let revoked_at = row_str(&row, "revoked_at");
        let expires_at = row_str(&row, "expires_at");
        let status = if !used_at.is_empty() {
            "used"
        } else if !revoked_at.is_empty() {
            "revoked"
        } else if expires_at <= now.as_str() {
            "expired"
        } else {
            "active"
        };
        if let Some(st) = filter_status {
            if status != st {
                continue;
            }
        }

        let target_uid = row_str(&row, "target_user_id");
        let (used_by_status, used_by_name) = if !target_uid.is_empty() {
            match store.get_row("users", &[Value::Text(target_uid.into())]) {
                Ok(Some(u)) => (
                    JsonValue::from(row_str(&u, "status")),
                    JsonValue::from(row_str(&u, "display_name")),
                ),
                _ => (JsonValue::Null, JsonValue::Null),
            }
        } else {
            (JsonValue::Null, JsonValue::Null)
        };

        let effective_role = {
            let pr = row_str(&row, "preset_role");
            if !pr.is_empty() {
                pr
            } else {
                let r = row_str(&row, "role");
                if r.is_empty() { "employee" } else { r }
            }
        };
        let preset_role_json = if kind == "password_reset" {
            JsonValue::Null
        } else {
            JsonValue::from(effective_role)
        };
        let preset_name = row_str(&row, "preset_display_name");
        let note = row_str(&row, "note");
        let created_by = row_str(&row, "created_by");
        let target_email = row_str(&row, "target_email");
        let preset_pos_id = row_str(&row, "preset_position_id");
        let preset_pos_brief = lookup_position_brief(&store, preset_pos_id);
        items.push(JsonValue::obj(vec![
            ("id", JsonValue::from(row_str(&row, "id"))),
            ("kind", JsonValue::from(kind)),
            ("role", JsonValue::from(effective_role)),
            ("presetRole", preset_role_json),
            (
                "presetDisplayName",
                if preset_name.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(preset_name)
                },
            ),
            (
                "note",
                if note.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(note)
                },
            ),
            (
                "targetUserId",
                if target_uid.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(target_uid)
                },
            ),
            (
                "createdBy",
                if created_by.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(created_by)
                },
            ),
            ("status", JsonValue::from(status)),
            (
                "targetEmail",
                if target_email.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(target_email)
                },
            ),
            ("createdAt", JsonValue::from(row_str(&row, "created_at"))),
            ("expiresAt", JsonValue::from(expires_at)),
            (
                "usedAt",
                if used_at.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(used_at)
                },
            ),
            (
                "revokedAt",
                if revoked_at.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(revoked_at)
                },
            ),
            (
                "presetPositionId",
                if preset_pos_id.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(preset_pos_id)
                },
            ),
            ("presetPosition", preset_pos_brief),
            ("usedByStatus", used_by_status),
            ("usedByDisplayName", used_by_name),
        ]));
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("items", JsonValue::Array(items))]),
    ))
}

pub fn post_revoke_registration_code(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let mut row = store
        .get_row("registration_codes", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if row_str(&row, "revoked_at").is_empty() && row_str(&row, "used_at").is_empty() {
        row.insert("revoked_at".into(), Value::Text(now_iso()));
        let mut tx = store.begin_write();
        tx.put_row("registration_codes", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
        state.append_audit(
            &mut store,
            Some(row_str(&authed.user, "id")),
            "regcode.revoked",
            "registration_code",
            id,
            JsonValue::obj(vec![]),
        );
    }

    Ok(Response::no_content())
}

pub fn delete_registration_code(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let row = store
        .get_row("registration_codes", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let used_at = row_str(&row, "used_at");
    let revoked_at = row_str(&row, "revoked_at");
    let expires_at = row_str(&row, "expires_at");
    let now = now_iso();
    let is_expired = expires_at <= now.as_str();
    let is_revoked = !revoked_at.is_empty();

    if !used_at.is_empty() || (!is_expired && !is_revoked) {
        return Err(ApiError::new("code_not_deletable"));
    }

    {
        let mut tx = store.begin_write();
        tx.delete_row("registration_codes", &[Value::Text(id.into())])
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "regcode.deleted",
        "registration_code",
        id,
        JsonValue::obj(vec![]),
    );
    Ok(Response::no_content())
}

fn user_mfa_enrolled(store: &ledger_store::LedgerStore, uid: &str) -> bool {
    match store.get_row("user_totp", &[Value::Text(uid.into())]) {
        Ok(Some(row)) => {
            (!row_str(&row, "confirmed_at").is_empty() || !row_str(&row, "verified_at").is_empty())
                && row_str(&row, "disabled_at").is_empty()
        }
        _ => false,
    }
}

fn user_has_open_entry(store: &ledger_store::LedgerStore, uid: &str) -> bool {
    match store.scan_rows("time_entries") {
        Ok(rows) => rows
            .iter()
            .any(|e| row_str(e, "user_id") == uid && row_str(e, "status") == "open"),
        Err(_) => false,
    }
}

fn user_summary_json(store: &ledger_store::LedgerStore, u: &Row) -> JsonValue {
    let uid = row_str(u, "id");
    let pos_id = row_str(u, "position_id");
    let pos_brief = lookup_position_brief(store, pos_id);
    let deleted_at = row_str(u, "deleted_at");
    JsonValue::obj(vec![
        ("id", JsonValue::from(uid)),
        ("email", JsonValue::from(row_str(u, "email"))),
        ("displayName", JsonValue::from(row_str(u, "display_name"))),
        ("role", JsonValue::from(row_str(u, "role"))),
        ("status", JsonValue::from(row_str(u, "status"))),
        ("timezone", JsonValue::from(row_str(u, "timezone"))),
        ("mfaEnrolled", JsonValue::from(user_mfa_enrolled(store, uid))),
        (
            "hasOpenEntry",
            JsonValue::from(user_has_open_entry(store, uid)),
        ),
        (
            "positionId",
            if pos_id.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(pos_id)
            },
        ),
        ("position", pos_brief),
        ("createdAt", JsonValue::from(row_str(u, "created_at"))),
        (
            "deletedAt",
            if deleted_at.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(deleted_at)
            },
        ),
    ])
}

pub fn get_users(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let filter_status = req.query.get("status").map(String::as_str);
    let store = state.lock_store();
    let rows = store
        .scan_rows("users")
        .map_err(|_| ApiError::new("internal_error"))?;

    let mut users = Vec::new();
    for u in rows {
        let status = row_str(&u, "status");
        match filter_status {
            Some("deleted") => {
                if status != "deleted" {
                    continue;
                }
            }
            Some("all") => {}
            Some(exact) => {
                if status != exact {
                    continue;
                }
            }
            None => {
                if status == "deleted" {
                    continue;
                }
            }
        }
        users.push(user_summary_json(&store, &u));
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("items", JsonValue::Array(users))]),
    ))
}

pub fn patch_user(state: &AppState, req: &Request, id: &str) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let has_role = json.get("role").is_some();
    let has_status = json.get("status").is_some();
    let has_name = json.get("displayName").is_some();
    let has_pos = json.get("positionId").is_some();
    if !has_role && !has_status && !has_name && !has_pos {
        return Err(ApiError::validation("body"));
    }

    let next_role = match json.get("role") {
        None => None,
        Some(JsonValue::String(s)) if matches!(s.as_str(), "admin" | "employee") => {
            Some(s.as_str())
        }
        Some(_) => return Err(ApiError::validation("role")),
    };
    let next_status = match json.get("status") {
        None => None,
        Some(JsonValue::String(s)) if matches!(s.as_str(), "active" | "disabled") => {
            Some(s.as_str())
        }
        Some(_) => return Err(ApiError::validation("status")),
    };
    let next_name = match json.get("displayName") {
        None => None,
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.len() > 200 {
                return Err(ApiError::validation("displayName"));
            }
            Some(trimmed.to_string())
        }
        Some(_) => return Err(ApiError::validation("displayName")),
    };

    let mut store = state.lock_store();
    let mut user = store
        .get_row("users", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if row_str(&user, "status") == "deleted" {
        return Err(ApiError::new("user_deleted"));
    }

    let old_role = row_str(&user, "role").to_string();
    let old_status = row_str(&user, "status").to_string();
    let old_name = row_str(&user, "display_name").to_string();
    let old_pos = row_str(&user, "position_id").to_string();

    let mut changed = false;
    let mut role_changed = false;
    let mut newly_disabled = false;

    if let Some(r) = next_role {
        if r != old_role {
            user.insert("role".into(), Value::Text(r.into()));
            user.insert(
                "mfa_required".into(),
                Value::Int(if r == "admin" { 1 } else { 0 }),
            );
            changed = true;
            role_changed = true;
        }
    }
    if let Some(st) = next_status {
        if st != old_status {
            user.insert("status".into(), Value::Text(st.into()));
            changed = true;
            if st == "disabled" {
                newly_disabled = true;
            }
        }
    }
    if let Some(ref name) = next_name {
        if name.as_str() != old_name {
            let all_users = store
                .scan_rows("users")
                .map_err(|_| ApiError::new("internal_error"))?;
            if all_users.iter().any(|u| {
                row_str(u, "id") != id
                    && row_str(u, "status") != "deleted"
                    && row_str(u, "display_name") == name.as_str()
            }) {
                return Err(ApiError::new("display_name_taken"));
            }
            user.insert("display_name".into(), Value::Text(name.clone()));
            changed = true;
        }
    }
    if let Some(pos_val) = json.get("positionId") {
        match pos_val {
            JsonValue::Null => {
                if !old_pos.is_empty() {
                    user.insert("position_id".into(), Value::Null);
                    changed = true;
                }
            }
            JsonValue::String(s) if !s.trim().is_empty() && s.len() <= 64 => {
                let pid = s.trim();
                if pid != old_pos {
                    assert_assignable_position(&store, Some(pid))?;
                    user.insert("position_id".into(), Value::Text(pid.to_string()));
                    changed = true;
                }
            }
            _ => return Err(ApiError::validation("positionId")),
        }
    }

    if !changed {
        return Ok(Response::json(200, &user_summary_json(&store, &user)));
    }

    // Contract §5.2: prevent leaving zero active admins (409 last_admin).
    let effective_role = row_str(&user, "role");
    let effective_status = row_str(&user, "status");
    let was_active_admin = old_role == "admin" && old_status == "active";
    let stays_active_admin = effective_role == "admin" && effective_status == "active";
    if was_active_admin && !stays_active_admin {
        let active_admins = store
            .scan_rows("users")
            .map_err(|_| ApiError::new("internal_error"))?
            .into_iter()
            .filter(|u| row_str(u, "role") == "admin" && row_str(u, "status") == "active")
            .count();
        if active_admins <= 1 {
            return Err(ApiError::new("last_admin"));
        }
    }

    user.insert("updated_at".into(), Value::Text(now_iso()));
    let updated = user.clone();

    let revoke_reason = if role_changed {
        Some("role_changed")
    } else if newly_disabled {
        Some("disabled")
    } else {
        None
    };
    let sessions_to_revoke = if revoke_reason.is_some() {
        store
            .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
    } else {
        Vec::new()
    };

    {
        let mut tx = store.begin_write();
        tx.put_row("users", user)
            .map_err(|_| ApiError::new("internal_error"))?;
        for s in &sessions_to_revoke {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(s, "id_hash").into())]);
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "user.updated",
        "user",
        id,
        JsonValue::obj(vec![
            ("role", JsonValue::from(row_str(&updated, "role"))),
            ("status", JsonValue::from(row_str(&updated, "status"))),
        ]),
    );
    if let Some(reason) = revoke_reason {
        state.append_audit(
            &mut store,
            Some(row_str(&authed.user, "id")),
            "user.sessions_revoked",
            "user",
            id,
            JsonValue::obj(vec![("reason", JsonValue::from(reason))]),
        );
    }

    Ok(Response::json(200, &user_summary_json(&store, &updated)))
}

pub fn delete_user(state: &AppState, req: &Request, id: &str) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    if row_str(&authed.user, "id") == id {
        return Err(ApiError::new("cannot_delete_self"));
    }

    let mut store = state.lock_store();
    let mut user = store
        .get_row("users", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if row_str(&user, "status") == "deleted" {
        return Err(ApiError::new("user_deleted"));
    }

    user.insert("status".into(), Value::Text("deleted".into()));
    user.insert("updated_at".into(), Value::Text(now_iso()));

    let sessions = store
        .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?;

    {
        let mut tx = store.begin_write();
        tx.put_row("users", user)
            .map_err(|_| ApiError::new("internal_error"))?;
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "user.deleted",
        "user",
        id,
        JsonValue::obj(vec![]),
    );
    Ok(Response::no_content())
}

fn parse_opt_json_obj(raw: &str) -> Option<JsonValue> {
    if raw.is_empty() {
        return None;
    }
    match parse_json(raw) {
        Ok(v @ JsonValue::Object(_)) => Some(v),
        _ => None,
    }
}

pub fn get_audit_log(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let limit = req
        .query
        .get("limit")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(50)
        .clamp(1, 500);
    let f_actor = req.query.get("actorUserId").map(String::as_str).filter(|s| !s.is_empty());
    let f_action = req.query.get("action").map(String::as_str).filter(|s| !s.is_empty());
    let f_target_kind = req.query.get("targetKind").map(String::as_str).filter(|s| !s.is_empty());
    let f_target_id = req.query.get("targetId").map(String::as_str).filter(|s| !s.is_empty());

    let store = state.lock_store();
    let mut rows: Vec<Row> = store
        .scan_rows("audit_log")
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .filter(|r| {
            if let Some(a) = f_actor {
                if row_str(r, "actor_user_id") != a {
                    return false;
                }
            }
            if let Some(act) = f_action {
                if row_str(r, "action") != act {
                    return false;
                }
            }
            if let Some(tk) = f_target_kind {
                if row_str(r, "target_kind") != tk {
                    return false;
                }
            }
            if let Some(tid) = f_target_id {
                if row_str(r, "target_id") != tid {
                    return false;
                }
            }
            true
        })
        .collect();

    rows.sort_by(|a, b| {
        let ta = {
            let v = row_str(a, "at");
            if v.is_empty() { row_str(a, "created_at") } else { v }
        };
        let tb = {
            let v = row_str(b, "at");
            if v.is_empty() { row_str(b, "created_at") } else { v }
        };
        tb.cmp(ta).then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });
    rows.truncate(limit);

    let items: Vec<JsonValue> = rows
        .into_iter()
        .map(|r| {
            let actor = row_str(&r, "actor_user_id");
            let at = {
                let v = row_str(&r, "at");
                if v.is_empty() { row_str(&r, "created_at") } else { v }
            };
            let actor_kind = {
                let k = row_str(&r, "actor_kind");
                if !k.is_empty() {
                    k
                } else if !actor.is_empty() {
                    "user"
                } else {
                    "system"
                }
            };
            let target_kind = row_str(&r, "target_kind");
            let target_id = row_str(&r, "target_id");
            let detail = parse_opt_json_obj(row_str(&r, "detail_json"));
            let before = parse_opt_json_obj(row_str(&r, "before_json"))
                .or_else(|| {
                    detail.as_ref().and_then(|d| match d.get("before") {
                        Some(v @ JsonValue::Object(_)) => Some(v.clone()),
                        _ => None,
                    })
                })
                .unwrap_or(JsonValue::Null);
            let after = parse_opt_json_obj(row_str(&r, "after_json"))
                .or_else(|| {
                    detail.as_ref().and_then(|d| match d.get("after") {
                        Some(v @ JsonValue::Object(_)) => Some(v.clone()),
                        _ => None,
                    })
                })
                .unwrap_or(JsonValue::Null);
            let meta = parse_opt_json_obj(row_str(&r, "meta_json"))
                .or_else(|| {
                    detail.as_ref().and_then(|d| match d.get("meta") {
                        Some(v @ JsonValue::Object(_)) => Some(v.clone()),
                        _ => {
                            if let Some(obj) = d.as_object() {
                                let rest: Vec<(String, JsonValue)> = obj
                                    .iter()
                                    .filter(|(k, _)| k.as_str() != "before" && k.as_str() != "after" && k.as_str() != "meta")
                                    .map(|(k, v)| (k.clone(), v.clone()))
                                    .collect();
                                if rest.is_empty() {
                                    None
                                } else {
                                    Some(JsonValue::Object(rest.into_iter().collect()))
                                }
                            } else {
                                None
                            }
                        }
                    })
                })
                .unwrap_or(JsonValue::Null);
            let ip = row_str(&r, "ip");
            let ua = row_str(&r, "user_agent");
            JsonValue::obj(vec![
                ("id", JsonValue::from(row_str(&r, "id"))),
                ("at", JsonValue::from(at)),
                (
                    "actorUserId",
                    if actor.is_empty() { JsonValue::Null } else { JsonValue::from(actor) },
                ),
                ("actorKind", JsonValue::from(actor_kind)),
                ("action", JsonValue::from(row_str(&r, "action"))),
                (
                    "targetKind",
                    if target_kind.is_empty() { JsonValue::Null } else { JsonValue::from(target_kind) },
                ),
                (
                    "targetId",
                    if target_id.is_empty() { JsonValue::Null } else { JsonValue::from(target_id) },
                ),
                ("before", before),
                ("after", after),
                ("meta", meta),
                ("ip", if ip.is_empty() { JsonValue::Null } else { JsonValue::from(ip) }),
                ("userAgent", if ua.is_empty() { JsonValue::Null } else { JsonValue::from(ua) }),
            ])
        })
        .collect();

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("items", JsonValue::Array(items)),
            ("nextCursor", JsonValue::Null),
        ]),
    ))
}

pub fn get_admin_settings(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let store = state.lock_store();
    let tz = crate::routes::common::ledger_timezone(&store);
    let rows = store
        .scan_rows("app_settings")
        .map_err(|_| ApiError::new("internal_error"))?;

    let mut map = std::collections::BTreeMap::new();
    for r in rows {
        map.insert(
            row_str(&r, "key").to_string(),
            JsonValue::from(row_str(&r, "value")),
        );
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("ledgerTimezone", JsonValue::from(tz)),
            ("settings", JsonValue::Object(map)),
        ]),
    ))
}

pub fn get_admin_settings_timezones(
    state: &AppState,
    req: &Request,
) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let list: Vec<JsonValue> = crate::time::supported_timezones()
        .iter()
        .map(|s| JsonValue::from(s.as_str()))
        .collect();
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("timezones", JsonValue::Array(list))]),
    ))
}

pub fn patch_admin_settings(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let next_tz = json
        .get("ledgerTimezone")
        .and_then(JsonValue::as_str)
        .filter(|s| crate::time::is_valid_iana_timezone(s))
        .ok_or_else(|| ApiError::validation("ledgerTimezone"))?;

    let mut store = state.lock_store();
    let current = crate::routes::common::ledger_timezone(&store);
    if next_tz != current {
        let mut srow = Row::new();
        srow.insert("key".into(), Value::Text("ledger_timezone".into()));
        srow.insert("value".into(), Value::Text(next_tz.to_string()));
        {
            let mut tx = store.begin_write();
            tx.put_row("settings", srow.clone())
                .map_err(|_| ApiError::new("internal_error"))?;
            let _ = tx.put_row("app_settings", srow);
            tx.commit().map_err(|_| ApiError::new("internal_error"))?;
            state.sync_wal_len();
        }
        state.append_audit(
            &mut store,
            Some(row_str(&authed.user, "id")),
            "settings.ledger_timezone_changed",
            "settings",
            "ledger_timezone",
            JsonValue::obj(vec![("ledgerTimezone", JsonValue::from(next_tz))]),
        );
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("ledgerTimezone", JsonValue::from(next_tz))]),
    ))
}

pub fn post_user_mfa_reset(
    state: &AppState,
    req: &Request,
    user_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let target = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if row_str(&target, "status") == "deleted" {
        return Err(ApiError::new("user_deleted"));
    }

    let totp = store
        .get_row("user_totp", &[Value::Text(user_id.into())])
        .ok()
        .flatten();
    let creds = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(user_id.into())],
        )
        .unwrap_or_default();
    let recs: Vec<Row> = store
        .scan_rows("recovery_codes")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "user_id") == user_id)
        .collect();
    let sessions = store
        .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(user_id.into())])
        .unwrap_or_default();

    let now = now_unix_secs();
    let had_totp = totp.is_some();
    let had_live_cred = creds.iter().any(|c| row_str(c, "revoked_at").is_empty());
    let had_rec = recs.iter().any(|r| row_str(r, "used_at").is_empty());
    let had_second_factor = had_totp || had_live_cred || had_rec;
    let live_session_count = sessions
        .iter()
        .filter(|s| crate::state::row_i64(s, "expires_at").unwrap_or(0) > now)
        .count();

    {
        let mut tx = store.begin_write();
        if had_totp {
            let _ = tx.delete_row("user_totp", &[Value::Text(user_id.into())]);
        }
        for c in creds {
            let _ = tx.delete_row(
                "webauthn_credentials",
                &[Value::Text(row_str(&c, "id").into())],
            );
        }
        for r in recs {
            let _ = tx.delete_row("recovery_codes", &[Value::Text(row_str(&r, "id").into())]);
        }
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let actor_id = row_str(&authed.user, "id").to_string();
    if had_second_factor {
        state.append_audit(
            &mut store,
            Some(&actor_id),
            "mfa.reset_by_admin",
            "user",
            user_id,
            JsonValue::obj(vec![("target_user_id", JsonValue::from(user_id))]),
        );
    }
    if live_session_count > 0 {
        state.append_audit(
            &mut store,
            Some(&actor_id),
            "user.sessions_revoked",
            "user",
            user_id,
            JsonValue::obj(vec![
                ("count", JsonValue::Int(live_session_count as i64)),
                ("reason", JsonValue::from("mfa_reset")),
            ]),
        );
    }

    Ok(Response::no_content())
}

pub fn post_user_sessions_revoke(
    state: &AppState,
    req: &Request,
    user_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let target = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if row_str(&target, "status") == "deleted" {
        return Err(ApiError::new("user_deleted"));
    }

    let sessions = store
        .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(user_id.into())])
        .unwrap_or_default();
    let now = now_unix_secs();
    let live_count = sessions
        .iter()
        .filter(|s| crate::state::row_i64(s, "expires_at").unwrap_or(0) > now)
        .count();

    if !sessions.is_empty() {
        let mut tx = store.begin_write();
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    if live_count > 0 {
        state.append_audit(
            &mut store,
            Some(row_str(&authed.user, "id")),
            "user.sessions_revoked",
            "user",
            user_id,
            JsonValue::obj(vec![
                ("count", JsonValue::Int(live_count as i64)),
                ("reason", JsonValue::from("admin")),
            ]),
        );
    }
    Ok(Response::no_content())
}

pub fn post_user_password_reset_code(
    state: &AppState,
    req: &Request,
    user_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = if body_str.trim().is_empty() {
        JsonValue::obj(vec![])
    } else {
        parse_json(body_str).map_err(|_| ApiError::validation("body"))?
    };

    let expires_in_hours = match json.get("expiresInHours") {
        None => 24i64,
        Some(v) => v
            .as_i64()
            .filter(|h| (1..=168).contains(h))
            .ok_or_else(|| ApiError::validation("expiresInHours"))?,
    };

    let mut store = state.lock_store();
    let target = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    match row_str(&target, "status") {
        "deleted" => return Err(ApiError::new("user_deleted")),
        "disabled" => return Err(ApiError::validation("status")),
        _ => {}
    }

    let now_secs = now_unix_secs();
    let now_str = format_iso(now_secs);
    let expires_at = format_iso(now_secs + expires_in_hours * 3600);
    let actor_id = row_str(&authed.user, "id").to_string();

    let existing_codes: Vec<Row> = store
        .scan_rows("registration_codes")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| {
            row_str(r, "kind") == "password_reset"
                && row_str(r, "target_user_id") == user_id
                && row_str(r, "used_at").is_empty()
                && row_str(r, "revoked_at").is_empty()
                && row_str(r, "expires_at") > now_str.as_str()
        })
        .collect();

    let id = new_id();
    let raw_code = generate_human_code();
    let code_hash = sha256_hex(normalize_code(&raw_code).as_bytes());

    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("code_hash".into(), Value::Text(code_hash));
    row.insert("kind".into(), Value::Text("password_reset".into()));
    row.insert("role".into(), Value::Text(row_str(&target, "role").into()));
    row.insert("target_email".into(), Value::Null);
    row.insert("target_user_id".into(), Value::Text(user_id.into()));
    row.insert("created_by".into(), Value::Text(actor_id.clone()));
    row.insert("created_at".into(), Value::Text(now_str.clone()));
    row.insert("expires_at".into(), Value::Text(expires_at.clone()));
    row.insert("used_at".into(), Value::Null);
    row.insert("revoked_at".into(), Value::Null);

    {
        let mut tx = store.begin_write();
        for mut old in existing_codes {
            old.insert("revoked_at".into(), Value::Text(now_str.clone()));
            old.insert("revoked_by".into(), Value::Text(actor_id.clone()));
            let _ = tx.put_row("registration_codes", old);
        }
        tx.put_row("registration_codes", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&actor_id),
        "regcode.created",
        "registration_code",
        &id,
        JsonValue::obj(vec![
            ("kind", JsonValue::from("password_reset")),
            ("target_user_id", JsonValue::from(user_id)),
            ("expiresAt", JsonValue::from(expires_at.as_str())),
        ]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![
            ("code", JsonValue::from(raw_code)),
            ("expiresAt", JsonValue::from(expires_at)),
        ]),
    ))
}

