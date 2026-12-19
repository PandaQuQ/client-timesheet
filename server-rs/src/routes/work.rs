//! Time entries (clock-in/out & manual), reimbursements, and change-request routes.

use ledger_store::{Row, Value};

use crate::crypto::{new_id, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::positions::assert_charging_fuel_allowed;
use crate::state::{row_i64, row_str, AppState};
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
    row.insert("source".into(), Value::Text("manual".into()));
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
        JsonValue::obj(vec![("startedAt", JsonValue::from(started_at))]),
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
    let receipt_file_id = json
        .get("receiptFileId")
        .and_then(JsonValue::as_str)
        .filter(|s| !s.is_empty());
    assert_charging_fuel_allowed(&store, uid, category, receipt_file_id)?;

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
    row.insert(
        "receipt_file_id".into(),
        receipt_file_id
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
    );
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

    let body = JsonValue::obj(vec![("reimbursement", reimbursement_json(&row))]);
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
            ("reimbursement", reimbursement_json(&updated)),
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
    if let Some(v) = json.get("receiptFileId") {
        match v {
            JsonValue::Null => {
                row.insert("receipt_file_id".into(), Value::Null);
            }
            JsonValue::String(s) if !s.is_empty() => {
                row.insert("receipt_file_id".into(), Value::Text(s.clone()));
            }
            _ => return Err(ApiError::validation("receiptFileId")),
        }
        changed = true;
    }
    if !changed {
        return Err(ApiError::validation("body"));
    }

    let owner_uid = row_str(&row, "user_id").to_string();
    let eff_cat = row_str(&row, "category").to_string();
    let eff_receipt = {
        let r = row_str(&row, "receipt_file_id");
        if r.is_empty() {
            None
        } else {
            Some(r.to_string())
        }
    };
    assert_charging_fuel_allowed(&store, &owner_uid, &eff_cat, eff_receipt.as_deref())?;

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
        "reimbursement.updated",
        "reimbursement",
        id,
        reimbursement_json(&updated),
    );
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("reimbursement", reimbursement_json(&updated))]),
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
        let eff_receipt: Option<String> = match diff.get("receiptFileId") {
            Some(JsonValue::Null) => None,
            Some(JsonValue::String(s)) if !s.is_empty() => Some(s.clone()),
            Some(_) => return Err(ApiError::validation("receiptFileId")),
            None => {
                let cur = row_str(&reimb, "receipt_file_id");
                if cur.is_empty() {
                    None
                } else {
                    Some(cur.to_string())
                }
            }
        };
        assert_charging_fuel_allowed(&store, row_str(&reimb, "user_id"), eff_cat, eff_receipt.as_deref())?;
    } else {
        let _entry = store
            .get_row("time_entries", &[Value::Text(entry_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
    }

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("target_kind".into(), Value::Text(target_kind.into()));
    row.insert("time_entry_id".into(), Value::Text(entry_id.into()));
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
        JsonValue::obj(vec![("timeEntryId", JsonValue::from(entry_id))]),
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
        if let Some(v) = diff.get("receiptFileId") {
            match v {
                JsonValue::Null => {
                    reimb.insert("receipt_file_id".into(), Value::Null);
                }
                JsonValue::String(s) if !s.is_empty() => {
                    reimb.insert("receipt_file_id".into(), Value::Text(s.clone()));
                }
                _ => return Err(ApiError::validation("receiptFileId")),
            }
        }
        if let Some(amt) = diff.get("amountMinor").and_then(JsonValue::as_i64) {
            reimb.insert("amount_minor".into(), Value::Int(amt));
        }
        if let Some(desc) = diff.get("description").and_then(JsonValue::as_str) {
            reimb.insert("description".into(), Value::Text(desc.into()));
        }
        let owner_uid = row_str(&reimb, "user_id").to_string();
        let eff_cat = row_str(&reimb, "category").to_string();
        let eff_receipt = {
            let r = row_str(&reimb, "receipt_file_id");
            if r.is_empty() { None } else { Some(r.to_string()) }
        };
        assert_charging_fuel_allowed(&store, &owner_uid, &eff_cat, eff_receipt.as_deref())?;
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

        if let Some(note) = diff.get("note").and_then(JsonValue::as_str) {
            entry.insert("note".into(), Value::Text(note.into()));
        }
        if let Some(s) = diff.get("startedAt").and_then(JsonValue::as_str) {
            entry.insert("started_at".into(), Value::Text(s.into()));
        }
        if let Some(e) = diff.get("endedAt").and_then(JsonValue::as_str) {
            entry.insert("ended_at".into(), Value::Text(e.into()));
        }
        entry.insert("updated_at".into(), Value::Text(now.clone()));
        cr.insert("status".into(), Value::Text("approved".into()));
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
    state.append_audit(
        &mut store,
        Some(row_str(&authed.user, "id")),
        "change_request.approved",
        "change_request",
        id,
        JsonValue::obj(vec![("timeEntryId", JsonValue::from(entry_id))]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("status", JsonValue::from("approved")),
            ("changeRequest", change_request_json(&updated_cr)),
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

fn reimbursement_json(row: &Row) -> JsonValue {
    let receipt = row_str(row, "receipt_file_id");
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("userId", JsonValue::from(row_str(row, "user_id"))),
        (
            "amountMinor",
            JsonValue::Int(row_i64(row, "amount_minor").unwrap_or(0)),
        ),
        ("currency", JsonValue::from(row_str(row, "currency"))),
        ("category", JsonValue::from(row_str(row, "category"))),
        ("description", JsonValue::from(row_str(row, "description"))),
        ("incurredOn", JsonValue::from(row_str(row, "incurred_on"))),
        (
            "receiptFileId",
            if receipt.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(receipt)
            },
        ),
        ("status", JsonValue::from(row_str(row, "status"))),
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
