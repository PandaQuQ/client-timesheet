//! Clock routes: `GET /api/clock/status`, `POST /api/clock/in`, `POST /api/clock/out`.

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::{new_id, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::projects::{is_member_assigned, is_project_archived};
use crate::routes::work::{
    assert_no_overlap, attach_entry_photos, entry_audit_snapshot, entry_json_with_store,
    find_open_entry, parse_optional_is_overtime, parse_photo_ids,
};
use crate::state::{row_i64, row_str, AppState};
use crate::time::{
    floor_minute, format_iso_minute, now_iso, now_iso_millis, now_unix_secs, parse_iso_unix,
    parse_utc_iso_to_minute,
};

const CUSTOM_LOOKBACK_SECS: i64 = 30 * 86_400;
const CUSTOM_MAX_DURATION_SECS: i64 = 24 * 3600;
const NOTE_MAX: usize = 500;
const PROJECT_MAX: usize = 100;

pub fn get_clock_status(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let store = state.lock_store();
    let open = find_open_entry(&store, uid);
    let open_json = match open {
        Some(ref row) => entry_json_with_store(&store, row),
        None => JsonValue::Null,
    };
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("open", open_json),
            ("serverNow", JsonValue::from(now_iso_millis())),
        ]),
    ))
}

pub fn post_clock_in(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let role = row_str(&authed.user, "role").to_string();

    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(|| ApiError::new("idempotency_key_required"))?;
    let payload_hash = sha256_hex(&req.body);

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = if body_str.trim().is_empty() {
        JsonValue::obj(vec![])
    } else {
        parse_json(body_str).map_err(|_| ApiError::validation("body"))?
    };

    let project_text = match json.get("project") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let t = s.trim();
            if t.chars().count() > PROJECT_MAX {
                return Err(ApiError::validation("project"));
            }
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("project")),
    };
    let note = match json.get("note") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let t = s.trim();
            if t.chars().count() > NOTE_MAX {
                return Err(ApiError::validation("note"));
            }
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("note")),
    };
    let photo_ids = parse_photo_ids(json.get("photoIds"))?;
    let is_overtime = parse_optional_is_overtime(json.get("isOvertime"))?.unwrap_or(false);

    let now_secs = now_unix_secs();
    let now_min = floor_minute(now_secs);
    let started_at = match json.get("at") {
        None | Some(JsonValue::Null) => format_iso_minute(now_secs),
        Some(JsonValue::String(s)) => {
            let Some((at_secs, at_iso)) = parse_utc_iso_to_minute(s) else {
                return Err(ApiError::validation("at"));
            };
            if at_secs > now_min || at_secs < now_min - CUSTOM_LOOKBACK_SECS {
                return Err(ApiError::validation("at"));
            }
            at_iso
        }
        Some(_) => return Err(ApiError::validation("at")),
    };

    let mut store = state.lock_store();
    if let Some(replay) =
        state.check_idempotency(&store, &uid, "clock/in", idem_key, &payload_hash)?
    {
        return Ok(replay);
    }
    let project_id = assert_can_clock_project(&store, &uid, &role, json.get("projectId"))?;

    if find_open_entry(&store, &uid).is_some() {
        return Err(ApiError::new("already_clocked_in"));
    }
    assert_no_overlap(&store, &uid, &started_at, None, None)?;

    let id = new_id();
    let now_str = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.clone()));
    row.insert("started_at".into(), Value::Text(started_at));
    row.insert("ended_at".into(), Value::Null);
    row.insert(
        "project".into(),
        project_text.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "project_id".into(),
        project_id.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert("note".into(), note.map(Value::Text).unwrap_or(Value::Null));
    row.insert("is_overtime".into(), Value::Int(i64::from(is_overtime)));
    row.insert("status".into(), Value::Text("open".into()));
    row.insert("source".into(), Value::Text("clock".into()));
    row.insert("version".into(), Value::Int(1));
    row.insert("deleted_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now_str.clone()));
    row.insert("updated_at".into(), Value::Text(now_str));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    attach_entry_photos(state, &mut store, &id, &uid, &photo_ids)?;

    state.append_audit(
        &mut store,
        Some(&uid),
        "time_entry.clock_in",
        "time_entry",
        &id,
        JsonValue::obj(vec![
            ("id", JsonValue::from(id.as_str())),
            ("after", entry_audit_snapshot(&row)),
        ]),
    );

    let out = JsonValue::obj(vec![
        ("entry", entry_json_with_store(&store, &row)),
        ("serverNow", JsonValue::from(now_iso_millis())),
    ]);
    state.save_idempotency(
        &mut store,
        (&uid, "clock/in", idem_key),
        &payload_hash,
        201,
        &out,
    );
    Ok(Response::json(201, &out))
}

pub fn post_clock_out(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();

    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(|| ApiError::new("idempotency_key_required"))?;
    let payload_hash = sha256_hex(&req.body);

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = if body_str.trim().is_empty() {
        JsonValue::obj(vec![])
    } else {
        parse_json(body_str).map_err(|_| ApiError::validation("body"))?
    };

    let note_in = match json.get("note") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let t = s.trim();
            if t.chars().count() > NOTE_MAX {
                return Err(ApiError::validation("note"));
            }
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("note")),
    };
    let photo_ids = parse_photo_ids(json.get("photoIds"))?;

    let now_secs = now_unix_secs();
    let now_min = floor_minute(now_secs);
    let custom_at = match json.get("at") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let Some((at_secs, at_iso)) = parse_utc_iso_to_minute(s) else {
                return Err(ApiError::validation("at"));
            };
            if at_secs > now_min || at_secs < now_min - CUSTOM_LOOKBACK_SECS {
                return Err(ApiError::validation("at"));
            }
            Some((at_secs, at_iso))
        }
        Some(_) => return Err(ApiError::validation("at")),
    };
    let ended_at = match &custom_at {
        Some((_, iso)) => iso.clone(),
        None => format_iso_minute(now_secs),
    };

    let mut store = state.lock_store();
    if let Some(replay) =
        state.check_idempotency(&store, &uid, "clock/out", idem_key, &payload_hash)?
    {
        return Ok(replay);
    }
    let open = find_open_entry(&store, &uid).ok_or_else(|| ApiError::new("not_clocked_in"))?;
    let open_id = row_str(&open, "id").to_string();
    let started_at = row_str(&open, "started_at").to_string();
    if ended_at.as_str() <= started_at.as_str() {
        return Err(ApiError::new("entry_too_short"));
    }
    if let Some((at_secs, _)) = custom_at {
        if let Some(start_secs) = parse_iso_unix(&started_at) {
            if at_secs - start_secs > CUSTOM_MAX_DURATION_SECS {
                return Err(ApiError::validation("endedAt"));
            }
        }
    }
    assert_no_overlap(&store, &uid, &started_at, Some(&ended_at), Some(&open_id))?;
    attach_entry_photos(state, &mut store, &open_id, &uid, &photo_ids)?;

    let mut next = open.clone();
    next.insert("ended_at".into(), Value::Text(ended_at));
    next.insert("status".into(), Value::Text("closed".into()));
    if row_str(&open, "note").is_empty() {
        if let Some(n) = note_in {
            next.insert("note".into(), Value::Text(n));
        }
    }
    let next_ver = row_i64(&open, "version").unwrap_or(1) + 1;
    next.insert("version".into(), Value::Int(next_ver));
    next.insert("updated_at".into(), Value::Text(now_iso()));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "time_entry.clock_out",
        "time_entry",
        &open_id,
        JsonValue::obj(vec![("id", JsonValue::from(open_id.as_str()))]),
    );

    let out = JsonValue::obj(vec![
        ("entry", entry_json_with_store(&store, &next)),
        ("serverNow", JsonValue::from(now_iso_millis())),
    ]);
    state.save_idempotency(
        &mut store,
        (&uid, "clock/out", idem_key),
        &payload_hash,
        200,
        &out,
    );
    Ok(Response::json(200, &out))
}

fn assert_can_clock_project(
    store: &LedgerStore,
    uid: &str,
    role: &str,
    raw: Option<&JsonValue>,
) -> Result<Option<String>, ApiError> {
    let pid = match raw {
        None | Some(JsonValue::Null) => return Ok(None),
        Some(JsonValue::String(s)) if !s.trim().is_empty() => s.trim().to_string(),
        Some(_) => return Err(ApiError::validation("projectId")),
    };
    let proj = store
        .get_row("projects", &[Value::Text(pid.clone())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::validation("projectId"))?;
    if role != "admin" && !is_member_assigned(store, uid, &pid) {
        return Err(ApiError::new("project_not_assigned"));
    }
    if is_project_archived(&proj) {
        return Err(ApiError::new("project_archived"));
    }
    Ok(Some(pid))
}
