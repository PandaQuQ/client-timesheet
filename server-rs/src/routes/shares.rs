//! Share page creation and zero-leakage public `/api/share/:token` routes.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use ledger_store::{Row, Value};

use crate::aes_gcm::{decrypt_totp_secret, encrypt_totp_secret};
use crate::crypto::{base64url_encode, hmac_sha256, new_id, random_bytes, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::common::ledger_timezone;
use crate::state::{row_bool, row_i64, row_str, AppState};
use crate::time::{
    add_days, date_to_days, days_to_date, floor_minute, format_iso, format_iso_minute,
    local_midnight_utc, now_iso, now_iso_minute, now_unix_secs, parse_iso_unix, slice_by_local_day,
};

const SHARE_TOKEN_HKDF_INFO: &[u8] = b"share-token-enc-v1";
const SHARE_DEFAULT_EXPIRY_SECS: i64 = 30 * 24 * 3600;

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

pub fn get_public_share(state: &AppState, token: &str) -> Response {
    let token_hash = sha256_hex(token.as_bytes());
    let mut store = state.lock_store();
    let Ok(pages) = store.query_index_eq(
        "share_pages",
        "share_token_uniq",
        &[Value::Text(token_hash)],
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

    Response::json(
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
                    ("projects", JsonValue::Array(page_projects)),
                ]),
            ),
            ("users", JsonValue::Array(users_json)),
            (
                "totals",
                JsonValue::obj(vec![
                    ("perUser", JsonValue::Array(per_user_json)),
                    ("days", JsonValue::Array(totals_days_json)),
                    ("grandTotalMinutes", JsonValue::Int(grand_total)),
                ]),
            ),
        ]),
    )
}

pub fn get_public_share_photo(state: &AppState, token: &str, photo_id: &str) -> Response {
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
        &[Value::Text(token_hash)],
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
        || row_i64(&page, "show_photos").unwrap_or(0) == 0
    {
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
    if !visible {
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
    Response::bytes(200, mime, bytes)
}

/// Uniform share-page 404 WITHOUT `requestId` to prevent token/resource existence oracle leaks.
fn uniform_share_not_found() -> Response {
    Response::json(
        404,
        &JsonValue::obj(vec![(
            "error",
            JsonValue::obj(vec![
                ("code", JsonValue::from("not_found")),
                ("message", JsonValue::from("找不到")),
            ]),
        )]),
    )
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
    if title_field.is_none()
        && expires_field.is_none()
        && show_photos_field.is_none()
        && project_ids_field.is_none()
    {
        return Err(ApiError::validation("body"));
    }
    for k in obj.keys() {
        if !matches!(
            k.as_str(),
            "title" | "expiresAt" | "showPhotos" | "projectIds"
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
