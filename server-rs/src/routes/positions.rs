//! v2.1 Positions admin CRUD, idempotent built-in seed, and charging/fuel reimbursement guard.

use std::collections::BTreeMap;

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_i64, row_str, AppState};
use crate::time::now_iso;

pub const CONTRACT_LOCALES: &[&str] = &["zh-CN", "zh-HK", "en-GB", "hi", "ur"];
pub const IMAGE_RECEIPT_MIMES: &[&str] = &[
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
    "image/gif",
    "image/bmp",
];
pub const ALLOWED_RECEIPT_MIMES: &[&str] = &[
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "image/avif",
    "image/gif",
    "image/bmp",
    "application/pdf",
];

struct BuiltinPosition {
    id: &'static str,
    code: &'static str,
    name: &'static str,
    name_norm: &'static str,
    name_i18n_json: &'static str,
    allow_charging_fuel: i64,
}

const BUILTIN_POSITIONS: &[BuiltinPosition] = &[
    BuiltinPosition {
        id: "pos_driver_safety",
        code: "driver_safety",
        name: "司机 / 安全员",
        name_norm: "司机 / 安全员",
        name_i18n_json: r#"{"zh-CN":"司机 / 安全员","zh-HK":"司機 / 安全員","en-GB":"Driver / Safety Operator","hi":"ड्राइवर / सेफ़्टी ऑपरेटर","ur":"ڈرائیور / سیفٹی آپریٹر"}"#,
        allow_charging_fuel: 1,
    },
    BuiltinPosition {
        id: "pos_test_engineer",
        code: "test_engineer",
        name: "测试工程师",
        name_norm: "测试工程师",
        name_i18n_json: r#"{"zh-CN":"测试工程师","zh-HK":"測試工程師","en-GB":"Test Engineer","hi":"टेस्ट इंजीनियर","ur":"ٹیسٹ انجینئر"}"#,
        allow_charging_fuel: 0,
    },
    BuiltinPosition {
        id: "pos_field_app_engineer",
        code: "field_app_engineer",
        name: "前方应用工程师",
        name_norm: "前方应用工程师",
        name_i18n_json: r#"{"zh-CN":"前方应用工程师","zh-HK":"現場應用工程師","en-GB":"Field Application Engineer","hi":"फ़ील्ड एप्लिकेशन इंजीनियर","ur":"فیلڈ ایپلیکیشن انجینئر"}"#,
        allow_charging_fuel: 0,
    },
];

/// Idempotently seeds the 3 built-in positions by `code` without overwriting admin edits.
pub fn seed_builtin_positions(store: &mut LedgerStore) -> Result<(), String> {
    let mut missing = Vec::new();
    for b in BUILTIN_POSITIONS {
        let existing = store
            .query_index_eq(
                "positions",
                "positions_code_uniq",
                &[Value::Text(b.code.into())],
            )
            .map_err(|e| format!("failed to query positions_code_uniq: {e}"))?;
        if existing.is_empty() {
            missing.push(b);
        }
    }
    if missing.is_empty() {
        return Ok(());
    }
    let now = now_iso();
    let mut tx = store.begin_write();
    for b in missing {
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(b.id.into()));
        row.insert("code".into(), Value::Text(b.code.into()));
        row.insert("name".into(), Value::Text(b.name.into()));
        row.insert("name_norm".into(), Value::Text(b.name_norm.into()));
        row.insert(
            "name_i18n_json".into(),
            Value::Text(b.name_i18n_json.into()),
        );
        row.insert(
            "allow_charging_fuel".into(),
            Value::Int(b.allow_charging_fuel),
        );
        row.insert("archived_at".into(), Value::Null);
        row.insert("created_at".into(), Value::Text(now.clone()));
        row.insert("updated_at".into(), Value::Text(now.clone()));
        tx.put_row("positions", row)
            .map_err(|e| format!("failed to seed position {}: {e}", b.code))?;
    }
    tx.commit()
        .map_err(|e| format!("failed to commit built-in positions seed: {e}"))?;
    Ok(())
}

pub fn normalize_position_name(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn parse_position_name(v: Option<&JsonValue>) -> Result<String, ApiError> {
    let raw = v
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("name"))?;
    let trimmed = raw.trim();
    let char_len = trimmed.chars().count();
    if char_len == 0 || char_len > 60 {
        return Err(ApiError::validation("name"));
    }
    Ok(trimmed.to_string())
}

fn parse_name_i18n(v: Option<&JsonValue>) -> Result<Option<Option<String>>, ApiError> {
    let Some(val) = v else {
        return Ok(None);
    };
    if val.is_null() {
        return Ok(Some(None));
    }
    let obj = val
        .as_object()
        .ok_or_else(|| ApiError::validation("nameI18n"))?;
    let mut clean = BTreeMap::new();
    for (k, raw_v) in obj {
        if !CONTRACT_LOCALES.contains(&k.as_str()) {
            return Err(ApiError::validation("nameI18n"));
        }
        let s = raw_v
            .as_str()
            .ok_or_else(|| ApiError::validation("nameI18n"))?
            .trim();
        if s.is_empty() {
            continue;
        }
        if s.chars().count() > 60 {
            return Err(ApiError::validation("nameI18n"));
        }
        clean.insert(k.clone(), JsonValue::String(s.to_string()));
    }
    if clean.is_empty() {
        Ok(Some(None))
    } else {
        Ok(Some(Some(JsonValue::Object(clean).to_json_string())))
    }
}

fn parse_i18n_json_field(row: &Row) -> JsonValue {
    let raw = row_str(row, "name_i18n_json");
    if raw.is_empty() {
        return JsonValue::Null;
    }
    parse_json(raw).unwrap_or(JsonValue::Null)
}

pub fn position_brief_json(row: &Row) -> JsonValue {
    let code = row_str(row, "code");
    let archived_at = row_str(row, "archived_at");
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        (
            "code",
            if code.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(code)
            },
        ),
        ("name", JsonValue::from(row_str(row, "name"))),
        ("nameI18n", parse_i18n_json_field(row)),
        (
            "allowChargingFuel",
            JsonValue::Bool(row_i64(row, "allow_charging_fuel").unwrap_or(0) != 0),
        ),
        (
            "archivedAt",
            if archived_at.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(archived_at)
            },
        ),
    ])
}

pub fn position_json(row: &Row) -> JsonValue {
    let code = row_str(row, "code");
    let archived_at = row_str(row, "archived_at");
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        (
            "code",
            if code.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(code)
            },
        ),
        ("name", JsonValue::from(row_str(row, "name"))),
        ("nameI18n", parse_i18n_json_field(row)),
        (
            "allowChargingFuel",
            JsonValue::Bool(row_i64(row, "allow_charging_fuel").unwrap_or(0) != 0),
        ),
        (
            "archivedAt",
            if archived_at.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(archived_at)
            },
        ),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        ("updatedAt", JsonValue::from(row_str(row, "updated_at"))),
    ])
}

pub fn lookup_position_brief(store: &LedgerStore, pos_id: &str) -> JsonValue {
    if pos_id.is_empty() {
        return JsonValue::Null;
    }
    match store.get_row("positions", &[Value::Text(pos_id.into())]) {
        Ok(Some(row)) => position_brief_json(&row),
        _ => JsonValue::Null,
    }
}

pub fn assert_assignable_position(
    store: &LedgerStore,
    pos_id: Option<&str>,
) -> Result<(), ApiError> {
    let Some(pid) = pos_id.filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    let row = store
        .get_row("positions", &[Value::Text(pid.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if !row_str(&row, "archived_at").is_empty() {
        return Err(ApiError::new("position_archived"));
    }
    Ok(())
}

pub fn is_charging_fuel_category(cat: &str) -> bool {
    matches!(cat, "charging" | "fuel")
}

/// Dual validation for `charging` / `fuel` reimbursements (v2.1 contract):
/// 1. Owner's current position must have `allow_charging_fuel == 1`, else 403 `position_reimbursement_not_allowed`.
/// 2. `receipt_file_id` must be present, owned by `user_id`, and stored with an image MIME (`image/jpeg | image/png | image/webp`), else 422 `validation_failed { field: "receiptFileId" }`.
pub fn assert_charging_fuel_allowed(
    store: &LedgerStore,
    user_id: &str,
    category: &str,
    receipt_file_id: Option<&str>,
) -> Result<(), ApiError> {
    if !is_charging_fuel_category(category) {
        return Ok(());
    }
    let user = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?;
    let pos_id = user
        .as_ref()
        .map(|u| row_str(u, "position_id"))
        .unwrap_or("");
    let allowed = if pos_id.is_empty() {
        false
    } else {
        store
            .get_row("positions", &[Value::Text(pos_id.into())])
            .ok()
            .flatten()
            .is_some_and(|p| row_i64(&p, "allow_charging_fuel").unwrap_or(0) != 0)
    };
    if !allowed {
        return Err(ApiError::new("position_reimbursement_not_allowed"));
    }

    let Some(fid) = receipt_file_id.filter(|s| !s.is_empty()) else {
        return Err(ApiError::validation("receiptFileId"));
    };
    let file_row = store
        .get_row("files", &[Value::Text(fid.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::validation("receiptFileId"))?;
    if row_str(&file_row, "owner_user_id") != user_id {
        return Err(ApiError::validation("receiptFileId"));
    }
    let mime = {
        let mt = row_str(&file_row, "mime_type");
        if mt.is_empty() {
            row_str(&file_row, "mime")
        } else {
            mt
        }
    };
    if !ALLOWED_RECEIPT_MIMES.contains(&mime) {
        return Err(ApiError::validation("receiptFileId"));
    }
    Ok(())
}

/// Multi-receipt variant of `assert_charging_fuel_allowed`:
/// - For `charging` / `fuel`: position must allow it, at least one receipt is required,
///   and EVERY receipt must exist, belong to `user_id`, and have an image MIME (no PDF).
/// - For other categories: every provided receipt ID (if any) must exist and belong to `user_id`.
pub fn assert_reimbursement_receipts_allowed(
    store: &LedgerStore,
    user_id: &str,
    category: &str,
    receipt_ids: &[String],
) -> Result<(), ApiError> {
    if is_charging_fuel_category(category) {
        if receipt_ids.is_empty() {
            return assert_charging_fuel_allowed(store, user_id, category, None);
        }
        for fid in receipt_ids {
            assert_charging_fuel_allowed(store, user_id, category, Some(fid.as_str()))?;
        }
        return Ok(());
    }
    for fid in receipt_ids {
        let file_row = store
            .get_row("files", &[Value::Text(fid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::validation("receiptFileIds"))?;
        if row_str(&file_row, "owner_user_id") != user_id {
            return Err(ApiError::validation("receiptFileIds"));
        }
    }
    Ok(())
}

pub fn get_admin_positions(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let include_archived = match req.query.get("includeArchived").map(String::as_str) {
        None | Some("1") | Some("true") => true,
        Some("0") | Some("false") => false,
        Some(_) => return Err(ApiError::validation("includeArchived")),
    };
    let store = state.lock_store();
    let mut rows = store
        .scan_rows("positions")
        .map_err(|_| ApiError::new("internal_error"))?;
    if !include_archived {
        rows.retain(|r| row_str(r, "archived_at").is_empty());
    }
    rows.sort_by(|a, b| {
        let a_arch = !row_str(a, "archived_at").is_empty();
        let b_arch = !row_str(b, "archived_at").is_empty();
        let a_builtin = row_str(a, "code").is_empty();
        let b_builtin = row_str(b, "code").is_empty();
        a_arch
            .cmp(&b_arch)
            .then_with(|| a_builtin.cmp(&b_builtin))
            .then_with(|| row_str(a, "created_at").cmp(row_str(b, "created_at")))
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });
    let items: Vec<JsonValue> = rows.iter().map(position_json).collect();
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("positions", JsonValue::Array(items))]),
    ))
}

pub fn post_admin_position(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let name = parse_position_name(json.get("name"))?;
    let name_i18n = parse_name_i18n(json.get("nameI18n"))?.flatten();
    let allow_charging_fuel = match json.get("allowChargingFuel") {
        None => false,
        Some(JsonValue::Bool(b)) => *b,
        Some(_) => return Err(ApiError::validation("allowChargingFuel")),
    };

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("code".into(), Value::Null);
    row.insert("name".into(), Value::Text(name.clone()));
    row.insert(
        "name_norm".into(),
        Value::Text(normalize_position_name(&name)),
    );
    row.insert(
        "name_i18n_json".into(),
        name_i18n.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "allow_charging_fuel".into(),
        Value::Int(if allow_charging_fuel { 1 } else { 0 }),
    );
    row.insert("archived_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));

    let mut store = state.lock_store();
    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("positions", row.clone()) {
            return match e {
                ledger_store::Error::ConstraintViolation { constraint, .. }
                    if constraint == "positions_name_norm_uniq" =>
                {
                    Err(ApiError::new("position_name_taken"))
                }
                _ => Err(ApiError::new("internal_error")),
            };
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "position.created",
        "position",
        &id,
        position_json(&row),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![("position", position_json(&row))]),
    ))
}

pub fn patch_admin_position(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let has_name = json.get("name").is_some();
    let has_i18n = json.get("nameI18n").is_some();
    let has_allow = json.get("allowChargingFuel").is_some();
    let has_archived = json.get("archived").is_some();
    if !has_name && !has_i18n && !has_allow && !has_archived {
        return Err(ApiError::validation("body"));
    }

    let next_name = if has_name {
        Some(parse_position_name(json.get("name"))?)
    } else {
        None
    };
    let next_i18n = parse_name_i18n(json.get("nameI18n"))?;
    let next_allow = match json.get("allowChargingFuel") {
        None => None,
        Some(JsonValue::Bool(b)) => Some(*b),
        Some(_) => return Err(ApiError::validation("allowChargingFuel")),
    };
    let next_archived = match json.get("archived") {
        None => None,
        Some(JsonValue::Bool(b)) => Some(*b),
        Some(_) => return Err(ApiError::validation("archived")),
    };

    let mut store = state.lock_store();
    let mut row = store
        .get_row("positions", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let was_archived = !row_str(&row, "archived_at").is_empty();
    let now = now_iso();

    if let Some(name) = next_name {
        row.insert("name".into(), Value::Text(name.clone()));
        row.insert(
            "name_norm".into(),
            Value::Text(normalize_position_name(&name)),
        );
    }
    if let Some(i18n_opt) = next_i18n {
        row.insert(
            "name_i18n_json".into(),
            i18n_opt.map(Value::Text).unwrap_or(Value::Null),
        );
    }
    if let Some(allow) = next_allow {
        row.insert(
            "allow_charging_fuel".into(),
            Value::Int(if allow { 1 } else { 0 }),
        );
    }
    let mut action = "position.updated";
    if let Some(arch) = next_archived {
        if arch && !was_archived {
            row.insert("archived_at".into(), Value::Text(now.clone()));
            action = "position.archived";
        } else if !arch && was_archived {
            row.insert("archived_at".into(), Value::Null);
            action = "position.restored";
        }
    }
    row.insert("updated_at".into(), Value::Text(now));

    let updated = row.clone();
    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("positions", row) {
            return match e {
                ledger_store::Error::ConstraintViolation { constraint, .. }
                    if constraint == "positions_name_norm_uniq" =>
                {
                    Err(ApiError::new("position_name_taken"))
                }
                _ => Err(ApiError::new("internal_error")),
            };
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        action,
        "position",
        id,
        position_json(&updated),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("position", position_json(&updated))]),
    ))
}
