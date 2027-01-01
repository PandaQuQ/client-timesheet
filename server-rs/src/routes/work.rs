//! Time entries (clock-in/out & manual), reimbursements, and change-request routes.

use crate::routes::settlements::{assert_not_settled, record_settlement_info};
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
        ids.first().cloned().map(Value::Text).unwrap_or(Value::Null),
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

pub const REIMBURSEMENT_DESCRIPTION_MIN_LEN: usize = 4;
pub const REIMBURSEMENT_DESCRIPTION_MAX_LEN: usize = 500;
pub const REIMBURSEMENT_TRANSPORT_PLACE_MAX_LEN: usize = 120;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReceiptItem {
    pub file_id: String,
    pub kind: String,
}

pub fn is_valid_transport_mode(s: &str) -> bool {
    matches!(
        s,
        "train"
            | "flight"
            | "taxi"
            | "bus"
            | "subway"
            | "ferry"
            | "car_rental"
            | "parking"
            | "toll"
            | "fuel"
            | "other"
    )
}

pub fn is_valid_receipt_kind(s: &str) -> bool {
    matches!(s, "invoice" | "platform_screenshot" | "general")
}

/// Localized Chinese display label for a reimbursement category (for Excel exports).
pub fn reimbursement_category_label_zh(cat: &str) -> &'static str {
    match cat {
        "transport" => "交通",
        "meals" => "餐饮",
        "lodging" => "住宿",
        "supplies" => "临时采购/办公用品",
        "charging" => "充电",
        "fuel" => "加油",
        _ => "其他",
    }
}

/// Localized Chinese display label for a reimbursement status (for Excel exports).
pub fn reimbursement_status_label_zh(status: &str) -> &'static str {
    match status {
        "approved" => "已批准",
        "submitted" | "pending" => "待审批",
        "rejected" => "已驳回",
        "draft" => "草稿",
        _ => "未知",
    }
}

/// Human-readable receipt count & slot breakdown for Excel exports.
pub fn format_receipt_slot_summary(
    invoice_count: usize,
    platform_count: usize,
    general_count: usize,
) -> String {
    let total = invoice_count + platform_count + general_count;
    if total == 0 {
        return "0 份".to_string();
    }
    let mut parts = Vec::new();
    if invoice_count > 0 {
        parts.push(format!("Invoice {invoice_count}"));
    }
    if platform_count > 0 {
        parts.push(format!("平台截图 {platform_count}"));
    }
    if general_count > 0 {
        parts.push(format!("常规凭证 {general_count}"));
    }
    format!("共 {total} 份（{}）", parts.join(" / "))
}

pub fn transport_mode_label_zh(mode: &str) -> &'static str {
    match mode {
        "train" => "火车",
        "flight" => "机票",
        "taxi" => "出租车/网约车",
        "bus" => "大巴/公交",
        "subway" => "地铁",
        "ferry" => "轮渡",
        "car_rental" => "租车",
        "parking" => "停车费",
        "toll" => "过路费",
        "fuel" => "加油费",
        "other" => "其他",
        _ => "",
    }
}

/// Build typed receipt archive path inside export ZIPs (`receipts/R<YYYYMMDD>-<seq>-...`).
pub fn receipt_archive_path(
    ymd: &str,
    seq_num: usize,
    kind: &str,
    idx: usize,
    ext: &str,
) -> String {
    let suffix = crate::zip_xlsx::letter_suffix(idx);
    match kind {
        "invoice" => format!("receipts/R{ymd}-{seq_num:02}-invoice-{suffix}{ext}"),
        "platform_screenshot" => format!("receipts/R{ymd}-{seq_num:02}-platform-{suffix}{ext}"),
        _ => format!("receipts/R{ymd}-{seq_num:02}-{suffix}{ext}"),
    }
}

/// Read typed receipt items from a reimbursement row, falling back to legacy `read_receipt_ids`
/// with `kind = "general"` when `receipt_items_json` is absent.
pub fn read_receipt_items(row: &Row) -> Vec<ReceiptItem> {
    let raw_json = row_str(row, "receipt_items_json");
    if !raw_json.is_empty() {
        if let Ok(JsonValue::Array(arr)) = parse_json(raw_json) {
            let mut out = Vec::new();
            for v in arr {
                let fid = v
                    .get("fileId")
                    .and_then(JsonValue::as_str)
                    .map(str::trim)
                    .unwrap_or("");
                if fid.is_empty() || out.iter().any(|x: &ReceiptItem| x.file_id == fid) {
                    continue;
                }
                let kind = v
                    .get("kind")
                    .and_then(JsonValue::as_str)
                    .filter(|k| is_valid_receipt_kind(k))
                    .unwrap_or("general");
                out.push(ReceiptItem {
                    file_id: fid.to_string(),
                    kind: kind.to_string(),
                });
            }
            if !out.is_empty() {
                return out;
            }
        }
    }
    read_receipt_ids(row)
        .into_iter()
        .map(|file_id| ReceiptItem {
            file_id,
            kind: "general".into(),
        })
        .collect()
}

/// Persist typed receipt items alongside backward-compatible `receipt_file_ids_json` and `receipt_file_id`.
pub fn write_receipt_items(row: &mut Row, items: &[ReceiptItem]) {
    let ids: Vec<String> = items.iter().map(|i| i.file_id.clone()).collect();
    write_receipt_ids(row, &ids);
    if items.is_empty() {
        row.insert("receipt_items_json".into(), Value::Null);
    } else {
        let arr: Vec<JsonValue> = items
            .iter()
            .map(|i| {
                JsonValue::obj(vec![
                    ("fileId", JsonValue::from(i.file_id.as_str())),
                    ("kind", JsonValue::from(i.kind.as_str())),
                ])
            })
            .collect();
        row.insert(
            "receipt_items_json".into(),
            Value::Text(JsonValue::Array(arr).to_json_string()),
        );
    }
}

/// Parse `receiptItems` (preferred), falling back to `receiptFileIds` / `receiptFileId` as `kind="general"`.
pub fn parse_receipt_items_input(json: &JsonValue) -> Result<Option<Vec<ReceiptItem>>, ApiError> {
    if let Some(v) = json.get("receiptItems") {
        if matches!(v, JsonValue::Null) {
            return Ok(Some(Vec::new()));
        }
        let JsonValue::Array(arr) = v else {
            return Err(ApiError::validation("receiptItems"));
        };
        let mut out = Vec::with_capacity(arr.len());
        for item in arr {
            let fid = item
                .get("fileId")
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| ApiError::validation("receiptItems"))?;
            let kind = item
                .get("kind")
                .and_then(JsonValue::as_str)
                .filter(|k| is_valid_receipt_kind(k))
                .ok_or_else(|| ApiError::validation("receiptItems"))?;
            if !out.iter().any(|x: &ReceiptItem| x.file_id == fid) {
                out.push(ReceiptItem {
                    file_id: fid.to_string(),
                    kind: kind.to_string(),
                });
            }
        }
        if out.len() > MAX_REIMBURSEMENT_RECEIPTS {
            return Err(ApiError::validation("receiptItems"));
        }
        return Ok(Some(out));
    }
    if let Some(ids) = parse_receipt_ids_input(json)? {
        return Ok(Some(
            ids.into_iter()
                .map(|file_id| ReceiptItem {
                    file_id,
                    kind: "general".into(),
                })
                .collect(),
        ));
    }
    Ok(None)
}

pub fn validate_reimbursement_description(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    let len = trimmed.chars().count();
    if !(REIMBURSEMENT_DESCRIPTION_MIN_LEN..=REIMBURSEMENT_DESCRIPTION_MAX_LEN).contains(&len) {
        return Err(ApiError::validation("description"));
    }
    Ok(trimmed.to_string())
}

fn validate_transport_place(raw: Option<&str>, field: &'static str) -> Result<String, ApiError> {
    let trimmed = raw.map(str::trim).unwrap_or("");
    let len = trimmed.chars().count();
    if !(1..=REIMBURSEMENT_TRANSPORT_PLACE_MAX_LEN).contains(&len) {
        return Err(ApiError::validation(field));
    }
    Ok(trimmed.to_string())
}

/// Validate and normalize `transportMode` / `transportFrom` / `transportTo` for an effective category.
pub type TransportFieldsTuple = (Option<String>, Option<String>, Option<String>);

pub fn resolve_transport_fields(
    category: &str,
    json: &JsonValue,
    existing: Option<&Row>,
    enforce_transport: bool,
) -> Result<TransportFieldsTuple, ApiError> {
    if category != "transport" {
        return Ok((None, None, None));
    }
    let raw_mode = match json.get("transportMode") {
        Some(JsonValue::String(s)) => Some(s.trim().to_string()),
        Some(JsonValue::Null) => None,
        Some(_) => return Err(ApiError::validation("transportMode")),
        None => existing
            .map(|r| row_str(r, "transport_mode"))
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    };
    let raw_from = match json.get("transportFrom") {
        Some(JsonValue::String(s)) => Some(s.trim().to_string()),
        Some(JsonValue::Null) => None,
        Some(_) => return Err(ApiError::validation("transportFrom")),
        None => existing
            .map(|r| row_str(r, "transport_from"))
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    };
    let raw_to = match json.get("transportTo") {
        Some(JsonValue::String(s)) => Some(s.trim().to_string()),
        Some(JsonValue::Null) => None,
        Some(_) => return Err(ApiError::validation("transportTo")),
        None => existing
            .map(|r| row_str(r, "transport_to"))
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    };
    if !enforce_transport && raw_mode.is_none() && raw_from.is_none() && raw_to.is_none() {
        return Ok((None, None, None));
    }
    let mode = raw_mode
        .filter(|m| is_valid_transport_mode(m))
        .ok_or_else(|| ApiError::validation("transportMode"))?;
    let place = |raw: Option<String>, field: &'static str| -> Result<Option<String>, ApiError> {
        let trimmed = raw.as_deref().map(str::trim).unwrap_or("");
        let optional = mode == "fuel" || (mode == "parking" && field == "transportTo");
        if optional && trimmed.is_empty() {
            return Ok(None);
        }
        validate_transport_place(raw.as_deref(), field).map(Some)
    };
    let from = place(raw_from, "transportFrom")?;
    let to = place(raw_to, "transportTo")?;
    Ok((Some(mode), from, to))
}

pub fn write_transport_fields(
    row: &mut Row,
    mode: Option<&str>,
    from: Option<&str>,
    to: Option<&str>,
) {
    row.insert(
        "transport_mode".into(),
        mode.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    row.insert(
        "transport_from".into(),
        from.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
    row.insert(
        "transport_to".into(),
        to.map(|s| Value::Text(s.into())).unwrap_or(Value::Null),
    );
}

pub fn assert_transport_dual_receipts(
    category: &str,
    items: &[ReceiptItem],
    enforce_transport: bool,
) -> Result<(), ApiError> {
    if category != "transport" || !enforce_transport {
        return Ok(());
    }
    let has_invoice = items.iter().any(|i| i.kind == "invoice");
    let has_platform = items.iter().any(|i| i.kind == "platform_screenshot");
    if !has_invoice || !has_platform {
        return Err(ApiError::validation("receiptItems"));
    }
    Ok(())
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

pub const CHANGE_ATTACHMENT_MAX_FILES: usize = 10;

fn is_image_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/jpeg"
            | "image/png"
            | "image/webp"
            | "image/heic"
            | "image/heif"
            | "image/avif"
            | "image/gif"
            | "image/bmp"
    )
}

fn read_json_str_array(raw: &str) -> Vec<String> {
    if raw.is_empty() {
        return Vec::new();
    }
    match parse_json(raw) {
        Ok(JsonValue::Array(arr)) => arr
            .into_iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .filter(|s| !s.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

fn write_json_str_array(ids: &[String]) -> String {
    JsonValue::Array(ids.iter().map(|s| JsonValue::from(s.as_str())).collect()).to_json_string()
}

pub fn parse_attachment_ids(raw: Option<&JsonValue>) -> Result<Option<Vec<String>>, ApiError> {
    let Some(val) = raw else {
        return Ok(None);
    };
    if val.is_null() {
        return Ok(Some(Vec::new()));
    }
    let JsonValue::Array(arr) = val else {
        return Err(ApiError::validation("attachmentFileIds"));
    };
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or_else(|| ApiError::validation("attachmentFileIds"))?;
        if seen.insert(s.to_string()) {
            out.push(s.to_string());
        }
    }
    if out.len() > CHANGE_ATTACHMENT_MAX_FILES {
        return Err(ApiError::validation("attachmentFileIds"));
    }
    Ok(Some(out))
}

pub fn parse_photo_file_ids_opt(raw: Option<&JsonValue>) -> Result<Option<Vec<String>>, ApiError> {
    let Some(val) = raw else {
        return Ok(None);
    };
    if val.is_null() {
        return Ok(Some(Vec::new()));
    }
    let JsonValue::Array(arr) = val else {
        return Err(ApiError::validation("photoFileIds"));
    };
    let mut seen = std::collections::BTreeSet::new();
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or_else(|| ApiError::validation("photoFileIds"))?;
        if seen.insert(s.to_string()) {
            out.push(s.to_string());
        }
    }
    if out.len() > 3 {
        return Err(ApiError::validation("photoFileIds"));
    }
    Ok(Some(out))
}

pub fn read_entry_photo_ids(store: &ledger_store::LedgerStore, entry_id: &str) -> Vec<String> {
    let mut rows = store
        .query_index_eq(
            "time_entry_photos",
            "photos_entry_idx",
            &[Value::Text(entry_id.into())],
        )
        .unwrap_or_default();
    rows.sort_by_key(|r| row_i64(r, "sort_order").unwrap_or(0));
    rows.into_iter()
        .map(|r| row_str(&r, "file_id").to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn file_mime_of(row: &Row) -> &str {
    let mt = row_str(row, "mime_type");
    if mt.is_empty() {
        row_str(row, "mime")
    } else {
        mt
    }
}

fn file_linked_to_target(
    store: &ledger_store::LedgerStore,
    target_kind: &str,
    target_id: &str,
    file_id: &str,
) -> bool {
    if target_kind == "time_entry" {
        if read_entry_photo_ids(store, target_id)
            .iter()
            .any(|p| p == file_id)
        {
            return true;
        }
    } else if target_kind == "reimbursement" {
        if let Ok(Some(reimb)) = store.get_row("reimbursements", &[Value::Text(target_id.into())]) {
            if read_receipt_ids(&reimb).iter().any(|r| r == file_id) {
                return true;
            }
        }
    }
    if let Ok(revs) = store.query_index_eq(
        "entry_revisions",
        "revisions_target_idx",
        &[
            Value::Text(target_kind.into()),
            Value::Text(target_id.into()),
        ],
    ) {
        if revs.iter().any(|r| {
            read_json_str_array(row_str(r, "attachment_file_ids_json"))
                .iter()
                .any(|a| a == file_id)
        }) {
            return true;
        }
    }
    if let Ok(crs) = store.scan_rows("change_requests") {
        for cr in crs {
            let ck = {
                let k = row_str(&cr, "target_kind");
                if k.is_empty() {
                    "time_entry"
                } else {
                    k
                }
            };
            let cid = {
                let t = row_str(&cr, "target_id");
                if t.is_empty() {
                    row_str(&cr, "time_entry_id")
                } else {
                    t
                }
            };
            if ck == target_kind
                && cid == target_id
                && read_json_str_array(row_str(&cr, "attachment_file_ids_json"))
                    .iter()
                    .any(|a| a == file_id)
            {
                return true;
            }
        }
    }
    false
}

pub fn validate_attachment_files(
    store: &ledger_store::LedgerStore,
    caller_id: &str,
    caller_role: &str,
    target_kind: &str,
    target_id: &str,
    file_ids: &[String],
) -> Result<(), ApiError> {
    if file_ids.len() > CHANGE_ATTACHMENT_MAX_FILES {
        return Err(ApiError::validation("attachmentFileIds"));
    }
    for fid in file_ids {
        let Some(f) = store
            .get_row("files", &[Value::Text(fid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
        else {
            return Err(ApiError::validation("attachmentFileIds"));
        };
        if caller_role != "admin"
            && row_str(&f, "owner_user_id") != caller_id
            && !file_linked_to_target(store, target_kind, target_id, fid)
        {
            return Err(ApiError::validation("attachmentFileIds"));
        }
    }
    Ok(())
}

pub fn validate_photo_files(
    store: &ledger_store::LedgerStore,
    caller_id: &str,
    caller_role: &str,
    entry_id: &str,
    photo_ids: &[String],
) -> Result<(), ApiError> {
    if photo_ids.len() > 3 {
        return Err(ApiError::validation("photoFileIds"));
    }
    let existing = read_entry_photo_ids(store, entry_id);
    for fid in photo_ids {
        let Some(f) = store
            .get_row("files", &[Value::Text(fid.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
        else {
            return Err(ApiError::validation("photoFileIds"));
        };
        if !is_image_mime(file_mime_of(&f)) {
            return Err(ApiError::validation("photoFileIds"));
        }
        if caller_role != "admin"
            && row_str(&f, "owner_user_id") != caller_id
            && !existing.iter().any(|p| p == fid)
        {
            return Err(ApiError::validation("photoFileIds"));
        }
    }
    Ok(())
}

/// v2.6: allow the owner of a time_entry or reimbursement to read files linked to
/// its revisions, change requests, photos, or receipts (e.g. uploaded by an admin).
pub fn user_can_read_linked_file(
    store: &ledger_store::LedgerStore,
    user_id: &str,
    file_id: &str,
) -> bool {
    let target_owned_by = |target_kind: &str, target_id: &str| -> bool {
        let table = if target_kind == "reimbursement" {
            "reimbursements"
        } else {
            "time_entries"
        };
        store
            .get_row(table, &[Value::Text(target_id.into())])
            .ok()
            .flatten()
            .is_some_and(|r| row_str(&r, "user_id") == user_id)
    };

    if let Ok(revs) = store.scan_rows("entry_revisions") {
        for rev in revs {
            if read_json_str_array(row_str(&rev, "attachment_file_ids_json"))
                .iter()
                .any(|a| a == file_id)
                && target_owned_by(row_str(&rev, "target_kind"), row_str(&rev, "target_id"))
            {
                return true;
            }
        }
    }
    if let Ok(crs) = store.scan_rows("change_requests") {
        for cr in crs {
            if read_json_str_array(row_str(&cr, "attachment_file_ids_json"))
                .iter()
                .any(|a| a == file_id)
            {
                let tk = {
                    let k = row_str(&cr, "target_kind");
                    if k.is_empty() {
                        "time_entry"
                    } else {
                        k
                    }
                };
                let tid = {
                    let t = row_str(&cr, "target_id");
                    if t.is_empty() {
                        row_str(&cr, "time_entry_id")
                    } else {
                        t
                    }
                };
                if target_owned_by(tk, tid) {
                    return true;
                }
            }
        }
    }
    if let Ok(photos) = store.scan_rows("time_entry_photos") {
        for p in photos {
            if row_str(&p, "file_id") == file_id
                && target_owned_by("time_entry", row_str(&p, "time_entry_id"))
            {
                return true;
            }
        }
    }
    if let Ok(reimbs) = store.scan_rows("reimbursements") {
        for r in reimbs {
            if row_str(&r, "user_id") == user_id
                && read_receipt_ids(&r).iter().any(|rid| rid == file_id)
            {
                return true;
            }
        }
    }
    false
}

pub fn resolve_attachments(
    store: &ledger_store::LedgerStore,
    file_ids: &[String],
) -> Vec<JsonValue> {
    let mut out = Vec::with_capacity(file_ids.len());
    for fid in file_ids {
        let frow = store
            .get_row("files", &[Value::Text(fid.clone())])
            .ok()
            .flatten();
        let mime = frow
            .as_ref()
            .map(|f| file_mime_of(f).to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| "application/octet-stream".into());
        let size = frow
            .as_ref()
            .and_then(|f| row_i64(f, "size_bytes").or_else(|| row_i64(f, "byte_size")))
            .unwrap_or(0);
        let filename = frow
            .as_ref()
            .map(|f| row_str(f, "filename").to_string())
            .unwrap_or_default();
        let mut fields = vec![
            ("id", JsonValue::from(fid.as_str())),
            ("mime", JsonValue::from(mime)),
            ("sizeBytes", JsonValue::Int(size)),
        ];
        if !filename.is_empty() {
            fields.push(("filename", JsonValue::from(filename)));
        }
        out.push(JsonValue::obj(fields));
    }
    out
}

fn entry_audit_snapshot_with_photos(row: &Row, photo_ids: &[String]) -> JsonValue {
    JsonValue::obj(vec![
        ("startedAt", JsonValue::from(row_str(row, "started_at"))),
        ("endedAt", opt_str_or_null(row_str(row, "ended_at"))),
        ("project", opt_str_or_null(row_str(row, "project"))),
        ("projectId", opt_str_or_null(row_str(row, "project_id"))),
        ("note", opt_str_or_null(row_str(row, "note"))),
        ("isOvertime", JsonValue::Bool(row_bool(row, "is_overtime"))),
        (
            "photoFileIds",
            JsonValue::Array(
                photo_ids
                    .iter()
                    .map(|s| JsonValue::from(s.as_str()))
                    .collect(),
            ),
        ),
        ("status", JsonValue::from(row_str(row, "status"))),
        (
            "version",
            JsonValue::Int(row_i64(row, "version").unwrap_or(1)),
        ),
    ])
}

fn reimbursement_audit_snapshot(row: &Row) -> JsonValue {
    let receipt_items = read_receipt_items(row);
    JsonValue::obj(vec![
        (
            "amountMinor",
            JsonValue::Int(row_i64(row, "amount_minor").unwrap_or(0)),
        ),
        ("currency", JsonValue::from(row_str(row, "currency"))),
        ("category", JsonValue::from(row_str(row, "category"))),
        ("expenseDate", JsonValue::from(row_str(row, "incurred_on"))),
        ("description", JsonValue::from(row_str(row, "description"))),
        (
            "transportMode",
            opt_str_or_null(row_str(row, "transport_mode")),
        ),
        (
            "transportFrom",
            opt_str_or_null(row_str(row, "transport_from")),
        ),
        ("transportTo", opt_str_or_null(row_str(row, "transport_to"))),
        (
            "receiptFileIds",
            JsonValue::Array(
                receipt_items
                    .iter()
                    .map(|i| JsonValue::from(i.file_id.as_str()))
                    .collect(),
            ),
        ),
        (
            "receiptItems",
            JsonValue::Array(
                receipt_items
                    .iter()
                    .map(|i| {
                        JsonValue::obj(vec![
                            ("fileId", JsonValue::from(i.file_id.as_str())),
                            ("kind", JsonValue::from(i.kind.as_str())),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("status", JsonValue::from(row_str(row, "status"))),
    ])
}

struct RevisionInput<'a> {
    target_kind: &'a str,
    target_id: &'a str,
    kind: &'a str,
    actor_user_id: &'a str,
    reason: Option<&'a str>,
    before: &'a JsonValue,
    after: &'a JsonValue,
    attachment_ids: &'a [String],
    change_request_id: Option<&'a str>,
    created_at: &'a str,
}

fn build_revision_row(input: RevisionInput<'_>) -> Row {
    let mut rev = Row::new();
    rev.insert("id".into(), Value::Text(new_id()));
    rev.insert("target_kind".into(), Value::Text(input.target_kind.into()));
    rev.insert("target_id".into(), Value::Text(input.target_id.into()));
    rev.insert("kind".into(), Value::Text(input.kind.into()));
    rev.insert(
        "actor_user_id".into(),
        Value::Text(input.actor_user_id.into()),
    );
    rev.insert(
        "reason".into(),
        input
            .reason
            .filter(|s| !s.is_empty())
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
    );
    rev.insert(
        "before_json".into(),
        Value::Text(input.before.to_json_string()),
    );
    rev.insert(
        "after_json".into(),
        Value::Text(input.after.to_json_string()),
    );
    rev.insert(
        "attachment_file_ids_json".into(),
        Value::Text(write_json_str_array(input.attachment_ids)),
    );
    rev.insert(
        "change_request_id".into(),
        input
            .change_request_id
            .filter(|s| !s.is_empty())
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
    );
    rev.insert("created_at".into(), Value::Text(input.created_at.into()));
    rev
}

pub fn entry_revision_json(store: &ledger_store::LedgerStore, row: &Row) -> JsonValue {
    let actor_uid = row_str(row, "actor_user_id");
    let actor_name = store
        .get_row("users", &[Value::Text(actor_uid.into())])
        .ok()
        .flatten()
        .map(|u| {
            let dn = row_str(&u, "display_name");
            if dn.is_empty() {
                row_str(&u, "email").to_string()
            } else {
                dn.to_string()
            }
        })
        .unwrap_or_else(|| actor_uid.to_string());
    let before = parse_json(row_str(row, "before_json")).unwrap_or_else(|_| JsonValue::obj(vec![]));
    let after = parse_json(row_str(row, "after_json")).unwrap_or_else(|_| JsonValue::obj(vec![]));
    let att_ids = read_json_str_array(row_str(row, "attachment_file_ids_json"));
    let attachments = resolve_attachments(store, &att_ids);
    JsonValue::obj(vec![
        ("id", JsonValue::from(row_str(row, "id"))),
        ("targetKind", JsonValue::from(row_str(row, "target_kind"))),
        ("targetId", JsonValue::from(row_str(row, "target_id"))),
        ("kind", JsonValue::from(row_str(row, "kind"))),
        ("actorUserId", JsonValue::from(actor_uid)),
        ("actorDisplayName", JsonValue::from(actor_name)),
        ("reason", opt_str_or_null(row_str(row, "reason"))),
        ("before", before),
        ("after", after),
        ("attachments", JsonValue::Array(attachments)),
        (
            "changeRequestId",
            opt_str_or_null(row_str(row, "change_request_id")),
        ),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
    ])
}

fn replace_entry_photos_in_tx(
    tx: &mut ledger_store::WriteTx<'_>,
    existing_rows: &[Row],
    entry_id: &str,
    photo_ids: &[String],
    now: &str,
) -> Result<(), ApiError> {
    for old in existing_rows {
        let old_id = row_str(old, "id");
        if !old_id.is_empty() {
            let _ = tx.delete_row("time_entry_photos", &[Value::Text(old_id.into())]);
        }
    }
    for (order, fid) in photo_ids.iter().enumerate() {
        let mut p = Row::new();
        p.insert("id".into(), Value::Text(new_id()));
        p.insert("time_entry_id".into(), Value::Text(entry_id.into()));
        p.insert("file_id".into(), Value::Text(fid.clone()));
        p.insert("sort_order".into(), Value::Int(order as i64));
        p.insert("created_at".into(), Value::Text(now.into()));
        tx.put_row("time_entry_photos", p)
            .map_err(|_| ApiError::new("internal_error"))?;
    }
    Ok(())
}

fn is_project_archived(store: &ledger_store::LedgerStore, project_id: &str) -> bool {
    if project_id.is_empty() {
        return false;
    }
    store
        .get_row("projects", &[Value::Text(project_id.into())])
        .ok()
        .flatten()
        .is_some_and(|p| !row_str(&p, "archived_at").is_empty())
}

fn can_direct_edit_entry(store: &ledger_store::LedgerStore, row: &Row) -> bool {
    if !row_str(row, "deleted_at").is_empty()
        || row_str(row, "status") == "void"
        || !row_str(row, "settled_by_settlement_id").is_empty()
    {
        return false;
    }
    let Some(start_s) = parse_iso_unix(row_str(row, "started_at")) else {
        return false;
    };
    let tz = crate::routes::common::ledger_timezone(store);
    let today = crate::time::local_date_of(crate::time::now_unix_secs(), &tz);
    let work_date = crate::time::local_date_of(start_s, &tz);
    if work_date != today {
        return false;
    }
    if is_project_archived(store, row_str(row, "project_id")) {
        return false;
    }
    !has_pending_cr(store, "time_entry", row_str(row, "id"))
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

    let note = json.get("note").and_then(JsonValue::as_str).unwrap_or("");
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
        project_id
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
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
    let description_raw = json
        .get("description")
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let description = validate_reimbursement_description(description_raw)?;
    let (t_mode, t_from, t_to) = resolve_transport_fields(category, &json, None, true)?;
    let incurred_on = json
        .get("incurredOn")
        .or_else(|| json.get("expenseDate"))
        .and_then(JsonValue::as_str)
        .unwrap_or("");
    let receipt_items = parse_receipt_items_input(&json)?.unwrap_or_default();
    let receipt_ids: Vec<String> = receipt_items.iter().map(|i| i.file_id.clone()).collect();
    assert_reimbursement_receipts_allowed(&store, uid, category, &receipt_ids)?;
    assert_transport_dual_receipts(category, &receipt_items, true)?;

    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("user_id".into(), Value::Text(uid.into()));
    row.insert("amount_minor".into(), Value::Int(amount_minor));
    row.insert("currency".into(), Value::Text(currency.into()));
    row.insert("category".into(), Value::Text(category.into()));
    row.insert("description".into(), Value::Text(description));
    row.insert("incurred_on".into(), Value::Text(incurred_on.into()));
    write_transport_fields(
        &mut row,
        t_mode.as_deref(),
        t_from.as_deref(),
        t_to.as_deref(),
    );
    write_receipt_items(&mut row, &receipt_items);
    row.insert("status".into(), Value::Text("submitted".into()));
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

    let body = JsonValue::obj(vec![(
        "reimbursement",
        reimbursement_json_with_store(&store, &row),
    )]);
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
    let note = json.get("note").and_then(JsonValue::as_str).unwrap_or("");

    let mut store = state.lock_store();
    let mut row = store
        .get_row("reimbursements", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    assert_not_settled(&row, "reimbursement")?;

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
            (
                "reimbursement",
                reimbursement_json_with_store(&store, &updated),
            ),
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
    assert_not_settled(&row, "reimbursement")?;
    let before_snap = reimbursement_audit_snapshot(&row);
    let reason = match json.get("reason") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(r)) => {
            let t = r.trim();
            if t.chars().count() > 500 {
                return Err(ApiError::validation("reason"));
            }
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("reason")),
    };
    let attachment_ids = parse_attachment_ids(json.get("attachmentFileIds"))?;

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
        let d = validate_reimbursement_description(d)?;
        row.insert("description".into(), Value::Text(d));
        changed = true;
    }
    if let Some(v) = json.get("incurredOn").or_else(|| json.get("expenseDate")) {
        let dt = v
            .as_str()
            .ok_or_else(|| ApiError::validation("expenseDate"))?;
        row.insert("incurred_on".into(), Value::Text(dt.into()));
        changed = true;
    }
    let touched_transport_or_receipts = json.get("category").is_some()
        || json.get("transportMode").is_some()
        || json.get("transportFrom").is_some()
        || json.get("transportTo").is_some()
        || json.get("receiptItems").is_some()
        || json.get("receiptFileIds").is_some()
        || json.get("receiptFileId").is_some();
    if let Some(next_items) = parse_receipt_items_input(&json)? {
        write_receipt_items(&mut row, &next_items);
        changed = true;
    }
    if json.get("transportMode").is_some()
        || json.get("transportFrom").is_some()
        || json.get("transportTo").is_some()
        || json.get("category").is_some()
    {
        changed = true;
    }
    let att_ids = attachment_ids.unwrap_or_default();
    if !att_ids.is_empty() {
        validate_attachment_files(
            &store,
            row_str(&authed.user, "id"),
            row_str(&authed.user, "role"),
            "reimbursement",
            id,
            &att_ids,
        )?;
        changed = true;
    }
    if !changed {
        return Err(ApiError::validation("body"));
    }

    let owner_uid = row_str(&row, "user_id").to_string();
    let eff_cat = row_str(&row, "category").to_string();
    let had_v210_transport = !row_str(&row, "transport_mode").is_empty();
    let enforce_transport =
        eff_cat == "transport" && (touched_transport_or_receipts || had_v210_transport);
    let (t_mode, t_from, t_to) =
        resolve_transport_fields(&eff_cat, &json, Some(&row), enforce_transport)?;
    write_transport_fields(
        &mut row,
        t_mode.as_deref(),
        t_from.as_deref(),
        t_to.as_deref(),
    );
    let eff_items = read_receipt_items(&row);
    let eff_receipts: Vec<String> = eff_items.iter().map(|i| i.file_id.clone()).collect();
    assert_reimbursement_receipts_allowed(&store, &owner_uid, &eff_cat, &eff_receipts)?;
    assert_transport_dual_receipts(&eff_cat, &eff_items, enforce_transport)?;

    let now = now_iso();
    row.insert("updated_at".into(), Value::Text(now.clone()));
    let after_snap = reimbursement_audit_snapshot(&row);
    let rev_row = build_revision_row(RevisionInput {
        target_kind: "reimbursement",
        target_id: id,
        kind: "admin_edit",
        actor_user_id: row_str(&authed.user, "id"),
        reason: reason.as_deref(),
        before: &before_snap,
        after: &after_snap,
        attachment_ids: &att_ids,
        change_request_id: None,
        created_at: &now,
    });
    let updated = row.clone();
    {
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("entry_revisions", rev_row)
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
        .get("targetId")
        .or_else(|| json.get("timeEntryId"))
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
    let att_ids = parse_attachment_ids(json.get("attachmentFileIds"))?.unwrap_or_default();
    let caller_role = row_str(&authed.user, "role");
    let mut store = state.lock_store();
    if target_kind == "reimbursement" {
        let reimb = store
            .get_row("reimbursements", &[Value::Text(entry_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        assert_not_settled(&reimb, "reimbursement")?;
        if let Some(v) = diff.get("description") {
            let d = v
                .as_str()
                .ok_or_else(|| ApiError::validation("description"))?;
            validate_reimbursement_description(d)?;
        }
        let eff_cat = diff
            .get("category")
            .and_then(JsonValue::as_str)
            .unwrap_or_else(|| row_str(&reimb, "category"));
        let eff_items = match parse_receipt_items_input(&diff)? {
            Some(items) => items,
            None => read_receipt_items(&reimb),
        };
        let eff_receipts: Vec<String> = eff_items.iter().map(|i| i.file_id.clone()).collect();
        let touched_transport = diff.get("category").is_some()
            || diff.get("transportMode").is_some()
            || diff.get("transportFrom").is_some()
            || diff.get("transportTo").is_some()
            || diff.get("receiptItems").is_some()
            || diff.get("receiptFileIds").is_some()
            || diff.get("receiptFileId").is_some();
        let enforce_transport = eff_cat == "transport"
            && (touched_transport || !row_str(&reimb, "transport_mode").is_empty());
        resolve_transport_fields(eff_cat, &diff, Some(&reimb), enforce_transport)?;
        assert_reimbursement_receipts_allowed(
            &store,
            row_str(&reimb, "user_id"),
            eff_cat,
            &eff_receipts,
        )?;
        assert_transport_dual_receipts(eff_cat, &eff_items, enforce_transport)?;
    } else {
        let entry = store
            .get_row("time_entries", &[Value::Text(entry_id.into())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        assert_not_settled(&entry, "time_entry")?;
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
            if let Some(photo_ids) = parse_photo_file_ids_opt(diff.get("photoFileIds"))? {
                validate_photo_files(&store, uid, caller_role, entry_id, &photo_ids)?;
                if photo_ids != read_entry_photo_ids(&store, entry_id) {
                    changed = true;
                }
            }
            if !att_ids.is_empty() {
                changed = true;
            }
            if !changed {
                return Err(ApiError::validation("body"));
            }
        }
    }

    if !att_ids.is_empty() {
        validate_attachment_files(&store, uid, caller_role, target_kind, entry_id, &att_ids)?;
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
    row.insert(
        "proposed_diff_json".into(),
        Value::Text(diff.to_json_string()),
    );
    row.insert(
        "attachment_file_ids_json".into(),
        Value::Text(write_json_str_array(&att_ids)),
    );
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
            (
                "after",
                JsonValue::obj(vec![
                    ("targetKind", JsonValue::from(target_kind)),
                    ("targetId", JsonValue::from(entry_id)),
                    ("op", JsonValue::from(op)),
                    ("proposedDiff", diff.clone()),
                ]),
            ),
        ]),
    );

    Ok(Response::json(
        201,
        &JsonValue::obj(vec![(
            "changeRequest",
            change_request_json_with_store(&store, &row),
        )]),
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
        if tk.is_empty() {
            "time_entry"
        } else {
            tk
        }
    }
    .to_string();
    let diff = parse_json(row_str(&cr, "proposed_diff_json")).unwrap_or(JsonValue::Null);
    let now = now_iso();

    let updated_cr = if target_kind == "reimbursement" {
        let mut reimb = store
            .get_row("reimbursements", &[Value::Text(entry_id.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        assert_not_settled(&reimb, "reimbursement")?;
        let before_snap = reimbursement_audit_snapshot(&reimb);
        if let Some(cat) = diff.get("category").and_then(JsonValue::as_str) {
            reimb.insert("category".into(), Value::Text(cat.into()));
        }
        if let Some(next_items) = parse_receipt_items_input(&diff)? {
            write_receipt_items(&mut reimb, &next_items);
        }
        if let Some(amt) = diff.get("amountMinor").and_then(JsonValue::as_i64) {
            reimb.insert("amount_minor".into(), Value::Int(amt));
        }
        if let Some(desc) = diff.get("description").and_then(JsonValue::as_str) {
            let clean = validate_reimbursement_description(desc)?;
            reimb.insert("description".into(), Value::Text(clean));
        }
        let owner_uid = row_str(&reimb, "user_id").to_string();
        let eff_cat = row_str(&reimb, "category").to_string();
        let touched_transport = diff.get("category").is_some()
            || diff.get("transportMode").is_some()
            || diff.get("transportFrom").is_some()
            || diff.get("transportTo").is_some()
            || diff.get("receiptItems").is_some()
            || diff.get("receiptFileIds").is_some()
            || diff.get("receiptFileId").is_some();
        let enforce_transport = eff_cat == "transport"
            && (touched_transport || !row_str(&reimb, "transport_mode").is_empty());
        let (t_mode, t_from, t_to) =
            resolve_transport_fields(&eff_cat, &diff, Some(&reimb), enforce_transport)?;
        write_transport_fields(
            &mut reimb,
            t_mode.as_deref(),
            t_from.as_deref(),
            t_to.as_deref(),
        );
        let eff_items = read_receipt_items(&reimb);
        let eff_receipts: Vec<String> = eff_items.iter().map(|i| i.file_id.clone()).collect();
        assert_reimbursement_receipts_allowed(&store, &owner_uid, &eff_cat, &eff_receipts)?;
        assert_transport_dual_receipts(&eff_cat, &eff_items, enforce_transport)?;
        reimb.insert("updated_at".into(), Value::Text(now.clone()));
        let after_snap = reimbursement_audit_snapshot(&reimb);
        let cr_att_ids = read_json_str_array(row_str(&cr, "attachment_file_ids_json"));
        let rev_row = build_revision_row(RevisionInput {
            target_kind: "reimbursement",
            target_id: &entry_id,
            kind: "change_request",
            actor_user_id: cr_requester_id(&cr),
            reason: Some(row_str(&cr, "reason")),
            before: &before_snap,
            after: &after_snap,
            attachment_ids: &cr_att_ids,
            change_request_id: Some(id),
            created_at: &now,
        });
        cr.insert("status".into(), Value::Text("approved".into()));
        cr.insert(
            "reviewer_id".into(),
            Value::Text(row_str(&authed.user, "id").into()),
        );
        cr.insert("decided_at".into(), Value::Text(now.clone()));
        cr.insert(
            "applied_before".into(),
            Value::Text(before_snap.to_json_string()),
        );
        cr.insert(
            "applied_after".into(),
            Value::Text(after_snap.to_json_string()),
        );
        cr.insert("updated_at".into(), Value::Text(now));
        let u = cr.clone();
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", reimb)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("change_requests", cr)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("entry_revisions", rev_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
        u
    } else {
        let mut entry = store
            .get_row("time_entries", &[Value::Text(entry_id.clone())])
            .map_err(|_| ApiError::new("internal_error"))?
            .ok_or_else(|| ApiError::new("not_found"))?;
        assert_not_settled(&entry, "time_entry")?;
        let before_photos = read_entry_photo_ids(&store, &entry_id);
        let before_snap = entry_audit_snapshot_with_photos(&entry, &before_photos);

        if let Some(v) = diff.get("note") {
            match v {
                JsonValue::Null => {
                    entry.insert("note".into(), Value::Null);
                }
                JsonValue::String(s) => {
                    entry.insert("note".into(), Value::Text(s.clone()));
                }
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
                JsonValue::Null => {
                    entry.insert("project".into(), Value::Null);
                }
                JsonValue::String(s) => {
                    let t = s.trim();
                    entry.insert(
                        "project".into(),
                        if t.is_empty() {
                            Value::Null
                        } else {
                            Value::Text(t.into())
                        },
                    );
                }
                _ => {}
            }
        }
        if let Some(v) = diff.get("projectId") {
            match v {
                JsonValue::Null => {
                    entry.insert("project_id".into(), Value::Null);
                }
                JsonValue::String(s) => {
                    let t = s.trim();
                    entry.insert(
                        "project_id".into(),
                        if t.is_empty() {
                            Value::Null
                        } else {
                            Value::Text(t.into())
                        },
                    );
                }
                _ => {}
            }
        }
        if let Some(b) = parse_optional_is_overtime(diff.get("isOvertime"))? {
            entry.insert("is_overtime".into(), Value::Int(i64::from(b)));
        }
        let next_photos_opt = parse_photo_file_ids_opt(diff.get("photoFileIds"))?;
        let existing_photo_rows = if next_photos_opt.is_some() {
            store
                .query_index_eq(
                    "time_entry_photos",
                    "photos_entry_idx",
                    &[Value::Text(entry_id.clone())],
                )
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        let after_photos = next_photos_opt
            .clone()
            .unwrap_or_else(|| before_photos.clone());
        let cur_ver = row_i64(&entry, "version").unwrap_or(1);
        entry.insert("version".into(), Value::Int(cur_ver + 1));
        entry.insert("updated_at".into(), Value::Text(now.clone()));
        let after_snap = entry_audit_snapshot_with_photos(&entry, &after_photos);

        let cr_att_ids = read_json_str_array(row_str(&cr, "attachment_file_ids_json"));
        let rev_row = build_revision_row(RevisionInput {
            target_kind: "time_entry",
            target_id: &entry_id,
            kind: "change_request",
            actor_user_id: cr_requester_id(&cr),
            reason: Some(row_str(&cr, "reason")),
            before: &before_snap,
            after: &after_snap,
            attachment_ids: &cr_att_ids,
            change_request_id: Some(id),
            created_at: &now,
        });
        cr.insert("status".into(), Value::Text("approved".into()));
        cr.insert(
            "reviewer_id".into(),
            Value::Text(row_str(&authed.user, "id").into()),
        );
        cr.insert("decided_at".into(), Value::Text(now.clone()));
        cr.insert(
            "applied_before".into(),
            Value::Text(before_snap.to_json_string()),
        );
        cr.insert(
            "applied_after".into(),
            Value::Text(after_snap.to_json_string()),
        );
        cr.insert("updated_at".into(), Value::Text(now.clone()));
        let u = cr.clone();
        let mut tx = store.begin_write();
        tx.put_row("time_entries", entry)
            .map_err(|_| ApiError::new("internal_error"))?;
        if let Some(ref next_photos) = next_photos_opt {
            replace_entry_photos_in_tx(
                &mut tx,
                &existing_photo_rows,
                &entry_id,
                next_photos,
                &now,
            )?;
        }
        tx.put_row("change_requests", cr)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.put_row("entry_revisions", rev_row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
        u
    };
    let audit_before = {
        let raw = row_str(&updated_cr, "applied_before");
        if raw.is_empty() {
            JsonValue::Null
        } else {
            parse_json(raw).unwrap_or(JsonValue::Null)
        }
    };
    let audit_after = {
        let raw = row_str(&updated_cr, "applied_after");
        if raw.is_empty() {
            JsonValue::Null
        } else {
            parse_json(raw).unwrap_or(JsonValue::Null)
        }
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
            (
                "changeRequest",
                change_request_json_with_store(&store, &updated_cr),
            ),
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

/// v2.6 direct edit of a time entry (`PATCH /api/time-entries/:id`).
/// - Employees can directly edit their own same-day (in `ledgerTimezone`) non-void entries
///   when the project is active and no pending change request exists, without approval.
/// - Admins can directly edit any non-void entry across any date range.
///
/// Both write an immutable `entry_revisions` row and audit log atomically.
pub fn patch_time_entry(
    state: &AppState,
    req: &Request,
    entry_id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let caller_id = row_str(&authed.user, "id");
    let caller_role = row_str(&authed.user, "role");
    let is_admin = caller_role == "admin";

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;

    let reason = match obj.get("reason") {
        None | Some(JsonValue::Null) => None,
        Some(JsonValue::String(r)) => {
            let t = r.trim();
            if t.chars().count() > 500 {
                return Err(ApiError::validation("reason"));
            }
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        }
        Some(_) => return Err(ApiError::validation("reason")),
    };
    let expected_ver = match obj.get("expectedVersion") {
        None | Some(JsonValue::Null) => None,
        Some(v) => Some(
            v.as_i64()
                .filter(|&x| x >= 1)
                .ok_or_else(|| ApiError::validation("expectedVersion"))?,
        ),
    };
    let next_is_overtime = parse_optional_is_overtime(obj.get("isOvertime"))?;
    let next_photos_opt = parse_photo_file_ids_opt(obj.get("photoFileIds"))?;
    let attachment_ids = parse_attachment_ids(obj.get("attachmentFileIds"))?.unwrap_or_default();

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
        return if is_admin {
            Err(ApiError::new("not_found"))
        } else {
            Err(ApiError::validation("targetId"))
        };
    }
    assert_not_settled(&entry, "time_entry")?;

    let cur_ver = row_i64(&entry, "version").unwrap_or(1);
    if let Some(ev) = expected_ver {
        if ev != cur_ver {
            return Err(ApiError::new("version_conflict"));
        }
    }

    let tz = crate::routes::common::ledger_timezone(&store);
    let now_s = crate::time::now_unix_secs();
    let today = crate::time::local_date_of(now_s, &tz);
    let cur_start_s = parse_iso_unix(row_str(&entry, "started_at"))
        .ok_or_else(|| ApiError::new("internal_error"))?;
    let work_date = crate::time::local_date_of(cur_start_s, &tz);

    if !is_admin {
        if work_date != today {
            return Err(ApiError::new("direct_edit_not_allowed"));
        }
        if is_project_archived(&store, row_str(&entry, "project_id")) {
            return Err(ApiError::new("project_archived"));
        }
        if has_pending_cr(&store, "time_entry", entry_id) {
            return Err(ApiError::new("change_request_pending"));
        }
    }

    let (start_s, next_started) = match obj.get("startedAt") {
        None => (cur_start_s, row_str(&entry, "started_at").to_string()),
        Some(v) => {
            let s = v
                .as_str()
                .ok_or_else(|| ApiError::validation("startedAt"))?;
            crate::time::parse_utc_iso_to_minute(s)
                .ok_or_else(|| ApiError::validation("startedAt"))?
        }
    };
    let (end_s, next_ended): (Option<i64>, Option<String>) = match obj.get("endedAt") {
        None => {
            let e = row_str(&entry, "ended_at");
            if e.is_empty() {
                (None, None)
            } else {
                (parse_iso_unix(e), Some(e.to_string()))
            }
        }
        Some(JsonValue::Null) => (None, None),
        Some(v) => {
            let s = v.as_str().ok_or_else(|| ApiError::validation("endedAt"))?;
            let (es, iso) = crate::time::parse_utc_iso_to_minute(s)
                .ok_or_else(|| ApiError::validation("endedAt"))?;
            (Some(es), Some(iso))
        }
    };

    if !is_admin && crate::time::local_date_of(start_s, &tz) != today {
        return Err(ApiError::new("direct_edit_not_allowed"));
    }

    let max_allowed_s = crate::time::floor_minute(now_s) + 60;
    if start_s > max_allowed_s {
        return Err(ApiError::validation("startedAt"));
    }
    if let Some(es) = end_s {
        if es > max_allowed_s || es <= start_s {
            return Err(ApiError::validation("endedAt"));
        }
    }

    let next_project_id: Option<Option<String>> = match obj.get("projectId") {
        None => None,
        Some(JsonValue::Null) => Some(None),
        Some(JsonValue::String(raw_pid)) => {
            let trimmed = raw_pid.trim();
            if trimmed.is_empty() {
                Some(None)
            } else {
                let Some(proj) = store
                    .get_row("projects", &[Value::Text(trimmed.into())])
                    .map_err(|_| ApiError::new("internal_error"))?
                else {
                    return Err(ApiError::validation("projectId"));
                };
                if !is_admin {
                    if !row_str(&proj, "archived_at").is_empty() {
                        return Err(ApiError::new("project_archived"));
                    }
                    let assigned = store
                        .get_row(
                            "project_members",
                            &[Value::Text(trimmed.into()), Value::Text(caller_id.into())],
                        )
                        .map_err(|_| ApiError::new("internal_error"))?
                        .is_some();
                    if !assigned {
                        return Err(ApiError::new("project_not_assigned"));
                    }
                }
                Some(Some(trimmed.to_string()))
            }
        }
        Some(_) => return Err(ApiError::validation("projectId")),
    };

    if let Some(ref pids) = next_photos_opt {
        validate_photo_files(&store, caller_id, caller_role, entry_id, pids)?;
    }
    if !attachment_ids.is_empty() {
        validate_attachment_files(
            &store,
            caller_id,
            caller_role,
            "time_entry",
            entry_id,
            &attachment_ids,
        )?;
    }

    assert_no_overlap(
        &store,
        &owner_uid,
        &next_started,
        next_ended.as_deref(),
        Some(entry_id),
    )?;

    let before_photos = read_entry_photo_ids(&store, entry_id);
    let mut next = entry.clone();
    next.insert("started_at".into(), Value::Text(next_started.clone()));
    next.insert(
        "ended_at".into(),
        next_ended.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    if let Some(es) = end_s {
        next.insert("duration_minutes".into(), Value::Int((es - start_s) / 60));
        if row_str(&entry, "status") == "open" {
            next.insert("status".into(), Value::Text("closed".into()));
        }
    }
    if let Some(v) = obj.get("project") {
        match v {
            JsonValue::Null => {
                next.insert("project".into(), Value::Null);
            }
            JsonValue::String(raw_p) => {
                let t = raw_p.trim();
                next.insert(
                    "project".into(),
                    if t.is_empty() {
                        Value::Null
                    } else {
                        Value::Text(t.into())
                    },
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
            JsonValue::String(raw_n) => {
                let t = raw_n.trim();
                next.insert(
                    "note".into(),
                    if t.is_empty() {
                        Value::Null
                    } else {
                        Value::Text(t.into())
                    },
                );
            }
            _ => return Err(ApiError::validation("note")),
        }
    }
    if let Some(b) = next_is_overtime {
        next.insert("is_overtime".into(), Value::Int(i64::from(b)));
    }

    let photos_changed = next_photos_opt
        .as_ref()
        .is_some_and(|next_p| next_p != &before_photos);
    let fields_unchanged = row_str(&next, "started_at") == row_str(&entry, "started_at")
        && row_str(&next, "ended_at") == row_str(&entry, "ended_at")
        && row_str(&next, "project") == row_str(&entry, "project")
        && row_str(&next, "project_id") == row_str(&entry, "project_id")
        && row_str(&next, "note") == row_str(&entry, "note")
        && row_bool(&next, "is_overtime") == row_bool(&entry, "is_overtime");
    if fields_unchanged && !photos_changed && attachment_ids.is_empty() {
        return Err(ApiError::validation("body"));
    }

    let existing_photo_rows = if next_photos_opt.is_some() {
        store
            .query_index_eq(
                "time_entry_photos",
                "photos_entry_idx",
                &[Value::Text(entry_id.into())],
            )
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let after_photos = next_photos_opt
        .clone()
        .unwrap_or_else(|| before_photos.clone());
    let now = now_iso();
    let before_snap = entry_audit_snapshot_with_photos(&entry, &before_photos);
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now.clone()));
    let after_snap = entry_audit_snapshot_with_photos(&next, &after_photos);

    let rev_kind = if is_admin {
        "admin_edit"
    } else {
        "direct_edit"
    };
    let rev_row = build_revision_row(RevisionInput {
        target_kind: "time_entry",
        target_id: entry_id,
        kind: rev_kind,
        actor_user_id: caller_id,
        reason: reason.as_deref(),
        before: &before_snap,
        after: &after_snap,
        attachment_ids: &attachment_ids,
        change_request_id: None,
        created_at: &now,
    });

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        if let Some(ref next_p) = next_photos_opt {
            replace_entry_photos_in_tx(&mut tx, &existing_photo_rows, entry_id, next_p, &now)?;
        }
        tx.put_row("entry_revisions", rev_row.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let audit_action = if is_admin {
        "time_entry.admin_edited"
    } else {
        "time_entry.self_edited"
    };
    state.append_audit(
        &mut store,
        Some(caller_id),
        audit_action,
        "time_entry",
        entry_id,
        JsonValue::obj(vec![
            ("before", before_snap),
            ("after", after_snap),
            ("reason", opt_str_or_null(reason.as_deref().unwrap_or(""))),
            (
                "attachmentFileIds",
                JsonValue::Array(
                    attachment_ids
                        .iter()
                        .map(|a| JsonValue::from(a.as_str()))
                        .collect(),
                ),
            ),
            ("directEdit", JsonValue::Bool(!is_admin)),
            ("workDate", JsonValue::from(work_date)),
        ]),
    );

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("entry", entry_json_with_store(&store, &next)),
            ("revision", entry_revision_json(&store, &rev_row)),
        ]),
    ))
}

// ── Shared helpers for clock, time entries, reimbursements, and change requests ──

pub fn find_open_entry(store: &ledger_store::LedgerStore, user_id: &str) -> Option<Row> {
    store.scan_rows("time_entries").ok()?.into_iter().find(|r| {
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
                if k.is_empty() {
                    "time_entry"
                } else {
                    k
                }
            };
            let tid = {
                let t = row_str(r, "target_id");
                if t.is_empty() {
                    row_str(r, "time_entry_id")
                } else {
                    t
                }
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
                if o.is_empty() {
                    "update"
                } else {
                    o
                }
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

pub(crate) fn has_pending_cr(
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
                if k.is_empty() {
                    "time_entry"
                } else {
                    k
                }
            };
            let tid = {
                let t = row_str(&r, "target_id");
                if t.is_empty() {
                    row_str(&r, "time_entry_id")
                } else {
                    t
                }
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
        let frow = store
            .get_row("files", &[Value::Text(fid.clone())])
            .ok()
            .flatten();
        let mime = frow
            .as_ref()
            .map(|f| {
                let m = row_str(f, "mime_type");
                if m.is_empty() {
                    row_str(f, "mime").to_string()
                } else {
                    m.to_string()
                }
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
        if s.is_empty() {
            "clock"
        } else {
            s
        }
    };
    let created_at = row_str(row, "created_at");
    let updated_at = {
        let u = row_str(row, "updated_at");
        if u.is_empty() {
            created_at
        } else {
            u
        }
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
        (
            "canDirectEdit",
            JsonValue::Bool(can_direct_edit_entry(store, row)),
        ),
        ("status", JsonValue::from(status)),
        ("source", JsonValue::from(source)),
        (
            "version",
            JsonValue::Int(row_i64(row, "version").unwrap_or(1)),
        ),
        ("photos", JsonValue::Array(photos)),
        ("photoIds", JsonValue::Array(photo_ids)),
        ("projectId", opt_str_or_null(pid)),
        ("projectName", project_name),
        (
            "latestChangeRequest",
            latest_cr_for(store, "time_entry", id),
        ),
        ("settled", JsonValue::Bool(record_settlement_info(row).0)),
        (
            "settledAt",
            record_settlement_info(row)
                .1
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        (
            "settlementId",
            record_settlement_info(row)
                .2
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        ("createdAt", JsonValue::from(created_at)),
        ("updatedAt", JsonValue::from(updated_at)),
    ])
}

pub fn reimbursement_json_with_store(store: &ledger_store::LedgerStore, row: &Row) -> JsonValue {
    let id = row_str(row, "id");
    let receipt_items = read_receipt_items(row);
    let mut receipts_arr: Vec<JsonValue> = Vec::with_capacity(receipt_items.len());
    for item in &receipt_items {
        let (mime, sz) = store
            .get_row("files", &[Value::Text(item.file_id.clone())])
            .ok()
            .flatten()
            .map(|f| {
                let m = {
                    let mt = row_str(&f, "mime_type");
                    if mt.is_empty() {
                        row_str(&f, "mime")
                    } else {
                        mt
                    }
                };
                let sz = row_i64(&f, "size_bytes")
                    .or_else(|| row_i64(&f, "byte_size"))
                    .unwrap_or(0);
                (m.to_string(), sz)
            })
            .unwrap_or_else(|| (String::new(), 0));
        receipts_arr.push(JsonValue::obj(vec![
            ("id", JsonValue::from(item.file_id.as_str())),
            ("mime", JsonValue::from(mime.as_str())),
            ("sizeBytes", JsonValue::Int(sz)),
            ("kind", JsonValue::from(item.kind.as_str())),
        ]));
    }
    let first_item = receipt_items.first();
    let first_id = first_item.map(|i| i.file_id.as_str()).unwrap_or("");
    let first_receipt = if let Some(first) = first_item {
        store
            .get_row("files", &[Value::Text(first.file_id.clone())])
            .ok()
            .flatten()
            .map(|f| {
                let m = {
                    let mt = row_str(&f, "mime_type");
                    if mt.is_empty() {
                        row_str(&f, "mime")
                    } else {
                        mt
                    }
                };
                let sz = row_i64(&f, "size_bytes")
                    .or_else(|| row_i64(&f, "byte_size"))
                    .unwrap_or(0);
                JsonValue::obj(vec![
                    ("mime", JsonValue::from(m)),
                    ("sizeBytes", JsonValue::Int(sz)),
                    ("kind", JsonValue::from(first.kind.as_str())),
                ])
            })
            .unwrap_or(JsonValue::Null)
    } else {
        JsonValue::Null
    };
    let receipt_ids_json: Vec<JsonValue> = receipt_items
        .iter()
        .map(|i| JsonValue::from(i.file_id.as_str()))
        .collect();
    let expense_date = {
        let ed = row_str(row, "expense_date");
        if ed.is_empty() {
            row_str(row, "incurred_on")
        } else {
            ed
        }
    };
    let category = {
        let c = row_str(row, "category");
        if c.is_empty() {
            "other"
        } else {
            c
        }
    };
    let status = {
        let s = row_str(row, "status");
        if s.is_empty() {
            "submitted"
        } else {
            s
        }
    };

    JsonValue::obj(vec![
        ("id", JsonValue::from(id)),
        ("userId", JsonValue::from(row_str(row, "user_id"))),
        (
            "amountMinor",
            JsonValue::Int(row_i64(row, "amount_minor").unwrap_or(0)),
        ),
        ("currency", JsonValue::from(row_str(row, "currency"))),
        ("expenseDate", JsonValue::from(expense_date)),
        ("incurredOn", JsonValue::from(expense_date)),
        ("description", JsonValue::from(row_str(row, "description"))),
        ("receiptFileId", opt_str_or_null(first_id)),
        ("receiptFileIds", JsonValue::Array(receipt_ids_json)),
        ("category", JsonValue::from(category)),
        (
            "transportMode",
            opt_str_or_null(row_str(row, "transport_mode")),
        ),
        (
            "transportFrom",
            opt_str_or_null(row_str(row, "transport_from")),
        ),
        ("transportTo", opt_str_or_null(row_str(row, "transport_to"))),
        ("receipt", first_receipt),
        ("receipts", JsonValue::Array(receipts_arr)),
        ("status", JsonValue::from(status)),
        ("decidedBy", opt_str_or_null(row_str(row, "decided_by"))),
        ("decidedAt", opt_str_or_null(row_str(row, "decided_at"))),
        (
            "decisionNote",
            opt_str_or_null(row_str(row, "decision_note")),
        ),
        (
            "version",
            JsonValue::Int(row_i64(row, "version").unwrap_or(1)),
        ),
        (
            "latestChangeRequest",
            latest_cr_for(store, "reimbursement", id),
        ),
        ("settled", JsonValue::Bool(record_settlement_info(row).0)),
        (
            "settledAt",
            record_settlement_info(row)
                .1
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
        (
            "settlementId",
            record_settlement_info(row)
                .2
                .map(JsonValue::from)
                .unwrap_or(JsonValue::Null),
        ),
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
        if k.is_empty() {
            "time_entry"
        } else {
            k
        }
    };
    let target_id = {
        let t = row_str(row, "target_id");
        if t.is_empty() {
            row_str(row, "time_entry_id")
        } else {
            t
        }
    };
    let requester_id = cr_requester_id(row);
    let op = {
        let o = row_str(row, "op");
        if o.is_empty() {
            "update"
        } else {
            o
        }
    };
    let proposed_diff = {
        let raw = {
            let p = row_str(row, "proposed_diff");
            if p.is_empty() {
                row_str(row, "proposed_diff_json")
            } else {
                p
            }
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
        (
            "baseVersion",
            JsonValue::Int(row_i64(row, "base_version").unwrap_or(1)),
        ),
        ("reason", JsonValue::from(row_str(row, "reason"))),
        ("status", JsonValue::from(row_str(row, "status"))),
        ("reviewerId", opt_str_or_null(row_str(row, "reviewer_id"))),
        ("reviewNote", opt_str_or_null(row_str(row, "review_note"))),
        ("appliedBefore", applied_before),
        ("appliedAfter", applied_after),
        ("createdAt", JsonValue::from(row_str(row, "created_at"))),
        ("decidedAt", opt_str_or_null(row_str(row, "decided_at"))),
        ("attachments", JsonValue::Array(Vec::new())),
    ])
}

pub fn change_request_json_with_store(store: &ledger_store::LedgerStore, row: &Row) -> JsonValue {
    let mut val = change_request_json_full(row);
    let att_ids = read_json_str_array(row_str(row, "attachment_file_ids_json"));
    let attachments = resolve_attachments(store, &att_ids);
    if let JsonValue::Object(ref mut map) = val {
        map.insert("attachments".into(), JsonValue::Array(attachments));
    }
    val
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
    let scoped_uid = crate::routes::common::scope_user_id(
        &authed.user,
        req.query.get("userId").map(String::as_str),
    )?;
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
    assert_not_settled(&row, "time_entry")?;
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
    assert_not_settled(&row, "time_entry")?;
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
        project_text
            .map(|s| Value::Text(s.into()))
            .unwrap_or(Value::Null),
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
    let obj = json
        .as_object()
        .ok_or_else(|| ApiError::validation("body"))?;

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
    let next_photos_opt = parse_photo_file_ids_opt(obj.get("photoFileIds"))?;
    let attachment_ids = parse_attachment_ids(obj.get("attachmentFileIds"))?.unwrap_or_default();
    let has_any = obj.contains_key("startedAt")
        || obj.contains_key("endedAt")
        || obj.contains_key("project")
        || obj.contains_key("projectId")
        || obj.contains_key("note")
        || obj.contains_key("isOvertime")
        || obj.contains_key("photoFileIds")
        || !attachment_ids.is_empty();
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
    assert_not_settled(&row, "time_entry")?;
    let cur_ver = row_i64(&row, "version").unwrap_or(1);
    if let Some(ev) = expected_ver {
        if ev != cur_ver {
            return Err(ApiError::new("version_conflict"));
        }
    }

    let next_started = match obj.get("startedAt") {
        None => row_str(&row, "started_at").to_string(),
        Some(v) => {
            let s = v
                .as_str()
                .ok_or_else(|| ApiError::validation("startedAt"))?;
            let (_, iso) = crate::time::parse_utc_iso_to_minute(s)
                .ok_or_else(|| ApiError::validation("startedAt"))?;
            iso
        }
    };
    let next_ended: Option<String> = match obj.get("endedAt") {
        None => {
            let e = row_str(&row, "ended_at");
            if e.is_empty() {
                None
            } else {
                Some(e.to_string())
            }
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
                    if t.is_empty() {
                        Value::Null
                    } else {
                        Value::Text(t.into())
                    },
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
                    if t.is_empty() {
                        Value::Null
                    } else {
                        Value::Text(t.into())
                    },
                );
            }
            _ => return Err(ApiError::validation("note")),
        }
    }
    if let Some(b) = next_is_overtime {
        next.insert("is_overtime".into(), Value::Int(i64::from(b)));
    }
    if let Some(ref pids) = next_photos_opt {
        validate_photo_files(
            &store,
            row_str(&authed.user, "id"),
            row_str(&authed.user, "role"),
            entry_id,
            pids,
        )?;
    }
    if !attachment_ids.is_empty() {
        validate_attachment_files(
            &store,
            row_str(&authed.user, "id"),
            row_str(&authed.user, "role"),
            "time_entry",
            entry_id,
            &attachment_ids,
        )?;
    }
    let before_photos = read_entry_photo_ids(&store, entry_id);
    let photos_changed = next_photos_opt
        .as_ref()
        .is_some_and(|next_p| next_p != &before_photos);
    let unchanged = row_str(&next, "started_at") == row_str(&row, "started_at")
        && row_str(&next, "ended_at") == row_str(&row, "ended_at")
        && row_str(&next, "project") == row_str(&row, "project")
        && row_str(&next, "project_id") == row_str(&row, "project_id")
        && row_str(&next, "note") == row_str(&row, "note")
        && row_bool(&next, "is_overtime") == row_bool(&row, "is_overtime");
    if unchanged && !photos_changed && attachment_ids.is_empty() {
        return Err(ApiError::validation("body"));
    }
    let existing_photo_rows = if next_photos_opt.is_some() {
        store
            .query_index_eq(
                "time_entry_photos",
                "photos_entry_idx",
                &[Value::Text(entry_id.into())],
            )
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let after_photos = next_photos_opt
        .clone()
        .unwrap_or_else(|| before_photos.clone());
    let now = now_iso();
    let before_snap = entry_audit_snapshot_with_photos(&row, &before_photos);
    next.insert("version".into(), Value::Int(cur_ver + 1));
    next.insert("updated_at".into(), Value::Text(now.clone()));
    let after_snap = entry_audit_snapshot_with_photos(&next, &after_photos);

    let rev_row = build_revision_row(RevisionInput {
        target_kind: "time_entry",
        target_id: entry_id,
        kind: "admin_edit",
        actor_user_id: row_str(&authed.user, "id"),
        reason: Some(reason),
        before: &before_snap,
        after: &after_snap,
        attachment_ids: &attachment_ids,
        change_request_id: None,
        created_at: &now,
    });

    {
        let mut tx = store.begin_write();
        tx.put_row("time_entries", next.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        if let Some(ref next_p) = next_photos_opt {
            replace_entry_photos_in_tx(&mut tx, &existing_photo_rows, entry_id, next_p, &now)?;
        }
        tx.put_row("entry_revisions", rev_row)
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
    assert_not_settled(&row, "time_entry")?;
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
    let scoped_uid = crate::routes::common::scope_user_id(
        &authed.user,
        req.query.get("userId").map(String::as_str),
    )?;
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
                if s.is_empty() || s == "pending" {
                    "submitted"
                } else {
                    s
                }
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
                    if k.is_empty() {
                        "time_entry"
                    } else {
                        k
                    }
                };
                if tk != want_k {
                    return false;
                }
            }
            if let Some(want_tid) = target_id_filter {
                let tid = {
                    let t = row_str(r, "target_id");
                    if t.is_empty() {
                        row_str(r, "time_entry_id")
                    } else {
                        t
                    }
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

    let items: Vec<JsonValue> = rows
        .iter()
        .map(|r| change_request_json_with_store(&store, r))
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
        &JsonValue::obj(vec![(
            "changeRequest",
            change_request_json_with_store(&store, &row),
        )]),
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
        if k.is_empty() {
            "time_entry"
        } else {
            k
        }
    };
    let tid = {
        let t = row_str(&next, "target_id");
        if t.is_empty() {
            row_str(&next, "time_entry_id")
        } else {
            t
        }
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
        &JsonValue::obj(vec![(
            "changeRequest",
            change_request_json_with_store(&store, &next),
        )]),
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
        if k.is_empty() {
            "time_entry"
        } else {
            k
        }
    };
    let tid = {
        let t = row_str(&next, "target_id");
        if t.is_empty() {
            row_str(&next, "time_entry_id")
        } else {
            t
        }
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
        &JsonValue::obj(vec![(
            "changeRequest",
            change_request_json_with_store(&store, &next),
        )]),
    ))
}

// ── v2.6: read-only revision history endpoints ──

fn list_target_revisions(
    store: &ledger_store::LedgerStore,
    target_kind: &str,
    target_id: &str,
) -> JsonValue {
    let mut rows = store
        .query_index_eq(
            "entry_revisions",
            "revisions_target_idx",
            &[
                Value::Text(target_kind.into()),
                Value::Text(target_id.into()),
            ],
        )
        .unwrap_or_default();
    rows.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });
    let items: Vec<JsonValue> = rows.iter().map(|r| entry_revision_json(store, r)).collect();
    JsonValue::obj(vec![("items", JsonValue::Array(items))])
}

pub fn get_time_entry_revisions(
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
    if row_str(&authed.user, "role") != "admin"
        && row_str(&row, "user_id") != row_str(&authed.user, "id")
    {
        return Err(ApiError::new("not_found"));
    }
    Ok(Response::json(
        200,
        &list_target_revisions(&store, "time_entry", entry_id),
    ))
}

pub fn get_reimbursement_revisions(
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
    if row_str(&authed.user, "role") != "admin"
        && row_str(&row, "user_id") != row_str(&authed.user, "id")
    {
        return Err(ApiError::new("not_found"));
    }
    Ok(Response::json(
        200,
        &list_target_revisions(&store, "reimbursement", reimb_id),
    ))
}
