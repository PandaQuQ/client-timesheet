//! Totals endpoints: `GET /api/me/totals` and `GET /api/admin/totals` (contract §6.3).

use std::collections::{BTreeMap, BTreeSet};

use ledger_store::{LedgerStore, Value};

use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::JsonValue;
use crate::routes::common::{ledger_timezone, parse_date_range};
use crate::routes::projects::is_member_assigned;
use crate::state::{row_str, AppState};
use crate::time::{add_days, local_midnight_utc, parse_iso_unix, slice_by_local_day};

enum TotalsProjectFilter {
    Any,
    NoneProject,
    ProjectId(String),
}

pub fn get_me_totals(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let (from_opt, to_opt) = parse_date_range(
        req.query.get("from").map(String::as_str),
        req.query.get("to").map(String::as_str),
        true,
    )?;
    let from = from_opt.ok_or_else(|| ApiError::validation("from"))?;
    let to = to_opt.ok_or_else(|| ApiError::validation("to"))?;

    let uid = row_str(&authed.user, "id").to_string();
    let role = row_str(&authed.user, "role");
    let store = state.lock_store();

    let project_filter = match req.query.get("projectId").map(String::as_str) {
        None => TotalsProjectFilter::Any,
        Some("none") => TotalsProjectFilter::NoneProject,
        Some(pid) => {
            if role != "admin" && !is_member_assigned(&store, &uid, pid) {
                return Err(ApiError::new("project_not_assigned"));
            }
            TotalsProjectFilter::ProjectId(pid.to_string())
        }
    };

    let tz = ledger_timezone(&store);
    let body = compute_totals(&store, &[uid], &from, &to, &tz, &project_filter);
    Ok(Response::json(200, &body))
}

pub fn get_admin_totals(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let (from_opt, to_opt) = parse_date_range(
        req.query.get("from").map(String::as_str),
        req.query.get("to").map(String::as_str),
        true,
    )?;
    let from = from_opt.ok_or_else(|| ApiError::validation("from"))?;
    let to = to_opt.ok_or_else(|| ApiError::validation("to"))?;

    let store = state.lock_store();
    let user_ids: Vec<String> = match req.query.get("userIds").map(String::as_str) {
        None => {
            let mut users = store
                .scan_rows("users")
                .map_err(|_| ApiError::new("internal_error"))?;
            users.sort_by(|a, b| {
                row_str(a, "created_at")
                    .cmp(row_str(b, "created_at"))
                    .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
            });
            users
                .into_iter()
                .map(|u| row_str(&u, "id").to_string())
                .collect()
        }
        Some(raw) => {
            let mut seen = BTreeSet::new();
            let mut ids = Vec::new();
            for part in raw.split(',') {
                let id = part.trim();
                if !id.is_empty() && seen.insert(id.to_string()) {
                    ids.push(id.to_string());
                }
            }
            if ids.is_empty() || ids.len() > 200 {
                return Err(ApiError::validation("userIds"));
            }
            for id in &ids {
                if store
                    .get_row("users", &[Value::Text(id.clone())])
                    .map_err(|_| ApiError::new("internal_error"))?
                    .is_none()
                {
                    return Err(ApiError::validation("userIds"));
                }
            }
            ids
        }
    };

    let project_filter = match req.query.get("projectId").map(String::as_str) {
        None => TotalsProjectFilter::Any,
        Some("none") => TotalsProjectFilter::NoneProject,
        Some(pid) => TotalsProjectFilter::ProjectId(pid.to_string()),
    };

    let tz = ledger_timezone(&store);
    let body = compute_totals(&store, &user_ids, &from, &to, &tz, &project_filter);
    Ok(Response::json(200, &body))
}

fn compute_totals(
    store: &LedgerStore,
    user_ids: &[String],
    from: &str,
    to: &str,
    tz: &str,
    project_filter: &TotalsProjectFilter,
) -> JsonValue {
    let mut dates = Vec::new();
    let mut cur = from.to_string();
    while cur.as_str() <= to {
        dates.push(cur.clone());
        match add_days(&cur, 1) {
            Some(next) => cur = next,
            None => break,
        }
    }

    let mut by_day: BTreeMap<String, BTreeMap<String, i64>> = BTreeMap::new();
    for d in &dates {
        let mut m = BTreeMap::new();
        for uid in user_ids {
            m.insert(uid.clone(), 0);
        }
        by_day.insert(d.clone(), m);
    }

    let win_start = local_midnight_utc(from, tz).unwrap_or(0);
    let next_after_to = add_days(to, 1).unwrap_or_else(|| to.to_string());
    let win_end = local_midnight_utc(&next_after_to, tz).unwrap_or(win_start);
    let user_set: BTreeSet<&str> = user_ids.iter().map(String::as_str).collect();

    if let Ok(entries) = store.scan_rows("time_entries") {
        for e in entries {
            let status = row_str(&e, "status");
            let deleted = row_str(&e, "deleted_at");
            let ended = row_str(&e, "ended_at");
            let is_closed = status == "closed" || (status.is_empty() && !ended.is_empty());
            if !is_closed || !deleted.is_empty() {
                continue;
            }
            let uid = row_str(&e, "user_id");
            if !user_set.contains(uid) {
                continue;
            }
            let pid = row_str(&e, "project_id");
            match project_filter {
                TotalsProjectFilter::Any => {}
                TotalsProjectFilter::NoneProject => {
                    if !pid.is_empty() {
                        continue;
                    }
                }
                TotalsProjectFilter::ProjectId(want) => {
                    if pid != want.as_str() {
                        continue;
                    }
                }
            }
            let Some(es) = parse_iso_unix(row_str(&e, "started_at")) else {
                continue;
            };
            let Some(ee) = parse_iso_unix(row_str(&e, "ended_at")) else {
                continue;
            };
            if es >= win_end || ee <= win_start {
                continue;
            }
            let a = es.max(win_start);
            let b = ee.min(win_end);
            for (date, mins) in slice_by_local_day(a, b, tz) {
                if let Some(day_map) = by_day.get_mut(&date) {
                    if let Some(slot) = day_map.get_mut(uid) {
                        *slot += mins;
                    }
                }
            }
        }
    }

    let mut per_user_totals: BTreeMap<String, i64> = user_ids
        .iter()
        .map(|u| (u.clone(), 0))
        .collect();
    let mut grand_total = 0i64;
    let mut days_json = Vec::with_capacity(dates.len());

    for d in &dates {
        let m = by_day.get(d);
        let mut by_user_obj = BTreeMap::new();
        let mut day_total = 0i64;
        for uid in user_ids {
            let mins = m.and_then(|x| x.get(uid)).copied().unwrap_or(0);
            by_user_obj.insert(uid.clone(), JsonValue::Int(mins));
            day_total += mins;
            if let Some(u_slot) = per_user_totals.get_mut(uid) {
                *u_slot += mins;
            }
        }
        grand_total += day_total;
        days_json.push(JsonValue::obj(vec![
            ("date", JsonValue::from(d.as_str())),
            ("byUser", JsonValue::Object(by_user_obj)),
            ("totalMinutes", JsonValue::Int(day_total)),
        ]));
    }

    let per_user_json: Vec<JsonValue> = user_ids
        .iter()
        .map(|uid| {
            let mins = per_user_totals.get(uid).copied().unwrap_or(0);
            JsonValue::obj(vec![
                ("userId", JsonValue::from(uid.as_str())),
                ("totalMinutes", JsonValue::Int(mins)),
            ])
        })
        .collect();

    JsonValue::obj(vec![
        ("perUser", JsonValue::Array(per_user_json)),
        ("days", JsonValue::Array(days_json)),
        ("grandTotalMinutes", JsonValue::Int(grand_total)),
    ])
}
