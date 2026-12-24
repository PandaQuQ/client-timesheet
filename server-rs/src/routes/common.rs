//! Shared pagination, date-range, scope, and ledger-timezone helpers for API routes.

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::{base64url_decode, base64url_encode};
use crate::error::ApiError;
use crate::json::{parse_json, JsonValue};
use crate::state::row_str;
use crate::time::{day_span, is_valid_date, DEFAULT_LEDGER_TZ};

pub const MAX_RANGE_DAYS: i64 = 366;

pub fn parse_limit(raw: Option<&str>) -> Result<usize, ApiError> {
    let Some(s) = raw else {
        return Ok(50);
    };
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ApiError::validation("limit"));
    }
    let n = s
        .parse::<usize>()
        .map_err(|_| ApiError::validation("limit"))?;
    if !(1..=200).contains(&n) {
        return Err(ApiError::validation("limit"));
    }
    Ok(n)
}

pub fn encode_cursor(sort_key: &str, id: &str) -> String {
    let arr = JsonValue::Array(vec![JsonValue::from(sort_key), JsonValue::from(id)]);
    base64url_encode(arr.to_json_string().as_bytes())
}

pub fn decode_cursor(raw: Option<&str>) -> Result<Option<(String, String)>, ApiError> {
    let Some(s) = raw else {
        return Ok(None);
    };
    let bytes = base64url_decode(s).ok_or_else(|| ApiError::validation("cursor"))?;
    let text = std::str::from_utf8(&bytes).map_err(|_| ApiError::validation("cursor"))?;
    let val = parse_json(text).map_err(|_| ApiError::validation("cursor"))?;
    let JsonValue::Array(items) = val else {
        return Err(ApiError::validation("cursor"));
    };
    if items.len() != 2 {
        return Err(ApiError::validation("cursor"));
    }
    let k = items[0]
        .as_str()
        .ok_or_else(|| ApiError::validation("cursor"))?
        .to_string();
    let id = items[1]
        .as_str()
        .ok_or_else(|| ApiError::validation("cursor"))?
        .to_string();
    Ok(Some((k, id)))
}

pub fn parse_date_range(
    from: Option<&str>,
    to: Option<&str>,
    required: bool,
) -> Result<(Option<String>, Option<String>), ApiError> {
    if required && from.is_none() {
        return Err(ApiError::validation("from"));
    }
    if required && to.is_none() {
        return Err(ApiError::validation("to"));
    }
    if let Some(f) = from {
        if !is_valid_date(f) {
            return Err(ApiError::validation("from"));
        }
    }
    if let Some(t) = to {
        if !is_valid_date(t) {
            return Err(ApiError::validation("to"));
        }
    }
    if let (Some(f), Some(t)) = (from, to) {
        let span = day_span(f, t).unwrap_or(i64::MAX);
        if f > t || span > MAX_RANGE_DAYS {
            return Err(ApiError::new("range_invalid"));
        }
    }
    Ok((from.map(str::to_string), to.map(str::to_string)))
}

pub fn can_read(user: &Row, owner_id: &str) -> bool {
    row_str(user, "role") == "admin" || row_str(user, "id") == owner_id
}

pub fn scope_user_id(user: &Row, requested: Option<&str>) -> Result<Option<String>, ApiError> {
    let role = row_str(user, "role");
    let uid = row_str(user, "id");
    if role == "admin" {
        return Ok(requested.map(str::to_string));
    }
    if let Some(req_id) = requested {
        if req_id != uid {
            return Err(ApiError::new("not_found"));
        }
    }
    Ok(Some(uid.to_string()))
}

pub fn ledger_timezone(store: &LedgerStore) -> String {
    store
        .get_row("settings", &[Value::Text("ledger_timezone".into())])
        .ok()
        .flatten()
        .map(|r| row_str(&r, "value").to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            store
                .get_row("app_settings", &[Value::Text("ledger_timezone".into())])
                .ok()
                .flatten()
                .map(|r| row_str(&r, "value").to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| DEFAULT_LEDGER_TZ.to_string())
}
