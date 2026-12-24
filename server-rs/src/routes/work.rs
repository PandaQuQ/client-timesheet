//! Time entries (clock-in/out & manual), reimbursements, and change-request routes.

use ledger_store::{Row, Value};

use crate::crypto::{new_id, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::positions::assert_reimbursement_receipts_allowed;

pub const MAX_REIMBURSEMENT_RECEIPTS: usize = 10;
use crate::state::{row_bool, row_i64, row_str, AppState};

/// Validate optional `isOvertime` field (contract v2.3).
/// Omitted => Ok(None). Boolean => Ok(Some(b)). Anything else (including null) => 422 validation_failed(isOvertime).
pub fn parse_optional_is_overtime(raw: Option<&JsonValue>) -> Result<Option<bool>, ApiError> {
    match raw {
        None => Ok(None),
        Some(JsonValue::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(ApiError::validation("isOvertime")),
    }
}


/// Read ordered, deduplicated receipt file IDs from a reimbursement row.
/// Backward-compatible with legacy single-receipt rows that only have `receipt_file_id`.
pub fn read_receipt_ids(row: &Row) -> Vec<String> {
    let raw_json = row_str(row, "receipt_file_ids_json");
    if !raw_json.is_empty() {
        if let Ok(JsonValue::Array(arr)) = parse_json(raw_json) {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr {
                if let Some(id) = item.as_str() {
                    let trimmed = id.trim();
                    if !trimmed.is_empty() && !out.iter().any(|x: &String| x == trimmed) {
                        out.push(trimmed.to_string());
                    }
                }
            }
            return out;
        }
    }
    let legacy = row_str(row, "receipt_file_id").trim();
    if legacy.is_empty() {
        Vec::new()
    } else {
        vec![legacy.to_string()]
    }
}

/// Write receipt IDs onto a reimbursement row, keeping legacy `receipt_file_id` synced to the first item.
pub fn write_receipt_ids(row: &mut Row, ids: &[String]) {
    row.insert(
        "receipt_file_id".into(),
        ids.first()
            .cloned()
            .map(Value::Text)
            .unwrap_or(Value::Null),
    );
    if ids.is_empty() {
        row.insert("receipt_file_ids_json".into(), Value::Null);
    } else {
        let arr = JsonValue::Array(ids.iter().map(|id| JsonValue::from(id.as_str())).collect());
        row.insert(
            "receipt_file_ids_json".into(),
            Value::Text(arr.to_json_string()),
        );
    }
}

/// Parse `receiptFileIds` (preferred, max 10) or legacy `receiptFileId` from a JSON body/diff.
/// Returns `Ok(None)` when neither key is present.
pub fn parse_receipt_ids_input(json: &JsonValue) -> Result<Option<Vec<String>>, ApiError> {
    if let Some(v) = json.get("receiptFileIds") {
        return match v {
            JsonValue::Null => Ok(Some(Vec::new())),
            JsonValue::Array(arr) => {
                if arr.len() > MAX_REIMBURSEMENT_RECEIPTS {
                    return Err(ApiError::validation("receiptFileIds"));
                }
                let mut out = Vec::with_capacity(arr.len());
                for item in arr {
                    let s = item
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| ApiError::validation("receiptFileIds"))?;
                    if !out.iter().any(|x: &String| x == s) {
                        out.push(s.to_string());
                    }
                }
                Ok(Some(out))
            }
            _ => Err(ApiError::validation("receiptFileIds")),
        };
    }
    if let Some(v) = json.get("receiptFileId") {
        return match v {
            JsonValue::Null => Ok(Some(Vec::new())),
            JsonValue::String(s) => {
                let t = s.trim();
                if t.is_empty() {
                    Ok(Some(Vec::new()))
                } else {
                    Ok(Some(vec![t.to_string()]))
                }
            }
            _ => Err(ApiError::validation("receiptFileId")),
        };
    }
    Ok(None)
}

/// Snapshot of mutable time_entry fields for audit before/after and change_request appliedBefore/appliedAfter.
pub fn entry_audit_snapshot(row: &Row) -> JsonValue {
    JsonValue::obj(vec![
        ("startedAt", JsonValue::from(row_str(row, "started_at"))),
        ("endedAt", opt_str_or_null(row_str(row, "ended_at"))),
        ("project", opt_str_or_null(row_str(row, "project"))),
        ("projectId", opt_str_or_null(row_str(row, "project_id"))),
        ("note", opt_str_or_null(row_str(row, "note"))),
        ("status", JsonValue::from(row_str(row, "status"))),
        ("isOvertime", JsonValue::Bool(row_bool(row, "is_overtime"))),
    ])
}
use crate::time::{now_iso, parse_iso_unix};

pub fn post_manual_time_entry(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let payload_hash = sha256_hex(&req.body);

    let mut store = state.lock_store();
    if let Some(key) = idem_key {
        if let Some(replay) = state.check_idempotency(
            &store,
            uid,
            "POST /api/time-entries/manual",
            key,
            &payload_hash,
        )? {
            return Ok(replay);
        }
    }

    let started_at = json
        .get("startedAt")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("startedAt"))?;
    let ended_at = json
        .get("endedAt")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("endedAt"))?;
    let start_s = parse_iso_unix(started_at).ok_or_else(|| ApiError::validation("startedAt"))?;
    let end_s = parse_iso_unix(ended_at).ok_or_else(|| ApiError::validation("endedAt"))?;
    if end_s <= start_s {
        return Err(ApiError::validation("endedAt"));
    }

    let note = json
        .get("note")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let project_id = json
        .get("projectId")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty());
    let is_overtime = parse_optional_is_overtime(json.get("isOvertime"))?.unwrap_or(false);

    if let Some(pid) = project_id {
        let _proj = store
            .get_row("projects", &[Value::Text(pid.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
    }

    let photo_ids: Vec<String> = match json.get("photoIds") {
        Some(JsonValue::Array(arr)) => {
            let mut v = Vec::with_capacity(arr.len());
            for item in arr {
                if let Some(s) = item.as_str() {
                    if !s.is_empty() {
                        v.push(s.to_string());
                    }
                }
            }
            v
        }
        _ => Vec::new(),
    };

    // Check overlap with existing entries for this user.
    let existing = store
        .scan_rows("time_entries")
        .map_err(|_| ApiError::new("internal_error"))?;
    for e in existing {
        if row_str(&e, "user_id") != uid || !row_str(&e, "deleted_at").is_empty() {
            continue;
        }
        let Some(es) = parse_iso_unix(row_str(&e, "started_at")) else {
            continue;
        };
        let ee = parse_iso_unix(row_str(&e, "ended_at")).unwrap_or(i64::MAX);
        if start_s < ee && end_s > es {
            return Err(ApiError::new("entry_overlap"));
        }
    }

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.into()));
    row.insert("started_at".into(), Value::Text(started_at.into()));
    row.insert("ended_at".into(), Value::Text(ended_at.into()));
    row.insert("note".into(), Value::Text(note.into()));
    row.insert(
        "project_id".into(),
        project_id.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    row.insert("is_overtime".into(), Value::Int(i64::from(is_overtime)));
    row.insert("status".into(), Value::Text("closed".into()));
    row.insert("source".into(), Value::Text("manual".into()));
    row.insert("version".into(), Value::Int(1));
    row.insert("deleted_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now.clone()));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        for pid in &photo_ids {
            let mut pr = Row::new();
            pr.insert("id".into(), Value::Text(new_id()));
            pr.insert("time_entry_id".into(), Value::Text(id.clone()));
            pr.insert("file_id".into(), Value::Text(pid.clone()));
            pr.insert("created_at".into(), Value::Text(now.clone()));
            tx.put_row("time_entry_photos", pr)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(uid),
        "time_entry.manual_created",
        "time_entry",
        &id,
        JsonValue::obj(vec![
            ("startedAt", JsonValue::from(started_at)),
            ("after", entry_audit_snapshot(&row)),
        ]),
    );

    let body = JsonValue::obj(vec![("entry", entry_json(&row, &photo_ids))]);
    if let Some(key) = idem_key {
        state.save_idempotency(
            &mut store,
            (uid, "POST /api/time-entries/manual", key),
            &payload_hash,
            201,
            &body,
        );
    }

    Ok(Response::json(201, &body))
}

pub fn post_reimbursement(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let payload_hash = sha256_hex(&req.body);

    let mut store = state.lock_store();
    if let Some(key) = idem_key {
        if let Some(replay) =
            state.check_idempotency(&store, uid, "POST /api/reimbursements", key, &payload_hash)?
        {
            return Ok(replay);
        }
    }

    let amount_minor = json
        .get("amountMinor")
        .and_then(JsonValue::as_i64)
        .filter(|&v| v > 0)
        .ok_or_else(|| ApiError::validation("amountMinor"))?;
    let currency = json
        .get("currency")
        .and_then(JsonValue::as_str)
        .filter(|s| s.len() == 3)
        .unwrap_or("GBP");
    let category = json
        .get("category")
        .and_then(JsonValue::as_str)
        .unwrap_or("other");
    if !matches!(
        category,
        "transport" | "meals" | "lodging" | "supplies" | "other" | "charging" | "fuel"
    ) {
        return Err(ApiError::validation("category"));
    }
    let description = json
        .get("description")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let incurred_on = json
        .get("incurredOn")
        .or_else(|| json.get("expenseDate"))
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let receipt_ids = parse_receipt_ids_input(&json)?.unwrap_or_default();
    assert_reimbursement_receipts_allowed(&store, uid, category, &receipt_ids)?;

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.into()));
    row.insert("amount_minor".into(), Value::Int(amount_minor));
    row.insert("currency".into(), Value::Text(currency.into()));
    row.insert("category".into(), Value::Text(category.into()));
    row.insert("description".into(), Value::Text(description.into()));
    row.insert("incurred_on".into(), Value::Text(incurred_on.into()));
    write_receipt_ids(&mut row, &receipt_ids);
    row.insert("status".into(), Value::Text("pending".into()));
    row.insert("decision_note".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "reimbursement.created",
        "reimbursement",
        &id,
        JsonValue::obj(vec![("amountMinor", JsonValue::Int(amount_minor))]),
    );

    let body = JsonValue::obj(vec![("reimbursement", reimbursement_json_with_store(&store, &row))]);
    if let Some(key) = idem_key {
        state.save_idempotency(
            &mut store,
            (uid, "POST /api/reimbursements", key),
            &payload_hash,
            201,
            &body,
        );
    }
    Ok(Response::json(201, &body))
}

pub fn post_reimbursement_decision(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let decision = json
        .get("decision")
        .or_else(|| json.get("status"))
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("decision"))?;
    let new_status = match decision {
        "approve" | "approved" => "approved",
        "reject" | "rejected" => "rejected",
        _ => return Err(ApiError::validation("decision")),
    };
    let note = json
        .get("note")
        .and_then(JsonValue::as_str)
        .unwrap_or("");

    let mut store = state.lock_store();
    let mut row = store
        .get_row("reimbursements", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    row.insert("status".into(), Value::Text(new_status.into()));
    row.insert("decision_note".into(), Value::Text(note.into()));
    row.insert("updated_at".into(), Value::Text(now_iso()));
    let updated = row.clone();

    {
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "reimbursement.decided",
        "reimbursement",
        id,
        JsonValue::obj(vec![("status", JsonValue::from(new_status))]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("id", JsonValue::from(id)),
            ("status", JsonValue::from(new_status)),
            ("reimbursement", reimbursement_json_with_store(&store, &updated)),
        ]),
    ))
}

pub fn patch_reimbursement(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let mut store = state.lock_store();
    let mut row = store
        .get_row("reimbursements", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let mut changed = false;
    if let Some(v) = json.get("amountMinor") {
        let amt = v
            .as_i64()
            .filter(|&n| n > 0)
            .ok_or_else(|| ApiError::validation("amountMinor"))?;
        row.insert("amount_minor".into(), Value::Int(amt));
        changed = true;
    }
    if let Some(v) = json.get("currency") {
        let cur = v
            .as_str()
            .filter(|s| s.len() == 3)
            .ok_or_else(|| ApiError::validation("currency"))?;
        row.insert("currency".into(), Value::Text(cur.into()));
        changed = true;
    }
    if let Some(v) = json.get("category") {
        let cat = v
            .as_str()
            .filter(|c| {
                matches!(
                    *c,
                    "transport" | "meals" | "lodging" | "supplies" | "other" | "charging" | "fuel"
                )
            })
            .ok_or_else(|| ApiError::validation("category"))?;
        row.insert("category".into(), Value::Text(cat.into()));
        changed = true;
    }
    if let Some(v) = json.get("description") {
        let d = v
            .as_str()
            .ok_or_else(|| ApiError::validation("description"))?;
        row.insert("description".into(), Value::Text(d.into()));
        changed = true;
    }
    if let Some(v) = json.get("incurredOn").or_else(|| json.get("expenseDate")) {
        let dt = v
            .as_str()
            .ok_or_else(|| ApiError::validation("expenseDate"))?;
        row.insert("incurred_on".into(), Value::Text(dt.into()));
        changed = true;
    }
    if let Some(next_ids) = parse_receipt_ids_input(&json)? {
        write_receipt_ids(&mut row, &next_ids);
        changed = true;
    }
    if !changed {
        return Err(ApiError::validation("body"));
    }

    let owner_uid = row_str(&row, "user_id").to_string();
    let eff_cat = row_str(&row, "category").to_string();
    let eff_receipts = read_receipt_ids(&row);
    assert_reimbursement_receipts_allowed(&store, &owner_uid, &eff_cat, &eff_receipts)?;

    row.insert("updated_at".into(), Value::Text(now_iso()));
    let updated = row.clone();
    {
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    let updated_json = reimbursement_json_with_store(&store, &updated);
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "reimbursement.updated",
        "reimbursement",
        id,
        updated_json.clone(),
    );
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("reimbursement", updated_json)]),
    ))
}

pub fn post_change_request(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let entry_id = json
        .get("targetId").or_else(|| json.get("timeEntryId"))
        .or_else(|| json.get("entryId"))
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("timeEntryId"))?;
    let reason = json
        .get("reason")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("reason"))?;
    let diff = json
        .get("proposedDiff")
        .cloned()
        .unwrap_or_else(|| JsonValue::obj(vec![]));

    let target_kind = json
        .get("targetKind")
        .and_then(JsonValue::as_str)
        .unwrap_or("time_entry");
    let op = json
        .get("op")
        .and_then(JsonValue::as_str)
        .unwrap_or("update");
    let mut store = state.lock_store();
    if target_kind == "reimbursement" {
        let reimb = store
            .get_row("reimbursements", &[Value::Text(entry_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        let eff_cat = diff
            .get("category")
            .and_then(JsonValue::as_str)
            .unwrap_or_else(|| row_str(&reimb, "category"));
        let eff_receipts = match parse_receipt_ids_input(&diff)? {
            Some(ids) => ids,
            None => read_receipt_ids(&reimb),
        };
        assert_reimbursement_receipts_allowed(&store, row_str(&reimb, "user_id"), eff_cat, &eff_receipts)?;
    } else {
        let entry = store
            .get_row("time_entries", &[Value::Text(entry_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        let diff_is_ot = parse_optional_is_overtime(diff.get("isOvertime"))?;
        if op == "update" {
            let mut changed = false;
            if let Some(s) = diff.get("startedAt").and_then(JsonValue::as_str) {
                if s != row_str(&entry, "started_at") {
                    changed = true;
                }
            }
            if let Some(e) = diff.get("endedAt") {
                let cur_e = row_str(&entry, "ended_at");
                let next_e = e.as_str().unwrap_or("");
                if next_e != cur_e {
                    changed = true;
                }
            }
            if let Some(pr) = diff.get("project") {
                let cur_pr = row_str(&entry, "project");
                let next_pr = pr.as_str().map(str::trim).unwrap_or("");
                if next_pr != cur_pr {
                    changed = true;
                }
            }
            if let Some(pid) = diff.get("projectId") {
                let cur_pid = row_str(&entry, "project_id");
                let next_pid = pid.as_str().map(str::trim).unwrap_or("");
                if next_pid != cur_pid {
                    changed = true;
                }
            }
            if let Some(n) = diff.get("note") {
                let cur_n = row_str(&entry, "note");
                let next_n = n.as_str().map(str::trim).unwrap_or("");
                if next_n != cur_n {
                    changed = true;
                }
            }
            if let Some(b) = diff_is_ot {
                if b != row_bool(&entry, "is_overtime") {
                    changed = true;
                }
            }
            if !changed {
                return Err(ApiError::validation("body"));
            }
        }
    }

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("target_kind".into(), Value::Text(target_kind.into()));
    row.insert("target_id".into(), Value::Text(entry_id.into()));
    row.insert("time_entry_id".into(), Value::Text(entry_id.into()));
    row.insert("op".into(), Value::Text(op.into()));
    row.insert("requester_user_id".into(), Value::Text(uid.into()));
    row.insert("reason".into(), Value::Text(reason.into()));
    row.insert("proposed_diff_json".into(), Value::Text(diff.to_json_string()));
    row.insert("status".into(), Value::Text("pending".into()));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("change_requests", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(uid),
        "change_request.created",
        "change_request",
        &id,
        JsonValue::obj(vec![
            ("timeEntryId", JsonValue::from(entry_id)),
            ("after", JsonValue::obj(vec![
                ("targetKind", JsonValue::from(target_kind)),
                ("targetId", JsonValue::from(entry_id)),
                ("op", JsonValue::from(op)),
                ("proposedDiff", diff.clone()),
            ])),
        ]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![("changeRequest", change_request_json(&row))]),
    ))
}

pub fn post_approve_change_request(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let mut store = state.lock_store();
    let mut cr = store
        .get_row("change_requests", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let entry_id = row_str(&cr, "time_entry_id").to_string();
    let target_kind = {
        let tk = row_str(&cr, "target_kind");
        if tk.is_empty() { "time_entry" } else { tk }
    }
    .to_string();
    let diff = parse_json(row_str(&cr, "proposed_diff_json")).unwrap_or(JsonValue::Null);
    let now = now_iso();

    let updated_cr = if target_kind == "reimbursement" {
        let mut reimb = store
            .get_row("reimbursements", &[Value::Text(entry_id.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        if let Some(cat) = diff.get("category").and_then(JsonValue::as_str) {
            reimb.insert("category".into(), Value::Text(cat.into()));
        }
        if let Some(next_ids) = parse_receipt_ids_input(&diff)? {
            write_receipt_ids(&mut reimb, &next_ids);
        }
        if let Some(amt) = diff.get("amountMinor").and_then(JsonValue::as_i64) {
            reimb.insert("amount_minor".into(), Value::Int(amt));
        }
        if let Some(desc) = diff.get("description").and_then(JsonValue::as_str) {
            reimb.insert("description".into(), Value::Text(desc.into()));
        }
        let owner_uid = row_str(&reimb, "user_id").to_string();
        let eff_cat = row_str(&reimb, "category").to_string();
        let eff_receipts = read_receipt_ids(&reimb);
        assert_reimbursement_receipts_allowed(&store, &owner_uid, &eff_cat, &eff_receipts)?;
        reimb.insert("updated_at".into(), Value::Text(now.clone()));
        cr.insert("status".into(), Value::Text("approved".into()));
        cr.insert("updated_at".into(), Value::Text(now));
        let u = cr.clone();
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", reimb)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("change_requests", cr)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
        u
    } else {
        let mut entry = store
            .get_row("time_entries", &[Value::Text(entry_id.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        let before_snap = entry_audit_snapshot(&entry);

        if let Some(v) = diff.get("note") {
            match v {
                JsonValue::Null => { entry.insert("note".into(), Value::Null); }
                JsonValue::String(s) => { entry.insert("note".into(), Value::Text(s.clone())); }
                _ => {}
            }
        }
        if let Some(s) = diff.get("startedAt").and_then(JsonValue::as_str) {
            entry.insert("started_at".into(), Value::Text(s.into()));
        }
        if let Some(e) = diff.get("endedAt").and_then(JsonValue::as_str) {
            entry.insert("ended_at".into(), Value::Text(e.into()));
        }
        if let Some(v) = diff.get("project") {
            match v {
                JsonValue::Null => { entry.insert("project".into(), Value::Null); }
                JsonValue::String(s) => {
                    let t = s.trim();
                    entry.insert("project".into(), if t.is_empty() { Value::Null } else { Value::Text(t.into()) });
                }
                _ => {}
            }
        }
        if let Some(v) = diff.get("projectId") {
            match v {
                JsonValue::Null => { entry.insert("project_id".into(), Value::Null); }
                JsonValue::String(s) => {
                    let t = s.trim();
                    entry.insert("project_id".into(), if t.is_empty() { Value::Null } else { Value::Text(t.into()) });
                }
                _ => {}
            }
        }
        if let Some(b) = parse_optional_is_overtime(diff.get("isOvertime"))? {
            entry.insert("is_overtime".into(), Value::Int(i64::from(b)));
        }
        let cur_ver = row_i64(&entry, "version").unwrap_or(1);
        entry.insert("version".into(), Value::Int(cur_ver + 1));
        entry.insert("updated_at".into(), Value::Text(now.clone()));
        let after_snap = entry_audit_snapshot(&entry);

        cr.insert("status".into(), Value::Text("approved".into()));
        cr.insert("reviewer_id".into(), Value::Text(row_str(&authed.user, "id").into()));
        cr.insert("decided_at".into(), Value::Text(now.clone()));
        cr.insert("applied_before".into(), Value::Text(before_snap.to_json_string()));
        cr.insert("applied_after".into(), Value::Text(after_snap.to_json_string()));
        cr.insert("updated_at".into(), Value::Text(now));
        let u = cr.clone();
        let mut tx = store.begin_write();
        tx.put_row("time_entries", entry)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("change_requests", cr)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
        u
    };
    let audit_before = {
        let raw = row_str(&updated_cr, "applied_before");
        if raw.is_empty() { JsonValue::Null } else { parse_json(raw).unwrap_or(JsonValue::Null) }
    };
    let audit_after = {
        let raw = row_str(&updated_cr, "applied_after");
        if raw.is_empty() { JsonValue::Null } else { parse_json(raw).unwrap_or(JsonValue::Null) }
    };
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "change_request.approved",
        "change_request",
        id,
        JsonValue::obj(vec![
            ("timeEntryId", JsonValue::from(entry_id)),
            ("before", audit_before),
            ("after", audit_after),
        ]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("status", JsonValue::from("approved")),
            ("changeRequest", change_request_json_full(&updated_cr)),
        ]),
    ))
}

fn entry_json(row: &Row, photo_ids: &[String]) -> JsonValue {
    let pid = row_str(row, "project_id");
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("userId", JsonValue::from(row_str(row, "user_id"))),
        ("startedAt", JsonValue::from(row_str(row, "started_at"))),
        ("endedAt", JsonValue::from(row_str(row, "ended_at"))),
        ("note", JsonValue::from(row_str(row, "note"))),
        ("isOvertime", JsonValue::Bool(row_bool(row, "is_overtime"))),
        (
            "projectId",
            if pid.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(pid)
            },
        ),
        (
            "photoIds",
            JsonValue::Array(photo_ids.iter().cloned().map(JsonValue::from).collect()),
        ),
    ])
}


fn change_request_json(row: &Row) -> JsonValue {
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("timeEntryId", JsonValue::from(row_str(row, "time_entry_id"))),
        ("reason", JsonValue::from(row_str(row, "reason"))),
        ("status", JsonValue::from(row_str(row, "status"))),
    ])
}

/// Admin edit of a time entry (`PATCH /api/time-entries/:id`).
/// Accepts full UTC ISO `startedAt`/`endedAt` across overnight or multi-day ranges with no same-day limit.
pub fn patch_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let mut store = state.lock_store();
    let Some(mut entry) = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
    else {
        return Err(ApiError::new("not_found"));
    };
    if !row_str(&entry, "deleted_at").is_empty() || row_str(&entry, "status") == "void" {
        return Err(ApiError::new("not_found"));
    }

    let next_started = json
        .get("startedAt")
        .and_then(JsonValue::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| row_str(&entry, "started_at").to_string());
    let next_ended = json
        .get("endedAt")
        .and_then(JsonValue::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| row_str(&entry, "ended_at").to_string());

    let start_s = parse_iso_unix(&next_started).ok_or_else(|| ApiError::validation("startedAt"))?;
    let end_s = if next_ended.is_empty() {
        None
    } else {
        Some(parse_iso_unix(&next_ended).ok_or_else(|| ApiError::validation("endedAt"))?)
    };
    let now_s = crate::time::now_unix_secs();
    if start_s > now_s + 60 {
        return Err(ApiError::validation("startedAt"));
    }
    if let Some(es) = end_s {
        if es > now_s + 60 || es <= start_s {
            return Err(ApiError::validation("endedAt"));
        }
    }

    let uid = row_str(&entry, "user_id").to_string();
    let existing = store
        .scan_index_range(
            "time_entries",
            "time_entries_user_start",
            &[Value::Text(uid.clone()), Value::Text(String::new())],
            &[Value::Text(uid.clone()), Value::Text("\u{10ffff}".into())],
        )
        .unwrap_or_default();
    let new_end_cmp = end_s.unwrap_or(i64::MAX);
    for other in existing {
        if row_str(&other, "id") == entry_id
            || !row_str(&other, "deleted_at").is_empty()
            || row_str(&other, "status") == "void"
        {
            continue;
        }
        let Some(os) = parse_iso_unix(row_str(&other, "started_at")) else {
            continue;
        };
        let oe = parse_iso_unix(row_str(&other, "ended_at")).unwrap_or(i64::MAX);
        if start_s < oe && os < new_end_cmp {
            return Err(ApiError::new("entry_overlap"));
        }
    }

    entry.insert("started_at".into(), Value::Text(next_started.clone()));
    if let Some(es) = end_s {
        entry.insert("ended_at".into(), Value::Text(next_ended.clone()));
        entry.insert("duration_minutes".into(), Value::Int((es - start_s) / 60));
        if row_str(&entry, "status") == "open" {
            entry.insert("status".into(), Value::Text("closed".into()));
        }
    }
    if let Some(pid) = json.get("projectId").and_then(JsonValue::as_str) {
        entry.insert("project_id".into(), Value::Text(pid.into()));
    }
    if let Some(note) = json.get("note").and_then(JsonValue::as_str) {
        entry.insert("note".into(), Value::Text(note.into()));
    }
    if let Some(b) = parse_optional_is_overtime(json.get("isOvertime"))? {
        entry.insert("is_overtime".into(), Value::Int(i64::from(b)));
    }
    entry.insert("updated_at".into(), Value::Text(now_iso()));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", entry.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "time_entry.updated",
        "time_entry",
        entry_id,
        JsonValue::obj(vec![
            ("startedAt", JsonValue::from(next_started)),
            ("endedAt", JsonValue::from(next_ended)),
        ]),
    );
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("entry", entry_json(&entry, &[]))]),
    ))
}

// ── Shared helpers for clock, time entries, reimbursements, and change requests ──


pub fn find_open_entry(store: &ledger_store::LedgerStore, user_id: &str) -> Option<Row> {
    store
        .scan_rows("time_entries")
        .ok()?
        .into_iter()
        .find(|r| {
            row_str(r, "user_id") == user_id
                && row_str(r, "status") == "open"
                && row_str(r, "deleted_at").is_empty()
        })
}

pub fn assert_no_overlap(
    store: &ledger_store::LedgerStore,
    user_id: &str,
    started_at: &str,
    ended_at: Option<&str>,
    exclude_id: Option<&str>,
) -> Result<(), ApiError> {
    let entries = store
        .scan_rows("time_entries")
        .map_err(|_| ApiError::new("internal_error"))?;
    for r in entries {
        if row_str(&r, "user_id") != user_id {
            continue;
        }
        if row_str(&r, "status") == "void" || !row_str(&r, "deleted_at").is_empty() {
            continue;
        }
        if exclude_id == Some(row_str(&r, "id")) {
            continue;
        }
        let rs = row_str(&r, "started_at");
        let re = row_str(&r, "ended_at");
        let overlaps = match (ended_at, re.is_empty()) {
            // Both open: already caught by already_clocked_in, but still overlapping
            (None, true) => true,
            // New open [started_at, inf) vs existing closed [rs, re)
            (None, false) => re > started_at,
            // New closed [started_at, end) vs existing open [rs, inf)
            (Some(end), true) => end > rs,
            // Both closed: [started_at, end) vs [rs, re)
            (Some(end), false) => started_at < re && end > rs,
        };
        if overlaps {
            return Err(ApiError::new("entry_overlap"));
        }
    }
    Ok(())
}

pub fn parse_photo_ids(raw: Option<&JsonValue>) -> Result<Vec<String>, ApiError> {
    let Some(val) = raw else {
        return Ok(Vec::new());
    };
    if val.is_null() {
        return Ok(Vec::new());
    }
    let JsonValue::Array(arr) = val else {
        return Err(ApiError::validation("photoIds"));
    };
    if arr.len() > 3 {
        return Err(ApiError::validation("photoIds"));
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or_else(|| ApiError::validation("photoIds"))?;
        if seen.insert(s.to_string()) {
            out.push(s.to_string());
        }
    }
    Ok(out)
}

pub fn attach_entry_photos(
    state: &AppState,
    store: &mut ledger_store::LedgerStore,
    entry_id: &str,
    user_id: &str,
    photo_ids: &[String],
) -> Result<(), ApiError> {
    if photo_ids.is_empty() {
        return Ok(());
    }
    for fid in photo_ids {
        let Some(f) = store
            .get_row("files", &[Value::Text(fid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
        else {
            return Err(ApiError::validation("photoIds"));
        };
        if row_str(&f, "owner_user_id") != user_id {
            return Err(ApiError::validation("photoIds"));
        }
    }
    let existing = store
        .query_index_eq(
            "time_entry_photos",
            "photos_entry_idx",
            &[Value::Text(entry_id.into())],
        )
        .unwrap_or_default();
    let now = now_iso();
    let mut tx = store.begin_write();
    for (order, fid) in (existing.len() as i64..).zip(photo_ids.iter()) {
        let mut p = Row::new();
        p.insert("id".into(), Value::Text(new_id()));
        p.insert("time_entry_id".into(), Value::Text(entry_id.into()));
        p.insert("file_id".into(), Value::Text(fid.clone()));
        p.insert("sort_order".into(), Value::Int(order));
        p.insert("created_at".into(), Value::Text(now.clone()));
        tx.put_row("time_entry_photos", p)
            .map_err(|_| ApiError::new("internal_error"))?;
    }
    tx.commit().map_err(|_| ApiError::new("internal_error"))?;
    state.sync_wal_len();
    Ok(())
}

fn opt_str_or_null(s: &str) -> JsonValue {
    if s.is_empty() {
        JsonValue::Null
    } else {
        JsonValue::from(s)
    }
}

fn latest_cr_for(
    store: &ledger_store::LedgerStore,
    target_kind: &str,
    target_id: &str,
) -> JsonValue {
    let mut matches: Vec<Row> = store
        .scan_rows("change_requests")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| {
            let tk = {
                let k = row_str(r, "target_kind");
                if k.is_empty() { "time_entry" } else { k }
            };
            let tid = {
                let t = row_str(r, "target_id");
                if t.is_empty() { row_str(r, "time_entry_id") } else { t }
            };
            tk == target_kind && tid == target_id
        })
        .collect();
    matches.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });
    match matches.first() {
        None => JsonValue::Null,
        Some(cr) => {
            let op = {
                let o = row_str(cr, "op");
                if o.is_empty() { "update" } else { o }
            };
            JsonValue::obj(vec![
                ("id", JsonValue::from(row_str(cr, "id"))),
                ("op", JsonValue::from(op)),
                ("status", JsonValue::from(row_str(cr, "status"))),
                ("createdAt", JsonValue::from(row_str(cr, "created_at"))),
                ("decidedAt", opt_str_or_null(row_str(cr, "decided_at"))),
                ("reviewNote", opt_str_or_null(row_str(cr, "review_note"))),
            ])
        }
    }
}

fn has_pending_cr(
    store: &ledger_store::LedgerStore,
    target_kind: &str,
    target_id: &str,
) -> bool {
    store
        .scan_rows("change_requests")
        .unwrap_or_default()
        .into_iter()
        .any(|r| {
            let tk = {
                let k = row_str(&r, "target_kind");
                if k.is_empty() { "time_entry" } else { k }
            };
            let tid = {
                let t = row_str(&r, "target_id");
                if t.is_empty() { row_str(&r, "time_entry_id") } else { t }
            };
            tk == target_kind && tid == target_id && row_str(&r, "status") == "pending"
        })
}

pub fn entry_json_with_store(store: &ledger_store::LedgerStore, row: &Row) -> JsonValue {
    let id = row_str(row, "id");
    let pid = row_str(row, "project_id");
    let project_name = if pid.is_empty() {
        JsonValue::Null
    } else {
        store
            .get_row("projects", &[Value::Text(pid.into())])
            .ok()
            .flatten()
            .map(|p| JsonValue::from(row_str(&p, "name")))
            .unwrap_or(JsonValue::Null)
    };

    let mut photo_rows = store
        .query_index_eq(
            "time_entry_photos",
            "photos_entry_idx",
            &[Value::Text(id.into())],
        )
        .unwrap_or_default();
    photo_rows.sort_by_key(|r| row_i64(r, "sort_order").unwrap_or(0));

    let mut photos = Vec::with_capacity(photo_rows.len());
    let mut photo_ids = Vec::with_capacity(photo_rows.len());
    for pr in photo_rows {
        let fid = row_str(&pr, "file_id").to_string();
        if fid.is_empty() {
            continue;
        }
        photo_ids.push(JsonValue::from(fid.as_str()));
        let frow = store.get_row("files", &[Value::Text(fid.clone())]).ok().flatten();
        let mime = frow
            .as_ref()
            .map(|f| {
                let m = row_str(f, "mime_type");
                if m.is_empty() { row_str(f, "mime").to_string() } else { m.to_string() }
            })
            .unwrap_or_else(|| "application/octet-stream".into());
        let size = frow
            .as_ref()
            .and_then(|f| row_i64(f, "size_bytes").or_else(|| row_i64(f, "byte_size")))
            .unwrap_or(0);
        photos.push(JsonValue::obj(vec![
            ("id", JsonValue::from(fid)),
            ("mime", JsonValue::from(mime)),
            ("sizeBytes", JsonValue::Int(size)),
        ]));
    }

    let started = row_str(row, "started_at");
    let ended = row_str(row, "ended_at");
    let duration_minutes = match (parse_iso_unix(started), parse_iso_unix(ended)) {
        (Some(s), Some(e)) if !ended.is_empty() && e >= s => JsonValue::Int((e - s) / 60),
        _ => JsonValue::Null,
    };
    let status = if !row_str(row, "deleted_at").is_empty() || row_str(row, "status") == "void" {
        "void"
    } else if !row_str(row, "status").is_empty() {
        row_str(row, "status")
    } else if ended.is_empty() {
        "open"
    } else {
        "closed"
    };
    let source = {
        let s = row_str(row, "source");
        if s.is_empty() { "clock" } else { s }
    };
    let created_at = row_str(row, "created_at");
    let updated_at = {
        let u = row_str(row, "updated_at");
        if u.is_empty() { created_at } else { u }
    };

    JsonValue::obj(vec![
        ("id", JsonValue::from(id)),
        ("userId", JsonValue::from(row_str(row, "user_id"))),
        ("startedAt", JsonValue::from(started)),
        ("endedAt", opt_str_or_null(ended)),
        ("durationMinutes", duration_minutes),
        ("project", opt_str_or_null(row_str(row, "project"))),
        ("note", opt_str_or_null(row_str(row, "note"))),
        ("isOvertime", JsonValue::Bool(row_bool(row, "is_overtime"))),
        ("status", JsonValue::from(status)),
        ("source", JsonValue::from(source)),
        ("version", JsonValue::Int(row_i64(row, "version").unwrap_or(1))),
        ("photos", JsonValue::Array(photos)),
        ("photoIds", JsonValue::Array(photo_ids)),
        ("projectId", opt_str_or_null(pid)),
        ("projectName", project_name),
        ("latestChangeRequest", latest_cr_for(store, "time_entry", id)),
        ("createdAt", JsonValue::from(created_at)),
        ("updatedAt", JsonValue::from(updated_at)),
    ])
}

pub fn reimbursement_json_with_store(store: &ledger_store::LedgerStore, row: &Row) -> JsonValue {
    let id = row_str(row, "id");
    let receipt_ids = read_receipt_ids(row);
    let mut receipts_arr: Vec<JsonValue> = Vec::with_capacity(receipt_ids.len());
    for fid in &receipt_ids {
        let (mime, sz) = store
            .get_row("files", &[Value::Text(fid.clone())])
            .ok()
            .flatten()
            .map(|f| {
                let m = {
                    let mt = row_str(&f, "mime_type");
                    if mt.is_empty() { row_str(&f, "mime") } else { mt }
                };
                let sz = row_i64(&f, "size_bytes")
                    .or_else(|| row_i64(&f, "byte_size"))
                    .unwrap_or(0);
                (m.to_string(), sz)
            })
            .unwrap_or_else(|| (String::new(), 0));
        receipts_arr.push(JsonValue::obj(vec![
            ("id", JsonValue::from(fid.as_str())),
            ("mime", JsonValue::from(mime.as_str())),
            ("sizeBytes", JsonValue::Int(sz)),
        ]));
    }
    let first_id = receipt_ids.first().map(String::as_str).unwrap_or("");
    let first_receipt = if first_id.is_empty() {
        JsonValue::Null
    } else {
        store
            .get_row("files", &[Value::Text(first_id.into())])
            .ok()
            .flatten()
            .map(|f| {
                let m = {
                    let mt = row_str(&f, "mime_type");
                    if mt.is_empty() { row_str(&f, "mime") } else { mt }
                };
                let sz = row_i64(&f, "size_bytes")
                    .or_else(|| row_i64(&f, "byte_size"))
                    .unwrap_or(0);
                JsonValue::obj(vec![
                    ("mime", JsonValue::from(m)),
                    ("sizeBytes", JsonValue::Int(sz)),
                ])
            })
            .unwrap_or(JsonValue::Null)
    };
    let receipt_ids_json: Vec<JsonValue> = receipt_ids
        .iter()
        .map(|fid| JsonValue::from(fid.as_str()))
        .collect();
    let expense_date = {
        let ed = row_str(row, "expense_date");
        if ed.is_empty() { row_str(row, "incurred_on") } else { ed }
    };
    let category = {
        let c = row_str(row, "category");
        if c.is_empty() { "other" } else { c }
    };
    let status = {
        let s = row_str(row, "status");
        if s.is_empty() { "submitted" } else { s }
    };

    JsonValue::obj(vec![
        ("id", JsonValue::from(id)),
        ("userId", JsonValue::from(row_str(row, "user_id"))),
        ("amountMinor", JsonValue::Int(row_i64(row, "amount_minor").unwrap_or(0))),
        ("currency", JsonValue::from(row_str(row, "currency"))),
        ("expenseDate", JsonValue::from(expense_date)),
        ("incurredOn", JsonValue::from(expense_date)),
        ("description", JsonValue::from(row_str(row, "description"))),
        ("receiptFileId", opt_str_or_null(first_id)),
        ("receiptFileIds", JsonValue::Array(receipt_ids_json)),
        ("category", JsonValue::from(category)),
        ("receipt", first_receipt),
        ("receipts", JsonValue::Array(receipts_arr)),
        ("status", JsonValue::from(status)),
        ("decidedBy", opt_str_or_null(row_str(row, "decided_by"))),
        ("decidedAt", opt_str_or_null(row_str(row, "decided_at"))),
        ("decisionNote", opt_str_or_null(row_str(row, "decision_note"))),
        ("version", JsonValue::Int(row_i64(row, "version").unwrap_or(1))),
        ("latestChangeRequest", latest_cr_for(store, "reimbursement", id)),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
    ])
}

fn cr_requester_id(row: &Row) -> &str {
    let r = row_str(row, "requester_id");
    if !r.is_empty() {
        return r;
    }
    let r2 = row_str(row, "requester_user_id");
    if !r2.is_empty() {
        return r2;
    }
    row_str(row, "user_id")
}

pub fn change_request_json_full(row: &Row) -> JsonValue {
    let target_kind = {
        let k = row_str(row, "target_kind");
        if k.is_empty() { "time_entry" } else { k }
    };
    let target_id = {
        let t = row_str(row, "target_id");
        if t.is_empty() { row_str(row, "time_entry_id") } else { t }
    };
    let requester_id = cr_requester_id(row);
    let op = {
        let o = row_str(row, "op");
        if o.is_empty() { "update" } else { o }
    };
    let proposed_diff = {
        let raw = {
            let p = row_str(row, "proposed_diff");
            if p.is_empty() { row_str(row, "proposed_diff_json") } else { p }
        };
        if raw.is_empty() {
            JsonValue::obj(vec![])
        } else {
            parse_json(raw).unwrap_or_else(|_| JsonValue::obj(vec![]))
        }
    };
    let applied_before = {
        let raw = row_str(row, "applied_before");
        if raw.is_empty() {
            JsonValue::Null
        } else {
            parse_json(raw).unwrap_or(JsonValue::Null)
        }
    };
    let applied_after = {
        let raw = row_str(row, "applied_after");
        if raw.is_empty() {
            JsonValue::Null
        } else {
            parse_json(raw).unwrap_or(JsonValue::Null)
        }
    };

    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("requesterId", JsonValue::from(requester_id)),
        ("targetKind", JsonValue::from(target_kind)),
        ("targetId", JsonValue::from(target_id)),
        ("timeEntryId", JsonValue::from(target_id)),
        ("op", JsonValue::from(op)),
        ("proposedDiff", proposed_diff),
        ("baseVersion", JsonValue::Int(row_i64(row, "base_version").unwrap_or(1))),
        ("reason", JsonValue::from(row_str(row, "reason"))),
        ("status", JsonValue::from(row_str(row, "status"))),
        ("reviewerId", opt_str_or_null(row_str(row, "reviewer_id"))),
        ("reviewNote", opt_str_or_null(row_str(row, "review_note"))),
        ("appliedBefore", applied_before),
        ("appliedAfter", applied_after),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        ("decidedAt", opt_str_or_null(row_str(row, "decided_at"))),
    ])
}

// ── Time entry read / self-void / admin endpoints ──

pub fn get_time_entries(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let status_filter = req.query.get("status").map(String::as_str);
    if let Some(st) = status_filter {
        if !matches!(st, "open" | "closed" | "void") {
            return Err(ApiError::validation("status"));
        }
    }
    let scoped_uid =
        crate::routes::common::scope_user_id(&authed.user, req.query.get("userId").map(String::as_str))?;
    let (from_opt, to_opt) = crate::routes::common::parse_date_range(
        req.query.get("from").map(String::as_str),
        req.query.get("to").map(String::as_str),
        false,
    )?;
    let limit = crate::routes::common::parse_limit(req.query.get("limit").map(String::as_str))?;
    let cursor = crate::routes::common::decode_cursor(req.query.get("cursor").map(String::as_str))?;

    let store = state.lock_store();
    let role = row_str(&authed.user, "role");
    let uid = row_str(&authed.user, "id");
    let project_filter = match req.query.get("projectId").map(String::as_str) {
        None => None,
        Some("none") => Some(None),
        Some(pid) => {
            if role != "admin" && !crate::routes::projects::is_member_assigned(&store, uid, pid) {
                return Err(ApiError::new("project_not_assigned"));
            }
            Some(Some(pid.to_string()))
        }
    };

    let tz = crate::routes::common::ledger_timezone(&store);
    let from_ts = from_opt
        .as_deref()
        .and_then(|d| crate::time::local_midnight_utc(d, &tz))
        .map(crate::time::format_iso);
    let to_ts = to_opt
        .as_deref()
        .and_then(|d| crate::time::add_days(d, 1))
        .and_then(|d| crate::time::local_midnight_utc(&d, &tz))
        .map(crate::time::format_iso);

    let mut rows: Vec<Row> = store
        .scan_rows("time_entries")
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .filter(|r| {
            if let Some(ref want_uid) = scoped_uid {
                if row_str(r, "user_id") != want_uid.as_str() {
                    return false;
                }
            }
            let st = if !row_str(r, "deleted_at").is_empty() || row_str(r, "status") == "void" {
                "void"
            } else if !row_str(r, "status").is_empty() {
                row_str(r, "status")
            } else if row_str(r, "ended_at").is_empty() {
                "open"
            } else {
                "closed"
            };
            match status_filter {
                Some(want) => {
                    if st != want {
                        return false;
                    }
                }
                None => {
                    if st == "void" {
                        return false;
                    }
                }
            }
            if let Some(ref pf) = project_filter {
                let rpid = row_str(r, "project_id");
                match pf {
                    None => {
                        if !rpid.is_empty() {
                            return false;
                        }
                    }
                    Some(want_pid) => {
                        if rpid != want_pid.as_str() {
                            return false;
                        }
                    }
                }
            }
            let started = row_str(r, "started_at");
            let ended = row_str(r, "ended_at");
            if let Some(ref f) = from_ts {
                if !ended.is_empty() && ended <= f.as_str() {
                    return false;
                }
                if ended.is_empty() && started < f.as_str() {
                    return false;
                }
            }
            if let Some(ref t) = to_ts {
                if started >= t.as_str() {
                    return false;
                }
            }
            if let Some((ref ck, ref cid)) = cursor {
                let rid = row_str(r, "id");
                if !(started < ck.as_str() || (started == ck.as_str() && rid < cid.as_str())) {
                    return false;
                }
            }
            true
        })
        .collect();

    rows.sort_by(|a, b| {
        row_str(b, "started_at")
            .cmp(row_str(a, "started_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });

    let has_more = rows.len() > limit;
    rows.truncate(limit);
    let next_cursor = if has_more {
        rows.last().map(|r| {
            crate::routes::common::encode_cursor(row_str(r, "started_at"), row_str(r, "id"))
        })
    } else {
        None
    };

    let items: Vec<JsonValue> = rows
        .iter()
        .map(|r| entry_json_with_store(&store, r))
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

pub fn get_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let store = state.lock_store();
    let row = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if !crate::routes::common::can_read(&authed.user, row_str(&row, "user_id")) {
        return Err(ApiError::new("not_found"));
    }
    Ok(Response::json(200, &entry_json_with_store(&store, &row)))
}

/// Soft-delete a live time entry (`DELETE /api/time-entries/:id`).
/// - Admins can delete any user's entry; regular members can delete only their own.
/// - Archived projects remain read-only (`409 project_archived`).
/// - Entries with a pending change request return `409 change_request_pending`.
pub fn delete_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    let is_admin = row_str(&authed.user, "role") == "admin";

    let mut store = state.lock_store();
    let row = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    let owner_id = row_str(&row, "user_id").to_string();
    if !is_admin && owner_id != uid {
        return Err(ApiError::new("not_found"));
    }
    if row_str(&row, "status") == "void" || !row_str(&row, "deleted_at").is_empty() {
        return Err(ApiError::new("not_found"));
    }
    let pid = row_str(&row, "project_id");
    if !pid.is_empty() {
        if let Some(proj) = store
            .get_row("projects", &[Value::Text(pid.into())])
            .map_err(|_| ApiError::new("internal_error"))?
        {
            if !row_str(&proj, "archived_at").is_empty() {
                return Err(ApiError::new("project_archived"));
            }
        }
    }
    if has_pending_cr(&store, "time_entry", entry_id) {
        return Err(ApiError::new("change_request_pending"));
    }

    let cur_ver = row_i64(&row, "version").unwrap_or(1);
    let now = now_iso();
    let mut next = row;
    next.insert("status".into(), Value::Text("void".into()));
    next.insert("deleted_at".into(), Value::Text(now.clone()));
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let action = if is_admin && owner_id != uid {
        "time_entry.voided"
    } else {
        "time_entry.self_voided"
    };
    state.append_audit(
        &mut store,
        Some(&uid),
        action,
        "time_entry",
        entry_id,
        JsonValue::obj(vec![("status", JsonValue::from("void"))]),
    );

    Ok(Response::json(200, &entry_json_with_store(&store, &next)))
}

pub fn post_self_void_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();

    let mut store = state.lock_store();
    let row = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if row_str(&row, "user_id") != uid {
        return Err(ApiError::new("not_found"));
    }

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let expected_ver = json
        .get("expectedVersion")
        .and_then(JsonValue::as_i64)
        .filter(|&v| v >= 1)
        .ok_or_else(|| ApiError::validation("expectedVersion"))?;

    if row_str(&row, "status") == "void" || !row_str(&row, "deleted_at").is_empty() {
        return Err(ApiError::validation("status"));
    }
    let cur_ver = row_i64(&row, "version").unwrap_or(1);
    if cur_ver != expected_ver {
        return Err(ApiError::new("version_conflict"));
    }
    let pid = row_str(&row, "project_id");
    if !pid.is_empty() {
        if let Some(proj) = store
            .get_row("projects", &[Value::Text(pid.into())])
            .map_err(|_| ApiError::new("internal_error"))?
        {
            if !row_str(&proj, "archived_at").is_empty() {
                return Err(ApiError::new("project_archived"));
            }
        }
    }
    if has_pending_cr(&store, "time_entry", entry_id) {
        return Err(ApiError::new("change_request_pending"));
    }

    let now = now_iso();
    let mut next = row;
    next.insert("status".into(), Value::Text("void".into()));
    next.insert("deleted_at".into(), Value::Text(now.clone()));
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&uid),
        "time_entry.self_voided",
        "time_entry",
        entry_id,
        JsonValue::obj(vec![("status", JsonValue::from("void"))]),
    );

    Ok(Response::json(200, &entry_json_with_store(&store, &next)))
}

pub fn post_admin_time_entry(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;

    let target_uid = json
        .get("userId")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .ok_or_else(|| ApiError::validation("userId"))?;
    let reason = json
        .get("reason")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 500)
        .ok_or_else(|| ApiError::validation("reason"))?;
    let started_raw = json
        .get("startedAt")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("startedAt"))?;
    let ended_raw = json
        .get("endedAt")
        .and_then(JsonValue::as_str)
        .ok_or_else(|| ApiError::validation("endedAt"))?;
    let (start_secs, started_at) = crate::time::parse_utc_iso_to_minute(started_raw)
        .ok_or_else(|| ApiError::validation("startedAt"))?;
    let (end_secs, ended_at) = crate::time::parse_utc_iso_to_minute(ended_raw)
        .ok_or_else(|| ApiError::validation("endedAt"))?;
    if end_secs <= start_secs {
        return Err(ApiError::validation("endedAt"));
    }

    let project_text = json
        .get("project")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let note = json
        .get("note")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let project_id: Option<String> = match json.get("projectId") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(_) => return Err(ApiError::validation("projectId")),
    };
    let is_overtime = parse_optional_is_overtime(json.get("isOvertime"))?.unwrap_or(false);

    let mut store = state.lock_store();
    if store
        .get_row("users", &[Value::Text(target_uid.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .is_none()
    {
        return Err(ApiError::validation("userId"));
    }
    if let Some(ref pid) = project_id {
        if store
            .get_row("projects", &[Value::Text(pid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .is_none()
        {
            return Err(ApiError::validation("projectId"));
        }
    }

    assert_no_overlap(&store, target_uid, &started_at, Some(&ended_at), None)?;

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(target_uid.into()));
    row.insert("started_at".into(), Value::Text(started_at));
    row.insert("ended_at".into(), Value::Text(ended_at));
    row.insert(
        "project".into(),
        project_text.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    row.insert(
        "project_id".into(),
        project_id.map(Value::Text).unwrap_or(Value::Null),
    );
    row.insert(
        "note".into(),
        note.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    row.insert("is_overtime".into(), Value::Int(i64::from(is_overtime)));
    row.insert("status".into(), Value::Text("closed".into()));
    row.insert("source".into(), Value::Text("admin".into()));
    row.insert("version".into(), Value::Int(1));
    row.insert("deleted_at".into(), Value::Null);
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "time_entry.admin_created",
        "time_entry",
        &id,
        JsonValue::obj(vec![
            ("reason", JsonValue::from(reason)),
            ("after", entry_audit_snapshot(&row)),
        ]),
    );

    Ok(Response::json(201, &entry_json_with_store(&store, &row)))
}

pub fn patch_admin_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json.as_object().ok_or_else(|| ApiError::validation("body"))?;

    let reason = obj
        .get("reason")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 500)
        .ok_or_else(|| ApiError::validation("reason"))?;
    let expected_ver = match obj.get("expectedVersion") {
        None => None,
        Some(v) => Some(
            v.as_i64()
                .filter(|&x| x >= 1)
                .ok_or_else(|| ApiError::validation("expectedVersion"))?,
        ),
    };

    let next_is_overtime = parse_optional_is_overtime(obj.get("isOvertime"))?;
    let has_any = obj.contains_key("startedAt")
        || obj.contains_key("endedAt")
        || obj.contains_key("project")
        || obj.contains_key("projectId")
        || obj.contains_key("note")
        || obj.contains_key("isOvertime");
    if !has_any {
        return Err(ApiError::validation("body"));
    }

    let mut store = state.lock_store();
    let row = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if row_str(&row, "status") == "void" || !row_str(&row, "deleted_at").is_empty() {
        return Err(ApiError::validation("status"));
    }
    let cur_ver = row_i64(&row, "version").unwrap_or(1);
    if let Some(ev) = expected_ver {
        if ev != cur_ver {
            return Err(ApiError::new("version_conflict"));
        }
    }

    let next_started = match obj.get("startedAt") {
        None => row_str(&row, "started_at").to_string(),
        Some(v) => {
            let s = v.as_str().ok_or_else(|| ApiError::validation("startedAt"))?;
            let (_, iso) = crate::time::parse_utc_iso_to_minute(s)
                .ok_or_else(|| ApiError::validation("startedAt"))?;
            iso
        }
    };
    let next_ended: Option<String> = match obj.get("endedAt") {
        None => {
            let e = row_str(&row, "ended_at");
            if e.is_empty() { None } else { Some(e.to_string()) }
        }
        Some(JsonValue::Null) => None,
        Some(v) => {
            let s = v.as_str().ok_or_else(|| ApiError::validation("endedAt"))?;
            let (_, iso) = crate::time::parse_utc_iso_to_minute(s)
                .ok_or_else(|| ApiError::validation("endedAt"))?;
            Some(iso)
        }
    };
    if let Some(ref end_iso) = next_ended {
        if end_iso.as_str() <= next_started.as_str() {
            return Err(ApiError::validation("endedAt"));
        }
    }

    let next_project_id: Option<Option<String>> = match obj.get("projectId") {
        None => None,
        Some(JsonValue::Null) => Some(None),
        Some(JsonValue::String(s)) => {
            let trimmed = s.trim();
            if store
                .get_row("projects", &[Value::Text(trimmed.into())])
                .map_err(|_| ApiError::new("internal_error"))?
                .is_none()
            {
                return Err(ApiError::validation("projectId"));
            }
            Some(Some(trimmed.to_string()))
        }
        Some(_) => return Err(ApiError::validation("projectId")),
    };

    assert_no_overlap(
        &store,
        row_str(&row, "user_id"),
        &next_started,
        next_ended.as_deref(),
        Some(entry_id),
    )?;

    let mut next = row.clone();
    next.insert("started_at".into(), Value::Text(next_started));
    next.insert(
        "ended_at".into(),
        next_ended.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    if next_ended.is_some() && row_str(&row, "status") == "open" {
        next.insert("status".into(), Value::Text("closed".into()));
    }
    if let Some(v) = obj.get("project") {
        match v {
            JsonValue::Null => {
                next.insert("project".into(), Value::Null);
            }
            JsonValue::String(s) => {
                let t = s.trim();
                next.insert(
                    "project".into(),
                    if t.is_empty() { Value::Null } else { Value::Text(t.into()) },
                );
            }
            _ => return Err(ApiError::validation("project")),
        }
    }
    if let Some(pid_opt) = next_project_id {
        next.insert(
            "project_id".into(),
            pid_opt.map(Value::Text).unwrap_or(Value::Null),
        );
    }
    if let Some(v) = obj.get("note") {
        match v {
            JsonValue::Null => {
                next.insert("note".into(), Value::Null);
            }
            JsonValue::String(s) => {
                let t = s.trim();
                next.insert(
                    "note".into(),
                    if t.is_empty() { Value::Null } else { Value::Text(t.into()) },
                );
            }
            _ => return Err(ApiError::validation("note")),
        }
    }
    if let Some(b) = next_is_overtime {
        next.insert("is_overtime".into(), Value::Int(i64::from(b)));
    }
    let unchanged = row_str(&next, "started_at") == row_str(&row, "started_at")
        && row_str(&next, "ended_at") == row_str(&row, "ended_at")
        && row_str(&next, "project") == row_str(&row, "project")
        && row_str(&next, "project_id") == row_str(&row, "project_id")
        && row_str(&next, "note") == row_str(&row, "note")
        && row_bool(&next, "is_overtime") == row_bool(&row, "is_overtime");
    if unchanged {
        return Err(ApiError::validation("body"));
    }
    let before_snap = entry_audit_snapshot(&row);
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now_iso()));
    let after_snap = entry_audit_snapshot(&next);

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "time_entry.admin_edited",
        "time_entry",
        entry_id,
        JsonValue::obj(vec![
            ("reason", JsonValue::from(reason)),
            ("before", before_snap),
            ("after", after_snap),
        ]),
    );

    Ok(Response::json(200, &entry_json_with_store(&store, &next)))
}

pub fn post_admin_void_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let reason = json
        .get("reason")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 500)
        .ok_or_else(|| ApiError::validation("reason"))?;

    let mut store = state.lock_store();
    let row = store
        .get_row("time_entries", &[Value::Text(entry_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if row_str(&row, "status") == "void" || !row_str(&row, "deleted_at").is_empty() {
        return Err(ApiError::validation("status"));
    }
    let pid = row_str(&row, "project_id");
    if !pid.is_empty() {
        if let Some(proj) = store
            .get_row("projects", &[Value::Text(pid.into())])
            .map_err(|_| ApiError::new("internal_error"))?
        {
            if !row_str(&proj, "archived_at").is_empty() {
                return Err(ApiError::new("project_archived"));
            }
        }
    }

    let now = now_iso();
    let cur_ver = row_i64(&row, "version").unwrap_or(1);
    let mut next = row;
    next.insert("status".into(), Value::Text("void".into()));
    next.insert("deleted_at".into(), Value::Text(now.clone()));
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "time_entry.voided",
        "time_entry",
        entry_id,
        JsonValue::obj(vec![("reason", JsonValue::from(reason))]),
    );

    Ok(Response::json(200, &entry_json_with_store(&store, &next)))
}

// ── Reimbursements read + change-request alias ──

pub fn get_reimbursements(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let status_filter = req.query.get("status").map(String::as_str);
    if let Some(st) = status_filter {
        if !matches!(st, "submitted" | "approved" | "rejected" | "void") {
            return Err(ApiError::validation("status"));
        }
    }
    let scoped_uid =
        crate::routes::common::scope_user_id(&authed.user, req.query.get("userId").map(String::as_str))?;
    let limit = crate::routes::common::parse_limit(req.query.get("limit").map(String::as_str))?;
    let cursor = crate::routes::common::decode_cursor(req.query.get("cursor").map(String::as_str))?;

    let store = state.lock_store();
    let mut rows: Vec<Row> = store
        .scan_rows("reimbursements")
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .filter(|r| {
            if let Some(ref want_uid) = scoped_uid {
                if row_str(r, "user_id") != want_uid.as_str() {
                    return false;
                }
            }
            let st = {
                let s = row_str(r, "status");
                if s.is_empty() { "submitted" } else { s }
            };
            match status_filter {
                Some(want) => {
                    if st != want {
                        return false;
                    }
                }
                None => {
                    if st == "void" {
                        return false;
                    }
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
        .map(|r| reimbursement_json_with_store(&store, r))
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

pub fn get_reimbursement(
    state: &AppState,
    req: &Request,
    reimb_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let store = state.lock_store();
    let row = store
        .get_row("reimbursements", &[Value::Text(reimb_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    if !crate::routes::common::can_read(&authed.user, row_str(&row, "user_id")) {
        return Err(ApiError::new("not_found"));
    }
    Ok(Response::json(
        200,
        &reimbursement_json_with_store(&store, &row),
    ))
}

/// Alias for `POST /api/reimbursements/:id/change-request` documented in `docs/contract.md`.
pub fn post_reimbursement_change_request(
    state: &AppState,
    req: &Request,
    reimb_id: &str,
) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let mut json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    if let JsonValue::Object(ref mut map) = json {
        map.entry("targetKind".to_string())
            .or_insert_with(|| JsonValue::from("reimbursement"));
        map.entry("targetId".to_string())
            .or_insert_with(|| JsonValue::from(reimb_id));
        map.entry("op".to_string())
            .or_insert_with(|| JsonValue::from("update"));
    }
    let mut forwarded = req.clone();
    forwarded.body = json.to_json_string().into_bytes();
    post_change_request(state, &forwarded)
}

// ── Change requests read / reject / withdraw ──

pub fn get_change_requests(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let status_filter = req.query.get("status").map(String::as_str);
    if let Some(st) = status_filter {
        if !matches!(st, "pending" | "approved" | "rejected" | "withdrawn") {
            return Err(ApiError::validation("status"));
        }
    }
    let kind_filter = req.query.get("targetKind").map(String::as_str);
    if let Some(k) = kind_filter {
        if !matches!(k, "time_entry" | "reimbursement") {
            return Err(ApiError::validation("targetKind"));
        }
    }
    let target_id_filter = req.query.get("targetId").map(String::as_str);
    let scoped_req_id = crate::routes::common::scope_user_id(
        &authed.user,
        req.query.get("requesterId").map(String::as_str),
    )?;
    let limit = crate::routes::common::parse_limit(req.query.get("limit").map(String::as_str))?;
    let cursor = crate::routes::common::decode_cursor(req.query.get("cursor").map(String::as_str))?;

    let store = state.lock_store();
    let mut rows: Vec<Row> = store
        .scan_rows("change_requests")
        .map_err(|_| ApiError::new("internal_error"))?
        .into_iter()
        .filter(|r| {
            let req_id = cr_requester_id(r);
            if let Some(ref want_req) = scoped_req_id {
                if req_id != want_req.as_str() {
                    return false;
                }
            }
            if let Some(want_st) = status_filter {
                if row_str(r, "status") != want_st {
                    return false;
                }
            }
            if let Some(want_k) = kind_filter {
                let tk = {
                    let k = row_str(r, "target_kind");
                    if k.is_empty() { "time_entry" } else { k }
                };
                if tk != want_k {
                    return false;
                }
            }
            if let Some(want_tid) = target_id_filter {
                let tid = {
                    let t = row_str(r, "target_id");
                    if t.is_empty() { row_str(r, "time_entry_id") } else { t }
                };
                if tid != want_tid {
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

    let items: Vec<JsonValue> = rows.iter().map(change_request_json_full).collect();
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

pub fn get_change_request(
    state: &AppState,
    req: &Request,
    cr_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let store = state.lock_store();
    let row = store
        .get_row("change_requests", &[Value::Text(cr_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    let requester_id = cr_requester_id(&row);
    if !crate::routes::common::can_read(&authed.user, requester_id) {
        return Err(ApiError::new("not_found"));
    }
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("changeRequest", change_request_json_full(&row))]),
    ))
}

pub fn post_reject_change_request(
    state: &AppState,
    req: &Request,
    cr_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let note = json
        .get("note")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 500)
        .ok_or_else(|| ApiError::validation("note"))?;

    let reviewer_id = row_str(&authed.user, "id").to_string();
    let mut store = state.lock_store();
    let row = store
        .get_row("change_requests", &[Value::Text(cr_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let requester_id = cr_requester_id(&row);
    if requester_id == reviewer_id {
        return Err(ApiError::new("self_approval_forbidden"));
    }
    if row_str(&row, "status") != "pending" {
        return Err(ApiError::new("change_request_not_pending"));
    }

    let now = now_iso();
    let mut next = row;
    next.insert("status".into(), Value::Text("rejected".into()));
    next.insert("reviewer_id".into(), Value::Text(reviewer_id.clone()));
    next.insert("review_note".into(), Value::Text(note.into()));
    next.insert("decided_at".into(), Value::Text(now));

    {
        let mut tx = store.begin_write();
        tx.put_row("change_requests", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let tk = {
        let k = row_str(&next, "target_kind");
        if k.is_empty() { "time_entry" } else { k }
    };
    let tid = {
        let t = row_str(&next, "target_id");
        if t.is_empty() { row_str(&next, "time_entry_id") } else { t }
    };
    state.append_audit(
        &mut store,
        Some(&reviewer_id),
        "change_request.rejected",
        tk,
        tid,
        JsonValue::obj(vec![
            ("change_request_id", JsonValue::from(cr_id)),
            ("note", JsonValue::from(note)),
        ]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("changeRequest", change_request_json_full(&next))]),
    ))
}

pub fn post_withdraw_change_request(
    state: &AppState,
    req: &Request,
    cr_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();

    let mut store = state.lock_store();
    let row = store
        .get_row("change_requests", &[Value::Text(cr_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let requester_id = cr_requester_id(&row);
    if requester_id != uid {
        return Err(ApiError::new("not_found"));
    }
    if row_str(&row, "status") != "pending" {
        return Err(ApiError::new("change_request_not_pending"));
    }

    let mut next = row;
    next.insert("status".into(), Value::Text("withdrawn".into()));
    next.insert("decided_at".into(), Value::Text(now_iso()));

    {
        let mut tx = store.begin_write();
        tx.put_row("change_requests", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let tk = {
        let k = row_str(&next, "target_kind");
        if k.is_empty() { "time_entry" } else { k }
    };
    let tid = {
        let t = row_str(&next, "target_id");
        if t.is_empty() { row_str(&next, "time_entry_id") } else { t }
    };
    state.append_audit(
        &mut store,
        Some(&uid),
        "change_request.withdrawn",
        tk,
        tid,
        JsonValue::obj(vec![("change_request_id", JsonValue::from(cr_id))]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("changeRequest", change_request_json_full(&next))]),
    ))
}
