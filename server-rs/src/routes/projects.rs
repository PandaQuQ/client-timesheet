//! Project CRUD and member-scoped assignment routes.

use ledger_store::{Row, Value};

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_str, AppState};
use crate::time::now_iso;

pub fn post_admin_project(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let name = json
        .get("name")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 200)
        .ok_or_else(|| ApiError::validation("name"))?;
    let description = json
        .get("description")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let color = json
        .get("color")
        .and_then(JsonValue::as_str)
        .unwrap_or("#0f766e");

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("name".into(), Value::Text(name.into()));
    row.insert("description".into(), Value::Text(description.into()));
    row.insert("color".into(), Value::Text(color.into()));
    row.insert("archived_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now.clone()));

    let mut store = state.lock_store();
    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("projects", row.clone()) {
            return match e {
                ledger_store::Error::ConstraintViolation { .. } => {
                    Err(ApiError::new("conflict"))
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
        "project.created",
        "project",
        &id,
        JsonValue::obj(vec![("name", JsonValue::from(name))]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![("project", project_json(&row))]),
    ))
}

pub fn put_project_members(
    state: &AppState,
    req: &Request,
    project_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let arr = json
        .get("userIds")
        .and_then(|v| match v {
            JsonValue::Array(items) => Some(items),
            _ => None,
        })
        .ok_or_else(|| ApiError::validation("userIds"))?;

    let mut user_ids = Vec::with_capacity(arr.len());
    for item in arr {
        let uid = item
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ApiError::validation("userIds"))?;
        user_ids.push(uid.to_string());
    }

    let mut store = state.lock_store();
    let project = store
        .get_row("projects", &[Value::Text(project_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let existing = store
        .scan_rows("project_members")
        .map_err(|_| ApiError::new("internal_error"))?;

    let now = now_iso();
    {
        let mut tx = store.begin_write();
        for row in existing {
            if row_str(&row, "project_id") == project_id {
                let _ = tx.delete_row(
                    "project_members",
                    &[
                        Value::Text(project_id.into()),
                        Value::Text(row_str(&row, "user_id").into()),
                    ],
                );
            }
        }
        for uid in &user_ids {
            let mut m = Row::new();
            m.insert("project_id".into(), Value::Text(project_id.into()));
            m.insert("user_id".into(), Value::Text(uid.clone()));
            m.insert("assigned_at".into(), Value::Text(now.clone()));
            tx.put_row("project_members", m)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "project.members_updated",
        "project",
        project_id,
        JsonValue::obj(vec![("count", JsonValue::Int(user_ids.len() as i64))]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("project", project_json(&project)),
            (
                "memberIds",
                JsonValue::Array(user_ids.into_iter().map(JsonValue::from).collect()),
            ),
        ]),
    ))
}

pub fn get_projects(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let role = row_str(&authed.user, "role");
    let uid = row_str(&authed.user, "id");

    let store = state.lock_store();
    let all_projects = store
        .scan_rows("projects")
        .map_err(|_| ApiError::new("internal_error"))?;

    let allowed_ids: Option<std::collections::BTreeSet<String>> = if role == "admin" {
        None
    } else {
        let memberships = store
            .query_index_eq("project_members", "pm_user_idx", &[Value::Text(uid.into())])
            .map_err(|_| ApiError::new("internal_error"))?;
        Some(
            memberships
                .into_iter()
                .map(|r| row_str(&r, "project_id").to_string())
                .collect(),
        )
    };

    let mut out = Vec::new();
    for p in all_projects {
        if !row_str(&p, "archived_at").is_empty() {
            continue;
        }
        if let Some(ref set) = allowed_ids {
            if !set.contains(row_str(&p, "id")) {
                continue;
            }
        }
        out.push(project_json(&p));
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("projects", JsonValue::Array(out))]),
    ))
}

fn project_json(row: &Row) -> JsonValue {
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("name", JsonValue::from(row_str(row, "name"))),
        ("description", JsonValue::from(row_str(row, "description"))),
        ("color", JsonValue::from(row_str(row, "color"))),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
    ])
}
