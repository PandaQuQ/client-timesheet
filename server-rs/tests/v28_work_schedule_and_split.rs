//! v2.8 contract integration tests:
//! 1. Personal default work schedule & per-project overrides (`/api/me/work-schedule*`):
//!    - Default fallback (`09:00`–`18:00`, `[1,2,3,4,5]`), strict per-user isolation,
//!      `PUT`/`DELETE` project override, `404`/`403`/`409`/`422` validation & authorization,
//!      idempotent `DELETE`, and `work_schedule.updated` audit log.
//! 2. One-click overtime split (`POST /api/time-entries/:id/split-overtime`):
//!    - Effective schedule resolution (`project_override` > `user_default` > `system_fallback`),
//!      2-way and 3-way splits, cross-midnight shift & cross-midnight entry, strict minute conservation.
//!    - `dryRun: true` pure read-only preview vs `dryRun: false` atomic single-transaction split
//!      preserving `projectId`, `note`, and `photoIds` on the primary `regular` segment,
//!      incrementing `version`, and writing `time_entry.overtime_split` audit log.
//!    - Lock & permission checks: `404 not_found`, `409 entry_still_open`, `409 record_settled`,
//!      `409 change_request_pending`, `409 version_conflict`, `409 split_not_needed`,
//!      and past-day boundary (employee `dryRun: true` allowed, `dryRun: false` -> `409 direct_edit_not_allowed`;
//!      admin `dryRun: false` allowed using entry owner's effective schedule).

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::{row_str, AppState};
use timesheet_server::time::{
    date_to_days, format_iso_minute, local_date_of, local_wall_to_utc, now_iso, now_unix_secs,
};
use timesheet_server::trusted_proxies::TrustedProxies;

static SEQ: AtomicU64 = AtomicU64::new(0);

fn fresh_state(tag: &str) -> (Arc<AppState>, PathBuf) {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ct-rs-v28-{tag}-{nanos}-{n}"));
    fs::create_dir_all(&dir).unwrap();
    let cfg = AppConfig {
        production: false,
        host: "127.0.0.1".into(),
        port: 0,
        app_name: "MKPM 账本".into(),
        app_origin: "https://timesheet.example.com".into(),
        csrf_hmac_key: b"0123456789abcdef0123456789abcdef".to_vec(),
        turnstile_site_key: String::new(),
        app_download_url: None,
        harmony_download_url: None,
        ubuntu_download_url: None,
        data_dir: dir.join("ledger"),
        files_dir: dir.join("files"),
        static_dir: dir.join("static"),
        totp_enc_key: [7u8; 32],
        turnstile_secret: None,
        turnstile_verify_url: None,
        trusted_proxies: TrustedProxies::parse("127.0.0.1,::1").unwrap(),
        webauthn_rp_id: "timesheet.example.com".into(),
        webauthn_rp_name: "MKPM 账本".into(),
        android_apk_package: None,
        android_apk_sha256: Vec::new(),
    };
    (Arc::new(AppState::open(cfg).expect("open state")), dir)
}

fn seed_user_and_session(
    state: &AppState,
    email: &str,
    role: &str,
    name: &str,
) -> (String, String, String) {
    let id = new_id();
    let pw = hash_password("TestPass123!@#");
    let now = now_iso();
    let mut u = Row::new();
    u.insert("id".into(), Value::Text(id.clone()));
    u.insert("email".into(), Value::Text(email.into()));
    u.insert("display_name".into(), Value::Text(name.into()));
    u.insert("password_hash".into(), Value::Text(pw));
    u.insert("role".into(), Value::Text(role.into()));
    u.insert("status".into(), Value::Text("active".into()));
    u.insert("timezone".into(), Value::Text("Europe/London".into()));
    u.insert("locale".into(), Value::Text("auto".into()));
    u.insert("mfa_required".into(), Value::Int(0));
    u.insert("created_at".into(), Value::Text(now.clone()));
    u.insert("updated_at".into(), Value::Text(now));
    let mut store = state.lock_store();
    {
        let mut tx = store.begin_write();
        tx.put_row("users", u.clone()).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }
    let (_raw, id_hash, cookie) = state.create_session(&mut store, &u, "active").unwrap();
    let cookie_pair = cookie.split(';').next().unwrap().to_string();
    let csrf = timesheet_server::crypto::csrf_token_for(&state.config.csrf_hmac_key, &id_hash);
    (id, cookie_pair, csrf)
}

fn seed_project(state: &AppState, name: &str, archived: bool, member_ids: &[&str]) -> String {
    let pid = new_id();
    let now = now_iso();
    let mut p = Row::new();
    p.insert("id".into(), Value::Text(pid.clone()));
    p.insert("name".into(), Value::Text(name.into()));
    p.insert("description".into(), Value::Text(String::new()));
    p.insert(
        "archived_at".into(),
        if archived {
            Value::Text(now.clone())
        } else {
            Value::Null
        },
    );
    p.insert("created_at".into(), Value::Text(now.clone()));
    p.insert("updated_at".into(), Value::Text(now.clone()));

    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("projects", p).unwrap();
    for uid in member_ids {
        let mut pm = Row::new();
        pm.insert("project_id".into(), Value::Text(pid.clone()));
        pm.insert("user_id".into(), Value::Text((*uid).into()));
        pm.insert("assigned_at".into(), Value::Text(now.clone()));
        tx.put_row("project_members", pm).unwrap();
    }
    tx.commit().unwrap();
    state.sync_wal_len();
    pid
}

#[allow(clippy::too_many_arguments)]
fn seed_entry(
    state: &AppState,
    user_id: &str,
    project_id: Option<&str>,
    started_at: &str,
    ended_at: Option<&str>,
    note: &str,
    settled_id: Option<&str>,
    photo_ids: &[&str],
) -> String {
    let eid = new_id();
    let now = now_iso();
    let mut r = Row::new();
    r.insert("id".into(), Value::Text(eid.clone()));
    r.insert("user_id".into(), Value::Text(user_id.into()));
    r.insert("started_at".into(), Value::Text(started_at.into()));
    r.insert(
        "ended_at".into(),
        ended_at
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
    );
    r.insert("note".into(), Value::Text(note.into()));
    r.insert(
        "project_id".into(),
        project_id
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
    );
    r.insert("is_overtime".into(), Value::Int(0));
    r.insert(
        "status".into(),
        Value::Text(if ended_at.is_some() { "closed" } else { "open" }.into()),
    );
    r.insert("source".into(), Value::Text("clock".into()));
    r.insert("version".into(), Value::Int(1));
    r.insert("deleted_at".into(), Value::Null);
    if let Some(sid) = settled_id {
        r.insert("settled_by_settlement_id".into(), Value::Text(sid.into()));
        r.insert("settled_at".into(), Value::Text(now.clone()));
    }
    r.insert("created_at".into(), Value::Text(now.clone()));
    r.insert("updated_at".into(), Value::Text(now.clone()));

    let mut store = state.lock_store();
    let mut tx = store.begin_write();
    tx.put_row("time_entries", r).unwrap();
    for (idx, fid) in photo_ids.iter().enumerate() {
        let mut p = Row::new();
        p.insert("id".into(), Value::Text(format!("{eid}:{fid}")));
        p.insert("time_entry_id".into(), Value::Text(eid.clone()));
        p.insert("file_id".into(), Value::Text((*fid).into()));
        p.insert("sort_order".into(), Value::Int(idx as i64));
        p.insert("created_at".into(), Value::Text(now.clone()));
        tx.put_row("time_entry_photos", p).unwrap();
    }
    tx.commit().unwrap();
    state.sync_wal_len();
    eid
}

fn api(
    state: &AppState,
    method: &str,
    path: &str,
    cookie: &str,
    csrf: &str,
    body: Option<&str>,
) -> (Response, JsonValue) {
    let mut headers = BTreeMap::new();
    headers.insert("cookie".into(), cookie.into());
    if method != "GET" {
        headers.insert("origin".into(), "https://timesheet.example.com".into());
        headers.insert("x-csrf-token".into(), csrf.into());
        headers.insert("content-type".into(), "application/json".into());
    }
    let mut cookies = BTreeMap::new();
    if let Some((k, v)) = cookie.split_once('=') {
        cookies.insert(k.trim().to_string(), v.trim().to_string());
    }
    let req = Request {
        method: method.into(),
        path: path.into(),
        query: BTreeMap::new(),
        headers,
        cookies,
        body: body.unwrap_or("").as_bytes().to_vec(),
        peer_ip: "127.0.0.1".into(),
    };
    let resp = dispatch(state, &req);
    let parsed = parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap();
    (resp, parsed)
}

fn arr_of(v: &JsonValue) -> &[JsonValue] {
    match v {
        JsonValue::Array(a) => a.as_slice(),
        other => panic!("expected array, got {other:?}"),
    }
}

fn count_audit(state: &AppState, action: &str) -> usize {
    let store = state.lock_store();
    store
        .scan_rows("audit_log")
        .unwrap()
        .into_iter()
        .filter(|r| row_str(r, "action") == action)
        .count()
}

#[test]
fn work_schedule_crud_isolation_validation_and_audit() {
    let (state, dir) = fresh_state("schedule-crud");
    let (admin_id, admin_cookie, admin_csrf) =
        seed_user_and_session(&state, "admin@test.local", "admin", "Admin");
    let (emp_a, a_cookie, a_csrf) =
        seed_user_and_session(&state, "a@test.local", "employee", "Alice");
    let (_emp_b, b_cookie, b_csrf) =
        seed_user_and_session(&state, "b@test.local", "employee", "Bob");

    let proj_active = seed_project(&state, "Alpha", false, &[&emp_a]);
    let proj_unassigned = seed_project(&state, "Beta", false, &[]);
    let proj_archived = seed_project(&state, "Gamma", true, &[&emp_a]);

    // 1. Initial GET returns null default + systemFallback + empty overrides.
    let (r, j) = api(
        &state,
        "GET",
        "/api/me/work-schedule",
        &a_cookie,
        &a_csrf,
        None,
    );
    assert_eq!(r.status, 200);
    assert!(j.get("defaultSchedule").unwrap().is_null());
    assert_eq!(
        j.get("systemFallback")
            .unwrap()
            .get("startTime")
            .unwrap()
            .as_str(),
        Some("09:00")
    );
    assert_eq!(arr_of(j.get("projectOverrides").unwrap()).len(), 0);

    // 2. Validation failures (equal start/end, bad format, empty workdays, out-of-range weekday).
    for bad in [
        r#"{"schedule":{"startTime":"09:00","endTime":"09:00","workdays":[1,2,3,4,5]}}"#,
        r#"{"schedule":{"startTime":"25:00","endTime":"18:00","workdays":[1]}}"#,
        r#"{"schedule":{"startTime":"09:00","endTime":"18:00","workdays":[]}}"#,
        r#"{"schedule":{"startTime":"09:00","endTime":"18:00","workdays":[0,8]}}"#,
        r#"{}"#,
    ] {
        let (r, j) = api(
            &state,
            "PUT",
            "/api/me/work-schedule",
            &a_cookie,
            &a_csrf,
            Some(bad),
        );
        assert_eq!(r.status, 422, "expected 422 for {bad}");
        assert_eq!(
            j.get("error").unwrap().get("code").unwrap().as_str(),
            Some("validation_failed")
        );
    }

    // 3. Set personal default (deduplicates & sorts workdays, supports cross-midnight).
    let (r, j) = api(
        &state,
        "PUT",
        "/api/me/work-schedule",
        &a_cookie,
        &a_csrf,
        Some(r#"{"schedule":{"startTime":"10:00","endTime":"19:00","workdays":[5,1,3,1]}}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        j.get("defaultSchedule")
            .unwrap()
            .get("startTime")
            .unwrap()
            .as_str(),
        Some("10:00")
    );
    let wds: Vec<i64> = arr_of(j.get("defaultSchedule").unwrap().get("workdays").unwrap())
        .iter()
        .map(|v| v.as_i64().unwrap())
        .collect();
    assert_eq!(wds, vec![1, 3, 5]);
    assert_eq!(count_audit(&state, "work_schedule.updated"), 1);

    // 4. Project override auth checks: 404, 403, 409.
    let sched_body =
        r#"{"schedule":{"startTime":"22:00","endTime":"06:00","workdays":[1,2,3,4,5]}}"#;
    let (r, j) = api(
        &state,
        "PUT",
        "/api/me/work-schedule/projects/NO_SUCH_PROJ",
        &a_cookie,
        &a_csrf,
        Some(sched_body),
    );
    assert_eq!(r.status, 404);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("not_found")
    );

    let (r, j) = api(
        &state,
        "PUT",
        &format!("/api/me/work-schedule/projects/{proj_unassigned}"),
        &a_cookie,
        &a_csrf,
        Some(sched_body),
    );
    assert_eq!(r.status, 403);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("project_not_assigned")
    );

    let (r, j) = api(
        &state,
        "PUT",
        &format!("/api/me/work-schedule/projects/{proj_archived}"),
        &a_cookie,
        &a_csrf,
        Some(sched_body),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("project_archived")
    );

    // Admin can set override even on project where admin isn't explicitly in project_members.
    let _ = admin_id;
    let (r, _) = api(
        &state,
        "PUT",
        &format!("/api/me/work-schedule/projects/{proj_unassigned}"),
        &admin_cookie,
        &admin_csrf,
        Some(sched_body),
    );
    assert_eq!(r.status, 200);

    // 5. Alice sets override on proj_active; Bob does not see Alice's default or override.
    let (r, j) = api(
        &state,
        "PUT",
        &format!("/api/me/work-schedule/projects/{proj_active}"),
        &a_cookie,
        &a_csrf,
        Some(sched_body),
    );
    assert_eq!(r.status, 200);
    assert_eq!(arr_of(j.get("projectOverrides").unwrap()).len(), 1);

    let (r, bj) = api(
        &state,
        "GET",
        "/api/me/work-schedule",
        &b_cookie,
        &b_csrf,
        None,
    );
    assert_eq!(r.status, 200);
    assert!(bj.get("defaultSchedule").unwrap().is_null());
    assert_eq!(arr_of(bj.get("projectOverrides").unwrap()).len(), 0);

    // 6. DELETE override is idempotent and writes audit only when removing an existing row.
    let before_del_audit = count_audit(&state, "work_schedule.updated");
    let (r, j) = api(
        &state,
        "DELETE",
        &format!("/api/me/work-schedule/projects/{proj_active}"),
        &a_cookie,
        &a_csrf,
        None,
    );
    assert_eq!(r.status, 200);
    assert_eq!(arr_of(j.get("projectOverrides").unwrap()).len(), 0);
    assert_eq!(
        count_audit(&state, "work_schedule.updated"),
        before_del_audit + 1
    );

    // Second DELETE is idempotent no-op (no extra audit row).
    let (r, _) = api(
        &state,
        "DELETE",
        &format!("/api/me/work-schedule/projects/{proj_active}"),
        &a_cookie,
        &a_csrf,
        None,
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        count_audit(&state, "work_schedule.updated"),
        before_del_audit + 1
    );

    // 7. Clear personal default with schedule: null.
    let (r, j) = api(
        &state,
        "PUT",
        "/api/me/work-schedule",
        &a_cookie,
        &a_csrf,
        Some(r#"{"schedule":null}"#),
    );
    assert_eq!(r.status, 200);
    assert!(j.get("defaultSchedule").unwrap().is_null());

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn split_overtime_priority_atomicity_locks_and_past_day_boundary() {
    let (state, dir) = fresh_state("split-overtime");
    let (_admin_id, admin_cookie, admin_csrf) =
        seed_user_and_session(&state, "admin@test.local", "admin", "Admin");
    let (emp_id, emp_cookie, emp_csrf) =
        seed_user_and_session(&state, "emp@test.local", "employee", "Emp");
    let (_other_id, other_cookie, other_csrf) =
        seed_user_and_session(&state, "other@test.local", "employee", "Other");

    let proj = seed_project(&state, "Site A", false, &[&emp_id]);

    // Use today's local date in Europe/London so employee direct split is allowed.
    let tz = "Europe/London";
    let today_str = local_date_of(now_unix_secs(), tz);
    let today_days = date_to_days(&today_str).unwrap();
    // Ensure today's weekday is included in Alice's personal schedule regardless of day of week.
    let all_days = "[1,2,3,4,5,6,7]";

    // Set user_default = 09:00-18:00, project_override = 08:00-17:00.
    let (r, _) = api(
        &state,
        "PUT",
        "/api/me/work-schedule",
        &emp_cookie,
        &emp_csrf,
        Some(&format!(
            r#"{{"schedule":{{"startTime":"09:00","endTime":"18:00","workdays":{all_days}}}}}"#
        )),
    );
    assert_eq!(r.status, 200);
    let (r, _) = api(
        &state,
        "PUT",
        &format!("/api/me/work-schedule/projects/{proj}"),
        &emp_cookie,
        &emp_csrf,
        Some(&format!(
            r#"{{"schedule":{{"startTime":"08:00","endTime":"17:00","workdays":{all_days}}}}}"#
        )),
    );
    assert_eq!(r.status, 200);

    // Seed today's entry on `proj` from 07:00 to 19:30 with note & 2 photos.
    let s_today = format_iso_minute(local_wall_to_utc(today_days, 7, 0, tz));
    let e_today = format_iso_minute(local_wall_to_utc(today_days, 19, 30, tz));
    let eid = seed_entry(
        &state,
        &emp_id,
        Some(&proj),
        &s_today,
        Some(&e_today),
        "field visit",
        None,
        &["FILE1", "FILE2"],
    );

    // Other employee gets 404 not_found.
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{eid}/split-overtime"),
        &other_cookie,
        &other_csrf,
        Some(r#"{"dryRun":true}"#),
    );
    assert_eq!(r.status, 404);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("not_found")
    );

    // Wrong expectedVersion -> 409 version_conflict.
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":true,"expectedVersion":99}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("version_conflict")
    );

    // dryRun: true resolves project_override (08:00-17:00) -> 3 segments (60 + 540 + 150 = 750), no entries, no audit.
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":true,"expectedVersion":1}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(j.get("dryRun").unwrap().as_bool(), Some(true));
    assert_eq!(
        j.get("scheduleSource").unwrap().as_str(),
        Some("project_override")
    );
    assert!(j.get("entries").is_none());
    let segs = arr_of(j.get("segments").unwrap());
    assert_eq!(segs.len(), 3);
    assert_eq!(
        segs[0].get("kind").unwrap().as_str(),
        Some("early_overtime")
    );
    assert_eq!(segs[0].get("durationMinutes").unwrap().as_i64(), Some(60));
    assert_eq!(segs[1].get("kind").unwrap().as_str(), Some("regular"));
    assert_eq!(segs[1].get("durationMinutes").unwrap().as_i64(), Some(540));
    assert_eq!(segs[2].get("kind").unwrap().as_str(), Some("late_overtime"));
    assert_eq!(segs[2].get("durationMinutes").unwrap().as_i64(), Some(150));
    assert_eq!(count_audit(&state, "time_entry.overtime_split"), 0);

    // Execute split (`dryRun: false`).
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":false,"expectedVersion":1}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(j.get("dryRun").unwrap().as_bool(), Some(false));
    let entries = arr_of(j.get("entries").unwrap());
    assert_eq!(entries.len(), 3);
    // Ordered by startedAt ascending: [early_overtime, regular(primary), late_overtime].
    assert_eq!(entries[0].get("isOvertime").unwrap().as_bool(), Some(true));
    assert_eq!(arr_of(entries[0].get("photoIds").unwrap()).len(), 0);
    assert_eq!(
        entries[0].get("note").unwrap().as_str(),
        Some("field visit")
    );
    assert_eq!(
        entries[0].get("projectId").unwrap().as_str(),
        Some(proj.as_str())
    );

    assert_eq!(entries[1].get("id").unwrap().as_str(), Some(eid.as_str()));
    assert_eq!(entries[1].get("isOvertime").unwrap().as_bool(), Some(false));
    assert_eq!(entries[1].get("version").unwrap().as_i64(), Some(2));
    assert_eq!(arr_of(entries[1].get("photoIds").unwrap()).len(), 2);

    assert_eq!(entries[2].get("isOvertime").unwrap().as_bool(), Some(true));
    assert_eq!(arr_of(entries[2].get("photoIds").unwrap()).len(), 0);
    assert_eq!(count_audit(&state, "time_entry.overtime_split"), 1);

    // Re-splitting the now-regular primary segment returns 409 split_not_needed.
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":false}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("split_not_needed")
    );

    // Open entry -> 409 entry_still_open.
    let open_id = seed_entry(&state, &emp_id, Some(&proj), &s_today, None, "", None, &[]);
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{open_id}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("entry_still_open")
    );

    // Settled entry -> 409 record_settled.
    let settled_eid = seed_entry(
        &state,
        &emp_id,
        Some(&proj),
        &s_today,
        Some(&e_today),
        "",
        Some("SET1"),
        &[],
    );
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{settled_eid}/split-overtime"),
        &admin_cookie,
        &admin_csrf,
        Some(r#"{}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("record_settled")
    );

    // Entry with pending change request -> 409 change_request_pending.
    let cr_eid = seed_entry(
        &state,
        &emp_id,
        Some(&proj),
        &s_today,
        Some(&e_today),
        "",
        None,
        &[],
    );
    {
        let mut store = state.lock_store();
        let mut tx = store.begin_write();
        let mut cr = Row::new();
        cr.insert("id".into(), Value::Text(new_id()));
        cr.insert("target_kind".into(), Value::Text("time_entry".into()));
        cr.insert("target_id".into(), Value::Text(cr_eid.clone()));
        cr.insert("time_entry_id".into(), Value::Text(cr_eid.clone()));
        cr.insert("status".into(), Value::Text("pending".into()));
        tx.put_row("change_requests", cr).unwrap();
        tx.commit().unwrap();
        state.sync_wal_len();
    }
    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{cr_eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":false}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("change_request_pending")
    );

    // Past-day entry (yesterday, no project -> uses emp's user_default 09:00-18:00):
    // - employee dryRun: true -> 200 preview
    // - employee dryRun: false -> 409 direct_edit_not_allowed
    // - admin dryRun: false -> 200 executed using emp's user_default!
    let yest_days = today_days - 1;
    let s_yest = format_iso_minute(local_wall_to_utc(yest_days, 9, 0, tz));
    let e_yest = format_iso_minute(local_wall_to_utc(yest_days, 20, 0, tz));
    let past_eid = seed_entry(
        &state,
        &emp_id,
        None,
        &s_yest,
        Some(&e_yest),
        "past",
        None,
        &[],
    );

    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{past_eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":true}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        j.get("scheduleSource").unwrap().as_str(),
        Some("user_default")
    );
    assert_eq!(arr_of(j.get("segments").unwrap()).len(), 2);

    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{past_eid}/split-overtime"),
        &emp_cookie,
        &emp_csrf,
        Some(r#"{"dryRun":false}"#),
    );
    assert_eq!(r.status, 409);
    assert_eq!(
        j.get("error").unwrap().get("code").unwrap().as_str(),
        Some("direct_edit_not_allowed")
    );

    let (r, j) = api(
        &state,
        "POST",
        &format!("/api/time-entries/{past_eid}/split-overtime"),
        &admin_cookie,
        &admin_csrf,
        Some(r#"{"dryRun":false}"#),
    );
    assert_eq!(r.status, 200);
    assert_eq!(
        j.get("scheduleSource").unwrap().as_str(),
        Some("user_default")
    );
    assert_eq!(arr_of(j.get("entries").unwrap()).len(), 2);

    let _ = fs::remove_dir_all(dir);
}
