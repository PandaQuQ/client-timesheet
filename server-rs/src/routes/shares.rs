//! Share page creation and zero-leakage public `/api/share/:token` routes.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use ledger_store::{Row, Value};

use crate::aes_gcm::{decrypt_totp_secret, encrypt_totp_secret};
use crate::argon2id::{hash_argon2id as hash_password, verify_argon2id as verify_password};
use crate::crypto::{
    base64url_encode, constant_time_eq, hmac_sha256, new_id, random_bytes, sha256_hex,
};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::state::{row_bool, row_i64, row_str, AppState};
use std::path::{Path, PathBuf};

use crate::routes::common::ledger_timezone;
use crate::routes::work::{
    format_receipt_slot_summary, read_receipt_items, receipt_archive_path,
    reimbursement_category_label_zh, reimbursement_status_label_zh, transport_mode_label_zh,
};
use crate::template_xlsx::{
    aggregate_month_days, build_employee_monthly_xlsx, months_in_date_range,
    safe_timesheet_filename, MonthlyTimesheetInput,
};
use crate::time::tz_offset_secs_at;
use crate::time::{
    add_days, date_to_days, days_to_date, floor_minute, format_iso, format_iso_minute,
    local_midnight_utc, now_iso, now_iso_minute, now_unix_secs, parse_iso_unix, slice_by_local_day,
};
use crate::zip_xlsx::{
    build_xlsx, extension_for_file, letter_suffix, sanitize_excel_sheet_name, XlsxCell, XlsxSheet,
    ZipStreamWriter,
};

const SHARE_TOKEN_HKDF_INFO: &[u8] = b"share-token-enc-v1";
const SHARE_DEFAULT_EXPIRY_SECS: i64 = 30 * 24 * 3600;
const SHARE_UNLOCK_COOKIE_TTL_SECS: i64 = 12 * 3600;
const SHARE_UNLOCK_HMAC_INFO: &[u8] = b"share-unlock-cookie-v1";

fn share_public_headers(resp: Response) -> Response {
    resp.with_header("Cache-Control", "no-store".into())
        .with_header("X-Robots-Tag", "noindex, nofollow".into())
}

fn share_has_password(row: &Row) -> bool {
    !row_str(row, "password_hash").is_empty()
}

fn share_allow_export(row: &Row) -> bool {
    // Default to true for legacy rows without allow_export.
    !matches!(row.get("allow_export"), Some(Value::Int(0)))
}

fn parse_share_password_opt(value: &JsonValue) -> Result<Option<String>, ApiError> {
    match value {
        JsonValue::Null => Ok(None),
        JsonValue::String(s) => {
            if s.is_empty() {
                return Ok(None);
            }
            let len = s.chars().count();
            if !(4..=128).contains(&len) {
                return Err(ApiError::validation("password"));
            }
            Ok(Some(s.clone()))
        }
        _ => Err(ApiError::validation("password")),
    }
}

fn share_unlock_cookie_name(token_hash: &str) -> String {
    let prefix = token_hash.get(..16).unwrap_or(token_hash);
    format!("share_u_{prefix}")
}

fn share_unlock_mac_hex(state: &AppState, payload: &str) -> String {
    let key = hmac_sha256(&state.config.csrf_hmac_key, SHARE_UNLOCK_HMAC_INFO);
    let mac = hmac_sha256(&key, payload.as_bytes());
    let mut hex = String::with_capacity(64);
    for b in mac {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

fn build_share_unlock_cookie(state: &AppState, page: &Row, token_hash: &str) -> String {
    let now = now_unix_secs();
    let mut exp = now + SHARE_UNLOCK_COOKIE_TTL_SECS;
    if let Some(page_exp) = parse_iso_unix(row_str(page, "expires_at")) {
        if page_exp < exp {
            exp = page_exp;
        }
    }
    let max_age = (exp - now).max(0);
    let prefix = token_hash.get(..16).unwrap_or(token_hash);
    let pv = row_i64(page, "password_version").unwrap_or(0);
    let payload = format!("v1.{prefix}.{pv}.{exp}");
    let sig = share_unlock_mac_hex(state, &payload);
    let name = share_unlock_cookie_name(token_hash);
    let mut cookie =
        format!("{name}={payload}.{sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}");
    if state.config.production {
        cookie.push_str("; Secure");
    }
    cookie
}

fn is_share_unlocked(state: &AppState, req: &Request, page: &Row, token_hash: &str) -> bool {
    if !share_has_password(page) {
        return true;
    }
    let name = share_unlock_cookie_name(token_hash);
    let Some(val) = req.cookies.get(&name) else {
        return false;
    };
    let parts: Vec<&str> = val.split('.').collect();
    if parts.len() != 5 || parts[0] != "v1" {
        return false;
    }
    let expected_prefix = token_hash.get(..16).unwrap_or(token_hash);
    if parts[1] != expected_prefix {
        return false;
    }
    let Ok(cookie_pv) = parts[2].parse::<i64>() else {
        return false;
    };
    let current_pv = row_i64(page, "password_version").unwrap_or(0);
    if cookie_pv != current_pv {
        return false;
    }
    let Ok(exp) = parts[3].parse::<i64>() else {
        return false;
    };
    if exp <= now_unix_secs() {
        return false;
    }
    let payload = format!("v1.{}.{}.{}", parts[1], parts[2], parts[3]);
    let expected_sig = share_unlock_mac_hex(state, &payload);
    constant_time_eq(parts[4].as_bytes(), expected_sig.as_bytes())
}

fn share_locked_response() -> Response {
    share_public_headers(Response::json(
        401,
        &JsonValue::obj(vec![
            (
                "error",
                JsonValue::obj(vec![
                    ("code", JsonValue::from("share_password_required")),
                    ("message", JsonValue::from("该展示页已加密，请输入访问密码")),
                ]),
            ),
            ("locked", JsonValue::Bool(true)),
        ]),
    ))
}

fn share_rate_limited_response(retry_after: i64, message: &str) -> Response {
    share_public_headers(
        Response::json(
            429,
            &JsonValue::obj(vec![(
                "error",
                JsonValue::obj(vec![
                    ("code", JsonValue::from("rate_limited")),
                    ("message", JsonValue::from(message)),
                    ("retryAfter", JsonValue::Int(retry_after)),
                ]),
            )]),
        )
        .with_header("Retry-After", retry_after.to_string()),
    )
}

/// HKDF-SHA256 with an empty salt, matching Node `hkdfSync("sha256", key, Buffer.alloc(0), info, 32)`.
fn share_token_key(totp_enc_key: &[u8; 32]) -> [u8; 32] {
    let prk = hmac_sha256(&[0u8; 32], totp_enc_key);
    let mut input = SHARE_TOKEN_HKDF_INFO.to_vec();
    input.push(0x01);
    hmac_sha256(&prk, &input)
}

fn encrypt_share_token(totp_enc_key: &[u8; 32], page_id: &str, token: &str) -> String {
    encrypt_totp_secret(
        &share_token_key(totp_enc_key),
        token.as_bytes(),
        page_id.as_bytes(),
    )
}

fn decrypt_share_token(totp_enc_key: &[u8; 32], page_id: &str, stored: &str) -> Option<String> {
    let plain = decrypt_totp_secret(&share_token_key(totp_enc_key), stored, page_id.as_bytes())?;
    String::from_utf8(plain).ok()
}

/// `expiresAt` must be a future UTC instant on a whole minute, or null. Returns the normalized value.
fn parse_expires_at(value: &JsonValue, now: &str) -> Result<Option<String>, ApiError> {
    match value {
        JsonValue::Null => Ok(None),
        JsonValue::String(s) => {
            let Some(secs) = parse_iso_unix(s) else {
                return Err(ApiError::validation("expiresAt"));
            };
            if !s.ends_with('Z') || s.get(17..19) != Some("00") || secs % 60 != 0 {
                return Err(ApiError::validation("expiresAt"));
            }
            let normalized = format_iso(secs);
            if normalized.as_str() <= now {
                return Err(ApiError::validation("expiresAt"));
            }
            Ok(Some(normalized))
        }
        _ => Err(ApiError::validation("expiresAt")),
    }
}

pub fn post_share_page(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let title = json
        .get("title")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 200)
        .ok_or_else(|| ApiError::validation("title"))?;
    let from = json
        .get("from")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("from"))?;
    let to = json
        .get("to")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("to"))?;
    let show_photos = matches!(json.get("showPhotos"), Some(JsonValue::Bool(true)));
    let allow_export = match json.get("allowExport") {
        None | Some(JsonValue::Null) => true,
        Some(JsonValue::Bool(b)) => *b,
        _ => return Err(ApiError::validation("allowExport")),
    };
    let password_opt = match json.get("password") {
        None => None,
        Some(v) => parse_share_password_opt(v)?,
    };
    let password_hash = password_opt.as_deref().map(hash_password);
    let has_password = password_hash.is_some();
    let user_ids_json = json
        .get("userIds")
        .cloned()
        .unwrap_or_else(|| JsonValue::Array(vec![]));
    let project_ids_json = json
        .get("projectIds")
        .cloned()
        .unwrap_or_else(|| JsonValue::Array(vec![]));

    let now = now_iso();
    let expires_at: Option<String> = match json.get("expiresAt") {
        None => Some(format_iso(floor_minute(
            now_unix_secs() + SHARE_DEFAULT_EXPIRY_SECS,
        ))),
        Some(v) => parse_expires_at(v, &now)?,
    };

    let id = new_id();
    // Contract: token is 32 random bytes encoded as base64url.
    let raw_token = base64url_encode(&random_bytes(32));
    let token_hash = sha256_hex(raw_token.as_bytes());
    let token_enc = encrypt_share_token(&state.config.totp_enc_key, &id, &raw_token);

    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("token_hash".into(), Value::Text(token_hash));
    row.insert("token_enc".into(), Value::Text(token_enc));
    row.insert(
        "expires_at".into(),
        expires_at.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "created_by".into(),
        Value::Text(row_str(&authed.user, "id").to_string()),
    );
    row.insert("title".into(), Value::Text(title.into()));
    row.insert("from_date".into(), Value::Text(from.into()));
    row.insert("to_date".into(), Value::Text(to.into()));
    row.insert(
        "show_photos".into(),
        Value::Int(if show_photos { 1 } else { 0 }),
    );
    row.insert(
        "allow_export".into(),
        Value::Int(if allow_export { 1 } else { 0 }),
    );
    row.insert(
        "password_hash".into(),
        password_hash.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "password_version".into(),
        Value::Int(if has_password { 1 } else { 0 }),
    );
    row.insert(
        "user_ids_json".into(),
        Value::Text(user_ids_json.to_json_string()),
    );
    row.insert(
        "project_ids_json".into(),
        Value::Text(project_ids_json.to_json_string()),
    );
    row.insert("revoked_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now));

    let mut store = state.lock_store();
    {
        let mut tx = store.begin_write();
        tx.put_row("share_pages", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "share.created",
        "share_page",
        &id,
        JsonValue::obj(vec![("title", JsonValue::from(title))]),
    );

    let url = format!("{}/s/{raw_token}", state.config.app_origin);
    Ok(Response::json(
        201,
        &JsonValue::obj(vec![
            ("id", JsonValue::from(id)),
            ("token", JsonValue::from(raw_token)),
            ("url", JsonValue::from(url)),
            (
                "expiresAt",
                expires_at
                    .clone()
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            ("title", JsonValue::from(title)),
            ("showPhotos", JsonValue::Bool(show_photos)),
            ("allowExport", JsonValue::Bool(allow_export)),
            ("hasPassword", JsonValue::Bool(has_password)),
        ]),
    ))
}

fn parse_id_list(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    if let Ok(JsonValue::Array(arr)) = parse_json(raw) {
        for v in arr {
            if let Some(s) = v.as_str() {
                if !s.is_empty() && seen.insert(s.to_string()) {
                    out.push(s.to_string());
                }
            }
        }
    }
    out
}

pub fn get_public_share(state: &AppState, req: &Request, token: &str) -> Response {
    let token_hash = sha256_hex(token.as_bytes());
    let mut store = state.lock_store();
    let Ok(pages) = store.query_index_eq(
        "share_pages",
        "share_token_uniq",
        &[Value::Text(token_hash.clone())],
    ) else {
        return uniform_share_not_found();
    };
    let Some(mut page) = pages.into_iter().next() else {
        return uniform_share_not_found();
    };
    let now = now_iso();
    let expires_at = row_str(&page, "expires_at");
    if !row_str(&page, "revoked_at").is_empty()
        || (!expires_at.is_empty() && expires_at <= now.as_str())
    {
        return uniform_share_not_found();
    }

    if !is_share_unlocked(state, req, &page, &token_hash) {
        return share_locked_response();
    }

    // Best-effort access counter bump.
    let next_count = row_i64(&page, "access_count").unwrap_or(0) + 1;
    page.insert("access_count".into(), Value::Int(next_count));
    page.insert("last_accessed_at".into(), Value::Text(now.clone()));
    {
        let mut tx = store.begin_write();
        if tx.put_row("share_pages", page.clone()).is_ok() && tx.commit().is_ok() {
            state.sync_wal_len();
        }
    }

    let tz = ledger_timezone(&store);
    let show_photos = row_i64(&page, "show_photos").unwrap_or(0) != 0;
    let from_date = row_str(&page, "from_date").to_string();
    let to_date = row_str(&page, "to_date").to_string();
    let user_id_order = parse_id_list(row_str(&page, "user_ids_json"));
    let allowed_users: BTreeSet<String> = user_id_order.iter().cloned().collect();
    let project_id_order = parse_id_list(row_str(&page, "project_ids_json"));
    let allowed_projects: BTreeSet<String> = project_id_order.iter().cloned().collect();

    let projects_by_id: BTreeMap<String, String> = store
        .scan_rows("projects")
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            (
                row_str(&p, "id").to_string(),
                row_str(&p, "name").to_string(),
            )
        })
        .collect();

    let users_by_id: BTreeMap<String, String> = store
        .scan_rows("users")
        .unwrap_or_default()
        .into_iter()
        .map(|u| {
            (
                row_str(&u, "id").to_string(),
                row_str(&u, "display_name").to_string(),
            )
        })
        .collect();

    let mut files_mime: BTreeMap<String, String> = BTreeMap::new();
    let mut photos_by_entry: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    if show_photos {
        for f in store.scan_rows("files").unwrap_or_default() {
            let fid = row_str(&f, "id").to_string();
            let mt = row_str(&f, "mime_type");
            let mime = if !mt.is_empty() {
                mt.to_string()
            } else {
                let m = row_str(&f, "mime");
                if m.is_empty() {
                    "image/jpeg".to_string()
                } else {
                    m.to_string()
                }
            };
            files_mime.insert(fid, mime);
        }
        let mut p_rows = store.scan_rows("time_entry_photos").unwrap_or_default();
        p_rows.sort_by_key(|r| row_i64(r, "sort_order").unwrap_or(0));
        for p in p_rows {
            let eid = row_str(&p, "time_entry_id").to_string();
            let fid = row_str(&p, "file_id").to_string();
            let mime = files_mime
                .get(&fid)
                .cloned()
                .unwrap_or_else(|| "image/jpeg".to_string());
            photos_by_entry.entry(eid).or_default().push((fid, mime));
        }
    }

    // Map each allowed real user_id -> opaque page-local key "u1", "u2", ...
    let mut uid_to_key: BTreeMap<String, String> = BTreeMap::new();
    for (idx, uid) in user_id_order.iter().enumerate() {
        uid_to_key.insert(uid.clone(), format!("u{}", idx + 1));
    }

    // key -> date -> (total_minutes, slices)
    let mut user_days: BTreeMap<String, BTreeMap<String, (i64, Vec<JsonValue>)>> = BTreeMap::new();
    let mut user_totals: BTreeMap<String, i64> = BTreeMap::new();

    for e in store.scan_rows("time_entries").unwrap_or_default() {
        if !row_str(&e, "deleted_at").is_empty() || row_str(&e, "status") == "void" {
            continue;
        }
        let uid = row_str(&e, "user_id");
        // Fail-closed: an empty or missing allowlist MUST show zero entries, never all users.
        if !allowed_users.contains(uid) {
            continue;
        }
        let Some(ukey) = uid_to_key.get(uid) else {
            continue;
        };
        let pid = row_str(&e, "project_id");
        if !allowed_projects.is_empty() && (pid.is_empty() || !allowed_projects.contains(pid)) {
            continue;
        }
        let started_at = row_str(&e, "started_at");
        let ended_at = row_str(&e, "ended_at");
        let (Some(start_s), Some(end_s)) = (parse_iso_unix(started_at), parse_iso_unix(ended_at))
        else {
            continue;
        };
        if end_s <= start_s {
            continue;
        }

        let project_name = if pid.is_empty() {
            JsonValue::Null
        } else {
            projects_by_id
                .get(pid)
                .map(|n| JsonValue::from(n.as_str()))
                .unwrap_or(JsonValue::Null)
        };
        let is_overtime = row_bool(&e, "is_overtime");
        let entry_photos: Vec<JsonValue> = if show_photos {
            photos_by_entry
                .get(row_str(&e, "id"))
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .map(|(fid, mime)| {
                    JsonValue::obj(vec![
                        ("id", JsonValue::from(fid)),
                        ("mime", JsonValue::from(mime)),
                    ])
                })
                .collect()
        } else {
            Vec::new()
        };

        let parts = slice_by_local_day(start_s, end_s, &tz);
        let total_parts = parts.len();
        for (pidx, (date, mins)) in parts.into_iter().enumerate() {
            if mins <= 0 || date < from_date || date > to_date {
                continue;
            }
            let continues_from_prev = pidx > 0;
            let continues_to_next = pidx + 1 < total_parts;
            let slice_start = if continues_from_prev {
                local_midnight_utc(&date, &tz).unwrap_or(start_s)
            } else {
                start_s
            };
            let slice_end = if continues_to_next {
                add_days(&date, 1)
                    .and_then(|nd| local_midnight_utc(&nd, &tz))
                    .unwrap_or(end_s)
            } else {
                end_s
            };

            let mut fields = vec![
                ("startedAt", JsonValue::from(format_iso_minute(slice_start))),
                ("endedAt", JsonValue::from(format_iso_minute(slice_end))),
                ("minutes", JsonValue::Int(mins)),
                ("continuesFromPrev", JsonValue::Bool(continues_from_prev)),
                ("continuesToNext", JsonValue::Bool(continues_to_next)),
                ("projectName", project_name.clone()),
                ("isOvertime", JsonValue::Bool(is_overtime)),
            ];
            if show_photos {
                fields.push(("photos", JsonValue::Array(entry_photos.clone())));
            }
            let slice = JsonValue::obj(fields);

            let entry = user_days
                .entry(ukey.clone())
                .or_default()
                .entry(date)
                .or_insert_with(|| (0, Vec::new()));
            entry.0 += mins;
            entry.1.push(slice);
            *user_totals.entry(ukey.clone()).or_insert(0) += mins;
        }
    }

    let mut users_json = Vec::with_capacity(user_id_order.len());
    let mut per_user_json = Vec::with_capacity(user_id_order.len());
    let mut grand_total: i64 = 0;

    for uid in &user_id_order {
        let ukey = uid_to_key.get(uid).cloned().unwrap_or_default();
        let display_name = users_by_id
            .get(uid)
            .cloned()
            .unwrap_or_else(|| "Member".into());
        let total_minutes = *user_totals.get(&ukey).unwrap_or(&0);
        grand_total += total_minutes;

        let days_vec: Vec<JsonValue> = user_days
            .get(&ukey)
            .map(|dm| {
                dm.iter()
                    .filter(|(_, (m, _))| *m > 0)
                    .map(|(date, (m, slices))| {
                        JsonValue::obj(vec![
                            ("date", JsonValue::from(date.as_str())),
                            ("minutes", JsonValue::Int(*m)),
                            ("slices", JsonValue::Array(slices.clone())),
                        ])
                    })
                    .collect()
            })
            .unwrap_or_default();

        users_json.push(JsonValue::obj(vec![
            ("key", JsonValue::from(ukey.as_str())),
            ("displayName", JsonValue::from(display_name)),
            ("totalMinutes", JsonValue::Int(total_minutes)),
            ("days", JsonValue::Array(days_vec)),
        ]));
        per_user_json.push(JsonValue::obj(vec![
            ("key", JsonValue::from(ukey)),
            ("totalMinutes", JsonValue::Int(total_minutes)),
        ]));
    }

    // Build totals.days covering EVERY day in [from_date, to_date] inclusive.
    let mut totals_days_json = Vec::new();
    if let (Some(d0), Some(d1)) = (date_to_days(&from_date), date_to_days(&to_date)) {
        if d1 >= d0 && d1 - d0 <= 3660 {
            for d in d0..=d1 {
                let date = days_to_date(d);
                let mut by_user = Vec::with_capacity(user_id_order.len());
                let mut day_sum: i64 = 0;
                for uid in &user_id_order {
                    if let Some(ukey) = uid_to_key.get(uid) {
                        let m = user_days
                            .get(ukey)
                            .and_then(|dm| dm.get(&date))
                            .map(|(m, _)| *m)
                            .unwrap_or(0);
                        day_sum += m;
                        by_user.push((ukey.as_str(), JsonValue::Int(m)));
                    }
                }
                totals_days_json.push(JsonValue::obj(vec![
                    ("date", JsonValue::from(date)),
                    ("byUser", JsonValue::obj(by_user)),
                    ("totalMinutes", JsonValue::Int(day_sum)),
                ]));
            }
        }
    }

    let page_projects: Vec<JsonValue> = project_id_order
        .iter()
        .filter_map(|pid| projects_by_id.get(pid))
        .map(|name| JsonValue::obj(vec![("name", JsonValue::from(name.as_str()))]))
        .collect();

    // v2.10: collect in-scope approved reimbursements for share page display
    let mut raw_pub_reimbs = store.scan_rows("reimbursements").unwrap_or_default();
    raw_pub_reimbs.sort_by(|a, b| {
        let da = {
            let s = row_str(a, "expense_date");
            if s.is_empty() {
                row_str(a, "incurred_on")
            } else {
                s
            }
        };
        let db = {
            let s = row_str(b, "expense_date");
            if s.is_empty() {
                row_str(b, "incurred_on")
            } else {
                s
            }
        };
        da.cmp(db)
            .then_with(|| row_str(a, "created_at").cmp(row_str(b, "created_at")))
    });
    let mut reimbursements_json = Vec::new();
    for r in &raw_pub_reimbs {
        if !row_str(r, "deleted_at").is_empty() || row_str(r, "status") != "approved" {
            continue;
        }
        let uid = row_str(r, "user_id");
        let Some(ukey) = uid_to_key.get(uid) else {
            continue;
        };
        let pid = row_str(r, "project_id");
        if !allowed_projects.is_empty() && !pid.is_empty() && !allowed_projects.contains(pid) {
            continue;
        }
        let ed = {
            let s = row_str(r, "expense_date");
            if s.is_empty() {
                row_str(r, "incurred_on")
            } else {
                s
            }
        };
        if ed < from_date.as_str() || ed > to_date.as_str() {
            continue;
        }
        let display_name = users_by_id
            .get(uid)
            .cloned()
            .unwrap_or_else(|| "Member".into());
        let category = {
            let c = row_str(r, "category");
            if c.is_empty() { "other" } else { c }
        };
        let t_mode = {
            let s = row_str(r, "transport_mode");
            if s.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(s)
            }
        };
        let t_from = {
            let s = row_str(r, "transport_from");
            if s.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(s)
            }
        };
        let t_to = {
            let s = row_str(r, "transport_to");
            if s.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(s)
            }
        };
        let description = {
            let d = row_str(r, "description");
            if d.is_empty() { row_str(r, "note") } else { d }
        };
        let items = read_receipt_items(r);
        let receipt_items_json: Vec<JsonValue> = if show_photos {
            items
                .iter()
                .map(|it| {
                    let mime = files_mime
                        .get(&it.file_id)
                        .map(String::as_str)
                        .unwrap_or("application/octet-stream");
                    JsonValue::obj(vec![
                        ("fileId", JsonValue::from(it.file_id.as_str())),
                        ("kind", JsonValue::from(it.kind.as_str())),
                        ("mime", JsonValue::from(mime)),
                    ])
                })
                .collect()
        } else {
            Vec::new()
        };
        reimbursements_json.push(JsonValue::obj(vec![
            ("userKey", JsonValue::from(ukey.as_str())),
            ("displayName", JsonValue::from(display_name)),
            ("expenseDate", JsonValue::from(ed)),
            ("category", JsonValue::from(category)),
            ("transportMode", t_mode),
            ("transportFrom", t_from),
            ("transportTo", t_to),
            (
                "currency",
                JsonValue::from(row_str(r, "currency").to_ascii_uppercase()),
            ),
            (
                "amountMinor",
                JsonValue::Int(row_i64(r, "amount_minor").unwrap_or(0)),
            ),
            ("description", JsonValue::from(description)),
            ("status", JsonValue::from("approved")),
            ("receiptCount", JsonValue::Int(items.len() as i64)),
            ("receiptItems", JsonValue::Array(receipt_items_json)),
        ]));
    }

    share_public_headers(Response::json(
        200,
        &JsonValue::obj(vec![
            (
                "page",
                JsonValue::obj(vec![
                    ("title", JsonValue::from(row_str(&page, "title"))),
                    ("from", JsonValue::from(from_date)),
                    ("to", JsonValue::from(to_date)),
                    ("timezone", JsonValue::from(tz)),
                    ("generatedAt", JsonValue::from(now_iso_minute())),
                    ("showPhotos", JsonValue::Bool(show_photos)),
                    ("allowExport", JsonValue::Bool(share_allow_export(&page))),
                    ("hasPassword", JsonValue::Bool(share_has_password(&page))),
                    ("projects", JsonValue::Array(page_projects)),
                ]),
            ),
            ("users", JsonValue::Array(users_json)),
            ("reimbursements", JsonValue::Array(reimbursements_json)),
            (
                "totals",
                JsonValue::obj(vec![
                    ("perUser", JsonValue::Array(per_user_json)),
                    ("days", JsonValue::Array(totals_days_json)),
                    ("grandTotalMinutes", JsonValue::Int(grand_total)),
                ]),
            ),
        ]),
    ))
}

pub fn get_public_share_photo(
    state: &AppState,
    req: &Request,
    token: &str,
    photo_id: &str,
) -> Response {
    if photo_id.is_empty()
        || photo_id.len() > 64
        || !photo_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return uniform_share_not_found();
    }
    let token_hash = sha256_hex(token.as_bytes());
    let store = state.lock_store();
    let Ok(pages) = store.query_index_eq(
        "share_pages",
        "share_token_uniq",
        &[Value::Text(token_hash.clone())],
    ) else {
        return uniform_share_not_found();
    };
    let Some(page) = pages.into_iter().next() else {
        return uniform_share_not_found();
    };
    let now = now_iso();
    let expires_at = row_str(&page, "expires_at");
    if !row_str(&page, "revoked_at").is_empty()
        || (!expires_at.is_empty() && expires_at <= now.as_str())
    {
        return uniform_share_not_found();
    }
    if !is_share_unlocked(state, req, &page, &token_hash) {
        return share_locked_response();
    }
    if row_i64(&page, "show_photos").unwrap_or(0) == 0 {
        return uniform_share_not_found();
    }

    let from_date = row_str(&page, "from_date");
    let to_date = row_str(&page, "to_date");
    let allowed_users = parse_id_set(row_str(&page, "user_ids_json"));
    let allowed_projects = parse_id_set(row_str(&page, "project_ids_json"));

    // Verify the requested photo is attached to an entry actually visible on THIS share page.
    let linked_entry_ids: Vec<String> = store
        .scan_rows("time_entry_photos")
        .unwrap_or_default()
        .into_iter()
        .filter(|p| row_str(p, "file_id") == photo_id)
        .map(|p| row_str(&p, "time_entry_id").to_string())
        .collect();
    let visible = linked_entry_ids.into_iter().any(|eid| {
        let Ok(Some(entry)) = store.get_row("time_entries", &[Value::Text(eid)]) else {
            return false;
        };
        if !row_str(&entry, "deleted_at").is_empty() || row_str(&entry, "status") == "void" {
            return false;
        }
        let uid = row_str(&entry, "user_id");
        if !allowed_users.contains(uid) {
            return false;
        }
        let pid = row_str(&entry, "project_id");
        if !allowed_projects.is_empty() && !allowed_projects.contains(pid) {
            return false;
        }
        let started = row_str(&entry, "started_at");
        let date = started.get(..10).unwrap_or("");
        date >= from_date && date <= to_date
    });
    let visible_reimb = if visible {
        true
    } else {
        store
            .scan_rows("reimbursements")
            .unwrap_or_default()
            .into_iter()
            .any(|r| {
                if !row_str(&r, "deleted_at").is_empty() || row_str(&r, "status") != "approved" {
                    return false;
                }
                if !allowed_users.contains(row_str(&r, "user_id")) {
                    return false;
                }
                let ed = {
                    let s = row_str(&r, "expense_date");
                    if s.is_empty() {
                        row_str(&r, "incurred_on")
                    } else {
                        s
                    }
                };
                if ed < from_date || ed > to_date {
                    return false;
                }
                read_receipt_items(&r)
                    .iter()
                    .any(|it| it.file_id == photo_id)
            })
    };
    if !visible_reimb {
        return uniform_share_not_found();
    }

    let Ok(Some(file_row)) = store.get_row("files", &[Value::Text(photo_id.into())]) else {
        return uniform_share_not_found();
    };
    let Ok(bytes) = fs::read(state.config.files_dir.join(photo_id)) else {
        return uniform_share_not_found();
    };
    let mime = {
        let mt = row_str(&file_row, "mime_type");
        if mt.is_empty() {
            row_str(&file_row, "mime")
        } else {
            mt
        }
    };
    share_public_headers(Response::bytes(200, mime, bytes))
}

/// Uniform share-page 404 WITHOUT `requestId` to prevent token/resource existence oracle leaks.
fn uniform_share_not_found() -> Response {
    share_public_headers(Response::json(
        404,
        &JsonValue::obj(vec![(
            "error",
            JsonValue::obj(vec![
                ("code", JsonValue::from("not_found")),
                ("message", JsonValue::from("找不到")),
            ]),
        )]),
    ))
}

fn parse_id_set(raw: &str) -> BTreeSet<String> {
    let mut set = BTreeSet::new();
    if let Ok(JsonValue::Array(arr)) = parse_json(raw) {
        for v in arr {
            if let Some(s) = v.as_str() {
                if !s.is_empty() {
                    set.insert(s.to_string());
                }
            }
        }
    }
    set
}

pub fn get_share_pages(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _authed = state.require_admin(req)?;
    let status_filter = req.query.get("status").map(String::as_str);
    if let Some(st) = status_filter {
        if !matches!(st, "active" | "expired" | "revoked") {
            return Err(ApiError::validation("status"));
        }
    }
    let limit = crate::routes::common::parse_limit(req.query.get("limit").map(String::as_str))?;
    let cursor = crate::routes::common::decode_cursor(req.query.get("cursor").map(String::as_str))?;
    let now = now_iso();

    let store = state.lock_store();
    let projects_by_id: BTreeMap<String, String> = store
        .scan_rows("projects")
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            (
                row_str(&p, "id").to_string(),
                row_str(&p, "name").to_string(),
            )
        })
        .collect();

    let mut rows: Vec<Row> = store
        .scan_rows("share_pages")
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .filter(|r| {
            let st = share_page_status(r, &now);
            if let Some(want) = status_filter {
                if st != want {
                    return false;
                }
            }
            if let Some((ref ck, ref cid)) = cursor {
                let rk = row_str(r, "created_at");
                let rid = row_str(r, "id");
                if !(rk < ck.as_str() || (rk == ck.as_str() && rid < cid.as_str())) {
                    return false;
                }
            }
            true
        })
        .collect();

    rows.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });

    let has_more = rows.len() > limit;
    rows.truncate(limit);
    let next_cursor = if has_more {
        rows.last().map(|r| {
            crate::routes::common::encode_cursor(row_str(r, "created_at"), row_str(r, "id"))
        })
    } else {
        None
    };

    let items: Vec<JsonValue> = rows
        .iter()
        .map(|r| share_page_item_json(state, r, &now, &projects_by_id))
        .collect();

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("items", JsonValue::Array(items)),
            (
                "nextCursor",
                next_cursor.map(JsonValue::from).unwrap_or(JsonValue::Null),
            ),
        ]),
    ))
}

pub fn patch_share_page(
    state: &AppState,
    req: &Request,
    share_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;

    let title_field = obj.get("title");
    let expires_field = obj.get("expiresAt");
    let show_photos_field = obj.get("showPhotos");
    let project_ids_field = obj.get("projectIds");
    let allow_export_field = obj.get("allowExport");
    let password_field = obj.get("password");
    if title_field.is_none()
        && expires_field.is_none()
        && show_photos_field.is_none()
        && project_ids_field.is_none()
        && allow_export_field.is_none()
        && password_field.is_none()
    {
        return Err(ApiError::validation("body"));
    }
    for k in obj.keys() {
        if !matches!(
            k.as_str(),
            "title" | "expiresAt" | "showPhotos" | "projectIds" | "allowExport" | "password"
        ) {
            return Err(ApiError::validation(k));
        }
    }

    let next_title: Option<String> = if let Some(v) = title_field {
        let s = v
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.chars().count() <= 200)
            .ok_or_else(|| ApiError::validation("title"))?;
        Some(s.to_string())
    } else {
        None
    };

    let now = now_iso();
    let next_expires: Option<Option<String>> = if let Some(v) = expires_field {
        match v {
            JsonValue::Null => Some(None),
            JsonValue::String(_) => Some(parse_expires_at(v, &now)?),
            _ => return Err(ApiError::validation("expiresAt")),
        }
    } else {
        None
    };

    let next_show_photos: Option<bool> = if let Some(v) = show_photos_field {
        match v {
            JsonValue::Bool(b) => Some(*b),
            _ => return Err(ApiError::validation("showPhotos")),
        }
    } else {
        None
    };
    let next_allow_export: Option<bool> = if let Some(v) = allow_export_field {
        match v {
            JsonValue::Bool(b) => Some(*b),
            _ => return Err(ApiError::validation("allowExport")),
        }
    } else {
        None
    };
    let next_password: Option<Option<String>> = if let Some(v) = password_field {
        Some(parse_share_password_opt(v)?)
    } else {
        None
    };

    let next_project_ids: Option<Vec<String>> = if let Some(v) = project_ids_field {
        match v {
            JsonValue::Array(arr) => {
                let mut seen = BTreeSet::new();
                let mut ids = Vec::with_capacity(arr.len());
                for item in arr {
                    let s = item
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| ApiError::validation("projectIds"))?;
                    if seen.insert(s.to_string()) {
                        ids.push(s.to_string());
                    }
                }
                Some(ids)
            }
            _ => return Err(ApiError::validation("projectIds")),
        }
    } else {
        None
    };

    let mut store = state.lock_store();
    let existing = store
        .get_row("share_pages", &[Value::Text(share_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if let Some(ref pids) = next_project_ids {
        for pid in pids {
            if store
                .get_row("projects", &[Value::Text(pid.clone())])
                .map_err(|_| ApiError::new("internal_error"))?
                .is_none()
            {
                return Err(ApiError::validation("projectIds"));
            }
        }
    }

    let mut next = existing.clone();
    let mut changed = false;
    if let Some(t) = next_title {
        if t != row_str(&existing, "title") {
            next.insert("title".into(), Value::Text(t));
            changed = true;
        }
    }
    if let Some(exp_opt) = next_expires {
        let cur = {
            let s = row_str(&existing, "expires_at");
            if s.is_empty() {
                None
            } else {
                Some(s.to_string())
            }
        };
        if exp_opt != cur {
            next.insert(
                "expires_at".into(),
                exp_opt.map(Value::Text).unwrap_or(Value::Null),
            );
            changed = true;
        }
    }
    if let Some(sp) = next_show_photos {
        let cur = row_i64(&existing, "show_photos").unwrap_or(0) != 0;
        if sp != cur {
            next.insert("show_photos".into(), Value::Int(if sp { 1 } else { 0 }));
            changed = true;
        }
    }
    if let Some(ae) = next_allow_export {
        let cur = share_allow_export(&existing);
        if ae != cur {
            next.insert("allow_export".into(), Value::Int(if ae { 1 } else { 0 }));
            changed = true;
        }
    }
    if let Some(pwd_opt) = next_password {
        let next_ver = row_i64(&existing, "password_version").unwrap_or(0) + 1;
        match pwd_opt {
            Some(plain) => {
                next.insert("password_hash".into(), Value::Text(hash_password(&plain)));
                next.insert("password_version".into(), Value::Int(next_ver));
                changed = true;
            }
            None => {
                if share_has_password(&existing) {
                    next.insert("password_hash".into(), Value::Null);
                    next.insert("password_version".into(), Value::Int(next_ver));
                    changed = true;
                }
            }
        }
    }
    if let Some(pids) = next_project_ids {
        let cur = parse_id_vec(row_str(&existing, "project_ids_json"));
        if pids != cur {
            let json_str =
                JsonValue::Array(pids.into_iter().map(JsonValue::from).collect()).to_json_string();
            next.insert("project_ids_json".into(), Value::Text(json_str));
            changed = true;
        }
    }

    if changed {
        {
            let mut tx = store.begin_write();
            tx.put_row("share_pages", next.clone())
                .map_err(|_| ApiError::new("internal_error"))?;
            tx.commit().map_err(|_| ApiError::new("internal_error"))?;
            state.sync_wal_len();
        }
        state.append_audit(
            &mut store,
            Some(row_str(&authed.user, "id")),
            "share.updated",
            "share_page",
            share_id,
            JsonValue::obj(vec![("title", JsonValue::from(row_str(&next, "title")))]),
        );
    }

    let projects_by_id: BTreeMap<String, String> = store
        .scan_rows("projects")
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            (
                row_str(&p, "id").to_string(),
                row_str(&p, "name").to_string(),
            )
        })
        .collect();
    let out = share_page_item_json(state, &next, &now, &projects_by_id);
    Ok(Response::json(200, &out))
}

pub fn post_revoke_share_page(
    state: &AppState,
    req: &Request,
    share_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let existing = store
        .get_row("share_pages", &[Value::Text(share_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    if row_str(&existing, "revoked_at").is_empty() {
        let now = now_iso();
        let actor_id = row_str(&authed.user, "id").to_string();
        let mut next = existing;
        next.insert("revoked_at".into(), Value::Text(now));
        next.insert("revoked_by".into(), Value::Text(actor_id.clone()));
        {
            let mut tx = store.begin_write();
            tx.put_row("share_pages", next)
                .map_err(|_| ApiError::new("internal_error"))?;
            tx.commit().map_err(|_| ApiError::new("internal_error"))?;
            state.sync_wal_len();
        }
        state.append_audit(
            &mut store,
            Some(&actor_id),
            "share.revoked",
            "share_page",
            share_id,
            JsonValue::obj(vec![]),
        );
    }
    Ok(Response::no_content())
}

/// DELETE /api/share-pages/:id. Removes an active, expired, or revoked share page from the list.
/// The public link stops working because the row and its token hash index entry are removed.
pub fn delete_share_page(
    state: &AppState,
    req: &Request,
    share_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let existing = store
        .get_row("share_pages", &[Value::Text(share_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    let status = share_page_status(&existing, &now_iso());
    let title = row_str(&existing, "title").to_string();

    // The deletion and its audit record are committed in one transaction.
    let detail = JsonValue::obj(vec![
        (
            "before",
            JsonValue::obj(vec![
                ("title", JsonValue::from(title)),
                ("status", JsonValue::from(status)),
            ]),
        ),
        ("after", JsonValue::Null),
    ]);
    let mut audit = Row::new();
    audit.insert("id".into(), Value::Text(new_id()));
    audit.insert(
        "actor_user_id".into(),
        Value::Text(row_str(&authed.user, "id").to_string()),
    );
    audit.insert("action".into(), Value::Text("share.deleted".into()));
    audit.insert("target_kind".into(), Value::Text("share_page".into()));
    audit.insert("target_id".into(), Value::Text(share_id.into()));
    audit.insert("detail_json".into(), Value::Text(detail.to_json_string()));
    audit.insert("created_at".into(), Value::Text(now_iso()));
    {
        let mut tx = store.begin_write();
        tx.delete_row("share_pages", &[Value::Text(share_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("audit_log", audit)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    Ok(Response::no_content())
}

fn share_page_status(row: &Row, now: &str) -> &'static str {
    if !row_str(row, "revoked_at").is_empty() {
        "revoked"
    } else {
        let exp = row_str(row, "expires_at");
        if !exp.is_empty() && exp <= now {
            "expired"
        } else {
            "active"
        }
    }
}

fn parse_id_vec(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(JsonValue::Array(arr)) = parse_json(raw) {
        for v in arr {
            if let Some(s) = v.as_str() {
                if !s.is_empty() {
                    out.push(s.to_string());
                }
            }
        }
    }
    out
}

fn opt_str_json(s: &str) -> JsonValue {
    if s.is_empty() {
        JsonValue::Null
    } else {
        JsonValue::from(s)
    }
}

fn share_page_item_json(
    state: &AppState,
    row: &Row,
    now: &str,
    projects_by_id: &BTreeMap<String, String>,
) -> JsonValue {
    let from = {
        let f = row_str(row, "from_date");
        if f.is_empty() {
            row_str(row, "range_start")
        } else {
            f
        }
    };
    let to = {
        let t = row_str(row, "to_date");
        if t.is_empty() {
            row_str(row, "range_end")
        } else {
            t
        }
    };
    let user_ids = parse_id_vec(row_str(row, "user_ids_json"));
    let project_ids = parse_id_vec(row_str(row, "project_ids_json"));
    let projects: Vec<JsonValue> = project_ids
        .iter()
        .filter_map(|pid| {
            projects_by_id.get(pid).map(|name| {
                JsonValue::obj(vec![
                    ("id", JsonValue::from(pid.as_str())),
                    ("name", JsonValue::from(name.as_str())),
                ])
            })
        })
        .collect();
    let token_enc = row_str(row, "token_enc");
    let share_url = if token_enc.is_empty() {
        JsonValue::Null
    } else {
        match decrypt_share_token(&state.config.totp_enc_key, row_str(row, "id"), token_enc) {
            Some(token) => JsonValue::from(format!("{}/s/{token}", state.config.app_origin)),
            None => JsonValue::Null,
        }
    };

    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("shareUrl", share_url),
        (
            "showPhotos",
            JsonValue::Bool(row_i64(row, "show_photos").unwrap_or(0) != 0),
        ),
        ("allowExport", JsonValue::Bool(share_allow_export(row))),
        ("hasPassword", JsonValue::Bool(share_has_password(row))),
        (
            "projectIds",
            JsonValue::Array(project_ids.into_iter().map(JsonValue::from).collect()),
        ),
        ("projects", JsonValue::Array(projects)),
        ("title", JsonValue::from(row_str(row, "title"))),
        ("status", JsonValue::from(share_page_status(row, now))),
        (
            "userIds",
            JsonValue::Array(user_ids.into_iter().map(JsonValue::from).collect()),
        ),
        ("from", JsonValue::from(from)),
        ("to", JsonValue::from(to)),
        ("expiresAt", opt_str_json(row_str(row, "expires_at"))),
        ("revokedAt", opt_str_json(row_str(row, "revoked_at"))),
        ("revokedBy", opt_str_json(row_str(row, "revoked_by"))),
        ("createdBy", JsonValue::from(row_str(row, "created_by"))),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        (
            "lastAccessedAt",
            opt_str_json(row_str(row, "last_accessed_at")),
        ),
        (
            "accessCount",
            JsonValue::Int(row_i64(row, "access_count").unwrap_or(0)),
        ),
    ])
}

struct ShareArchivePlan {
    zip_path: String,
    disk_path: PathBuf,
    file_id: String,
}

struct ShareExportSlice {
    date: String,
    project_name: String,
    start_hhmm: String,
    end_hhmm: String,
    minutes: i64,
    is_overtime: bool,
    note: String,
    receipt_paths: Vec<String>,
}

struct ShareExportReimb {
    date: String,
    user_name: String,
    category_label: String,
    transport_mode: String,
    transport_from: String,
    transport_to: String,
    currency: String,
    amount_minor: i64,
    description: String,
    status_label: String,
    invoice_paths: Vec<String>,
    platform_paths: Vec<String>,
    general_paths: Vec<String>,
    invoice_count: usize,
    platform_count: usize,
    general_count: usize,
}

fn share_round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn share_format_local_hhmm(unix_secs: i64, tz: &str) -> String {
    let local = unix_secs + tz_offset_secs_at(tz, unix_secs);
    let secs_of_day = local.rem_euclid(86_400);
    let h = secs_of_day / 3600;
    let m = (secs_of_day % 3600) / 60;
    format!("{h:02}:{m:02}")
}

fn share_sniff_file_ext(
    files_mime: &BTreeMap<String, String>,
    files_dir: &Path,
    file_id: &str,
) -> &'static str {
    let mime = files_mime.get(file_id).map(String::as_str).unwrap_or("");
    let prefix = fs::File::open(files_dir.join(file_id))
        .ok()
        .and_then(|mut f| {
            use std::io::Read;
            let mut buf = [0u8; 32];
            let n = f.read(&mut buf).ok()?;
            Some(buf[..n].to_vec())
        });
    extension_for_file(mime, prefix.as_deref())
}

fn format_currency_totals(by_cur: &BTreeMap<String, i64>) -> String {
    if by_cur.is_empty() {
        return "0".into();
    }
    by_cur
        .iter()
        .map(|(cur, minor)| format!("{cur} {:.2}", (*minor as f64) / 100.0))
        .collect::<Vec<_>>()
        .join(", ")
}

/// `GET /api/share/:token/export.zip`
/// Streams a ZIP containing `share.xlsx` (Summary sheet + one dedicated sheet per in-scope member)
/// plus all in-scope receipt/photo attachments under `receipts/` when `showPhotos` is enabled.
/// `POST /api/share/:token/unlock`
/// Verifies share-page password, enforces per-(IP, token) anti-bruteforce rate limiting,
/// logs failed attempts to audit_log, and issues a token- + password-version-bound HttpOnly cookie.
pub fn post_public_share_unlock(state: &AppState, req: &Request, token: &str) -> Response {
    let token_hash = sha256_hex(token.as_bytes());
    let ip = state.client_ip(req);
    let mut store = state.lock_store();
    let Ok(pages) = store.query_index_eq(
        "share_pages",
        "share_token_uniq",
        &[Value::Text(token_hash.clone())],
    ) else {
        return uniform_share_not_found();
    };
    let Some(page) = pages.into_iter().next() else {
        return uniform_share_not_found();
    };
    let now = now_iso();
    let expires_at = row_str(&page, "expires_at");
    if !row_str(&page, "revoked_at").is_empty()
        || (!expires_at.is_empty() && expires_at <= now.as_str())
    {
        return uniform_share_not_found();
    }

    if let Err(retry_after) = state.check_share_unlock_rate_limit(&ip, &token_hash) {
        return share_rate_limited_response(retry_after, "尝试次数过多，请稍后再试");
    }

    if !share_has_password(&page) {
        return share_public_headers(Response::json(
            200,
            &JsonValue::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("unlocked", JsonValue::Bool(true)),
            ]),
        ));
    }

    let password = std::str::from_utf8(&req.body)
        .ok()
        .and_then(|s| parse_json(s).ok())
        .and_then(|j| {
            j.get("password")
                .and_then(JsonValue::as_str)
                .map(str::to_string)
        })
        .unwrap_or_default();

    let stored_hash = row_str(&page, "password_hash");
    if password.is_empty() || !verify_password(&password, stored_hash) {
        state.record_share_unlock_failure(&ip, &token_hash);
        state.append_audit(
            &mut store,
            None,
            "share.unlock_failed",
            "share_page",
            row_str(&page, "id"),
            JsonValue::obj(vec![("ip", JsonValue::from(ip))]),
        );
        return share_public_headers(Response::json(
            401,
            &JsonValue::obj(vec![(
                "error",
                JsonValue::obj(vec![
                    ("code", JsonValue::from("invalid_share_password")),
                    ("message", JsonValue::from("访问密码错误")),
                ]),
            )]),
        ));
    }

    state.clear_share_unlock_failures(&ip, &token_hash);
    let cookie = build_share_unlock_cookie(state, &page, &token_hash);
    share_public_headers(
        Response::json(
            200,
            &JsonValue::obj(vec![
                ("ok", JsonValue::Bool(true)),
                ("unlocked", JsonValue::Bool(true)),
            ]),
        )
        .with_cookie(cookie),
    )
}

pub fn get_public_share_export_zip(state: &AppState, req: &Request, token: &str) -> Response {
    let token_hash = sha256_hex(token.as_bytes());
    let mut store = state.lock_store();
    let Ok(pages) = store.query_index_eq(
        "share_pages",
        "share_token_uniq",
        &[Value::Text(token_hash.clone())],
    ) else {
        return uniform_share_not_found();
    };
    let Some(page) = pages.into_iter().next() else {
        return uniform_share_not_found();
    };
    let now = now_iso();
    let expires_at = row_str(&page, "expires_at");
    if !row_str(&page, "revoked_at").is_empty()
        || (!expires_at.is_empty() && expires_at <= now.as_str())
    {
        return uniform_share_not_found();
    }

    if !is_share_unlocked(state, req, &page, &token_hash) {
        return share_locked_response();
    }
    if !share_allow_export(&page) {
        return share_public_headers(Response::json(
            403,
            &JsonValue::obj(vec![(
                "error",
                JsonValue::obj(vec![
                    ("code", JsonValue::from("share_export_disabled")),
                    ("message", JsonValue::from("该展示页未开启导出功能")),
                ]),
            )]),
        ));
    }

    let ip = state.client_ip(req);
    if let Err(retry_after) = state.check_and_record_share_export_rate_limit(&ip, &token_hash) {
        return share_rate_limited_response(retry_after, "导出过于频繁，请稍后再试");
    }
    let Some(export_guard) = state.try_acquire_share_export_slot() else {
        return share_rate_limited_response(5, "当前导出任务较多，请稍后再试");
    };

    let page_id = row_str(&page, "id").to_string();
    let title = row_str(&page, "title").to_string();
    let tz = ledger_timezone(&store);
    let show_photos = row_i64(&page, "show_photos").unwrap_or(0) != 0;
    let from_date = row_str(&page, "from_date").to_string();
    let to_date = row_str(&page, "to_date").to_string();
    let user_id_order = parse_id_list(row_str(&page, "user_ids_json"));
    let allowed_users: BTreeSet<String> = user_id_order.iter().cloned().collect();
    let project_id_order = parse_id_list(row_str(&page, "project_ids_json"));
    let allowed_projects: BTreeSet<String> = project_id_order.iter().cloned().collect();

    let projects_by_id: BTreeMap<String, String> = store
        .scan_rows("projects")
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            (
                row_str(&p, "id").to_string(),
                row_str(&p, "name").to_string(),
            )
        })
        .collect();

    let users_by_id: BTreeMap<String, String> = store
        .scan_rows("users")
        .unwrap_or_default()
        .into_iter()
        .map(|u| {
            (
                row_str(&u, "id").to_string(),
                row_str(&u, "display_name").to_string(),
            )
        })
        .collect();

    let mut files_mime: BTreeMap<String, String> = BTreeMap::new();
    let mut photos_by_entry: BTreeMap<String, Vec<String>> = BTreeMap::new();
    if show_photos {
        for f in store.scan_rows("files").unwrap_or_default() {
            let fid = row_str(&f, "id").to_string();
            let mt = row_str(&f, "mime_type");
            let mime = if !mt.is_empty() {
                mt.to_string()
            } else {
                let m = row_str(&f, "mime");
                if m.is_empty() {
                    "image/jpeg".to_string()
                } else {
                    m.to_string()
                }
            };
            files_mime.insert(fid, mime);
        }
        let mut p_rows = store.scan_rows("time_entry_photos").unwrap_or_default();
        p_rows.sort_by_key(|r| row_i64(r, "sort_order").unwrap_or(0));
        for p in p_rows {
            let eid = row_str(&p, "time_entry_id").to_string();
            let fid = row_str(&p, "file_id").to_string();
            photos_by_entry.entry(eid).or_default().push(fid);
        }
    }

    let files_dir = &state.config.files_dir;
    let mut file_plans: Vec<ShareArchivePlan> = Vec::new();
    let mut t_seq_by_date: BTreeMap<String, usize> = BTreeMap::new();
    let mut r_seq_by_date: BTreeMap<String, usize> = BTreeMap::new();
    let mut entry_zip_paths: BTreeMap<String, Vec<String>> = BTreeMap::new();

    // 1. Collect in-scope time entries grouped by user_id
    let mut slices_by_user: BTreeMap<String, Vec<ShareExportSlice>> = BTreeMap::new();
    let mut entries_by_user: BTreeMap<String, Vec<Row>> = BTreeMap::new();
    let mut raw_entries = store.scan_rows("time_entries").unwrap_or_default();
    raw_entries.sort_by(|a, b| {
        row_str(a, "started_at")
            .cmp(row_str(b, "started_at"))
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });

    for e in &raw_entries {
        if !row_str(e, "deleted_at").is_empty() || row_str(e, "status") == "void" {
            continue;
        }
        let uid = row_str(e, "user_id");
        if !allowed_users.contains(uid) {
            continue;
        }
        let pid = row_str(e, "project_id");
        if !allowed_projects.is_empty() && (pid.is_empty() || !allowed_projects.contains(pid)) {
            continue;
        }
        let (Some(start_s), Some(end_s)) = (
            parse_iso_unix(row_str(e, "started_at")),
            parse_iso_unix(row_str(e, "ended_at")),
        ) else {
            continue;
        };
        if end_s <= start_s {
            continue;
        }

        let parts = slice_by_local_day(start_s, end_s, &tz);
        let total_parts = parts.len();
        let in_scope_parts: Vec<(usize, String, i64)> = parts
            .into_iter()
            .enumerate()
            .filter(|(_, (date, mins))| *mins > 0 && *date >= from_date && *date <= to_date)
            .map(|(idx, (d, m))| (idx, d, m))
            .collect();
        if in_scope_parts.is_empty() {
            continue;
        }
        if row_str(e, "status") == "closed" {
            entries_by_user
                .entry(uid.to_string())
                .or_default()
                .push(e.clone());
        }

        let eid = row_str(e, "id").to_string();
        let att_paths = if show_photos {
            entry_zip_paths
                .entry(eid.clone())
                .or_insert_with(|| {
                    let mut paths = Vec::new();
                    if let Some(fids) = photos_by_entry.get(&eid) {
                        if !fids.is_empty() {
                            let ymd = in_scope_parts[0].1.replace('-', "");
                            let seq = t_seq_by_date.entry(ymd.clone()).or_insert(0);
                            *seq += 1;
                            let seq_num = *seq;
                            for (idx, fid) in fids.iter().enumerate() {
                                let ext = share_sniff_file_ext(&files_mime, files_dir, fid);
                                let zpath = format!(
                                    "receipts/T{ymd}-{seq_num:02}-{}{ext}",
                                    letter_suffix(idx)
                                );
                                paths.push(zpath.clone());
                                file_plans.push(ShareArchivePlan {
                                    zip_path: zpath,
                                    disk_path: files_dir.join(fid),
                                    file_id: fid.clone(),
                                });
                            }
                        }
                    }
                    paths
                })
                .clone()
        } else {
            Vec::new()
        };

        let project_name = if pid.is_empty() {
            String::new()
        } else {
            projects_by_id.get(pid).cloned().unwrap_or_default()
        };
        let is_overtime = row_bool(e, "is_overtime");
        let note = row_str(e, "note").to_string();

        for (pidx, date, mins) in in_scope_parts {
            let slice_start = if pidx > 0 {
                local_midnight_utc(&date, &tz).unwrap_or(start_s)
            } else {
                start_s
            };
            let slice_end = if pidx + 1 < total_parts {
                add_days(&date, 1)
                    .and_then(|nd| local_midnight_utc(&nd, &tz))
                    .unwrap_or(end_s)
            } else {
                end_s
            };
            slices_by_user
                .entry(uid.to_string())
                .or_default()
                .push(ShareExportSlice {
                    date,
                    project_name: project_name.clone(),
                    start_hhmm: share_format_local_hhmm(slice_start, &tz),
                    end_hhmm: share_format_local_hhmm(slice_end, &tz),
                    minutes: mins,
                    is_overtime,
                    note: note.clone(),
                    receipt_paths: att_paths.clone(),
                });
        }
    }

    // 2. Collect in-scope approved reimbursements grouped by user_id
    let mut reimbs_by_user: BTreeMap<String, Vec<ShareExportReimb>> = BTreeMap::new();
    let mut raw_reimbs = store.scan_rows("reimbursements").unwrap_or_default();
    raw_reimbs.sort_by(|a, b| {
        let da = {
            let ed = row_str(a, "expense_date");
            if ed.is_empty() {
                row_str(a, "incurred_on")
            } else {
                ed
            }
        };
        let db = {
            let ed = row_str(b, "expense_date");
            if ed.is_empty() {
                row_str(b, "incurred_on")
            } else {
                ed
            }
        };
        da.cmp(db)
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });

    for r in &raw_reimbs {
        if !row_str(r, "deleted_at").is_empty() {
            continue;
        }
        if row_str(r, "status") != "approved" {
            continue;
        }
        let uid = row_str(r, "user_id");
        if !allowed_users.contains(uid) {
            continue;
        }
        let pid = row_str(r, "project_id");
        if !allowed_projects.is_empty() && !pid.is_empty() && !allowed_projects.contains(pid) {
            continue;
        }
        let ed = {
            let s = row_str(r, "expense_date");
            if s.is_empty() {
                row_str(r, "incurred_on")
            } else {
                s
            }
        };
        if ed < from_date.as_str() || ed > to_date.as_str() {
            continue;
        }
        let cat_raw = {
            let c = row_str(r, "category");
            if c.is_empty() { "other" } else { c }
        };
        let category_label = reimbursement_category_label_zh(cat_raw).to_string();
        let status_label = reimbursement_status_label_zh(row_str(r, "status")).to_string();
        let user_name = users_by_id
            .get(uid)
            .cloned()
            .unwrap_or_else(|| "成员".into());
        let currency = row_str(r, "currency").to_ascii_uppercase();
        let amount_minor = row_i64(r, "amount_minor").unwrap_or(0);
        let description = {
            let d = row_str(r, "description");
            if d.is_empty() {
                row_str(r, "note").to_string()
            } else {
                d.to_string()
            }
        };
        let transport_mode = transport_mode_label_zh(row_str(r, "transport_mode")).to_string();
        let transport_from = row_str(r, "transport_from").to_string();
        let transport_to = row_str(r, "transport_to").to_string();

        let receipt_items = read_receipt_items(r);
        let mut invoice_paths = Vec::new();
        let mut platform_paths = Vec::new();
        let mut general_paths = Vec::new();
        let mut invoice_count = 0usize;
        let mut platform_count = 0usize;
        let mut general_count = 0usize;
        for item in &receipt_items {
            match item.kind.as_str() {
                "invoice" => invoice_count += 1,
                "platform_screenshot" => platform_count += 1,
                _ => general_count += 1,
            }
        }
        if show_photos && !receipt_items.is_empty() {
            let ymd = ed.replace('-', "");
            let seq = r_seq_by_date.entry(ymd.clone()).or_insert(0);
            *seq += 1;
            let seq_num = *seq;
            let mut kind_counts: BTreeMap<&str, usize> = BTreeMap::new();
            for item in &receipt_items {
                let k_idx = {
                    let c = kind_counts.entry(item.kind.as_str()).or_insert(0);
                    let cur = *c;
                    *c += 1;
                    cur
                };
                let ext = share_sniff_file_ext(&files_mime, files_dir, &item.file_id);
                let zpath = receipt_archive_path(&ymd, seq_num, &item.kind, k_idx, ext);
                match item.kind.as_str() {
                    "invoice" => invoice_paths.push(zpath.clone()),
                    "platform_screenshot" => platform_paths.push(zpath.clone()),
                    _ => general_paths.push(zpath.clone()),
                }
                file_plans.push(ShareArchivePlan {
                    zip_path: zpath,
                    disk_path: files_dir.join(&item.file_id),
                    file_id: item.file_id.clone(),
                });
            }
        }

        reimbs_by_user
            .entry(uid.to_string())
            .or_default()
            .push(ShareExportReimb {
                date: ed.to_string(),
                user_name,
                category_label,
                transport_mode,
                transport_from,
                transport_to,
                currency,
                amount_minor,
                description,
                status_label,
                invoice_paths,
                platform_paths,
                general_paths,
                invoice_count,
                platform_count,
                general_count,
            });
    }

    state.append_audit(
        &mut store,
        None,
        "share.exported",
        "share_page",
        &page_id,
        JsonValue::obj(vec![
            ("ip", JsonValue::from(ip)),
            ("showPhotos", JsonValue::Bool(show_photos)),
            ("fileCount", JsonValue::Int(file_plans.len() as i64)),
        ]),
    );
    drop(store);

    // 3. Build Excel sheets: 汇总 + one dedicated worksheet per member in user_id_order
    let mut used_sheet_names: BTreeSet<String> = BTreeSet::new();
    let summary_sheet_name = sanitize_excel_sheet_name("汇总", &mut used_sheet_names);

    let mut member_sheets: Vec<XlsxSheet> = Vec::with_capacity(user_id_order.len());
    let mut member_summary_rows: Vec<Vec<XlsxCell>> = Vec::with_capacity(user_id_order.len());

    let mut grand_regular_mins: i64 = 0;
    let mut grand_overtime_mins: i64 = 0;
    let mut grand_slice_count: i64 = 0;
    let mut grand_reimb_count: i64 = 0;
    let mut grand_reimb_by_cur: BTreeMap<String, i64> = BTreeMap::new();

    for uid in &user_id_order {
        let display_name = users_by_id
            .get(uid)
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| "成员".into());
        let sheet_name = sanitize_excel_sheet_name(&display_name, &mut used_sheet_names);

        let slices = slices_by_user.get(uid).map(Vec::as_slice).unwrap_or(&[]);
        let reimbs = reimbs_by_user.get(uid).map(Vec::as_slice).unwrap_or(&[]);

        let mut work_days: BTreeSet<&str> = BTreeSet::new();
        let mut reg_mins: i64 = 0;
        let mut ot_mins: i64 = 0;
        for s in slices {
            work_days.insert(s.date.as_str());
            if s.is_overtime {
                ot_mins += s.minutes;
            } else {
                reg_mins += s.minutes;
            }
        }
        let mut reimb_by_cur: BTreeMap<String, i64> = BTreeMap::new();
        for r in reimbs {
            if !r.currency.is_empty() {
                *reimb_by_cur.entry(r.currency.clone()).or_insert(0) += r.amount_minor;
                *grand_reimb_by_cur.entry(r.currency.clone()).or_insert(0) += r.amount_minor;
            }
        }

        grand_regular_mins += reg_mins;
        grand_overtime_mins += ot_mins;
        grand_slice_count += slices.len() as i64;
        grand_reimb_count += reimbs.len() as i64;

        member_summary_rows.push(vec![
            XlsxCell::text(display_name.as_str()),
            XlsxCell::text(sheet_name.as_str()),
            XlsxCell::Int(work_days.len() as i64),
            XlsxCell::Int(slices.len() as i64),
            XlsxCell::Number(share_round2(reg_mins as f64 / 60.0)),
            XlsxCell::Number(share_round2(ot_mins as f64 / 60.0)),
            XlsxCell::Number(share_round2((reg_mins + ot_mins) as f64 / 60.0)),
            XlsxCell::Int(reimbs.len() as i64),
            XlsxCell::text(format_currency_totals(&reimb_by_cur)),
        ]);

        // Build this member's dedicated sheet
        let mut rows: Vec<Vec<XlsxCell>> = vec![
            vec![
                XlsxCell::text("成员"),
                XlsxCell::text(display_name.as_str()),
            ],
            vec![
                XlsxCell::text("日期范围"),
                XlsxCell::text(format!("{from_date} ~ {to_date}")),
            ],
            vec![
                XlsxCell::text("正常工时(小时)"),
                XlsxCell::Number(share_round2(reg_mins as f64 / 60.0)),
                XlsxCell::text("加班工时(小时)"),
                XlsxCell::Number(share_round2(ot_mins as f64 / 60.0)),
                XlsxCell::text("合计工时(小时)"),
                XlsxCell::Number(share_round2((reg_mins + ot_mins) as f64 / 60.0)),
            ],
            vec![
                XlsxCell::text("报销笔数"),
                XlsxCell::Int(reimbs.len() as i64),
                XlsxCell::text("报销小计"),
                XlsxCell::text(format_currency_totals(&reimb_by_cur)),
            ],
            vec![],
            vec![XlsxCell::text("工时明细")],
            vec![
                XlsxCell::text("日期"),
                XlsxCell::text("项目"),
                XlsxCell::text("开始"),
                XlsxCell::text("结束"),
                XlsxCell::text("时长(小时)"),
                XlsxCell::text("加班"),
                XlsxCell::text("备注"),
                XlsxCell::text("凭证"),
            ],
        ];
        for s in slices {
            rows.push(vec![
                XlsxCell::text(s.date.as_str()),
                XlsxCell::text(s.project_name.as_str()),
                XlsxCell::text(s.start_hhmm.as_str()),
                XlsxCell::text(s.end_hhmm.as_str()),
                XlsxCell::Number(share_round2(s.minutes as f64 / 60.0)),
                XlsxCell::text(if s.is_overtime { "是" } else { "否" }),
                XlsxCell::text(s.note.as_str()),
                XlsxCell::text(s.receipt_paths.join("; ")),
            ]);
        }
        rows.push(vec![
            XlsxCell::text("小计"),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::Number(share_round2((reg_mins + ot_mins) as f64 / 60.0)),
            XlsxCell::text(format!("加班 {:.2}h", share_round2(ot_mins as f64 / 60.0))),
            XlsxCell::text(""),
            XlsxCell::text(""),
        ]);

        rows.push(vec![]);
        rows.push(vec![XlsxCell::text("报销明细")]);
        rows.push(vec![
            XlsxCell::text("日期"),
            XlsxCell::text("分类"),
            XlsxCell::text("交通方式"),
            XlsxCell::text("出发地"),
            XlsxCell::text("终点"),
            XlsxCell::text("具体原因"),
            XlsxCell::text("币种"),
            XlsxCell::text("金额"),
            XlsxCell::text("状态"),
            XlsxCell::text("Invoice 凭证"),
            XlsxCell::text("平台截图"),
            XlsxCell::text("其他凭证"),
            XlsxCell::text("凭证数量"),
        ]);
        for r in reimbs {
            let inv_cell = if show_photos {
                r.invoice_paths.join("; ")
            } else if r.invoice_count > 0 {
                format!("{} 份", r.invoice_count)
            } else {
                String::new()
            };
            let plat_cell = if show_photos {
                r.platform_paths.join("; ")
            } else if r.platform_count > 0 {
                format!("{} 份", r.platform_count)
            } else {
                String::new()
            };
            let gen_cell = if show_photos {
                r.general_paths.join("; ")
            } else if r.general_count > 0 {
                format!("{} 份", r.general_count)
            } else {
                String::new()
            };
            rows.push(vec![
                XlsxCell::text(r.date.as_str()),
                XlsxCell::text(r.category_label.as_str()),
                XlsxCell::text(r.transport_mode.as_str()),
                XlsxCell::text(r.transport_from.as_str()),
                XlsxCell::text(r.transport_to.as_str()),
                XlsxCell::text(r.description.as_str()),
                XlsxCell::text(r.currency.as_str()),
                XlsxCell::Number(share_round2(r.amount_minor as f64 / 100.0)),
                XlsxCell::text(r.status_label.as_str()),
                XlsxCell::text(inv_cell),
                XlsxCell::text(plat_cell),
                XlsxCell::text(gen_cell),
                XlsxCell::text(format_receipt_slot_summary(
                    r.invoice_count,
                    r.platform_count,
                    r.general_count,
                )),
            ]);
        }
        rows.push(vec![
            XlsxCell::text("小计"),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(format_currency_totals(&reimb_by_cur)),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
            XlsxCell::text(""),
        ]);

        member_sheets.push(XlsxSheet {
            name: sheet_name,
            rows,
        });
    }

    let project_names_str = if project_id_order.is_empty() {
        "全部项目".to_string()
    } else {
        project_id_order
            .iter()
            .filter_map(|pid| projects_by_id.get(pid))
            .cloned()
            .collect::<Vec<_>>()
            .join(", ")
    };

    let mut summary_rows: Vec<Vec<XlsxCell>> = vec![
        vec![XlsxCell::text("展示页标题"), XlsxCell::text(title.as_str())],
        vec![
            XlsxCell::text("日期范围"),
            XlsxCell::text(format!("{from_date} ~ {to_date}")),
        ],
        vec![XlsxCell::text("时区"), XlsxCell::text(tz.as_str())],
        vec![
            XlsxCell::text("包含项目"),
            XlsxCell::text(project_names_str.as_str()),
        ],
        vec![XlsxCell::text("导出时间"), XlsxCell::text(now_iso_minute())],
        vec![
            XlsxCell::text("包含凭证"),
            XlsxCell::text(if show_photos { "是" } else { "否" }),
        ],
        vec![],
        vec![
            XlsxCell::text("成员"),
            XlsxCell::text("子工作表"),
            XlsxCell::text("出勤天数"),
            XlsxCell::text("工时条数"),
            XlsxCell::text("正常工时(小时)"),
            XlsxCell::text("加班工时(小时)"),
            XlsxCell::text("合计工时(小时)"),
            XlsxCell::text("报销笔数"),
            XlsxCell::text("报销合计"),
        ],
    ];
    summary_rows.extend(member_summary_rows);
    summary_rows.push(vec![
        XlsxCell::text("总计"),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::Int(grand_slice_count),
        XlsxCell::Number(share_round2(grand_regular_mins as f64 / 60.0)),
        XlsxCell::Number(share_round2(grand_overtime_mins as f64 / 60.0)),
        XlsxCell::Number(share_round2(
            (grand_regular_mins + grand_overtime_mins) as f64 / 60.0,
        )),
        XlsxCell::Int(grand_reimb_count),
        XlsxCell::text(format_currency_totals(&grand_reimb_by_cur)),
    ]);

    // Dedicated consolidated 报销明细 sheet appended after member sheets (keeps sheet2..sheetN+1 stable)
    let reimb_sheet_name = sanitize_excel_sheet_name("报销明细", &mut used_sheet_names);
    let mut all_reimb_rows: Vec<Vec<XlsxCell>> = vec![vec![
        XlsxCell::text("日期"),
        XlsxCell::text("成员"),
        XlsxCell::text("分类"),
        XlsxCell::text("交通方式"),
        XlsxCell::text("出发地"),
        XlsxCell::text("终点"),
        XlsxCell::text("具体原因"),
        XlsxCell::text("币种"),
        XlsxCell::text("金额"),
        XlsxCell::text("状态"),
        XlsxCell::text("Invoice 凭证"),
        XlsxCell::text("平台截图"),
        XlsxCell::text("其他凭证"),
        XlsxCell::text("凭证数量"),
    ]];
    let mut flat_reimbs: Vec<&ShareExportReimb> = Vec::new();
    for uid in &user_id_order {
        if let Some(list) = reimbs_by_user.get(uid) {
            flat_reimbs.extend(list.iter());
        }
    }
    flat_reimbs.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.user_name.cmp(&b.user_name)));
    for r in flat_reimbs {
        let inv_cell = if show_photos {
            r.invoice_paths.join("; ")
        } else if r.invoice_count > 0 {
            format!("{} 份", r.invoice_count)
        } else {
            String::new()
        };
        let plat_cell = if show_photos {
            r.platform_paths.join("; ")
        } else if r.platform_count > 0 {
            format!("{} 份", r.platform_count)
        } else {
            String::new()
        };
        let gen_cell = if show_photos {
            r.general_paths.join("; ")
        } else if r.general_count > 0 {
            format!("{} 份", r.general_count)
        } else {
            String::new()
        };
        all_reimb_rows.push(vec![
            XlsxCell::text(r.date.as_str()),
            XlsxCell::text(r.user_name.as_str()),
            XlsxCell::text(r.category_label.as_str()),
            XlsxCell::text(r.transport_mode.as_str()),
            XlsxCell::text(r.transport_from.as_str()),
            XlsxCell::text(r.transport_to.as_str()),
            XlsxCell::text(r.description.as_str()),
            XlsxCell::text(r.currency.as_str()),
            XlsxCell::Number(share_round2(r.amount_minor as f64 / 100.0)),
            XlsxCell::text(r.status_label.as_str()),
            XlsxCell::text(inv_cell),
            XlsxCell::text(plat_cell),
            XlsxCell::text(gen_cell),
            XlsxCell::text(format_receipt_slot_summary(
                r.invoice_count,
                r.platform_count,
                r.general_count,
            )),
        ]);
    }
    all_reimb_rows.push(vec![
        XlsxCell::text("合计"),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(format_currency_totals(&grand_reimb_by_cur)),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
        XlsxCell::text(""),
    ]);

    let mut sheets = Vec::with_capacity(2 + member_sheets.len());
    sheets.push(XlsxSheet {
        name: summary_sheet_name,
        rows: summary_rows,
    });
    sheets.extend(member_sheets);
    sheets.push(XlsxSheet {
        name: reimb_sheet_name,
        rows: all_reimb_rows,
    });

    let Ok(xlsx_bytes) = build_xlsx(&sheets) else {
        return Response::json(
            500,
            &JsonValue::obj(vec![(
                "error",
                JsonValue::obj(vec![
                    ("code", JsonValue::from("internal_error")),
                    ("message", JsonValue::from("导出失败")),
                ]),
            )]),
        );
    };

    // v2.10: build per-(member, YYYY-MM) single-employee monthly template workbooks
    let export_months = months_in_date_range(&from_date, &to_date);
    let mut used_ts_names: BTreeSet<String> = BTreeSet::new();
    let mut monthly_workbooks: Vec<(String, Vec<u8>)> = Vec::new();
    for uid in &user_id_order {
        let display_name = users_by_id
            .get(uid)
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| "成员".into());
        let user_rows = entries_by_user.get(uid).map(Vec::as_slice).unwrap_or(&[]);
        let row_refs: Vec<&Row> = user_rows.iter().collect();
        for &(year, month) in &export_months {
            let days = aggregate_month_days(&row_refs, &tz, year, month);
            if let Ok(wb) = build_employee_monthly_xlsx(&MonthlyTimesheetInput {
                display_name: display_name.clone(),
                year,
                month,
                days,
            }) {
                let fname = safe_timesheet_filename(&display_name, year, month, &mut used_ts_names);
                monthly_workbooks.push((format!("timesheets/{fname}"), wb));
            }
        }
    }

    let filename = format!("share-{from_date}_{to_date}.zip");
    let safe_ascii: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cd = format!("attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{safe_ascii}");

    share_public_headers(
        Response::stream(200, "application/zip", move |out| {
            let _guard = export_guard;
            let mut zip = ZipStreamWriter::new(out);
            zip.add_bytes("share.xlsx", &xlsx_bytes)?;
            for (ts_path, ts_bytes) in monthly_workbooks {
                zip.add_bytes(&ts_path, &ts_bytes)?;
            }
            let mut missing = Vec::new();
            for plan in file_plans {
                if plan.disk_path.is_file() {
                    if zip
                        .add_file_from_path(&plan.zip_path, &plan.disk_path)
                        .is_err()
                    {
                        missing.push(format!("{}\t{}", plan.zip_path, plan.file_id));
                    }
                } else {
                    missing.push(format!("{}\t{}", plan.zip_path, plan.file_id));
                }
            }
            if !missing.is_empty() {
                let mut txt = String::from("# Missing files on disk during export\n");
                for line in missing {
                    txt.push_str(&line);
                    txt.push('\n');
                }
                zip.add_bytes("missing-files.txt", txt.as_bytes())?;
            }
            zip.finish()?;
            Ok(())
        })
        .with_header("Content-Disposition", cd),
    )
}
