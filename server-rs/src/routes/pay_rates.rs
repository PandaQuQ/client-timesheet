//! v2.8.2: Member × project pay rates and member-submitted pay-rate approval requests.
//!
//! Endpoints:
//! - `GET /api/me/pay-rates`
//! - `POST /api/me/pay-rate-requests`
//! - `GET /api/admin/users/:userId/pay-rates`
//! - `PUT /api/admin/users/:userId/projects/:projectId/pay-rate`
//! - `DELETE /api/admin/users/:userId/projects/:projectId/pay-rate`
//! - `GET /api/admin/pay-rate-requests?status=pending|approved|rejected|all`
//! - `POST /api/admin/pay-rate-requests/:id/decision`

use std::collections::HashMap;

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_i64, row_str, AppState};
use crate::time::now_iso_minute;

pub const DEFAULT_PAY_CURRENCY: &str = "GBP";
const PAY_RATE_REASON_MAX: usize = 300;
const PAY_RATE_DECISION_NOTE_MAX: usize = 300;

#[derive(Debug, Clone)]
pub struct PayRateRecord {
    pub pay_type: String,
    pub daily_rate_minor: Option<i64>,
    pub hourly_rate_minor: Option<i64>,
    pub overtime_hourly_rate_minor: Option<i64>,
    pub currency: String,
}

#[derive(Debug, Clone)]
struct ParsedRateInput {
    pay_type: String,
    daily_rate_minor: Option<i64>,
    hourly_rate_minor: Option<i64>,
    overtime_hourly_rate_minor: Option<i64>,
    currency: String,
}

pub fn load_pay_rates_map(store: &LedgerStore) -> HashMap<(String, String), PayRateRecord> {
    let mut out = HashMap::new();
    for row in store
        .scan_rows("user_project_pay_rates")
        .unwrap_or_default()
    {
        let uid = row_str(&row, "user_id").to_string();
        let pid = row_str(&row, "project_id").to_string();
        let pay_type = row_str(&row, "pay_type").to_string();
        if uid.is_empty() || pid.is_empty() || pay_type.is_empty() {
            continue;
        }
        let currency = {
            let c = row_str(&row, "currency").to_ascii_uppercase();
            if c.is_empty() {
                DEFAULT_PAY_CURRENCY.to_string()
            } else {
                c
            }
        };
        out.insert(
            (uid, pid),
            PayRateRecord {
                pay_type,
                daily_rate_minor: row_i64(&row, "daily_rate_minor"),
                hourly_rate_minor: row_i64(&row, "hourly_rate_minor"),
                overtime_hourly_rate_minor: row_i64(&row, "overtime_hourly_rate_minor"),
                currency,
            },
        );
    }
    out
}

fn parse_optional_non_neg_int(
    val: Option<&JsonValue>,
    field: &'static str,
) -> Result<Option<i64>, ApiError> {
    match val {
        None | Some(JsonValue::Null) => Ok(None),
        Some(v) => match v.as_i64() {
            Some(n) if n >= 0 => Ok(Some(n)),
            _ => Err(ApiError::validation(field)),
        },
    }
}

fn parse_optional_text_max(
    val: Option<&JsonValue>,
    field: &'static str,
    max_chars: usize,
) -> Result<Option<String>, ApiError> {
    match val {
        None | Some(JsonValue::Null) => Ok(None),
        Some(JsonValue::String(s)) => {
            let t = s.trim();
            if t.is_empty() {
                Ok(None)
            } else if t.chars().count() > max_chars {
                Err(ApiError::validation(field))
            } else {
                Ok(Some(t.to_string()))
            }
        }
        Some(_) => Err(ApiError::validation(field)),
    }
}

fn parse_pay_rate_input(json: &JsonValue) -> Result<ParsedRateInput, ApiError> {
    let pay_type = json
        .get("payType")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("payType"))?;
    if !matches!(pay_type, "daily" | "hourly") {
        return Err(ApiError::validation("payType"));
    }

    let daily_rate_minor =
        parse_optional_non_neg_int(json.get("dailyRateMinor"), "dailyRateMinor")?;
    let hourly_rate_minor =
        parse_optional_non_neg_int(json.get("hourlyRateMinor"), "hourlyRateMinor")?;
    let overtime_hourly_rate_minor = parse_optional_non_neg_int(
        json.get("overtimeHourlyRateMinor"),
        "overtimeHourlyRateMinor",
    )?;

    match pay_type {
        "daily" => {
            if daily_rate_minor.is_none() {
                return Err(ApiError::validation("dailyRateMinor"));
            }
            if hourly_rate_minor.is_some() {
                return Err(ApiError::validation("hourlyRateMinor"));
            }
        }
        "hourly" => {
            if hourly_rate_minor.is_none() {
                return Err(ApiError::validation("hourlyRateMinor"));
            }
            if daily_rate_minor.is_some() {
                return Err(ApiError::validation("dailyRateMinor"));
            }
        }
        _ => unreachable!(),
    }

    let currency = match json.get("currency") {
        None | Some(JsonValue::Null) => DEFAULT_PAY_CURRENCY.to_string(),
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                DEFAULT_PAY_CURRENCY.to_string()
            } else if trimmed.len() == 3 && trimmed.bytes().all(|b| b.is_ascii_alphabetic()) {
                trimmed.to_ascii_uppercase()
            } else {
                return Err(ApiError::validation("currency"));
            }
        }
        Some(_) => return Err(ApiError::validation("currency")),
    };

    Ok(ParsedRateInput {
        pay_type: pay_type.to_string(),
        daily_rate_minor,
        hourly_rate_minor,
        overtime_hourly_rate_minor,
        currency,
    })
}

fn load_user_names(store: &LedgerStore) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for u in store.scan_rows("users").unwrap_or_default() {
        let id = row_str(&u, "id").to_string();
        let name = {
            let d = row_str(&u, "display_name");
            if d.is_empty() {
                row_str(&u, "email")
            } else {
                d
            }
        };
        if !id.is_empty() {
            out.insert(id, name.to_string());
        }
    }
    out
}

fn load_project_names(store: &LedgerStore) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for p in store.scan_rows("projects").unwrap_or_default() {
        let id = row_str(&p, "id").to_string();
        let name = row_str(&p, "name").to_string();
        if !id.is_empty() {
            out.insert(id, name);
        }
    }
    out
}

fn opt_i64_json(v: Option<i64>) -> JsonValue {
    v.map(JsonValue::Int).unwrap_or(JsonValue::Null)
}

fn opt_str_json(s: &str) -> JsonValue {
    if s.is_empty() {
        JsonValue::Null
    } else {
        JsonValue::from(s)
    }
}

fn pay_rate_json(
    row: &Row,
    users: &HashMap<String, String>,
    projects: &HashMap<String, String>,
) -> JsonValue {
    let uid = row_str(row, "user_id");
    let pid = row_str(row, "project_id");
    let updated_by = row_str(row, "updated_by");
    let pname = projects.get(pid).map(String::as_str).unwrap_or("");
    let updater_name = users.get(updated_by).map(String::as_str).unwrap_or("");
    let currency = {
        let c = row_str(row, "currency");
        if c.is_empty() {
            DEFAULT_PAY_CURRENCY
        } else {
            c
        }
    };
    JsonValue::obj(vec![
        ("userId", JsonValue::from(uid)),
        ("projectId", JsonValue::from(pid)),
        ("projectName", JsonValue::from(pname)),
        ("payType", JsonValue::from(row_str(row, "pay_type"))),
        (
            "dailyRateMinor",
            opt_i64_json(row_i64(row, "daily_rate_minor")),
        ),
        (
            "hourlyRateMinor",
            opt_i64_json(row_i64(row, "hourly_rate_minor")),
        ),
        (
            "overtimeHourlyRateMinor",
            opt_i64_json(row_i64(row, "overtime_hourly_rate_minor")),
        ),
        ("currency", JsonValue::from(currency)),
        ("updatedAt", JsonValue::from(row_str(row, "updated_at"))),
        ("updatedBy", JsonValue::from(updated_by)),
        ("updatedByDisplayName", JsonValue::from(updater_name)),
    ])
}

fn pay_rate_request_json(
    row: &Row,
    users: &HashMap<String, String>,
    projects: &HashMap<String, String>,
) -> JsonValue {
    let uid = row_str(row, "user_id");
    let pid = row_str(row, "project_id");
    let decided_by = row_str(row, "decided_by");
    let uname = users.get(uid).map(String::as_str).unwrap_or("");
    let pname = projects.get(pid).map(String::as_str).unwrap_or("");
    let decider_name = if decided_by.is_empty() {
        JsonValue::Null
    } else {
        JsonValue::from(users.get(decided_by).map(String::as_str).unwrap_or(""))
    };
    let currency = {
        let c = row_str(row, "currency");
        if c.is_empty() {
            DEFAULT_PAY_CURRENCY
        } else {
            c
        }
    };
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("userId", JsonValue::from(uid)),
        ("userDisplayName", JsonValue::from(uname)),
        ("projectId", JsonValue::from(pid)),
        ("projectName", JsonValue::from(pname)),
        ("payType", JsonValue::from(row_str(row, "pay_type"))),
        (
            "dailyRateMinor",
            opt_i64_json(row_i64(row, "daily_rate_minor")),
        ),
        (
            "hourlyRateMinor",
            opt_i64_json(row_i64(row, "hourly_rate_minor")),
        ),
        (
            "overtimeHourlyRateMinor",
            opt_i64_json(row_i64(row, "overtime_hourly_rate_minor")),
        ),
        ("currency", JsonValue::from(currency)),
        ("reason", opt_str_json(row_str(row, "reason"))),
        ("status", JsonValue::from(row_str(row, "status"))),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        ("decidedAt", opt_str_json(row_str(row, "decided_at"))),
        ("decidedBy", opt_str_json(decided_by)),
        ("decidedByDisplayName", decider_name),
        ("decisionNote", opt_str_json(row_str(row, "decision_note"))),
    ])
}

fn build_rate_row(
    user_id: &str,
    project_id: &str,
    parsed: &ParsedRateInput,
    updated_by: &str,
    now: &str,
) -> Row {
    let mut row = Row::new();
    row.insert("user_id".into(), Value::Text(user_id.into()));
    row.insert("project_id".into(), Value::Text(project_id.into()));
    row.insert("pay_type".into(), Value::Text(parsed.pay_type.clone()));
    row.insert(
        "daily_rate_minor".into(),
        parsed
            .daily_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert(
        "hourly_rate_minor".into(),
        parsed
            .hourly_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert(
        "overtime_hourly_rate_minor".into(),
        parsed
            .overtime_hourly_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert("currency".into(), Value::Text(parsed.currency.clone()));
    row.insert("updated_at".into(), Value::Text(now.into()));
    row.insert("updated_by".into(), Value::Text(updated_by.into()));
    row
}

fn list_user_rates_json(
    store: &LedgerStore,
    user_id: &str,
    users: &HashMap<String, String>,
    projects: &HashMap<String, String>,
) -> Result<Vec<JsonValue>, ApiError> {
    let mut rows = store
        .query_index_eq(
            "user_project_pay_rates",
            "uppr_user_idx",
            &[Value::Text(user_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;
    rows.sort_by(|a, b| {
        let pa = projects
            .get(row_str(a, "project_id"))
            .map(String::as_str)
            .unwrap_or("");
        let pb = projects
            .get(row_str(b, "project_id"))
            .map(String::as_str)
            .unwrap_or("");
        pa.cmp(pb)
            .then_with(|| row_str(a, "project_id").cmp(row_str(b, "project_id")))
    });
    Ok(rows
        .iter()
        .map(|r| pay_rate_json(r, users, projects))
        .collect())
}

/// `GET /api/me/pay-rates`
pub fn get_me_pay_rates(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let store = state.lock_store();
    let users = load_user_names(&store);
    let projects = load_project_names(&store);

    let rates = list_user_rates_json(&store, uid, &users, &projects)?;
    let mut req_rows = store
        .query_index_eq(
            "pay_rate_requests",
            "prr_user_idx",
            &[Value::Text(uid.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;
    req_rows.retain(|r| row_str(r, "status") == "pending");
    req_rows.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });
    let pending_requests: Vec<JsonValue> = req_rows
        .iter()
        .map(|r| pay_rate_request_json(r, &users, &projects))
        .collect();

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("rates", JsonValue::Array(rates)),
            ("pendingRequests", JsonValue::Array(pending_requests)),
        ]),
    ))
}

/// `POST /api/me/pay-rate-requests`
pub fn post_me_pay_rate_request(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let project_id = json
        .get("projectId")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("projectId"))?
        .to_string();
    let parsed = parse_pay_rate_input(&json)?;
    let reason = parse_optional_text_max(json.get("reason"), "reason", PAY_RATE_REASON_MAX)?;

    let mut store = state.lock_store();
    let project_exists = store
        .get_row("projects", &[Value::Text(project_id.clone())])
        .map_err(|_| ApiError::new("internal_error"))?
        .is_some();
    if !project_exists {
        return Err(ApiError::new("not_found"));
    }

    let existing = store
        .query_index_eq(
            "pay_rate_requests",
            "prr_user_idx",
            &[Value::Text(uid.clone())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;
    if existing
        .iter()
        .any(|r| row_str(r, "project_id") == project_id && row_str(r, "status") == "pending")
    {
        return Err(ApiError::new("pay_rate_request_pending"));
    }

    let id = new_id();
    let now = now_iso_minute();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.clone()));
    row.insert("project_id".into(), Value::Text(project_id.clone()));
    row.insert("pay_type".into(), Value::Text(parsed.pay_type.clone()));
    row.insert(
        "daily_rate_minor".into(),
        parsed
            .daily_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert(
        "hourly_rate_minor".into(),
        parsed
            .hourly_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert(
        "overtime_hourly_rate_minor".into(),
        parsed
            .overtime_hourly_rate_minor
            .map(Value::Int)
            .unwrap_or(Value::Null),
    );
    row.insert("currency".into(), Value::Text(parsed.currency.clone()));
    row.insert(
        "reason".into(),
        reason.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert("status".into(), Value::Text("pending".into()));
    row.insert("created_at".into(), Value::Text(now));
    row.insert("decided_at".into(), Value::Null);
    row.insert("decided_by".into(), Value::Null);
    row.insert("decision_note".into(), Value::Null);

    {
        let mut tx = store.begin_write();
        tx.put_row("pay_rate_requests", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "pay_rate.requested",
        "pay_rate_request",
        &id,
        JsonValue::obj(vec![
            ("projectId", JsonValue::from(project_id.as_str())),
            ("payType", JsonValue::from(parsed.pay_type.as_str())),
            ("currency", JsonValue::from(parsed.currency.as_str())),
        ]),
    );

    let users = load_user_names(&store);
    let projects = load_project_names(&store);
    Ok(Response::json(
        201,
        &JsonValue::obj(vec![(
            "request",
            pay_rate_request_json(&row, &users, &projects),
        )]),
    ))
}

/// `GET /api/admin/users/:userId/pay-rates`
pub fn get_admin_user_pay_rates(
    state: &AppState,
    req: &Request,
    user_id: &str,
) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    let store = state.lock_store();
    let user_exists = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .is_some();
    if !user_exists {
        return Err(ApiError::new("not_found"));
    }
    let users = load_user_names(&store);
    let projects = load_project_names(&store);
    let rates = list_user_rates_json(&store, user_id, &users, &projects)?;
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("userId", JsonValue::from(user_id)),
            ("rates", JsonValue::Array(rates)),
        ]),
    ))
}

/// `PUT /api/admin/users/:userId/projects/:projectId/pay-rate`
pub fn put_admin_user_project_pay_rate(
    state: &AppState,
    req: &Request,
    user_id: &str,
    project_id: &str,
) -> Result<Response, ApiError> {
    let admin = state.require_admin(req)?;
    let admin_id = row_str(&admin.user, "id").to_string();
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let parsed = parse_pay_rate_input(&json)?;

    let mut store = state.lock_store();
    if store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .is_none()
        || store
            .get_row("projects", &[Value::Text(project_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .is_none()
    {
        return Err(ApiError::new("not_found"));
    }

    let now = now_iso_minute();
    let row = build_rate_row(user_id, project_id, &parsed, &admin_id, &now);
    {
        let mut tx = store.begin_write();
        tx.put_row("user_project_pay_rates", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let target_id = format!("{user_id}:{project_id}");
    state.append_audit(
        &mut store,
        Some(&admin_id),
        "pay_rate.updated",
        "pay_rate",
        &target_id,
        JsonValue::obj(vec![
            ("userId", JsonValue::from(user_id)),
            ("projectId", JsonValue::from(project_id)),
            ("payType", JsonValue::from(parsed.pay_type.as_str())),
            ("currency", JsonValue::from(parsed.currency.as_str())),
        ]),
    );

    let users = load_user_names(&store);
    let projects = load_project_names(&store);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("rate", pay_rate_json(&row, &users, &projects))]),
    ))
}

/// `DELETE /api/admin/users/:userId/projects/:projectId/pay-rate`
pub fn delete_admin_user_project_pay_rate(
    state: &AppState,
    req: &Request,
    user_id: &str,
    project_id: &str,
) -> Result<Response, ApiError> {
    let admin = state.require_admin(req)?;
    let admin_id = row_str(&admin.user, "id").to_string();

    let mut store = state.lock_store();
    if store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .is_none()
        || store
            .get_row("projects", &[Value::Text(project_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .is_none()
    {
        return Err(ApiError::new("not_found"));
    }

    let existed = store
        .get_row(
            "user_project_pay_rates",
            &[Value::Text(user_id.into()), Value::Text(project_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?
        .is_some();

    if existed {
        let mut tx = store.begin_write();
        tx.delete_row(
            "user_project_pay_rates",
            &[Value::Text(user_id.into()), Value::Text(project_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();

        let target_id = format!("{user_id}:{project_id}");
        state.append_audit(
            &mut store,
            Some(&admin_id),
            "pay_rate.updated",
            "pay_rate",
            &target_id,
            JsonValue::obj(vec![
                ("userId", JsonValue::from(user_id)),
                ("projectId", JsonValue::from(project_id)),
                ("removed", JsonValue::Bool(true)),
            ]),
        );
    }

    Ok(Response::no_content())
}

/// `GET /api/admin/pay-rate-requests?status=pending|approved|rejected|all`
pub fn get_admin_pay_rate_requests(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    let status_filter = req
        .query
        .get("status")
        .map(String::as_str)
        .unwrap_or("pending");
    if !matches!(status_filter, "pending" | "approved" | "rejected" | "all") {
        return Err(ApiError::validation("status"));
    }

    let store = state.lock_store();
    let users = load_user_names(&store);
    let projects = load_project_names(&store);
    let mut rows = if status_filter == "all" {
        store
            .scan_rows("pay_rate_requests")
            .map_err(|_| ApiError::new("internal_error"))?
    } else {
        store
            .query_index_eq(
                "pay_rate_requests",
                "prr_status_idx",
                &[Value::Text(status_filter.into())],
            )
            .map_err(|_| ApiError::new("internal_error"))?
    };
    rows.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });

    let requests: Vec<JsonValue> = rows
        .iter()
        .map(|r| pay_rate_request_json(r, &users, &projects))
        .collect();
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("requests", JsonValue::Array(requests))]),
    ))
}

/// `POST /api/admin/pay-rate-requests/:id/decision`
pub fn post_admin_pay_rate_request_decision(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let admin = state.require_admin(req)?;
    let admin_id = row_str(&admin.user, "id").to_string();
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let decision = json
        .get("decision")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("decision"))?;
    if !matches!(decision, "approved" | "rejected") {
        return Err(ApiError::validation("decision"));
    }
    let note = parse_optional_text_max(json.get("note"), "note", PAY_RATE_DECISION_NOTE_MAX)?;

    let mut store = state.lock_store();
    let mut row = store
        .get_row("pay_rate_requests", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if row_str(&row, "status") != "pending" {
        return Err(ApiError::new("pay_rate_request_already_decided"));
    }

    let now = now_iso_minute();
    let uid = row_str(&row, "user_id").to_string();
    let pid = row_str(&row, "project_id").to_string();
    row.insert("status".into(), Value::Text(decision.into()));
    row.insert("decided_at".into(), Value::Text(now.clone()));
    row.insert("decided_by".into(), Value::Text(admin_id.clone()));
    row.insert(
        "decision_note".into(),
        note.map(Value::Text).unwrap_or(Value::Null),
    );

    let upserted_rate = if decision == "approved" {
        let parsed = ParsedRateInput {
            pay_type: row_str(&row, "pay_type").to_string(),
            daily_rate_minor: row_i64(&row, "daily_rate_minor"),
            hourly_rate_minor: row_i64(&row, "hourly_rate_minor"),
            overtime_hourly_rate_minor: row_i64(&row, "overtime_hourly_rate_minor"),
            currency: {
                let c = row_str(&row, "currency").to_ascii_uppercase();
                if c.is_empty() {
                    DEFAULT_PAY_CURRENCY.to_string()
                } else {
                    c
                }
            },
        };
        Some(build_rate_row(&uid, &pid, &parsed, &admin_id, &now))
    } else {
        None
    };

    {
        let mut tx = store.begin_write();
        tx.put_row("pay_rate_requests", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        if let Some(ref r_row) = upserted_rate {
            tx.put_row("user_project_pay_rates", r_row.clone())
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let audit_action = if decision == "approved" {
        "pay_rate.approved"
    } else {
        "pay_rate.rejected"
    };
    state.append_audit(
        &mut store,
        Some(&admin_id),
        audit_action,
        "pay_rate_request",
        id,
        JsonValue::obj(vec![
            ("userId", JsonValue::from(uid.as_str())),
            ("projectId", JsonValue::from(pid.as_str())),
            ("decision", JsonValue::from(decision)),
        ]),
    );

    let users = load_user_names(&store);
    let projects = load_project_names(&store);
    let rate_json = upserted_rate
        .as_ref()
        .map(|r| pay_rate_json(r, &users, &projects))
        .unwrap_or(JsonValue::Null);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("request", pay_rate_request_json(&row, &users, &projects)),
            ("rate", rate_json),
        ]),
    ))
}
