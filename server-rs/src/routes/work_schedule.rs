//! v2.8 personal work schedules (`/api/me/work-schedule*`) and one-click overtime
//! segmentation (`POST /api/time-entries/:id/split-overtime`).

use std::collections::BTreeSet;

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::common::ledger_timezone;
use crate::routes::settlements::assert_not_settled;
use crate::routes::work::{entry_audit_snapshot, entry_json_with_store, has_pending_cr};
use crate::state::{row_i64, row_str, AppState};
use crate::time::{
    date_to_days, floor_minute, format_iso_minute, iso_weekday, local_date_of, local_wall_to_utc,
    now_iso, now_unix_secs, parse_iso_unix,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkSchedule {
    pub start_time: String,
    pub end_time: String,
    pub workdays: Vec<u8>,
}

impl WorkSchedule {
    pub fn system_default() -> Self {
        Self {
            start_time: "09:00".to_string(),
            end_time: "18:00".to_string(),
            workdays: vec![1, 2, 3, 4, 5],
        }
    }

    pub fn to_json(&self) -> JsonValue {
        JsonValue::obj(vec![
            ("startTime", JsonValue::from(self.start_time.clone())),
            ("endTime", JsonValue::from(self.end_time.clone())),
            (
                "workdays",
                JsonValue::Array(
                    self.workdays
                        .iter()
                        .map(|&d| JsonValue::from(d as i64))
                        .collect(),
                ),
            ),
        ])
    }

    fn workdays_json(&self) -> String {
        JsonValue::Array(
            self.workdays
                .iter()
                .map(|&d| JsonValue::from(d as i64))
                .collect(),
        )
        .to_json_string()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitSegment {
    pub started_at: String,
    pub ended_at: String,
    pub duration_minutes: i64,
    pub is_overtime: bool,
    pub kind: &'static str,
}

impl SplitSegment {
    fn to_json(&self) -> JsonValue {
        JsonValue::obj(vec![
            ("startedAt", JsonValue::from(self.started_at.clone())),
            ("endedAt", JsonValue::from(self.ended_at.clone())),
            ("durationMinutes", JsonValue::from(self.duration_minutes)),
            ("isOvertime", JsonValue::Bool(self.is_overtime)),
            ("kind", JsonValue::from(self.kind)),
        ])
    }
}

fn parse_hhmm(s: &str) -> Option<(u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 5 || b[2] != b':' {
        return None;
    }
    if !b[0].is_ascii_digit()
        || !b[1].is_ascii_digit()
        || !b[3].is_ascii_digit()
        || !b[4].is_ascii_digit()
    {
        return None;
    }
    let h: u32 = s[0..2].parse().ok()?;
    let m: u32 = s[3..5].parse().ok()?;
    if h > 23 || m > 59 {
        return None;
    }
    Some((h, m))
}

fn parse_work_schedule(v: &JsonValue) -> Result<WorkSchedule, ApiError> {
    let obj = v
        .as_object()
        .ok_or_else(|| ApiError::validation("schedule"))?;
    let start_time = obj
        .get("startTime")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("startTime"))?;
    let end_time = obj
        .get("endTime")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("endTime"))?;

    let (sh, sm) = parse_hhmm(start_time).ok_or_else(|| ApiError::validation("startTime"))?;
    let (eh, em) = parse_hhmm(end_time).ok_or_else(|| ApiError::validation("endTime"))?;
    if sh == eh && sm == em {
        return Err(ApiError::validation("endTime"));
    }

    let arr = obj
        .get("workdays")
        .and_then(|x| match x {
            JsonValue::Array(a) => Some(a),
            _ => None,
        })
        .ok_or_else(|| ApiError::validation("workdays"))?;
    if arr.is_empty() {
        return Err(ApiError::validation("workdays"));
    }
    let mut set = BTreeSet::new();
    for item in arr {
        let d = item
            .as_i64()
            .filter(|&n| (1..=7).contains(&n))
            .ok_or_else(|| ApiError::validation("workdays"))?;
        set.insert(d as u8);
    }
    if set.is_empty() {
        return Err(ApiError::validation("workdays"));
    }

    Ok(WorkSchedule {
        start_time: start_time.to_string(),
        end_time: end_time.to_string(),
        workdays: set.into_iter().collect(),
    })
}

fn schedule_from_row(row: &Row) -> Option<WorkSchedule> {
    let start_time = row_str(row, "start_time");
    let end_time = row_str(row, "end_time");
    let (sh, sm) = parse_hhmm(start_time)?;
    let (eh, em) = parse_hhmm(end_time)?;
    if sh == eh && sm == em {
        return None;
    }
    let raw_wd = row_str(row, "workdays_json");
    let parsed = parse_json(raw_wd).ok()?;
    let JsonValue::Array(items) = parsed else {
        return None;
    };
    let mut set = BTreeSet::new();
    for item in items {
        let d = item.as_i64()?;
        if (1..=7).contains(&d) {
            set.insert(d as u8);
        }
    }
    if set.is_empty() {
        return None;
    }
    Some(WorkSchedule {
        start_time: start_time.to_string(),
        end_time: end_time.to_string(),
        workdays: set.into_iter().collect(),
    })
}

fn build_work_schedule_response(store: &LedgerStore, user_id: &str) -> Result<JsonValue, ApiError> {
    let rows = store
        .query_index_eq(
            "user_work_schedules",
            "uws_user_idx",
            &[Value::Text(user_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;

    let mut default_schedule: Option<WorkSchedule> = None;
    let mut overrides: Vec<(String, WorkSchedule, String)> = Vec::new();
    for row in rows {
        let pid = row_str(&row, "project_id");
        let Some(sched) = schedule_from_row(&row) else {
            continue;
        };
        if pid.is_empty() {
            default_schedule = Some(sched);
        } else {
            overrides.push((
                pid.to_string(),
                sched,
                row_str(&row, "updated_at").to_string(),
            ));
        }
    }
    overrides.sort_by(|a, b| a.0.cmp(&b.0));

    let overrides_json = overrides
        .into_iter()
        .map(|(pid, sched, updated_at)| {
            JsonValue::obj(vec![
                ("projectId", JsonValue::from(pid)),
                ("schedule", sched.to_json()),
                ("updatedAt", JsonValue::from(updated_at)),
            ])
        })
        .collect();

    Ok(JsonValue::obj(vec![
        (
            "defaultSchedule",
            default_schedule
                .map(|s| s.to_json())
                .unwrap_or(JsonValue::Null),
        ),
        ("systemFallback", WorkSchedule::system_default().to_json()),
        ("projectOverrides", JsonValue::Array(overrides_json)),
    ]))
}

fn resolve_effective_schedule(
    store: &LedgerStore,
    user_id: &str,
    project_id: &str,
) -> Result<(WorkSchedule, &'static str), ApiError> {
    if !project_id.is_empty() {
        if let Some(row) = store
            .get_row(
                "user_work_schedules",
                &[Value::Text(user_id.into()), Value::Text(project_id.into())],
            )
            .map_err(|_| ApiError::new("internal_error"))?
        {
            if let Some(sched) = schedule_from_row(&row) {
                return Ok((sched, "project_override"));
            }
        }
    }
    if let Some(row) = store
        .get_row(
            "user_work_schedules",
            &[Value::Text(user_id.into()), Value::Text(String::new())],
        )
        .map_err(|_| ApiError::new("internal_error"))?
    {
        if let Some(sched) = schedule_from_row(&row) {
            return Ok((sched, "user_default"));
        }
    }
    Ok((WorkSchedule::system_default(), "system_fallback"))
}

fn make_schedule_row(user_id: &str, project_id: &str, sched: &WorkSchedule, now: &str) -> Row {
    let mut row = Row::new();
    row.insert("user_id".into(), Value::Text(user_id.into()));
    row.insert("project_id".into(), Value::Text(project_id.into()));
    row.insert("start_time".into(), Value::Text(sched.start_time.clone()));
    row.insert("end_time".into(), Value::Text(sched.end_time.clone()));
    row.insert("workdays_json".into(), Value::Text(sched.workdays_json()));
    row.insert("updated_at".into(), Value::Text(now.into()));
    row
}

fn make_audit_row(
    actor_id: &str,
    action: &str,
    target_kind: &str,
    target_id: &str,
    detail: JsonValue,
    now: &str,
) -> Row {
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(new_id()));
    row.insert("actor_user_id".into(), Value::Text(actor_id.into()));
    row.insert("action".into(), Value::Text(action.into()));
    row.insert("target_kind".into(), Value::Text(target_kind.into()));
    row.insert("target_id".into(), Value::Text(target_id.into()));
    row.insert("detail_json".into(), Value::Text(detail.to_json_string()));
    row.insert("created_at".into(), Value::Text(now.into()));
    row
}

fn is_member_assigned(store: &LedgerStore, user_id: &str, project_id: &str) -> bool {
    store
        .get_row(
            "project_members",
            &[Value::Text(project_id.into()), Value::Text(user_id.into())],
        )
        .ok()
        .flatten()
        .is_some()
}

pub fn get_me_work_schedule(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let store = state.lock_store();
    let body = build_work_schedule_response(&store, uid)?;
    Ok(Response::json(200, &body))
}

pub fn put_me_work_schedule(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;
    let raw_sched = obj
        .get("schedule")
        .ok_or_else(|| ApiError::validation("schedule"))?;
    let next_sched = if raw_sched.is_null() {
        None
    } else {
        Some(parse_work_schedule(raw_sched)?)
    };

    let now = now_iso();
    let mut store = state.lock_store();
    let prev = store
        .get_row(
            "user_work_schedules",
            &[Value::Text(uid.into()), Value::Text(String::new())],
        )
        .map_err(|_| ApiError::new("internal_error"))?
        .and_then(|r| schedule_from_row(&r));

    {
        let mut tx = store.begin_write();
        match &next_sched {
            Some(sched) => {
                tx.put_row(
                    "user_work_schedules",
                    make_schedule_row(uid, "", sched, &now),
                )
                .map_err(|_| ApiError::new("internal_error"))?;
            }
            None => {
                tx.delete_row(
                    "user_work_schedules",
                    &[Value::Text(uid.into()), Value::Text(String::new())],
                )
                .map_err(|_| ApiError::new("internal_error"))?;
            }
        }
        let audit = make_audit_row(
            uid,
            "work_schedule.updated",
            "user",
            uid,
            JsonValue::obj(vec![
                ("scope", JsonValue::from("default")),
                (
                    "before",
                    prev.map(|s| s.to_json()).unwrap_or(JsonValue::Null),
                ),
                (
                    "after",
                    next_sched.map(|s| s.to_json()).unwrap_or(JsonValue::Null),
                ),
            ]),
            &now,
        );
        tx.put_row("audit_log", audit)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let body = build_work_schedule_response(&store, uid)?;
    Ok(Response::json(200, &body))
}

pub fn put_me_project_work_schedule(
    state: &AppState,
    req: &Request,
    project_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let role = row_str(&authed.user, "role");

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;
    let raw_sched = obj
        .get("schedule")
        .ok_or_else(|| ApiError::validation("schedule"))?;
    if raw_sched.is_null() {
        return Err(ApiError::validation("schedule"));
    }
    let next_sched = parse_work_schedule(raw_sched)?;

    let mut store = state.lock_store();
    let proj = store
        .get_row("projects", &[Value::Text(project_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if role != "admin" && !is_member_assigned(&store, uid, project_id) {
        return Err(ApiError::new("project_not_assigned"));
    }
    if !row_str(&proj, "archived_at").is_empty() {
        return Err(ApiError::new("project_archived"));
    }

    let prev = store
        .get_row(
            "user_work_schedules",
            &[Value::Text(uid.into()), Value::Text(project_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?
        .and_then(|r| schedule_from_row(&r));

    let now = now_iso();
    {
        let mut tx = store.begin_write();
        tx.put_row(
            "user_work_schedules",
            make_schedule_row(uid, project_id, &next_sched, &now),
        )
        .map_err(|_| ApiError::new("internal_error"))?;
        let audit = make_audit_row(
            uid,
            "work_schedule.updated",
            "user",
            uid,
            JsonValue::obj(vec![
                ("scope", JsonValue::from("project")),
                ("projectId", JsonValue::from(project_id)),
                (
                    "before",
                    prev.map(|s| s.to_json()).unwrap_or(JsonValue::Null),
                ),
                ("after", next_sched.to_json()),
            ]),
            &now,
        );
        tx.put_row("audit_log", audit)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let body = build_work_schedule_response(&store, uid)?;
    Ok(Response::json(200, &body))
}

pub fn delete_me_project_work_schedule(
    state: &AppState,
    req: &Request,
    project_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");

    let mut store = state.lock_store();
    let _proj = store
        .get_row("projects", &[Value::Text(project_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let prev = store
        .get_row(
            "user_work_schedules",
            &[Value::Text(uid.into()), Value::Text(project_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;

    if let Some(prev_row) = prev {
        let prev_sched = schedule_from_row(&prev_row);
        let now = now_iso();
        let mut tx = store.begin_write();
        tx.delete_row(
            "user_work_schedules",
            &[Value::Text(uid.into()), Value::Text(project_id.into())],
        )
        .map_err(|_| ApiError::new("internal_error"))?;
        let audit = make_audit_row(
            uid,
            "work_schedule.updated",
            "user",
            uid,
            JsonValue::obj(vec![
                ("scope", JsonValue::from("project")),
                ("projectId", JsonValue::from(project_id)),
                (
                    "before",
                    prev_sched.map(|s| s.to_json()).unwrap_or(JsonValue::Null),
                ),
                ("after", JsonValue::Null),
            ]),
            &now,
        );
        tx.put_row("audit_log", audit)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let body = build_work_schedule_response(&store, uid)?;
    Ok(Response::json(200, &body))
}

/// Pure interval splitter for `[start_s, end_s)` against `schedule` in IANA timezone `tz`.
///
/// Returns contiguous non-overlapping minute-aligned segments whose `duration_minutes` sum
/// strictly equals `(end_s - start_s) / 60`.
pub fn compute_overtime_segments(
    start_s: i64,
    end_s: i64,
    schedule: &WorkSchedule,
    tz: &str,
) -> Vec<SplitSegment> {
    let start_s = floor_minute(start_s);
    let end_s = floor_minute(end_s);
    if end_s <= start_s {
        return Vec::new();
    }
    let Some((sh, sm)) = parse_hhmm(&schedule.start_time) else {
        return Vec::new();
    };
    let Some((eh, em)) = parse_hhmm(&schedule.end_time) else {
        return Vec::new();
    };
    let cross_midnight = (eh, em) < (sh, sm);

    let start_date = local_date_of(start_s, tz);
    let end_date = local_date_of(end_s - 1, tz);
    let Some(start_day) = date_to_days(&start_date) else {
        return Vec::new();
    };
    let Some(end_day) = date_to_days(&end_date) else {
        return Vec::new();
    };

    // Collect all regular shift windows that intersect `[start_s, end_s)`.
    let mut regular_windows: Vec<(i64, i64)> = Vec::new();
    for day in (start_day - 1)..=(end_day + 1) {
        let wd = iso_weekday(day);
        if !schedule.workdays.contains(&wd) {
            continue;
        }
        let w_start = floor_minute(local_wall_to_utc(day, sh, sm, tz));
        let end_shift_day = if cross_midnight { day + 1 } else { day };
        let w_end = floor_minute(local_wall_to_utc(end_shift_day, eh, em, tz));
        if w_end > w_start && w_start < end_s && w_end > start_s {
            regular_windows.push((w_start, w_end));
        }
    }
    regular_windows.sort_by_key(|&(s, _)| s);

    if regular_windows.is_empty() {
        let start_wd = iso_weekday(start_day);
        let kind = if !schedule.workdays.contains(&start_wd) {
            "non_workday_overtime"
        } else {
            let day_start = floor_minute(local_wall_to_utc(start_day, sh, sm, tz));
            if end_s <= day_start {
                "early_overtime"
            } else {
                "late_overtime"
            }
        };
        return vec![SplitSegment {
            started_at: format_iso_minute(start_s),
            ended_at: format_iso_minute(end_s),
            duration_minutes: (end_s - start_s) / 60,
            is_overtime: true,
            kind,
        }];
    }

    let mut segments: Vec<SplitSegment> = Vec::new();
    let mut cur = start_s;
    let mut seen_regular = false;

    for (w_start, w_end) in regular_windows {
        let reg_s = cur.max(w_start);
        let reg_e = end_s.min(w_end);
        if reg_e <= reg_s {
            continue;
        }
        if reg_s > cur {
            let mins = (reg_s - cur) / 60;
            if mins >= 1 {
                segments.push(SplitSegment {
                    started_at: format_iso_minute(cur),
                    ended_at: format_iso_minute(reg_s),
                    duration_minutes: mins,
                    is_overtime: true,
                    kind: if !seen_regular {
                        "early_overtime"
                    } else {
                        "late_overtime"
                    },
                });
            }
        }
        let reg_mins = (reg_e - reg_s) / 60;
        if reg_mins >= 1 {
            segments.push(SplitSegment {
                started_at: format_iso_minute(reg_s),
                ended_at: format_iso_minute(reg_e),
                duration_minutes: reg_mins,
                is_overtime: false,
                kind: "regular",
            });
            seen_regular = true;
        }
        cur = reg_e;
    }

    if cur < end_s {
        let mins = (end_s - cur) / 60;
        if mins >= 1 {
            segments.push(SplitSegment {
                started_at: format_iso_minute(cur),
                ended_at: format_iso_minute(end_s),
                duration_minutes: mins,
                is_overtime: true,
                kind: "late_overtime",
            });
        }
    }

    segments
}

pub fn post_split_overtime(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let caller_id = row_str(&authed.user, "id");
    let is_admin = row_str(&authed.user, "role") == "admin";

    let (dry_run, expected_ver) = if req.body.is_empty() {
        (false, None)
    } else {
        let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
        if body_str.trim().is_empty() {
            (false, None)
        } else {
            let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
            let obj = json
                .as_object()
                .ok_or_else(|| ApiError::validation("body"))?;
            let dry_run = match obj.get("dryRun") {
                None | Some(JsonValue::Null) => false,
                Some(JsonValue::Bool(b)) => *b,
                Some(_) => return Err(ApiError::validation("dryRun")),
            };
            let expected_ver = match obj.get("expectedVersion") {
                None | Some(JsonValue::Null) => None,
                Some(v) => Some(
                    v.as_i64()
                        .filter(|&x| x >= 1)
                        .ok_or_else(|| ApiError::validation("expectedVersion"))?,
                ),
            };
            (dry_run, expected_ver)
        }
    };

    let mut store = state.lock_store();
    let Some(entry) = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
    else {
        return Err(ApiError::new("not_found"));
    };

    let owner_uid = row_str(&entry, "user_id").to_string();
    if !is_admin && owner_uid != caller_id {
        return Err(ApiError::new("not_found"));
    }
    if !row_str(&entry, "deleted_at").is_empty() || row_str(&entry, "status") == "void" {
        return Err(ApiError::new("not_found"));
    }

    let ended_at_str = row_str(&entry, "ended_at");
    if ended_at_str.is_empty() {
        return Err(ApiError::new("entry_still_open"));
    }

    assert_not_settled(&entry, "time_entry")?;

    if has_pending_cr(&store, "time_entry", entry_id) {
        return Err(ApiError::new("change_request_pending"));
    }

    let cur_ver = row_i64(&entry, "version").unwrap_or(1);
    if let Some(ev) = expected_ver {
        if ev != cur_ver {
            return Err(ApiError::new("version_conflict"));
        }
    }

    let start_s = parse_iso_unix(row_str(&entry, "started_at"))
        .ok_or_else(|| ApiError::new("internal_error"))?;
    let end_s = parse_iso_unix(ended_at_str).ok_or_else(|| ApiError::new("internal_error"))?;
    if end_s <= start_s {
        return Err(ApiError::new("split_not_needed"));
    }

    let tz = ledger_timezone(&store);
    if !dry_run && !is_admin {
        let today = local_date_of(now_unix_secs(), &tz);
        let work_date = local_date_of(start_s, &tz);
        if work_date != today {
            return Err(ApiError::new("direct_edit_not_allowed"));
        }
    }

    let project_id = row_str(&entry, "project_id").to_string();
    let (effective_schedule, schedule_source) =
        resolve_effective_schedule(&store, &owner_uid, &project_id)?;

    let segments = compute_overtime_segments(start_s, end_s, &effective_schedule, &tz);
    let orig_mins = (floor_minute(end_s) - floor_minute(start_s)) / 60;
    let sum_mins: i64 = segments.iter().map(|s| s.duration_minutes).sum();
    if segments.len() < 2 || sum_mins != orig_mins {
        return Err(ApiError::new("split_not_needed"));
    }

    let segments_json: Vec<JsonValue> = segments.iter().map(SplitSegment::to_json).collect();

    if dry_run {
        return Ok(Response::json(
            200,
            &JsonValue::obj(vec![
                ("dryRun", JsonValue::Bool(true)),
                ("sourceEntryId", JsonValue::from(entry_id)),
                ("effectiveSchedule", effective_schedule.to_json()),
                ("scheduleSource", JsonValue::from(schedule_source)),
                ("segments", JsonValue::Array(segments_json)),
            ]),
        ));
    }

    // Primary segment: prefer `regular`, otherwise index 0.
    let primary_idx = segments
        .iter()
        .position(|s| s.kind == "regular")
        .unwrap_or(0);

    let now = now_iso();
    let before_snap = entry_audit_snapshot(&entry);
    let source_str = {
        let s = row_str(&entry, "source");
        if s.is_empty() {
            "manual"
        } else {
            s
        }
    };
    let note_str = row_str(&entry, "note").to_string();

    let mut result_rows: Vec<(String, Row)> = Vec::with_capacity(segments.len());
    for (idx, seg) in segments.iter().enumerate() {
        if idx == primary_idx {
            let mut updated = entry.clone();
            updated.insert("started_at".into(), Value::Text(seg.started_at.clone()));
            updated.insert("ended_at".into(), Value::Text(seg.ended_at.clone()));
            updated.insert("is_overtime".into(), Value::Int(i64::from(seg.is_overtime)));
            updated.insert("version".into(), Value::Int(cur_ver + 1));
            updated.insert("updated_at".into(), Value::Text(now.clone()));
            result_rows.push((seg.started_at.clone(), updated));
        } else {
            let child_id = new_id();
            let mut child = Row::new();
            child.insert("id".into(), Value::Text(child_id));
            child.insert("user_id".into(), Value::Text(owner_uid.clone()));
            child.insert("started_at".into(), Value::Text(seg.started_at.clone()));
            child.insert("ended_at".into(), Value::Text(seg.ended_at.clone()));
            child.insert("note".into(), Value::Text(note_str.clone()));
            child.insert(
                "project_id".into(),
                if project_id.is_empty() {
                    Value::Null
                } else {
                    Value::Text(project_id.clone())
                },
            );
            child.insert("is_overtime".into(), Value::Int(i64::from(seg.is_overtime)));
            child.insert("status".into(), Value::Text("closed".into()));
            child.insert("source".into(), Value::Text(source_str.into()));
            child.insert("version".into(), Value::Int(1));
            child.insert("deleted_at".into(), Value::Null);
            child.insert("created_at".into(), Value::Text(now.clone()));
            child.insert("updated_at".into(), Value::Text(now.clone()));
            result_rows.push((seg.started_at.clone(), child));
        }
    }

    result_rows.sort_by(|a, b| a.0.cmp(&b.0));
    let result_ids: Vec<JsonValue> = result_rows
        .iter()
        .map(|(_, r)| JsonValue::from(row_str(r, "id")))
        .collect();

    {
        let mut tx = store.begin_write();
        for (_, row) in &result_rows {
            tx.put_row("time_entries", row.clone())
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        let audit = make_audit_row(
            caller_id,
            "time_entry.overtime_split",
            "time_entry",
            entry_id,
            JsonValue::obj(vec![
                ("before", before_snap),
                (
                    "after",
                    JsonValue::obj(vec![
                        ("entryIds", JsonValue::Array(result_ids)),
                        ("segments", JsonValue::Array(segments_json.clone())),
                    ]),
                ),
                ("scheduleSource", JsonValue::from(schedule_source)),
                ("effectiveSchedule", effective_schedule.to_json()),
            ]),
            &now,
        );
        tx.put_row("audit_log", audit)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let entries_json: Vec<JsonValue> = result_rows
        .iter()
        .map(|(_, r)| entry_json_with_store(&store, r))
        .collect();

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("dryRun", JsonValue::Bool(false)),
            ("sourceEntryId", JsonValue::from(entry_id)),
            ("effectiveSchedule", effective_schedule.to_json()),
            ("scheduleSource", JsonValue::from(schedule_source)),
            ("segments", JsonValue::Array(segments_json)),
            ("entries", JsonValue::Array(entries_json)),
        ]),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_regular_and_late_overtime() {
        let sched = WorkSchedule::system_default();
        // 2026-12-24 is Thursday (ISO weekday 4), UTC+0 in Europe/London.
        let s = parse_iso_unix("2026-12-24T09:00:00Z").unwrap();
        let e = parse_iso_unix("2026-12-24T20:30:00Z").unwrap();
        let segs = compute_overtime_segments(s, e, &sched, "Europe/London");
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].kind, "regular");
        assert!(!segs[0].is_overtime);
        assert_eq!(segs[0].duration_minutes, 540);
        assert_eq!(segs[1].kind, "late_overtime");
        assert!(segs[1].is_overtime);
        assert_eq!(segs[1].duration_minutes, 150);
    }

    #[test]
    fn split_early_regular_and_late_three_segments() {
        let sched = WorkSchedule::system_default();
        let s = parse_iso_unix("2026-12-24T07:30:00Z").unwrap();
        let e = parse_iso_unix("2026-12-24T20:00:00Z").unwrap();
        let segs = compute_overtime_segments(s, e, &sched, "Europe/London");
        assert_eq!(segs.len(), 3);
        assert_eq!(segs[0].kind, "early_overtime");
        assert_eq!(segs[0].duration_minutes, 90);
        assert_eq!(segs[1].kind, "regular");
        assert_eq!(segs[1].duration_minutes, 540);
        assert_eq!(segs[2].kind, "late_overtime");
        assert_eq!(segs[2].duration_minutes, 120);
    }

    #[test]
    fn split_cross_midnight_shift() {
        let sched = WorkSchedule {
            start_time: "22:00".into(),
            end_time: "06:00".into(),
            workdays: vec![1, 2, 3, 4, 5],
        };
        let s = parse_iso_unix("2026-12-24T21:00:00Z").unwrap();
        let e = parse_iso_unix("2026-12-25T07:30:00Z").unwrap();
        let segs = compute_overtime_segments(s, e, &sched, "Europe/London");
        assert_eq!(segs.len(), 3);
        assert_eq!(segs[0].kind, "early_overtime");
        assert_eq!(segs[0].duration_minutes, 60);
        assert_eq!(segs[1].kind, "regular");
        assert_eq!(segs[1].duration_minutes, 480);
        assert_eq!(segs[2].kind, "late_overtime");
        assert_eq!(segs[2].duration_minutes, 90);
    }

    #[test]
    fn split_non_workday_produces_single_segment() {
        let sched = WorkSchedule::system_default();
        // 2026-12-26 is Saturday (ISO weekday 6).
        let s = parse_iso_unix("2026-12-26T10:00:00Z").unwrap();
        let e = parse_iso_unix("2026-12-26T15:00:00Z").unwrap();
        let segs = compute_overtime_segments(s, e, &sched, "Europe/London");
        assert_eq!(segs.len(), 1);
        assert_eq!(segs[0].kind, "non_workday_overtime");
        assert!(segs[0].is_overtime);
        assert_eq!(segs[0].duration_minutes, 300);
    }

    #[test]
    fn split_respects_non_utc_timezone() {
        let sched = WorkSchedule::system_default();
        // Asia/Shanghai is UTC+8. 09:00-18:00 CST == 01:00-10:00 UTC.
        // Entry 01:00-12:00 UTC => 09:00-20:00 CST => 540m regular + 120m late_overtime.
        let s = parse_iso_unix("2026-12-24T01:00:00Z").unwrap();
        let e = parse_iso_unix("2026-12-24T12:00:00Z").unwrap();
        let segs = compute_overtime_segments(s, e, &sched, "Asia/Shanghai");
        assert_eq!(segs.len(), 2);
        assert_eq!(segs[0].started_at, "2026-12-24T01:00:00Z");
        assert_eq!(segs[0].ended_at, "2026-12-24T10:00:00Z");
        assert_eq!(segs[0].kind, "regular");
        assert_eq!(segs[1].started_at, "2026-12-24T10:00:00Z");
        assert_eq!(segs[1].ended_at, "2026-12-24T12:00:00Z");
        assert_eq!(segs[1].kind, "late_overtime");
    }
}
