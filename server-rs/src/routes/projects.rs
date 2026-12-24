//! Project CRUD and member-scoped assignment routes.

use std::collections::{BTreeMap, BTreeSet};

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_str, AppState};
use crate::time::now_iso;

pub fn is_project_archived(row: &Row) -> bool {
    row_str(row, "status") == "archived" || !row_str(row, "archived_at").is_empty()
}

pub fn project_status_str(row: &Row) -> &'static str {
    if is_project_archived(row) {
        "archived"
    } else {
        "active"
    }
}

pub fn is_member_assigned(store: &LedgerStore, user_id: &str, project_id: &str) -> bool {
    store
        .get_row(
            "project_members",
            &[
                Value::Text(project_id.to_string()),
                Value::Text(user_id.to_string()),
            ],
        )
        .ok()
        .flatten()
        .is_some()
}

pub fn get_admin_projects(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let status_filter = req.query.get("status").map(String::as_str).unwrap_or("all");
    if !matches!(status_filter, "active" | "archived" | "all") {
        return Err(ApiError::validation("status"));
    }

    let store = state.lock_store();
    let mut rows = store
        .scan_rows("projects")
        .map_err(|_| ApiError::new("internal_error"))?;
    rows.sort_by(|a, b| {
        row_str(a, "name")
            .to_lowercase()
            .cmp(&row_str(b, "name").to_lowercase())
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });

    let mut out = Vec::new();
    for p in rows {
        let st = project_status_str(&p);
        if status_filter != "all" && st != status_filter {
            continue;
        }
        out.push(project_json(&store, &p));
    }

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("projects", JsonValue::Array(out))]),
    ))
}

pub fn post_admin_project(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let name = json
        .get("name")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 80)
        .ok_or_else(|| ApiError::validation("name"))?;
    let description: Option<String> = match json.get("description") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if trimmed.chars().count() > 500 {
                return Err(ApiError::validation("description"));
            }
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("description")),
    };
    let color = json
        .get("color")
        .and_then(JsonValue::as_str)
        .unwrap_or("#0f766e");

    let member_ids: Vec<String> = match json.get("memberIds") {
        None => Vec::new(),
        Some(JsonValue::Array(arr)) => {
            let mut set = BTreeSet::new();
            let mut ids = Vec::with_capacity(arr.len());
            for item in arr {
                let uid = item
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| ApiError::validation("memberIds"))?;
                if set.insert(uid.to_string()) {
                    ids.push(uid.to_string());
                }
            }
            ids
        }
        Some(_) => return Err(ApiError::validation("memberIds")),
    };

    let name_norm = name.to_lowercase();
    let id = new_id();
    let now = now_iso();
    let actor_id = row_str(&authed.user, "id").to_string();

    let mut store = state.lock_store();
    for existing in store
        .scan_rows("projects")
        .map_err(|_| ApiError::new("internal_error"))?
    {
        if row_str(&existing, "name").trim().to_lowercase() == name_norm {
            return Err(ApiError::new("project_name_taken"));
        }
    }
    for uid in &member_ids {
        let Some(u) = store
            .get_row("users", &[Value::Text(uid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
        else {
            return Err(ApiError::validation("memberIds"));
        };
        if row_str(&u, "status") == "deleted" {
            return Err(ApiError::validation("memberIds"));
        }
    }

    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("name".into(), Value::Text(name.into()));
    row.insert("name_norm".into(), Value::Text(name_norm));
    row.insert(
        "description".into(),
        description.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert("color".into(), Value::Text(color.into()));
    row.insert("status".into(), Value::Text("active".into()));
    row.insert("archived_at".into(), Value::Null);
    row.insert("created_by".into(), Value::Text(actor_id.clone()));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now.clone()));

    {
        let mut tx = store.begin_write();
        if let Err(e) = tx.put_row("projects", row.clone()) {
            return match e {
                ledger_store::Error::ConstraintViolation { .. } => {
                    Err(ApiError::new("project_name_taken"))
                }
                _ => Err(ApiError::new("internal_error")),
            };
        }
        for uid in &member_ids {
            let mut m = Row::new();
            m.insert("project_id".into(), Value::Text(id.clone()));
            m.insert("user_id".into(), Value::Text(uid.clone()));
            m.insert("assigned_at".into(), Value::Text(now.clone()));
            m.insert("assigned_by".into(), Value::Text(actor_id.clone()));
            tx.put_row("project_members", m)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(&actor_id),
        "project.created",
        "project",
        &id,
        JsonValue::obj(vec![("name", JsonValue::from(name))]),
    );

    let proj = project_json(&store, &row);
    Ok(Response::json(
        201,
        &JsonValue::obj(vec![("project", proj)]),
    ))
}

pub fn patch_admin_project(
    state: &AppState,
    req: &Request,
    project_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;

    let name_field = obj.get("name");
    let desc_field = obj.get("description");
    let status_field = obj.get("status");
    if name_field.is_none() && desc_field.is_none() && status_field.is_none() {
        return Err(ApiError::validation("body"));
    }

    let parsed_name: Option<String> = if let Some(v) = name_field {
        let s = v
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.chars().count() <= 80)
            .ok_or_else(|| ApiError::validation("name"))?;
        Some(s.to_string())
    } else {
        None
    };

    let parsed_desc: Option<Option<String>> = if let Some(v) = desc_field {
        match v {
            JsonValue::Null => Some(None),
            JsonValue::String(s) => {
                let trimmed = s.trim();
                if trimmed.chars().count() > 500 {
                    return Err(ApiError::validation("description"));
                }
                if trimmed.is_empty() {
                    Some(None)
                } else {
                    Some(Some(trimmed.to_string()))
                }
            }
            _ => return Err(ApiError::validation("description")),
        }
    } else {
        None
    };

    let parsed_status: Option<&str> = if let Some(v) = status_field {
        let s = v
            .as_str()
            .filter(|s| matches!(*s, "active" | "archived"))
            .ok_or_else(|| ApiError::validation("status"))?;
        Some(s)
    } else {
        None
    };

    let mut store = state.lock_store();
    let existing = store
        .get_row("projects", &[Value::Text(project_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let mut next = existing.clone();
    let mut meta_changed = false;
    let mut status_changed = false;
    let now = now_iso();

    if let Some(ref name) = parsed_name {
        let norm = name.to_lowercase();
        if name != row_str(&existing, "name") || norm != row_str(&existing, "name_norm") {
            for p in store
                .scan_rows("projects")
                .map_err(|_| ApiError::new("internal_error"))?
            {
                if row_str(&p, "id") != project_id
                    && row_str(&p, "name").trim().to_lowercase() == norm
                {
                    return Err(ApiError::new("project_name_taken"));
                }
            }
            next.insert("name".into(), Value::Text(name.clone()));
            next.insert("name_norm".into(), Value::Text(norm));
            meta_changed = true;
        }
    }

    if let Some(desc_opt) = parsed_desc {
        let cur_desc = {
            let s = row_str(&existing, "description");
            if s.is_empty() {
                None
            } else {
                Some(s.to_string())
            }
        };
        if desc_opt != cur_desc {
            next.insert(
                "description".into(),
                desc_opt.map(Value::Text).unwrap_or(Value::Null),
            );
            meta_changed = true;
        }
    }

    if let Some(st) = parsed_status {
        if st != project_status_str(&existing) {
            next.insert("status".into(), Value::Text(st.to_string()));
            if st == "archived" {
                next.insert("archived_at".into(), Value::Text(now.clone()));
            } else {
                next.insert("archived_at".into(), Value::Null);
            }
            status_changed = true;
        }
    }

    if meta_changed || status_changed {
        next.insert("updated_at".into(), Value::Text(now));
        {
            let mut tx = store.begin_write();
            if let Err(e) = tx.put_row("projects", next.clone()) {
                return match e {
                    ledger_store::Error::ConstraintViolation { .. } => {
                        Err(ApiError::new("project_name_taken"))
                    }
                    _ => Err(ApiError::new("internal_error")),
                };
            }
            tx.commit().map_err(|_| ApiError::new("internal_error"))?;
            state.sync_wal_len();
        }
        let actor_id = row_str(&authed.user, "id").to_string();
        if meta_changed {
            state.append_audit(
                &mut store,
                Some(&actor_id),
                "project.updated",
                "project",
                project_id,
                JsonValue::obj(vec![("name", JsonValue::from(row_str(&next, "name")))]),
            );
        }
        if status_changed {
            let action = if parsed_status == Some("archived") {
                "project.archived"
            } else {
                "project.restored"
            };
            state.append_audit(
                &mut store,
                Some(&actor_id),
                action,
                "project",
                project_id,
                JsonValue::obj(vec![("status", JsonValue::from(project_status_str(&next)))]),
            );
        }
    }

    let proj = project_json(&store, &next);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("project", proj)]),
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

    let mut seen = BTreeSet::new();
    let mut user_ids = Vec::with_capacity(arr.len());
    for item in arr {
        let uid = item
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ApiError::validation("userIds"))?;
        if seen.insert(uid.to_string()) {
            user_ids.push(uid.to_string());
        }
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
    let actor_id = row_str(&authed.user, "id").to_string();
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
            m.insert("assigned_by".into(), Value::Text(actor_id.clone()));
            tx.put_row("project_members", m)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&actor_id),
        "project.members_updated",
        "project",
        project_id,
        JsonValue::obj(vec![("count", JsonValue::Int(user_ids.len() as i64))]),
    );

    let proj = project_json(&store, &project);
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("project", proj),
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

    let include_archived = match req.query.get("includeArchived").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(ApiError::validation("includeArchived")),
    };

    let store = state.lock_store();
    let mut all_projects = store
        .scan_rows("projects")
        .map_err(|_| ApiError::new("internal_error"))?;
    all_projects.sort_by(|a, b| {
        row_str(a, "name")
            .to_lowercase()
            .cmp(&row_str(b, "name").to_lowercase())
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });

    let allowed_ids: Option<BTreeSet<String>> = if role == "admin" {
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
    let mut active_ids = Vec::new();
    for p in all_projects {
        let archived = is_project_archived(&p);
        if archived && !include_archived {
            continue;
        }
        if let Some(ref set) = allowed_ids {
            if !set.contains(row_str(&p, "id")) {
                continue;
            }
        }
        if !archived {
            active_ids.push(row_str(&p, "id").to_string());
        }
        out.push(project_json(&store, &p));
    }

    let default_project_id = if active_ids.len() == 1 {
        JsonValue::from(active_ids[0].clone())
    } else {
        JsonValue::Null
    };

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("projects", JsonValue::Array(out)),
            ("defaultProjectId", default_project_id),
        ]),
    ))
}

fn project_member_ids(store: &LedgerStore, project_id: &str) -> Vec<String> {
    let users_by_id: BTreeMap<String, String> = store
        .scan_rows("users")
        .unwrap_or_default()
        .into_iter()
        .map(|u| {
            (
                row_str(&u, "id").to_string(),
                row_str(&u, "display_name").to_lowercase(),
            )
        })
        .collect();
    let mut ids: Vec<String> = store
        .scan_rows("project_members")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "project_id") == project_id)
        .map(|r| row_str(&r, "user_id").to_string())
        .collect();
    ids.sort_by(|a, b| {
        let na = users_by_id.get(a).map(String::as_str).unwrap_or("");
        let nb = users_by_id.get(b).map(String::as_str).unwrap_or("");
        na.cmp(nb).then_with(|| a.cmp(b))
    });
    ids
}

fn project_json(store: &LedgerStore, row: &Row) -> JsonValue {
    let pid = row_str(row, "id");
    let desc = row_str(row, "description");
    let color = row_str(row, "color");
    let members = project_member_ids(store, pid);
    let mut fields = vec![
        ("id", JsonValue::from(pid)),
        ("name", JsonValue::from(row_str(row, "name"))),
        (
            "description",
            if desc.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(desc)
            },
        ),
        ("status", JsonValue::from(project_status_str(row))),
        (
            "memberIds",
            JsonValue::Array(members.into_iter().map(JsonValue::from).collect()),
        ),
        ("createdBy", JsonValue::from(row_str(row, "created_by"))),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        ("updatedAt", JsonValue::from(row_str(row, "updated_at"))),
    ];
    if !color.is_empty() {
        fields.push(("color", JsonValue::from(color)));
    }
    JsonValue::obj(fields)
}
