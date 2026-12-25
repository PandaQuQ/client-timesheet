//! v2.7 multi-user settlement workflow (preview, atomic confirm, list/detail,
//! undo with active-line recomputation, employee `/api/me/settlements` slicing)
//! and streaming ZIP + 5-sheet `.xlsx` archive exports.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::PathBuf;

use ledger_store::{LedgerStore, Row, Value};

use crate::crypto::{new_id, sha256_hex};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::routes::common::{
    decode_cursor, encode_cursor, ledger_timezone, parse_date_range, parse_limit,
};
use crate::routes::pay_rates::{load_pay_rates_map, PayRateRecord};
use crate::routes::work::{
    format_receipt_slot_summary, read_entry_photo_ids, read_receipt_items, receipt_archive_path,
    reimbursement_category_label_zh, reimbursement_status_label_zh, transport_mode_label_zh,
};
use crate::state::{row_bool, row_i64, row_str, AppState};
use crate::template_xlsx::{
    aggregate_month_days, build_employee_monthly_xlsx, parse_year_month, safe_timesheet_filename,
    MonthlyTimesheetInput,
};
use crate::time::{
    day_span, is_valid_date, local_date_of, now_iso_minute, parse_iso_unix, tz_offset_secs_at,
};
use crate::zip_xlsx::{
    build_xlsx, extension_for_file, letter_suffix, XlsxCell, XlsxSheet, ZipStreamWriter,
};

const SETTLEMENT_NOTE_MAX: usize = 500;

/// Returns `(settled, settledAt, settlementId)` derived from a `time_entries` or
/// `reimbursements` row. Missing fields on legacy rows naturally read as unsettled.
pub fn record_settlement_info(row: &Row) -> (bool, Option<String>, Option<String>) {
    let sid = row_str(row, "settled_by_settlement_id");
    if sid.is_empty() {
        (false, None, None)
    } else {
        let sat = row_str(row, "settled_at");
        (
            true,
            if sat.is_empty() {
                None
            } else {
                Some(sat.to_string())
            },
            Some(sid.to_string()),
        )
    }
}

/// Rejects mutations on settled records with `409 record_settled`.
pub fn assert_not_settled(row: &Row, target_kind: &str) -> Result<(), ApiError> {
    let sid = row_str(row, "settled_by_settlement_id");
    if !sid.is_empty() {
        return Err(ApiError::record_settled(
            target_kind,
            row_str(row, "id"),
            sid,
        ));
    }
    Ok(())
}

#[derive(Debug, Clone)]
struct ProjectChoice {
    include_regular: bool,
    include_overtime: bool,
}

#[derive(Debug, Clone, Default)]
struct UserChoice {
    projects: HashMap<Option<String>, ProjectChoice>,
    include_reimbursements: Option<bool>,
}

#[derive(Debug, Clone)]
struct SelectionInput {
    from: String,
    to: String,
    user_ids: Option<HashSet<String>>,
    project_ids: Option<HashSet<String>>,
    include_unassigned_project: bool,
    choices: HashMap<String, UserChoice>,
}

fn parse_string_array_opt(
    val: Option<&JsonValue>,
    field: &str,
) -> Result<Option<HashSet<String>>, ApiError> {
    let Some(v) = val else {
        return Ok(None);
    };
    if matches!(v, JsonValue::Null) {
        return Ok(None);
    }
    let JsonValue::Array(items) = v else {
        return Err(ApiError::validation(field));
    };
    let mut set = HashSet::new();
    for item in items {
        let s = item
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| ApiError::validation(field))?;
        set.insert(s.to_string());
    }
    if set.is_empty() {
        Ok(None)
    } else {
        Ok(Some(set))
    }
}

fn parse_selection_input(
    obj: &JsonValue,
    forced_user_id: Option<&str>,
) -> Result<SelectionInput, ApiError> {
    let from_raw = obj.get("from").and_then(JsonValue::as_str);
    let to_raw = obj.get("to").and_then(JsonValue::as_str);
    let (from_opt, to_opt) = parse_date_range(from_raw, to_raw, true)?;
    let from = from_opt.unwrap();
    let to = to_opt.unwrap();

    let user_ids = if let Some(uid) = forced_user_id {
        let mut s = HashSet::new();
        s.insert(uid.to_string());
        Some(s)
    } else {
        parse_string_array_opt(obj.get("userIds"), "userIds")?
    };

    let project_ids = parse_string_array_opt(obj.get("projectIds"), "projectIds")?;
    let include_unassigned_project = match obj.get("includeUnassignedProject") {
        None | Some(JsonValue::Null) => false,
        Some(JsonValue::Bool(b)) => *b,
        _ => return Err(ApiError::validation("includeUnassignedProject")),
    };

    let mut choices: HashMap<String, UserChoice> = HashMap::new();
    if let Some(raw_choices) = obj.get("choices") {
        if !matches!(raw_choices, JsonValue::Null) {
            let JsonValue::Array(arr) = raw_choices else {
                return Err(ApiError::validation("choices"));
            };
            for c in arr {
                let uid = c
                    .get("userId")
                    .and_then(JsonValue::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| ApiError::validation("choices"))?
                    .to_string();
                let mut uc = UserChoice::default();
                if let Some(inc_r) = c.get("includeReimbursements") {
                    if !matches!(inc_r, JsonValue::Null) {
                        uc.include_reimbursements = Some(
                            inc_r
                                .as_bool()
                                .ok_or_else(|| ApiError::validation("choices"))?,
                        );
                    }
                }
                if let Some(projs) = c.get("projects") {
                    if !matches!(projs, JsonValue::Null) {
                        let JsonValue::Array(parr) = projs else {
                            return Err(ApiError::validation("choices"));
                        };
                        for p in parr {
                            let pid = match p.get("projectId") {
                                Some(JsonValue::Null) | None => None,
                                Some(JsonValue::String(s)) => {
                                    let t = s.trim();
                                    if t.is_empty() {
                                        None
                                    } else {
                                        Some(t.to_string())
                                    }
                                }
                                _ => return Err(ApiError::validation("choices")),
                            };
                            let include_regular = p
                                .get("includeRegular")
                                .and_then(JsonValue::as_bool)
                                .ok_or_else(|| ApiError::validation("choices"))?;
                            let include_overtime = p
                                .get("includeOvertime")
                                .and_then(JsonValue::as_bool)
                                .ok_or_else(|| ApiError::validation("choices"))?;
                            uc.projects.insert(
                                pid,
                                ProjectChoice {
                                    include_regular,
                                    include_overtime,
                                },
                            );
                        }
                    }
                }
                if forced_user_id.is_none_or(|fuid| fuid == uid) {
                    choices.insert(uid, uc);
                }
            }
        }
    }

    Ok(SelectionInput {
        from,
        to,
        user_ids,
        project_ids,
        include_unassigned_project,
        choices,
    })
}

fn parse_optional_text_max(
    val: Option<&JsonValue>,
    field: &str,
    max_len: usize,
) -> Result<Option<String>, ApiError> {
    let Some(v) = val else {
        return Ok(None);
    };
    if matches!(v, JsonValue::Null) {
        return Ok(None);
    }
    let s = v
        .as_str()
        .ok_or_else(|| ApiError::validation(field))?
        .trim();
    if s.chars().count() > max_len {
        return Err(ApiError::validation(field));
    }
    if s.is_empty() {
        Ok(None)
    } else {
        Ok(Some(s.to_string()))
    }
}

fn read_json_str_array(raw: &str) -> Vec<String> {
    if raw.is_empty() {
        return Vec::new();
    }
    let Ok(JsonValue::Array(items)) = parse_json(raw) else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|v| v.as_str().map(str::to_string))
        .filter(|s| !s.is_empty())
        .collect()
}

fn user_display_name(users: &HashMap<String, Row>, uid: &str) -> String {
    users
        .get(uid)
        .map(|u| {
            let n = row_str(u, "display_name");
            if n.is_empty() {
                row_str(u, "email").to_string()
            } else {
                n.to_string()
            }
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| uid.to_string())
}

fn user_position_name(
    users: &HashMap<String, Row>,
    positions: &HashMap<String, String>,
    uid: &str,
) -> Option<String> {
    let u = users.get(uid)?;
    let pid = row_str(u, "position_id");
    if pid.is_empty() {
        return None;
    }
    positions.get(pid).cloned()
}

fn load_lookups(
    store: &LedgerStore,
) -> (
    HashMap<String, Row>,
    HashMap<String, String>,
    HashMap<String, String>,
) {
    let users: HashMap<String, Row> = store
        .scan_rows("users")
        .unwrap_or_default()
        .into_iter()
        .map(|r| (row_str(&r, "id").to_string(), r))
        .collect();
    let projects: HashMap<String, String> = store
        .scan_rows("projects")
        .unwrap_or_default()
        .into_iter()
        .map(|r| {
            (
                row_str(&r, "id").to_string(),
                row_str(&r, "name").to_string(),
            )
        })
        .collect();
    let positions: HashMap<String, String> = store
        .scan_rows("positions")
        .unwrap_or_default()
        .into_iter()
        .map(|r| {
            (
                row_str(&r, "id").to_string(),
                row_str(&r, "name").to_string(),
            )
        })
        .collect();
    (users, projects, positions)
}

fn pending_cr_targets(store: &LedgerStore) -> HashSet<(String, String)> {
    let mut set = HashSet::new();
    for cr in store.scan_rows("change_requests").unwrap_or_default() {
        if row_str(&cr, "status") != "pending" {
            continue;
        }
        let kind = {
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
        if !tid.is_empty() {
            set.insert((kind.to_string(), tid.to_string()));
        }
    }
    set
}

fn currency_map_to_json(map: &BTreeMap<String, i64>) -> JsonValue {
    let mut obj = BTreeMap::new();
    for (k, v) in map {
        if *v != 0 {
            obj.insert(k.clone(), JsonValue::Int(*v));
        }
    }
    JsonValue::Object(obj)
}

#[derive(Default)]
struct ProjectAgg {
    user_id: String,
    project_id: Option<String>,
    project_name: Option<String>,
    include_regular: bool,
    include_overtime: bool,
    regular_selectable: bool,
    overtime_selectable: bool,
    entry_count: i64,
    worked_dates: BTreeSet<String>,
    regular_worked_dates: BTreeSet<String>,
    regular_minutes: i64,
    overtime_minutes: i64,
    withheld_regular_minutes: i64,
    withheld_overtime_minutes: i64,
    settled_regular_minutes: i64,
    settled_overtime_minutes: i64,
}

#[derive(Default)]
struct UserAgg {
    user_id: String,
    worked_dates: BTreeSet<String>,
    regular_minutes: i64,
    overtime_minutes: i64,
    withheld_minutes: i64,
    settled_minutes: i64,
    include_reimbursements: bool,
    reimbursement_selectable: bool,
    reimbursement_count: i64,
    reimbursement_by_currency: BTreeMap<String, i64>,
    withheld_reimbursement_by_currency: BTreeMap<String, i64>,
    settled_reimbursement_by_currency: BTreeMap<String, i64>,
    pending_reimbursement_count: i64,
    pending_reimbursement_by_currency: BTreeMap<String, i64>,
    regular_pay_by_currency: BTreeMap<String, i64>,
    overtime_pay_by_currency: BTreeMap<String, i64>,
    has_missing_rate: bool,
}

fn round_hourly_minor(minutes: i64, hourly_minor: i64) -> i64 {
    ((minutes as i128 * hourly_minor as i128 + 30) / 60) as i64
}

fn sum_currency_maps(maps: &[&BTreeMap<String, i64>]) -> BTreeMap<String, i64> {
    let mut out = BTreeMap::new();
    for m in maps {
        for (k, v) in *m {
            *out.entry(k.clone()).or_insert(0) += *v;
        }
    }
    out
}

fn accumulate_project_pay(
    p: &ProjectAgg,
    rate: Option<&PayRateRecord>,
    u_agg: &mut UserAgg,
    total_regular_pay: &mut BTreeMap<String, i64>,
    total_overtime_pay: &mut BTreeMap<String, i64>,
    total_has_missing_rate: &mut bool,
) {
    if p.regular_minutes > 0 {
        let computed = rate.and_then(|r| match r.pay_type.as_str() {
            "daily" => r.daily_rate_minor.map(|d| {
                (
                    (p.regular_worked_dates.len() as i64) * d,
                    r.currency.as_str(),
                )
            }),
            "hourly" => r.hourly_rate_minor.map(|h| {
                (
                    round_hourly_minor(p.regular_minutes, h),
                    r.currency.as_str(),
                )
            }),
            _ => None,
        });
        if let Some((pay, cur)) = computed {
            *u_agg
                .regular_pay_by_currency
                .entry(cur.to_string())
                .or_insert(0) += pay;
            *total_regular_pay.entry(cur.to_string()).or_insert(0) += pay;
        } else {
            u_agg.has_missing_rate = true;
            *total_has_missing_rate = true;
        }
    }
    if p.overtime_minutes > 0 {
        let computed = rate.and_then(|r| {
            r.overtime_hourly_rate_minor.map(|ot| {
                (
                    round_hourly_minor(p.overtime_minutes, ot),
                    r.currency.as_str(),
                )
            })
        });
        if let Some((pay, cur)) = computed {
            *u_agg
                .overtime_pay_by_currency
                .entry(cur.to_string())
                .or_insert(0) += pay;
            *total_overtime_pay.entry(cur.to_string()).or_insert(0) += pay;
        } else {
            u_agg.has_missing_rate = true;
            *total_has_missing_rate = true;
        }
    }
}

struct EvaluatedSelection {
    tz: String,
    open_entry_count: i64,
    pending_reimbursement_count: i64,
    pending_reimbursement_by_currency: BTreeMap<String, i64>,
    pending_cr_count: i64,
    selected_entries: Vec<Row>,
    selected_reimbursements: Vec<Row>,
    totals_json: JsonValue,
    by_user_json: Vec<JsonValue>,
    by_project_json: Vec<JsonValue>,
}

fn entry_duration_minutes(row: &Row) -> Option<i64> {
    let s = parse_iso_unix(row_str(row, "started_at"))?;
    let e = parse_iso_unix(row_str(row, "ended_at"))?;
    if e < s {
        return None;
    }
    Some((e - s) / 60)
}

fn reimbursement_expense_date(row: &Row) -> &str {
    let ed = row_str(row, "expense_date");
    if ed.is_empty() {
        row_str(row, "incurred_on")
    } else {
        ed
    }
}

fn evaluate_selection(
    store: &LedgerStore,
    input: &SelectionInput,
    include_already_settled_in_export: bool,
) -> EvaluatedSelection {
    let tz = ledger_timezone(store);
    let calendar_days = day_span(&input.from, &input.to).unwrap_or(0) + 1;
    let (users, projects, positions) = load_lookups(store);
    let pay_rates = load_pay_rates_map(store);
    let pending_crs = pending_cr_targets(store);

    let mut open_entry_count: i64 = 0;
    let mut pending_reimbursement_count: i64 = 0;
    let mut selected_entries: Vec<Row> = Vec::new();
    let mut selected_reimbursements: Vec<Row> = Vec::new();

    let mut proj_aggs: BTreeMap<(String, String), ProjectAgg> = BTreeMap::new();
    let mut user_aggs: BTreeMap<String, UserAgg> = BTreeMap::new();

    let mut total_regular: i64 = 0;
    let mut total_overtime: i64 = 0;
    let mut total_withheld_regular: i64 = 0;
    let mut total_withheld_overtime: i64 = 0;
    let mut total_reimb: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_withheld_reimb: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_pending_reimb: BTreeMap<String, i64> = BTreeMap::new();

    // 1. Scan time_entries
    for row in store.scan_rows("time_entries").unwrap_or_default() {
        if !row_str(&row, "deleted_at").is_empty() || row_str(&row, "status") == "void" {
            continue;
        }
        let uid = row_str(&row, "user_id");
        if let Some(filter_u) = &input.user_ids {
            if !filter_u.contains(uid) {
                continue;
            }
        }
        let Some(start_s) = parse_iso_unix(row_str(&row, "started_at")) else {
            continue;
        };
        let work_date = local_date_of(start_s, &tz);
        if work_date.as_str() < input.from.as_str() || work_date.as_str() > input.to.as_str() {
            continue;
        }

        let pid_raw = row_str(&row, "project_id");
        let pid_opt = if pid_raw.is_empty() {
            None
        } else {
            Some(pid_raw.to_string())
        };
        if let Some(filter_p) = &input.project_ids {
            match &pid_opt {
                Some(pid) if filter_p.contains(pid) => {}
                None if input.include_unassigned_project => {}
                _ => continue,
            }
        }

        let ended = row_str(&row, "ended_at");
        if ended.is_empty() || row_str(&row, "status") == "open" {
            open_entry_count += 1;
            continue;
        }
        let Some(mins) = entry_duration_minutes(&row) else {
            continue;
        };
        let is_ot = row_bool(&row, "is_overtime");
        let is_settled = !row_str(&row, "settled_by_settlement_id").is_empty();

        let (inc_reg, inc_ot) = input
            .choices
            .get(uid)
            .and_then(|uc| uc.projects.get(&pid_opt))
            .map(|pc| (pc.include_regular, pc.include_overtime))
            .unwrap_or((true, true));
        let inc_reimb = input
            .choices
            .get(uid)
            .and_then(|uc| uc.include_reimbursements)
            .unwrap_or(true);

        let proj_key = (uid.to_string(), pid_opt.clone().unwrap_or_default());
        let p_agg = proj_aggs.entry(proj_key).or_insert_with(|| ProjectAgg {
            user_id: uid.to_string(),
            project_id: pid_opt.clone(),
            project_name: pid_opt
                .as_ref()
                .and_then(|id| projects.get(id).cloned())
                .or_else(|| {
                    let legacy = row_str(&row, "project");
                    if legacy.is_empty() {
                        None
                    } else {
                        Some(legacy.to_string())
                    }
                }),
            include_regular: inc_reg,
            include_overtime: inc_ot,
            ..Default::default()
        });
        let u_agg = user_aggs.entry(uid.to_string()).or_insert_with(|| UserAgg {
            user_id: uid.to_string(),
            include_reimbursements: inc_reimb,
            ..Default::default()
        });

        if is_settled && !include_already_settled_in_export {
            if is_ot {
                p_agg.settled_overtime_minutes += mins;
            } else {
                p_agg.settled_regular_minutes += mins;
            }
            u_agg.settled_minutes += mins;
            continue;
        }

        if is_ot {
            p_agg.overtime_selectable = true;
            if inc_ot {
                p_agg.overtime_minutes += mins;
                p_agg.entry_count += 1;
                p_agg.worked_dates.insert(work_date.clone());
                u_agg.overtime_minutes += mins;
                u_agg.worked_dates.insert(work_date);
                total_overtime += mins;
                selected_entries.push(row);
            } else {
                p_agg.withheld_overtime_minutes += mins;
                u_agg.withheld_minutes += mins;
                total_withheld_overtime += mins;
            }
        } else {
            p_agg.regular_selectable = true;
            if inc_reg {
                p_agg.regular_minutes += mins;
                p_agg.entry_count += 1;
                p_agg.worked_dates.insert(work_date.clone());
                p_agg.regular_worked_dates.insert(work_date.clone());
                u_agg.regular_minutes += mins;
                u_agg.worked_dates.insert(work_date);
                total_regular += mins;
                selected_entries.push(row);
            } else {
                p_agg.withheld_regular_minutes += mins;
                u_agg.withheld_minutes += mins;
                total_withheld_regular += mins;
            }
        }
    }

    // 2. Scan reimbursements
    for row in store.scan_rows("reimbursements").unwrap_or_default() {
        let uid = row_str(&row, "user_id");
        if let Some(filter_u) = &input.user_ids {
            if !filter_u.contains(uid) {
                continue;
            }
        }
        let ed = reimbursement_expense_date(&row);
        if ed < input.from.as_str() || ed > input.to.as_str() {
            continue;
        }
        let status = {
            let s = row_str(&row, "status");
            if s.is_empty() {
                "submitted"
            } else {
                s
            }
        };
        if status == "pending" || status == "submitted" {
            pending_reimbursement_count += 1;
            let amount = row_i64(&row, "amount_minor").unwrap_or(0);
            let currency = row_str(&row, "currency").to_ascii_uppercase();
            if !currency.is_empty() && amount > 0 {
                *total_pending_reimb.entry(currency.clone()).or_insert(0) += amount;
            }
            let inc_reimb = input
                .choices
                .get(uid)
                .and_then(|uc| uc.include_reimbursements)
                .unwrap_or(true);
            let u_agg = user_aggs.entry(uid.to_string()).or_insert_with(|| UserAgg {
                user_id: uid.to_string(),
                include_reimbursements: inc_reimb,
                ..Default::default()
            });
            u_agg.pending_reimbursement_count += 1;
            if !currency.is_empty() && amount > 0 {
                *u_agg
                    .pending_reimbursement_by_currency
                    .entry(currency)
                    .or_insert(0) += amount;
            }
            continue;
        }
        if status != "approved" {
            continue;
        }

        let amount = row_i64(&row, "amount_minor").unwrap_or(0);
        let currency = row_str(&row, "currency").to_ascii_uppercase();
        let is_settled = !row_str(&row, "settled_by_settlement_id").is_empty();
        let inc_reimb = input
            .choices
            .get(uid)
            .and_then(|uc| uc.include_reimbursements)
            .unwrap_or(true);

        let u_agg = user_aggs.entry(uid.to_string()).or_insert_with(|| UserAgg {
            user_id: uid.to_string(),
            include_reimbursements: inc_reimb,
            ..Default::default()
        });

        if is_settled && !include_already_settled_in_export {
            *u_agg
                .settled_reimbursement_by_currency
                .entry(currency)
                .or_insert(0) += amount;
            continue;
        }

        u_agg.reimbursement_selectable = true;
        if inc_reimb {
            u_agg.reimbursement_count += 1;
            *u_agg
                .reimbursement_by_currency
                .entry(currency.clone())
                .or_insert(0) += amount;
            *total_reimb.entry(currency).or_insert(0) += amount;
            selected_reimbursements.push(row);
        } else {
            *u_agg
                .withheld_reimbursement_by_currency
                .entry(currency.clone())
                .or_insert(0) += amount;
            *total_withheld_reimb.entry(currency).or_insert(0) += amount;
        }
    }

    // 3. Pending change requests blocking selected items
    let mut pending_cr_count: i64 = 0;
    for e in &selected_entries {
        if pending_crs.contains(&("time_entry".into(), row_str(e, "id").to_string())) {
            pending_cr_count += 1;
        }
    }
    for r in &selected_reimbursements {
        if pending_crs.contains(&("reimbursement".into(), row_str(r, "id").to_string())) {
            pending_cr_count += 1;
        }
    }

    // 3b. Compute regular/overtime pay & missing-rate flags (v2.8.2)
    let mut total_regular_pay: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_overtime_pay: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_has_missing_rate = false;
    for p in proj_aggs.values() {
        if p.regular_minutes == 0 && p.overtime_minutes == 0 {
            continue;
        }
        let rate = p
            .project_id
            .as_ref()
            .and_then(|pid| pay_rates.get(&(p.user_id.clone(), pid.clone())));
        if let Some(u_agg) = user_aggs.get_mut(&p.user_id) {
            accumulate_project_pay(
                p,
                rate,
                u_agg,
                &mut total_regular_pay,
                &mut total_overtime_pay,
                &mut total_has_missing_rate,
            );
        }
    }
    let total_payable = sum_currency_maps(&[&total_regular_pay, &total_overtime_pay, &total_reimb]);

    // 4. Build JSON arrays
    let mut by_user_json = Vec::with_capacity(user_aggs.len());
    for u in user_aggs.values() {
        let u_payable = sum_currency_maps(&[
            &u.regular_pay_by_currency,
            &u.overtime_pay_by_currency,
            &u.reimbursement_by_currency,
        ]);
        let disp = user_display_name(&users, &u.user_id);
        let pos = user_position_name(&users, &positions, &u.user_id);
        by_user_json.push(JsonValue::obj(vec![
            ("userId", JsonValue::from(u.user_id.as_str())),
            ("userDisplayName", JsonValue::from(disp)),
            (
                "positionName",
                pos.map(JsonValue::from).unwrap_or(JsonValue::Null),
            ),
            ("workedDays", JsonValue::Int(u.worked_dates.len() as i64)),
            ("regularMinutes", JsonValue::Int(u.regular_minutes)),
            ("overtimeMinutes", JsonValue::Int(u.overtime_minutes)),
            (
                "totalMinutes",
                JsonValue::Int(u.regular_minutes + u.overtime_minutes),
            ),
            ("withheldMinutes", JsonValue::Int(u.withheld_minutes)),
            ("settledMinutes", JsonValue::Int(u.settled_minutes)),
            (
                "includeReimbursements",
                JsonValue::Bool(u.include_reimbursements),
            ),
            (
                "reimbursementSelectable",
                JsonValue::Bool(u.reimbursement_selectable),
            ),
            ("reimbursementCount", JsonValue::Int(u.reimbursement_count)),
            (
                "reimbursementByCurrency",
                currency_map_to_json(&u.reimbursement_by_currency),
            ),
            (
                "withheldReimbursementByCurrency",
                currency_map_to_json(&u.withheld_reimbursement_by_currency),
            ),
            (
                "settledReimbursementByCurrency",
                currency_map_to_json(&u.settled_reimbursement_by_currency),
            ),
            (
                "pendingReimbursementCount",
                JsonValue::Int(u.pending_reimbursement_count),
            ),
            (
                "pendingReimbursementByCurrency",
                currency_map_to_json(&u.pending_reimbursement_by_currency),
            ),
            (
                "regularPayByCurrency",
                currency_map_to_json(&u.regular_pay_by_currency),
            ),
            (
                "overtimePayByCurrency",
                currency_map_to_json(&u.overtime_pay_by_currency),
            ),
            ("totalPayableByCurrency", currency_map_to_json(&u_payable)),
            ("hasMissingRate", JsonValue::Bool(u.has_missing_rate)),
        ]));
    }

    let mut by_project_json = Vec::with_capacity(proj_aggs.len());
    for p in proj_aggs.values() {
        let disp = user_display_name(&users, &p.user_id);
        by_project_json.push(JsonValue::obj(vec![
            ("userId", JsonValue::from(p.user_id.as_str())),
            ("userDisplayName", JsonValue::from(disp)),
            (
                "projectId",
                p.project_id
                    .clone()
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            (
                "projectName",
                p.project_name
                    .clone()
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            ("includeRegular", JsonValue::Bool(p.include_regular)),
            ("includeOvertime", JsonValue::Bool(p.include_overtime)),
            ("regularSelectable", JsonValue::Bool(p.regular_selectable)),
            ("overtimeSelectable", JsonValue::Bool(p.overtime_selectable)),
            ("entryCount", JsonValue::Int(p.entry_count)),
            ("workedDays", JsonValue::Int(p.worked_dates.len() as i64)),
            ("regularMinutes", JsonValue::Int(p.regular_minutes)),
            ("overtimeMinutes", JsonValue::Int(p.overtime_minutes)),
            (
                "totalMinutes",
                JsonValue::Int(p.regular_minutes + p.overtime_minutes),
            ),
            (
                "withheldRegularMinutes",
                JsonValue::Int(p.withheld_regular_minutes),
            ),
            (
                "withheldOvertimeMinutes",
                JsonValue::Int(p.withheld_overtime_minutes),
            ),
            (
                "settledRegularMinutes",
                JsonValue::Int(p.settled_regular_minutes),
            ),
            (
                "settledOvertimeMinutes",
                JsonValue::Int(p.settled_overtime_minutes),
            ),
        ]));
    }

    let active_members: HashSet<&str> = selected_entries
        .iter()
        .map(|r| row_str(r, "user_id"))
        .chain(
            selected_reimbursements
                .iter()
                .map(|r| row_str(r, "user_id")),
        )
        .collect();

    let totals_json = JsonValue::obj(vec![
        ("calendarDays", JsonValue::Int(calendar_days)),
        ("memberCount", JsonValue::Int(active_members.len() as i64)),
        (
            "selectedTimeEntryCount",
            JsonValue::Int(selected_entries.len() as i64),
        ),
        (
            "selectedReimbursementCount",
            JsonValue::Int(selected_reimbursements.len() as i64),
        ),
        ("regularMinutes", JsonValue::Int(total_regular)),
        ("overtimeMinutes", JsonValue::Int(total_overtime)),
        (
            "totalMinutes",
            JsonValue::Int(total_regular + total_overtime),
        ),
        (
            "withheldRegularMinutes",
            JsonValue::Int(total_withheld_regular),
        ),
        (
            "withheldOvertimeMinutes",
            JsonValue::Int(total_withheld_overtime),
        ),
        (
            "reimbursementByCurrency",
            currency_map_to_json(&total_reimb),
        ),
        (
            "withheldReimbursementByCurrency",
            currency_map_to_json(&total_withheld_reimb),
        ),
        (
            "pendingReimbursementByCurrency",
            currency_map_to_json(&total_pending_reimb),
        ),
        (
            "regularPayByCurrency",
            currency_map_to_json(&total_regular_pay),
        ),
        (
            "overtimePayByCurrency",
            currency_map_to_json(&total_overtime_pay),
        ),
        (
            "totalPayableByCurrency",
            currency_map_to_json(&total_payable),
        ),
        ("hasMissingRate", JsonValue::Bool(total_has_missing_rate)),
    ]);

    EvaluatedSelection {
        tz,
        open_entry_count,
        pending_reimbursement_count,
        pending_reimbursement_by_currency: total_pending_reimb,
        pending_cr_count,
        selected_entries,
        selected_reimbursements,
        totals_json,
        by_user_json,
        by_project_json,
    }
}

/// Builds a `SettlementRecord` JSON object from a persisted `settlements` row and its lines.
/// When `slice_user_id` is `Some(uid)`, strictly slices `totals`, `byUser`, and `byProject`
/// to `uid` so `/api/me/settlements` never leaks other users in the same batch.
fn build_settlement_record_json(
    store: &LedgerStore,
    srow: &Row,
    slice_user_id: Option<&str>,
) -> Option<(JsonValue, Vec<String>, Vec<String>)> {
    let sid = row_str(srow, "id");
    let from = row_str(srow, "from_date");
    let to = row_str(srow, "to_date");
    let calendar_days = day_span(from, to).unwrap_or(0) + 1;
    let tz = ledger_timezone(store);
    let (users, _projects, positions) = load_lookups(store);

    let mut te_lines = store
        .query_index_eq(
            "settlement_time_entry_lines",
            "stel_settlement_idx",
            &[Value::Text(sid.into())],
        )
        .unwrap_or_default();
    let mut rb_lines = store
        .query_index_eq(
            "settlement_reimbursement_lines",
            "srl_settlement_idx",
            &[Value::Text(sid.into())],
        )
        .unwrap_or_default();

    let contains_other_users = slice_user_id.is_some_and(|uid| {
        te_lines.iter().any(|r| row_str(r, "user_id") != uid)
            || rb_lines.iter().any(|r| row_str(r, "user_id") != uid)
    });

    if let Some(uid) = slice_user_id {
        te_lines.retain(|r| row_str(r, "user_id") == uid);
        rb_lines.retain(|r| row_str(r, "user_id") == uid);
        if te_lines.is_empty() && rb_lines.is_empty() {
            return None;
        }
    }

    let mut te_ids = Vec::with_capacity(te_lines.len());
    let mut rb_ids = Vec::with_capacity(rb_lines.len());
    let mut proj_aggs: BTreeMap<(String, String), ProjectAgg> = BTreeMap::new();
    let mut user_aggs: BTreeMap<String, UserAgg> = BTreeMap::new();
    let mut total_regular: i64 = 0;
    let mut total_overtime: i64 = 0;
    let mut total_reimb: BTreeMap<String, i64> = BTreeMap::new();
    let has_rate_snapshot = te_lines
        .iter()
        .any(|l| row_i64(l, "rate_snapshot").unwrap_or(0) == 1);
    let mut snap_rates: HashMap<(String, String), PayRateRecord> = HashMap::new();

    for line in &te_lines {
        let tid = row_str(line, "time_entry_id").to_string();
        let uid = row_str(line, "user_id").to_string();
        let pid_raw = row_str(line, "project_id");
        let pid_opt = if pid_raw.is_empty() {
            None
        } else {
            Some(pid_raw.to_string())
        };
        let pname_raw = row_str(line, "project_name");
        let pname_opt = if pname_raw.is_empty() {
            None
        } else {
            Some(pname_raw.to_string())
        };
        let is_ot = row_bool(line, "is_overtime");
        let mins = row_i64(line, "duration_minutes").unwrap_or(0);

        let snap_wd = row_str(line, "work_date");
        let work_date = if !snap_wd.is_empty() {
            Some(snap_wd.to_string())
        } else {
            store
                .get_row("time_entries", &[Value::Text(tid.clone())])
                .ok()
                .flatten()
                .and_then(|e| parse_iso_unix(row_str(&e, "started_at")))
                .map(|ts| local_date_of(ts, &tz))
        };
        if has_rate_snapshot {
            let rpt = row_str(line, "rate_pay_type");
            if !rpt.is_empty() {
                if let Some(ref pid) = pid_opt {
                    let cur = {
                        let c = row_str(line, "rate_currency").to_ascii_uppercase();
                        if c.is_empty() {
                            "GBP".to_string()
                        } else {
                            c
                        }
                    };
                    snap_rates
                        .entry((uid.clone(), pid.clone()))
                        .or_insert(PayRateRecord {
                            pay_type: rpt.to_string(),
                            daily_rate_minor: row_i64(line, "rate_daily_minor"),
                            hourly_rate_minor: row_i64(line, "rate_hourly_minor"),
                            overtime_hourly_rate_minor: row_i64(line, "rate_overtime_hourly_minor"),
                            currency: cur,
                        });
                }
            }
        }

        te_ids.push(tid);

        let p_agg = proj_aggs
            .entry((uid.clone(), pid_opt.clone().unwrap_or_default()))
            .or_insert_with(|| ProjectAgg {
                user_id: uid.clone(),
                project_id: pid_opt.clone(),
                project_name: pname_opt.clone(),
                include_regular: true,
                include_overtime: true,
                ..Default::default()
            });
        let u_agg = user_aggs.entry(uid.clone()).or_insert_with(|| UserAgg {
            user_id: uid,
            include_reimbursements: true,
            ..Default::default()
        });

        p_agg.entry_count += 1;
        if let Some(d) = work_date {
            p_agg.worked_dates.insert(d.clone());
            if !is_ot {
                p_agg.regular_worked_dates.insert(d.clone());
            }
            u_agg.worked_dates.insert(d);
        }
        if is_ot {
            p_agg.overtime_minutes += mins;
            p_agg.overtime_selectable = true;
            u_agg.overtime_minutes += mins;
            total_overtime += mins;
        } else {
            p_agg.regular_minutes += mins;
            p_agg.regular_selectable = true;
            u_agg.regular_minutes += mins;
            total_regular += mins;
        }
    }

    for line in &rb_lines {
        let rid = row_str(line, "reimbursement_id").to_string();
        let uid = row_str(line, "user_id").to_string();
        let amount = row_i64(line, "amount_minor").unwrap_or(0);
        let currency = row_str(line, "currency").to_ascii_uppercase();
        rb_ids.push(rid);

        let u_agg = user_aggs.entry(uid.clone()).or_insert_with(|| UserAgg {
            user_id: uid,
            include_reimbursements: true,
            ..Default::default()
        });
        u_agg.reimbursement_selectable = true;
        u_agg.reimbursement_count += 1;
        *u_agg
            .reimbursement_by_currency
            .entry(currency.clone())
            .or_insert(0) += amount;
        *total_reimb.entry(currency).or_insert(0) += amount;
    }

    let mut total_regular_pay: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_overtime_pay: BTreeMap<String, i64> = BTreeMap::new();
    let mut total_has_missing_rate = false;
    if has_rate_snapshot {
        for p in proj_aggs.values() {
            let rate = p
                .project_id
                .as_ref()
                .and_then(|pid| snap_rates.get(&(p.user_id.clone(), pid.clone())));
            if let Some(u_agg) = user_aggs.get_mut(&p.user_id) {
                accumulate_project_pay(
                    p,
                    rate,
                    u_agg,
                    &mut total_regular_pay,
                    &mut total_overtime_pay,
                    &mut total_has_missing_rate,
                );
            }
        }
    }
    let total_payable = sum_currency_maps(&[&total_regular_pay, &total_overtime_pay, &total_reimb]);

    let by_user_json: Vec<JsonValue> = user_aggs
        .values()
        .map(|u| {
            let mut fields = vec![
                ("userId", JsonValue::from(u.user_id.as_str())),
                (
                    "userDisplayName",
                    JsonValue::from(user_display_name(&users, &u.user_id)),
                ),
                (
                    "positionName",
                    user_position_name(&users, &positions, &u.user_id)
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                ("workedDays", JsonValue::Int(u.worked_dates.len() as i64)),
                ("regularMinutes", JsonValue::Int(u.regular_minutes)),
                ("overtimeMinutes", JsonValue::Int(u.overtime_minutes)),
                (
                    "totalMinutes",
                    JsonValue::Int(u.regular_minutes + u.overtime_minutes),
                ),
                ("withheldMinutes", JsonValue::Int(0)),
                (
                    "settledMinutes",
                    JsonValue::Int(u.regular_minutes + u.overtime_minutes),
                ),
                (
                    "includeReimbursements",
                    JsonValue::Bool(u.reimbursement_count > 0),
                ),
                (
                    "reimbursementSelectable",
                    JsonValue::Bool(u.reimbursement_selectable),
                ),
                ("reimbursementCount", JsonValue::Int(u.reimbursement_count)),
                (
                    "reimbursementByCurrency",
                    currency_map_to_json(&u.reimbursement_by_currency),
                ),
                (
                    "withheldReimbursementByCurrency",
                    JsonValue::Object(BTreeMap::new()),
                ),
                (
                    "settledReimbursementByCurrency",
                    currency_map_to_json(&u.reimbursement_by_currency),
                ),
            ];
            if has_rate_snapshot {
                let u_payable = sum_currency_maps(&[
                    &u.regular_pay_by_currency,
                    &u.overtime_pay_by_currency,
                    &u.reimbursement_by_currency,
                ]);
                fields.push((
                    "regularPayByCurrency",
                    currency_map_to_json(&u.regular_pay_by_currency),
                ));
                fields.push((
                    "overtimePayByCurrency",
                    currency_map_to_json(&u.overtime_pay_by_currency),
                ));
                fields.push(("totalPayableByCurrency", currency_map_to_json(&u_payable)));
                fields.push(("hasMissingRate", JsonValue::Bool(u.has_missing_rate)));
            }
            JsonValue::obj(fields)
        })
        .collect();

    let by_project_json: Vec<JsonValue> = proj_aggs
        .values()
        .map(|p| {
            JsonValue::obj(vec![
                ("userId", JsonValue::from(p.user_id.as_str())),
                (
                    "userDisplayName",
                    JsonValue::from(user_display_name(&users, &p.user_id)),
                ),
                (
                    "projectId",
                    p.project_id
                        .clone()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                (
                    "projectName",
                    p.project_name
                        .clone()
                        .map(JsonValue::from)
                        .unwrap_or(JsonValue::Null),
                ),
                ("includeRegular", JsonValue::Bool(p.regular_minutes > 0)),
                ("includeOvertime", JsonValue::Bool(p.overtime_minutes > 0)),
                ("regularSelectable", JsonValue::Bool(p.regular_selectable)),
                ("overtimeSelectable", JsonValue::Bool(p.overtime_selectable)),
                ("entryCount", JsonValue::Int(p.entry_count)),
                ("workedDays", JsonValue::Int(p.worked_dates.len() as i64)),
                ("regularMinutes", JsonValue::Int(p.regular_minutes)),
                ("overtimeMinutes", JsonValue::Int(p.overtime_minutes)),
                (
                    "totalMinutes",
                    JsonValue::Int(p.regular_minutes + p.overtime_minutes),
                ),
                ("withheldRegularMinutes", JsonValue::Int(0)),
                ("withheldOvertimeMinutes", JsonValue::Int(0)),
                ("settledRegularMinutes", JsonValue::Int(p.regular_minutes)),
                ("settledOvertimeMinutes", JsonValue::Int(p.overtime_minutes)),
            ])
        })
        .collect();

    let totals = JsonValue::obj(vec![
        ("calendarDays", JsonValue::Int(calendar_days)),
        ("memberCount", JsonValue::Int(user_aggs.len() as i64)),
        (
            "selectedTimeEntryCount",
            JsonValue::Int(te_lines.len() as i64),
        ),
        (
            "selectedReimbursementCount",
            JsonValue::Int(rb_lines.len() as i64),
        ),
        ("regularMinutes", JsonValue::Int(total_regular)),
        ("overtimeMinutes", JsonValue::Int(total_overtime)),
        (
            "totalMinutes",
            JsonValue::Int(total_regular + total_overtime),
        ),
        ("withheldRegularMinutes", JsonValue::Int(0)),
        ("withheldOvertimeMinutes", JsonValue::Int(0)),
        (
            "reimbursementByCurrency",
            currency_map_to_json(&total_reimb),
        ),
        (
            "withheldReimbursementByCurrency",
            JsonValue::Object(BTreeMap::new()),
        ),
    ]);
    let totals = if has_rate_snapshot {
        match totals {
            JsonValue::Object(mut map) => {
                map.insert(
                    "regularPayByCurrency".into(),
                    currency_map_to_json(&total_regular_pay),
                );
                map.insert(
                    "overtimePayByCurrency".into(),
                    currency_map_to_json(&total_overtime_pay),
                );
                map.insert(
                    "totalPayableByCurrency".into(),
                    currency_map_to_json(&total_payable),
                );
                map.insert(
                    "hasMissingRate".into(),
                    JsonValue::Bool(total_has_missing_rate),
                );
                JsonValue::Object(map)
            }
            other => other,
        }
    } else {
        totals
    };

    let created_by = row_str(srow, "created_by");
    let undone_at = row_str(srow, "undone_at");
    let undone_by = row_str(srow, "undone_by");
    let undo_reason = row_str(srow, "undo_reason");
    let note = row_str(srow, "note");

    let record = JsonValue::obj(vec![
        ("id", JsonValue::from(sid)),
        ("from", JsonValue::from(from)),
        ("to", JsonValue::from(to)),
        (
            "note",
            if note.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(note)
            },
        ),
        ("createdBy", JsonValue::from(created_by)),
        (
            "createdByDisplayName",
            JsonValue::from(user_display_name(&users, created_by)),
        ),
        ("createdAt", JsonValue::from(row_str(srow, "created_at"))),
        (
            "undoneAt",
            if undone_at.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(undone_at)
            },
        ),
        (
            "undoneBy",
            if undone_by.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(undone_by)
            },
        ),
        (
            "undoneByDisplayName",
            if undone_by.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(user_display_name(&users, undone_by))
            },
        ),
        (
            "undoReason",
            if undo_reason.is_empty() {
                JsonValue::Null
            } else {
                JsonValue::from(undo_reason)
            },
        ),
        (
            "canUndo",
            JsonValue::Bool(match slice_user_id {
                None => undone_at.is_empty(),
                Some(uid) => undone_at.is_empty() && created_by == uid && !contains_other_users,
            }),
        ),
        ("totals", totals),
        ("byUser", JsonValue::Array(by_user_json)),
        ("byProject", JsonValue::Array(by_project_json)),
    ]);

    te_ids.sort();
    rb_ids.sort();
    Some((record, te_ids, rb_ids))
}

fn settlement_preview_impl(
    state: &AppState,
    req: &Request,
    forced_user_id: Option<&str>,
) -> Result<Response, ApiError> {
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let input = parse_selection_input(&json, forced_user_id)?;

    let store = state.lock_store();
    let eval = evaluate_selection(&store, &input, false);

    let resp = JsonValue::obj(vec![
        ("from", JsonValue::from(input.from)),
        ("to", JsonValue::from(input.to)),
        ("ledgerTimezone", JsonValue::from(eval.tz)),
        ("totals", eval.totals_json),
        ("openEntryCount", JsonValue::Int(eval.open_entry_count)),
        (
            "pendingReimbursementCount",
            JsonValue::Int(eval.pending_reimbursement_count),
        ),
        (
            "pendingReimbursementByCurrency",
            currency_map_to_json(&eval.pending_reimbursement_by_currency),
        ),
        (
            "pendingChangeRequestCount",
            JsonValue::Int(eval.pending_cr_count),
        ),
        ("byUser", JsonValue::Array(eval.by_user_json)),
        ("byProject", JsonValue::Array(eval.by_project_json)),
    ]);
    Ok(Response::json(200, &resp))
}

/// `POST /api/admin/settlements/preview`
pub fn post_admin_settlement_preview(
    state: &AppState,
    req: &Request,
) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    settlement_preview_impl(state, req, None)
}

/// `POST /api/me/settlements/preview`
pub fn post_me_settlement_preview(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    settlement_preview_impl(state, req, Some(&uid))
}

/// `POST /api/admin/settlements`
pub fn post_admin_settlement_confirm(
    state: &AppState,
    req: &Request,
) -> Result<Response, ApiError> {
    let admin = state.require_admin(req)?;
    let admin_id = row_str(&admin.user, "id").to_string();
    settlement_confirm_impl(state, req, &admin_id, "POST /api/admin/settlements", None)
}

/// `POST /api/me/settlements`
pub fn post_me_settlement_confirm(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    settlement_confirm_impl(state, req, &uid, "POST /api/me/settlements", Some(&uid))
}

fn settlement_confirm_impl(
    state: &AppState,
    req: &Request,
    actor_id: &str,
    route_key: &str,
    forced_user_id: Option<&str>,
) -> Result<Response, ApiError> {
    let admin_id = actor_id.to_string();

    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::new("idempotency_key_required"))?;
    let payload_hash = sha256_hex(&req.body);

    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let input = parse_selection_input(&json, forced_user_id)?;
    let note = parse_optional_text_max(json.get("note"), "note", SETTLEMENT_NOTE_MAX)?;

    let mut store = state.lock_store();
    if let Some(replay) =
        state.check_idempotency(&store, &admin_id, route_key, idem_key, &payload_hash)?
    {
        return Ok(replay);
    }

    let eval = evaluate_selection(&store, &input, false);
    if eval.selected_entries.is_empty() && eval.selected_reimbursements.is_empty() {
        return Err(ApiError::new("settlement_empty"));
    }
    if eval.pending_cr_count > 0 {
        return Err(ApiError::new("change_request_pending"));
    }

    let (_users, projects, _positions) = load_lookups(&store);
    let pay_rates = load_pay_rates_map(&store);
    let sid = new_id();
    let now = now_iso_minute();

    let mut srow = Row::new();
    srow.insert("id".into(), Value::Text(sid.clone()));
    srow.insert("from_date".into(), Value::Text(input.from.clone()));
    srow.insert("to_date".into(), Value::Text(input.to.clone()));
    srow.insert(
        "note".into(),
        note.clone().map(Value::Text).unwrap_or(Value::Null),
    );
    srow.insert("created_by".into(), Value::Text(admin_id.clone()));
    srow.insert("created_at".into(), Value::Text(now.clone()));
    srow.insert("undone_at".into(), Value::Null);
    srow.insert("undone_by".into(), Value::Null);
    srow.insert("undo_reason".into(), Value::Null);

    let te_count = eval.selected_entries.len() as i64;
    let rb_count = eval.selected_reimbursements.len() as i64;
    let mut te_lines = Vec::with_capacity(eval.selected_entries.len());
    let mut updated_entries = Vec::with_capacity(eval.selected_entries.len());
    for mut entry in eval.selected_entries {
        let tid = row_str(&entry, "id").to_string();
        let uid = row_str(&entry, "user_id").to_string();
        let pid = row_str(&entry, "project_id").to_string();
        let pname = if pid.is_empty() {
            let legacy = row_str(&entry, "project");
            if legacy.is_empty() {
                None
            } else {
                Some(legacy.to_string())
            }
        } else {
            projects.get(&pid).cloned()
        };
        let is_ot = row_bool(&entry, "is_overtime");
        let mins = entry_duration_minutes(&entry).unwrap_or(0);

        let mut line = Row::new();
        line.insert("id".into(), Value::Text(new_id()));
        line.insert("settlement_id".into(), Value::Text(sid.clone()));
        line.insert("time_entry_id".into(), Value::Text(tid));
        line.insert("user_id".into(), Value::Text(uid));
        line.insert(
            "project_id".into(),
            if pid.is_empty() {
                Value::Null
            } else {
                Value::Text(pid)
            },
        );
        line.insert(
            "project_name".into(),
            pname.map(Value::Text).unwrap_or(Value::Null),
        );
        line.insert("is_overtime".into(), Value::Int(if is_ot { 1 } else { 0 }));
        line.insert("duration_minutes".into(), Value::Int(mins));
        line.insert("rate_snapshot".into(), Value::Int(1));
        if let Some(ts) = parse_iso_unix(row_str(&entry, "started_at")) {
            line.insert("work_date".into(), Value::Text(local_date_of(ts, &eval.tz)));
        }
        let uid_key = row_str(&entry, "user_id").to_string();
        let pid_key = row_str(&entry, "project_id").to_string();
        if !pid_key.is_empty() {
            if let Some(rate) = pay_rates.get(&(uid_key, pid_key)) {
                line.insert("rate_pay_type".into(), Value::Text(rate.pay_type.clone()));
                line.insert(
                    "rate_daily_minor".into(),
                    rate.daily_rate_minor.map(Value::Int).unwrap_or(Value::Null),
                );
                line.insert(
                    "rate_hourly_minor".into(),
                    rate.hourly_rate_minor
                        .map(Value::Int)
                        .unwrap_or(Value::Null),
                );
                line.insert(
                    "rate_overtime_hourly_minor".into(),
                    rate.overtime_hourly_rate_minor
                        .map(Value::Int)
                        .unwrap_or(Value::Null),
                );
                line.insert("rate_currency".into(), Value::Text(rate.currency.clone()));
            }
        }
        te_lines.push(line);

        entry.insert("settled_at".into(), Value::Text(now.clone()));
        entry.insert("settled_by_settlement_id".into(), Value::Text(sid.clone()));
        updated_entries.push(entry);
    }

    let mut rb_lines = Vec::with_capacity(eval.selected_reimbursements.len());
    let mut updated_reimbs = Vec::with_capacity(eval.selected_reimbursements.len());
    for mut reimb in eval.selected_reimbursements {
        let rid = row_str(&reimb, "id").to_string();
        let uid = row_str(&reimb, "user_id").to_string();
        let amount = row_i64(&reimb, "amount_minor").unwrap_or(0);
        let currency = row_str(&reimb, "currency").to_ascii_uppercase();

        let mut line = Row::new();
        line.insert("id".into(), Value::Text(new_id()));
        line.insert("settlement_id".into(), Value::Text(sid.clone()));
        line.insert("reimbursement_id".into(), Value::Text(rid));
        line.insert("user_id".into(), Value::Text(uid));
        line.insert("amount_minor".into(), Value::Int(amount));
        line.insert("currency".into(), Value::Text(currency));
        rb_lines.push(line);

        reimb.insert("settled_at".into(), Value::Text(now.clone()));
        reimb.insert("settled_by_settlement_id".into(), Value::Text(sid.clone()));
        updated_reimbs.push(reimb);
    }

    {
        let mut tx = store.begin_write();
        tx.put_row("settlements", srow.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        for line in te_lines {
            tx.put_row("settlement_time_entry_lines", line)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        for line in rb_lines {
            tx.put_row("settlement_reimbursement_lines", line)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        for e in updated_entries {
            tx.put_row("time_entries", e)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        for r in updated_reimbs {
            tx.put_row("reimbursements", r)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&admin_id),
        "settlement.confirmed",
        "settlement",
        &sid,
        JsonValue::obj(vec![
            ("from", JsonValue::from(input.from)),
            ("to", JsonValue::from(input.to)),
            ("timeEntryCount", JsonValue::Int(te_count)),
            ("reimbursementCount", JsonValue::Int(rb_count)),
            ("note", note.map(JsonValue::from).unwrap_or(JsonValue::Null)),
        ]),
    );

    let (record, _, _) = build_settlement_record_json(&store, &srow, forced_user_id)
        .ok_or_else(|| ApiError::new("internal_error"))?;
    let body = JsonValue::obj(vec![("settlement", record)]);
    state.save_idempotency(
        &mut store,
        (&admin_id, route_key, idem_key),
        &payload_hash,
        201,
        &body,
    );
    Ok(Response::json(201, &body))
}

fn list_settlements_impl(
    store: &LedgerStore,
    req: &Request,
    forced_user_id: Option<&str>,
) -> Result<Response, ApiError> {
    let limit = parse_limit(req.query.get("limit").map(String::as_str))?;
    let cursor = decode_cursor(req.query.get("cursor").map(String::as_str))?;
    let from = req
        .query
        .get("from")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    let to = req
        .query
        .get("to")
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    if let Some(f) = from {
        if !is_valid_date(f) {
            return Err(ApiError::validation("from"));
        }
    }
    if let Some(t) = to {
        if !is_valid_date(t) {
            return Err(ApiError::validation("to"));
        }
    }
    let include_undone = !matches!(
        req.query.get("includeUndone").map(String::as_str),
        Some("0") | Some("false")
    );
    let filter_user = forced_user_id.or_else(|| {
        req.query
            .get("userId")
            .map(String::as_str)
            .filter(|s| !s.is_empty())
    });

    let mut rows = store.scan_rows("settlements").unwrap_or_default();
    rows.sort_by(|a, b| {
        row_str(b, "created_at")
            .cmp(row_str(a, "created_at"))
            .then_with(|| row_str(b, "id").cmp(row_str(a, "id")))
    });

    let mut items = Vec::new();
    let mut next_cursor: Option<String> = None;

    for row in rows {
        let created_at = row_str(&row, "created_at");
        let id = row_str(&row, "id");
        if let Some((ck, cid)) = &cursor {
            if (created_at, id) >= (ck.as_str(), cid.as_str()) {
                continue;
            }
        }
        if !include_undone && !row_str(&row, "undone_at").is_empty() {
            continue;
        }
        if let Some(f) = from {
            if row_str(&row, "to_date") < f {
                continue;
            }
        }
        if let Some(t) = to {
            if row_str(&row, "from_date") > t {
                continue;
            }
        }

        // For /api/me/settlements, slice strictly to caller; for admin ?userId=, filter by participation.
        if let Some(uid) = forced_user_id {
            let Some((rec, _, _)) = build_settlement_record_json(store, &row, Some(uid)) else {
                continue;
            };
            if items.len() == limit {
                next_cursor = Some(encode_cursor(created_at, id));
                break;
            }
            items.push(rec);
        } else {
            if let Some(uid) = filter_user {
                let has_te = store
                    .query_index_eq(
                        "settlement_time_entry_lines",
                        "stel_settlement_idx",
                        &[Value::Text(id.into())],
                    )
                    .unwrap_or_default()
                    .iter()
                    .any(|r| row_str(r, "user_id") == uid);
                let has_rb = store
                    .query_index_eq(
                        "settlement_reimbursement_lines",
                        "srl_settlement_idx",
                        &[Value::Text(id.into())],
                    )
                    .unwrap_or_default()
                    .iter()
                    .any(|r| row_str(r, "user_id") == uid);
                if !has_te && !has_rb {
                    continue;
                }
            }
            let Some((rec, _, _)) = build_settlement_record_json(store, &row, None) else {
                continue;
            };
            if items.len() == limit {
                next_cursor = Some(encode_cursor(created_at, id));
                break;
            }
            items.push(rec);
        }
    }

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

/// `GET /api/admin/settlements`
pub fn get_admin_settlements(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    let store = state.lock_store();
    list_settlements_impl(&store, req, None)
}

/// `GET /api/me/settlements`
pub fn get_me_settlements(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let store = state.lock_store();
    list_settlements_impl(&store, req, Some(uid))
}

fn build_settlement_detail_lines(
    store: &LedgerStore,
    sid: &str,
    slice_user_id: Option<&str>,
) -> (Vec<JsonValue>, Vec<JsonValue>) {
    let tz = ledger_timezone(store);
    let (users, _projects, _positions) = load_lookups(store);

    let mut te_lines = store
        .query_index_eq(
            "settlement_time_entry_lines",
            "stel_settlement_idx",
            &[Value::Text(sid.into())],
        )
        .unwrap_or_default();
    let mut rb_lines = store
        .query_index_eq(
            "settlement_reimbursement_lines",
            "srl_settlement_idx",
            &[Value::Text(sid.into())],
        )
        .unwrap_or_default();

    if let Some(uid) = slice_user_id {
        te_lines.retain(|r| row_str(r, "user_id") == uid);
        rb_lines.retain(|r| row_str(r, "user_id") == uid);
    }

    let mut te_items: Vec<(String, String, String, JsonValue)> = Vec::with_capacity(te_lines.len());
    for line in &te_lines {
        let tid = row_str(line, "time_entry_id");
        let uid = row_str(line, "user_id");
        let pid_raw = row_str(line, "project_id");
        let pname_raw = row_str(line, "project_name");
        let mins = row_i64(line, "duration_minutes").unwrap_or(0);
        let is_ot = row_bool(line, "is_overtime");

        let te_row = store
            .get_row("time_entries", &[Value::Text(tid.into())])
            .ok()
            .flatten();
        let started_at = te_row
            .as_ref()
            .map(|r| row_str(r, "started_at").to_string())
            .unwrap_or_default();
        let ended_at = te_row
            .as_ref()
            .map(|r| row_str(r, "ended_at").to_string())
            .unwrap_or_default();
        let note = te_row
            .as_ref()
            .map(|r| row_str(r, "note").to_string())
            .unwrap_or_default();
        let work_date = parse_iso_unix(&started_at)
            .map(|ts| local_date_of(ts, &tz))
            .unwrap_or_default();

        let item = JsonValue::obj(vec![
            ("id", JsonValue::from(tid)),
            ("userId", JsonValue::from(uid)),
            (
                "userDisplayName",
                JsonValue::from(user_display_name(&users, uid)),
            ),
            (
                "projectId",
                if pid_raw.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(pid_raw)
                },
            ),
            (
                "projectName",
                if pname_raw.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(pname_raw)
                },
            ),
            ("date", JsonValue::from(work_date.as_str())),
            (
                "startedAt",
                if started_at.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(started_at.as_str())
                },
            ),
            (
                "endedAt",
                if ended_at.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(ended_at.as_str())
                },
            ),
            ("durationMinutes", JsonValue::Int(mins)),
            ("isOvertime", JsonValue::Bool(is_ot)),
            (
                "note",
                if note.is_empty() {
                    JsonValue::Null
                } else {
                    JsonValue::from(note.as_str())
                },
            ),
        ]);
        te_items.push((work_date, started_at, tid.to_string(), item));
    }
    te_items.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| b.2.cmp(&a.2))
    });

    let mut rb_items: Vec<(String, String, JsonValue)> = Vec::with_capacity(rb_lines.len());
    for line in &rb_lines {
        let rid = row_str(line, "reimbursement_id");
        let uid = row_str(line, "user_id");
        let amount_minor = row_i64(line, "amount_minor").unwrap_or(0);
        let currency = row_str(line, "currency").to_ascii_uppercase();

        let rb_row = store
            .get_row("reimbursements", &[Value::Text(rid.into())])
            .ok()
            .flatten();
        let expense_date = rb_row
            .as_ref()
            .map(|r| reimbursement_expense_date(r).to_string())
            .unwrap_or_default();
        let category = rb_row
            .as_ref()
            .map(|r| {
                let c = row_str(r, "category");
                if c.is_empty() {
                    "other".to_string()
                } else {
                    c.to_string()
                }
            })
            .unwrap_or_else(|| "other".to_string());
        let description = rb_row
            .as_ref()
            .map(|r| row_str(r, "description").to_string())
            .unwrap_or_default();

        let receipt_items = rb_row.as_ref().map(read_receipt_items).unwrap_or_default();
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
        let first_receipt_id = receipt_items.first().map(|i| i.file_id.as_str());
        let transport_mode = rb_row
            .as_ref()
            .map(|r| row_str(r, "transport_mode"))
            .filter(|v| !v.is_empty());
        let transport_from = rb_row
            .as_ref()
            .map(|r| row_str(r, "transport_from"))
            .filter(|v| !v.is_empty());
        let transport_to = rb_row
            .as_ref()
            .map(|r| row_str(r, "transport_to"))
            .filter(|v| !v.is_empty());

        let item = JsonValue::obj(vec![
            ("id", JsonValue::from(rid)),
            ("userId", JsonValue::from(uid)),
            (
                "userDisplayName",
                JsonValue::from(user_display_name(&users, uid)),
            ),
            ("expenseDate", JsonValue::from(expense_date.as_str())),
            ("category", JsonValue::from(category.as_str())),
            (
                "transportMode",
                transport_mode
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            (
                "transportFrom",
                transport_from
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            (
                "transportTo",
                transport_to.map(JsonValue::from).unwrap_or(JsonValue::Null),
            ),
            ("currency", JsonValue::from(currency.as_str())),
            ("amountMinor", JsonValue::Int(amount_minor)),
            ("description", JsonValue::from(description.as_str())),
            (
                "receiptFileId",
                first_receipt_id
                    .map(JsonValue::from)
                    .unwrap_or(JsonValue::Null),
            ),
            ("receiptCount", JsonValue::Int(receipts_arr.len() as i64)),
            ("receipts", JsonValue::Array(receipts_arr)),
        ]);
        rb_items.push((expense_date, rid.to_string(), item));
    }
    rb_items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));

    (
        te_items.into_iter().map(|(_, _, _, v)| v).collect(),
        rb_items.into_iter().map(|(_, _, v)| v).collect(),
    )
}

fn settlement_detail_impl(
    state: &AppState,
    id: &str,
    slice_user_id: Option<&str>,
) -> Result<Response, ApiError> {
    let store = state.lock_store();
    let srow = store
        .get_row("settlements", &[Value::Text(id.into())])
        .ok()
        .flatten()
        .ok_or_else(|| ApiError::new("not_found"))?;
    let (record, te_ids, rb_ids) = build_settlement_record_json(&store, &srow, slice_user_id)
        .ok_or_else(|| ApiError::new("not_found"))?;
    let (time_entries, reimbursements) = build_settlement_detail_lines(&store, id, slice_user_id);

    Ok(Response::json(
        200,
        &JsonValue::obj(vec![
            ("settlement", record),
            (
                "timeEntryIds",
                JsonValue::Array(te_ids.into_iter().map(JsonValue::from).collect()),
            ),
            (
                "reimbursementIds",
                JsonValue::Array(rb_ids.into_iter().map(JsonValue::from).collect()),
            ),
            ("timeEntries", JsonValue::Array(time_entries)),
            ("reimbursements", JsonValue::Array(reimbursements)),
        ]),
    ))
}

/// `GET /api/admin/settlements/:id`
pub fn get_admin_settlement_detail(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    settlement_detail_impl(state, id, None)
}

/// `GET /api/me/settlements/:id`
pub fn get_me_settlement_detail(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    settlement_detail_impl(state, id, Some(&uid))
}

/// `POST /api/admin/settlements/:id/undo`
pub fn post_admin_settlement_undo(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let admin = state.require_admin(req)?;
    let admin_id = row_str(&admin.user, "id").to_string();
    settlement_undo_impl(state, req, id, &admin_id, None)
}

/// `POST /api/me/settlements/:id/undo`
pub fn post_me_settlement_undo(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id").to_string();
    settlement_undo_impl(state, req, id, &uid, Some(&uid))
}

fn settlement_undo_impl(
    state: &AppState,
    req: &Request,
    id: &str,
    actor_id: &str,
    member_only_uid: Option<&str>,
) -> Result<Response, ApiError> {
    let admin_id = actor_id.to_string();

    let reason = if req.body.is_empty() {
        None
    } else {
        let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
        if body_str.trim().is_empty() {
            None
        } else {
            let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
            parse_optional_text_max(json.get("reason"), "reason", SETTLEMENT_NOTE_MAX)?
        }
    };

    let mut store = state.lock_store();
    let mut srow = store
        .get_row("settlements", &[Value::Text(id.into())])
        .ok()
        .flatten()
        .ok_or_else(|| ApiError::new("not_found"))?;

    let pre_te_lines = store
        .query_index_eq(
            "settlement_time_entry_lines",
            "stel_settlement_idx",
            &[Value::Text(id.into())],
        )
        .unwrap_or_default();
    let pre_rb_lines = store
        .query_index_eq(
            "settlement_reimbursement_lines",
            "srl_settlement_idx",
            &[Value::Text(id.into())],
        )
        .unwrap_or_default();

    if let Some(uid) = member_only_uid {
        let has_self = pre_te_lines.iter().any(|r| row_str(r, "user_id") == uid)
            || pre_rb_lines.iter().any(|r| row_str(r, "user_id") == uid);
        if !has_self {
            return Err(ApiError::new("not_found"));
        }
        let contains_other = pre_te_lines.iter().any(|r| row_str(r, "user_id") != uid)
            || pre_rb_lines.iter().any(|r| row_str(r, "user_id") != uid);
        if row_str(&srow, "created_by") != uid || contains_other {
            return Err(ApiError::new("forbidden"));
        }
    }

    if !row_str(&srow, "undone_at").is_empty() {
        return Err(ApiError::new("settlement_already_undone"));
    }

    let now = now_iso_minute();
    srow.insert("undone_at".into(), Value::Text(now.clone()));
    srow.insert("undone_by".into(), Value::Text(admin_id.clone()));
    srow.insert(
        "undo_reason".into(),
        reason.clone().map(Value::Text).unwrap_or(Value::Null),
    );

    // Map of active settlements (excluding `id` which is being undone now).
    let active_settlements: HashMap<String, String> = store
        .scan_rows("settlements")
        .unwrap_or_default()
        .into_iter()
        .filter(|r| row_str(r, "id") != id && row_str(r, "undone_at").is_empty())
        .map(|r| {
            (
                row_str(&r, "id").to_string(),
                row_str(&r, "created_at").to_string(),
            )
        })
        .collect();

    let te_lines = store
        .query_index_eq(
            "settlement_time_entry_lines",
            "stel_settlement_idx",
            &[Value::Text(id.into())],
        )
        .unwrap_or_default();
    let rb_lines = store
        .query_index_eq(
            "settlement_reimbursement_lines",
            "srl_settlement_idx",
            &[Value::Text(id.into())],
        )
        .unwrap_or_default();

    let mut updated_entries = Vec::new();
    for line in &te_lines {
        let tid = row_str(line, "time_entry_id");
        let Some(mut entry) = store
            .get_row("time_entries", &[Value::Text(tid.into())])
            .ok()
            .flatten()
        else {
            continue;
        };
        let remaining = store
            .query_index_eq(
                "settlement_time_entry_lines",
                "stel_entry_idx",
                &[Value::Text(tid.into())],
            )
            .unwrap_or_default();
        let best = remaining
            .iter()
            .filter_map(|l| {
                let lsid = row_str(l, "settlement_id");
                active_settlements.get(lsid).map(|cat| (cat.as_str(), lsid))
            })
            .max();
        if let Some((cat, lsid)) = best {
            entry.insert("settled_at".into(), Value::Text(cat.to_string()));
            entry.insert(
                "settled_by_settlement_id".into(),
                Value::Text(lsid.to_string()),
            );
        } else {
            entry.insert("settled_at".into(), Value::Null);
            entry.insert("settled_by_settlement_id".into(), Value::Null);
        }
        updated_entries.push(entry);
    }

    let mut updated_reimbs = Vec::new();
    for line in &rb_lines {
        let rid = row_str(line, "reimbursement_id");
        let Some(mut reimb) = store
            .get_row("reimbursements", &[Value::Text(rid.into())])
            .ok()
            .flatten()
        else {
            continue;
        };
        let remaining = store
            .query_index_eq(
                "settlement_reimbursement_lines",
                "srl_reimb_idx",
                &[Value::Text(rid.into())],
            )
            .unwrap_or_default();
        let best = remaining
            .iter()
            .filter_map(|l| {
                let lsid = row_str(l, "settlement_id");
                active_settlements.get(lsid).map(|cat| (cat.as_str(), lsid))
            })
            .max();
        if let Some((cat, lsid)) = best {
            reimb.insert("settled_at".into(), Value::Text(cat.to_string()));
            reimb.insert(
                "settled_by_settlement_id".into(),
                Value::Text(lsid.to_string()),
            );
        } else {
            reimb.insert("settled_at".into(), Value::Null);
            reimb.insert("settled_by_settlement_id".into(), Value::Null);
        }
        updated_reimbs.push(reimb);
    }

    {
        let mut tx = store.begin_write();
        tx.put_row("settlements", srow.clone())
            .map_err(|_| ApiError::new("internal_error"))?;
        for e in updated_entries {
            tx.put_row("time_entries", e)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        for r in updated_reimbs {
            tx.put_row("reimbursements", r)
                .map_err(|_| ApiError::new("internal_error"))?;
        }
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    state.append_audit(
        &mut store,
        Some(&admin_id),
        "settlement.undone",
        "settlement",
        id,
        JsonValue::obj(vec![(
            "reason",
            reason.map(JsonValue::from).unwrap_or(JsonValue::Null),
        )]),
    );

    let (record, _, _) = build_settlement_record_json(&store, &srow, member_only_uid)
        .ok_or_else(|| ApiError::new("internal_error"))?;
    Ok(Response::json(
        200,
        &JsonValue::obj(vec![("settlement", record)]),
    ))
}

// ---------- Streaming ZIP + 5-sheet .xlsx export ----------

struct ArchiveFilePlan {
    zip_path: String,
    disk_path: PathBuf,
    file_id: String,
}

fn format_local_hhmm(unix_secs: i64, tz: &str) -> String {
    let off = tz_offset_secs_at(tz, unix_secs);
    let local = unix_secs + off;
    let rem = local.rem_euclid(86_400);
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    format!("{hh:02}:{mm:02}")
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn sniff_file_ext(store: &LedgerStore, files_dir: &std::path::Path, file_id: &str) -> &'static str {
    let mime = store
        .get_row("files", &[Value::Text(file_id.into())])
        .ok()
        .flatten()
        .map(|f| {
            let m = row_str(&f, "mime_type");
            if m.is_empty() {
                row_str(&f, "mime").to_string()
            } else {
                m.to_string()
            }
        })
        .unwrap_or_default();
    let mut prefix = [0u8; 16];
    let n = File::open(files_dir.join(file_id))
        .ok()
        .and_then(|mut f| f.read(&mut prefix).ok())
        .unwrap_or(0);
    extension_for_file(&mime, if n > 0 { Some(&prefix[..n]) } else { None })
}

struct ExportContext<'a> {
    from: &'a str,
    to: &'a str,
    tz: &'a str,
    settlement_id: Option<&'a str>,
    entries: &'a [Row],
    reimbursements: &'a [Row],
}

fn build_export_plan(
    store: &LedgerStore,
    files_dir: &std::path::Path,
    ctx: &ExportContext<'_>,
) -> Result<(Vec<u8>, Vec<ArchiveFilePlan>), ApiError> {
    let (users, projects, positions) = load_lookups(store);
    let mut entries: Vec<&Row> = ctx.entries.iter().collect();
    entries.sort_by(|a, b| {
        row_str(a, "started_at")
            .cmp(row_str(b, "started_at"))
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });
    let mut reimbs: Vec<&Row> = ctx.reimbursements.iter().collect();
    reimbs.sort_by(|a, b| {
        reimbursement_expense_date(a)
            .cmp(reimbursement_expense_date(b))
            .then_with(|| row_str(a, "id").cmp(row_str(b, "id")))
    });

    let mut file_plans: Vec<ArchiveFilePlan> = Vec::new();

    // Collect revision attachments indexed by (target_kind, target_id)
    let mut rev_atts: HashMap<(String, String), Vec<(String, String)>> = HashMap::new();
    for rev in store.scan_rows("entry_revisions").unwrap_or_default() {
        let tk = row_str(&rev, "target_kind").to_string();
        let tid = row_str(&rev, "target_id").to_string();
        let cdate = parse_iso_unix(row_str(&rev, "created_at"))
            .map(|ts| local_date_of(ts, ctx.tz))
            .unwrap_or_else(|| ctx.from.to_string());
        for fid in read_json_str_array(row_str(&rev, "attachment_file_ids_json")) {
            rev_atts
                .entry((tk.clone(), tid.clone()))
                .or_default()
                .push((cdate.clone(), fid));
        }
    }

    // Counters for deterministic filenames per date
    let mut t_seq_by_date: HashMap<String, usize> = HashMap::new();
    let mut v_seq_by_date: HashMap<String, usize> = HashMap::new();
    let mut r_seq_by_date: HashMap<String, usize> = HashMap::new();

    // Sheet 4: 时段明细 + collect T/V attachments
    let mut slice_rows = vec![vec![
        XlsxCell::text("日期"),
        XlsxCell::text("成员"),
        XlsxCell::text("项目"),
        XlsxCell::text("开始"),
        XlsxCell::text("结束"),
        XlsxCell::text("时长(小时)"),
        XlsxCell::text("加班"),
        XlsxCell::text("已结算"),
        XlsxCell::text("备注"),
        XlsxCell::text("附件"),
    ]];

    // Aggregates for Sheet 1 (成员总表), Sheet 2 (项目明细), Sheet 3 (每日明细)
    // user_id -> (worked_dates, reg_mins, ot_mins, reimb_by_currency)
    type UserSummaryAgg = (BTreeSet<String>, i64, i64, BTreeMap<String, i64>);
    let mut user_summary: BTreeMap<String, UserSummaryAgg> = BTreeMap::new();
    // (user_id, project_name) -> (worked_dates, entry_count, reg_mins, ot_mins)
    type ProjSummaryAgg = (BTreeSet<String>, i64, i64, i64);
    let mut proj_summary: BTreeMap<(String, String), ProjSummaryAgg> = BTreeMap::new();
    // (date, user_id) -> (reg_mins, ot_mins, entry_count)
    let mut daily_summary: BTreeMap<(String, String), (i64, i64, i64)> = BTreeMap::new();

    for e in &entries {
        let eid = row_str(e, "id");
        let uid = row_str(e, "user_id").to_string();
        let uname = user_display_name(&users, &uid);
        let pid = row_str(e, "project_id");
        let pname = if !pid.is_empty() {
            projects
                .get(pid)
                .cloned()
                .unwrap_or_else(|| pid.to_string())
        } else {
            let legacy = row_str(e, "project");
            if legacy.is_empty() {
                "未分配项目".to_string()
            } else {
                legacy.to_string()
            }
        };
        let start_s = parse_iso_unix(row_str(e, "started_at")).unwrap_or(0);
        let end_s = parse_iso_unix(row_str(e, "ended_at")).unwrap_or(start_s);
        let wdate = local_date_of(start_s, ctx.tz);
        let mins = ((end_s - start_s).max(0)) / 60;
        let is_ot = row_bool(e, "is_overtime");
        let settled_str = if !row_str(e, "settled_by_settlement_id").is_empty() {
            "是"
        } else {
            "否"
        };

        let us = user_summary.entry(uid.clone()).or_default();
        us.0.insert(wdate.clone());
        if is_ot {
            us.2 += mins;
        } else {
            us.1 += mins;
        }

        let ps = proj_summary
            .entry((uid.clone(), pname.clone()))
            .or_default();
        ps.0.insert(wdate.clone());
        ps.1 += 1;
        if is_ot {
            ps.3 += mins;
        } else {
            ps.2 += mins;
        }

        let ds = daily_summary
            .entry((wdate.clone(), uid.clone()))
            .or_default();
        if is_ot {
            ds.1 += mins;
        } else {
            ds.0 += mins;
        }
        ds.2 += 1;

        let mut att_names = Vec::new();
        let photo_ids = read_entry_photo_ids(store, eid);
        if !photo_ids.is_empty() {
            let ymd = wdate.replace('-', "");
            let seq = t_seq_by_date.entry(ymd.clone()).or_insert(0);
            *seq += 1;
            let seq_num = *seq;
            for (idx, fid) in photo_ids.iter().enumerate() {
                let ext = sniff_file_ext(store, files_dir, fid);
                let zpath = format!(
                    "attachments/T{ymd}-{seq_num:02}-{}{ext}",
                    letter_suffix(idx)
                );
                att_names.push(zpath.clone());
                file_plans.push(ArchiveFilePlan {
                    zip_path: zpath,
                    disk_path: files_dir.join(fid),
                    file_id: fid.clone(),
                });
            }
        }
        if let Some(revs) = rev_atts.get(&("time_entry".into(), eid.to_string())) {
            let ymd = revs
                .first()
                .map(|(d, _)| d.replace('-', ""))
                .unwrap_or_else(|| wdate.replace('-', ""));
            let seq = v_seq_by_date.entry(ymd.clone()).or_insert(0);
            *seq += 1;
            let seq_num = *seq;
            for (idx, (_, fid)) in revs.iter().enumerate() {
                let ext = sniff_file_ext(store, files_dir, fid);
                let zpath = format!(
                    "attachments/V{ymd}-{seq_num:02}-{}{ext}",
                    letter_suffix(idx)
                );
                att_names.push(zpath.clone());
                file_plans.push(ArchiveFilePlan {
                    zip_path: zpath,
                    disk_path: files_dir.join(fid),
                    file_id: fid.clone(),
                });
            }
        }

        slice_rows.push(vec![
            XlsxCell::text(wdate),
            XlsxCell::text(uname),
            XlsxCell::text(pname),
            XlsxCell::text(format_local_hhmm(start_s, ctx.tz)),
            XlsxCell::text(format_local_hhmm(end_s, ctx.tz)),
            XlsxCell::Number(round2(mins as f64 / 60.0)),
            XlsxCell::text(if is_ot { "是" } else { "否" }),
            XlsxCell::text(settled_str),
            XlsxCell::text(row_str(e, "note")),
            XlsxCell::text(att_names.join("; ")),
        ]);
    }

    // Sheet 5: 报销明细 + collect R receipts & V revision attachments
    let mut reimb_rows = vec![vec![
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
        XlsxCell::text("已结算"),
        XlsxCell::text("Invoice 凭证"),
        XlsxCell::text("平台截图"),
        XlsxCell::text("其他凭证"),
        XlsxCell::text("凭证数量"),
    ]];

    for r in &reimbs {
        let rid = row_str(r, "id");
        let uid = row_str(r, "user_id").to_string();
        let uname = user_display_name(&users, &uid);
        let ed = reimbursement_expense_date(r).to_string();
        let cat = {
            let c = row_str(r, "category");
            if c.is_empty() {
                "other"
            } else {
                c
            }
        };
        let cat_label = reimbursement_category_label_zh(cat);
        let status_label = reimbursement_status_label_zh(row_str(r, "status"));
        let currency = row_str(r, "currency").to_ascii_uppercase();
        let minor = row_i64(r, "amount_minor").unwrap_or(0);
        let settled_str = if !row_str(r, "settled_by_settlement_id").is_empty() {
            "是"
        } else {
            "否"
        };

        let us = user_summary.entry(uid.clone()).or_default();
        *us.3.entry(currency.clone()).or_insert(0) += minor;

        let mut invoice_names = Vec::new();
        let mut platform_names = Vec::new();
        let mut general_names = Vec::new();
        let mut inv_count = 0usize;
        let mut plat_count = 0usize;
        let mut gen_count = 0usize;
        let receipt_items = read_receipt_items(r);
        if !receipt_items.is_empty() {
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
                let ext = sniff_file_ext(store, files_dir, &item.file_id);
                let zpath = receipt_archive_path(&ymd, seq_num, &item.kind, k_idx, ext);
                match item.kind.as_str() {
                    "invoice" => {
                        inv_count += 1;
                        invoice_names.push(zpath.clone());
                    }
                    "platform_screenshot" => {
                        plat_count += 1;
                        platform_names.push(zpath.clone());
                    }
                    _ => {
                        gen_count += 1;
                        general_names.push(zpath.clone());
                    }
                }
                file_plans.push(ArchiveFilePlan {
                    zip_path: zpath,
                    disk_path: files_dir.join(&item.file_id),
                    file_id: item.file_id.clone(),
                });
            }
        }
        if let Some(revs) = rev_atts.get(&("reimbursement".into(), rid.to_string())) {
            let ymd = revs
                .first()
                .map(|(d, _)| d.replace('-', ""))
                .unwrap_or_else(|| ed.replace('-', ""));
            let seq = v_seq_by_date.entry(ymd.clone()).or_insert(0);
            *seq += 1;
            let seq_num = *seq;
            for (idx, (_, fid)) in revs.iter().enumerate() {
                let ext = sniff_file_ext(store, files_dir, fid);
                let zpath = format!(
                    "attachments/V{ymd}-{seq_num:02}-{}{ext}",
                    letter_suffix(idx)
                );
                general_names.push(zpath.clone());
                file_plans.push(ArchiveFilePlan {
                    zip_path: zpath,
                    disk_path: files_dir.join(fid),
                    file_id: fid.clone(),
                });
            }
        }

        let desc = {
            let d = row_str(r, "description");
            if d.is_empty() {
                row_str(r, "note")
            } else {
                d
            }
        };
        reimb_rows.push(vec![
            XlsxCell::text(ed),
            XlsxCell::text(uname),
            XlsxCell::text(cat_label),
            XlsxCell::text(transport_mode_label_zh(row_str(r, "transport_mode"))),
            XlsxCell::text(row_str(r, "transport_from")),
            XlsxCell::text(row_str(r, "transport_to")),
            XlsxCell::text(desc),
            XlsxCell::text(currency),
            XlsxCell::Number(round2(minor as f64 / 100.0)),
            XlsxCell::text(status_label),
            XlsxCell::text(settled_str),
            XlsxCell::text(invoice_names.join("; ")),
            XlsxCell::text(platform_names.join("; ")),
            XlsxCell::text(general_names.join("; ")),
            XlsxCell::text(format_receipt_slot_summary(inv_count, plat_count, gen_count)),
        ]);
    }

    // Sheet 1: 结算总表
    let mut summary_rows = vec![vec![
        XlsxCell::text("成员"),
        XlsxCell::text("职位"),
        XlsxCell::text("区间"),
        XlsxCell::text("结算批次"),
        XlsxCell::text("出勤天数"),
        XlsxCell::text("正常工时(小时)"),
        XlsxCell::text("加班工时(小时)"),
        XlsxCell::text("合计工时(小时)"),
        XlsxCell::text("已批报销(分币种)"),
    ]];
    let range_str = format!("{} ~ {}", ctx.from, ctx.to);
    let batch_str = ctx.settlement_id.unwrap_or("区间导出");
    for (uid, (dates, reg, ot, currencies)) in &user_summary {
        let cur_str = currencies
            .iter()
            .map(|(c, m)| format!("{c} {:.2}", *m as f64 / 100.0))
            .collect::<Vec<_>>()
            .join(" / ");
        summary_rows.push(vec![
            XlsxCell::text(user_display_name(&users, uid)),
            XlsxCell::text(user_position_name(&users, &positions, uid).unwrap_or_default()),
            XlsxCell::text(range_str.as_str()),
            XlsxCell::text(batch_str),
            XlsxCell::Int(dates.len() as i64),
            XlsxCell::Number(round2(*reg as f64 / 60.0)),
            XlsxCell::Number(round2(*ot as f64 / 60.0)),
            XlsxCell::Number(round2((*reg + *ot) as f64 / 60.0)),
            XlsxCell::text(cur_str),
        ]);
    }

    // Sheet 2: 项目明细
    let mut proj_rows = vec![vec![
        XlsxCell::text("成员"),
        XlsxCell::text("项目"),
        XlsxCell::text("出勤天数"),
        XlsxCell::text("条数"),
        XlsxCell::text("正常工时(小时)"),
        XlsxCell::text("加班工时(小时)"),
        XlsxCell::text("合计工时(小时)"),
    ]];
    for ((uid, pname), (dates, cnt, reg, ot)) in &proj_summary {
        proj_rows.push(vec![
            XlsxCell::text(user_display_name(&users, uid)),
            XlsxCell::text(pname.as_str()),
            XlsxCell::Int(dates.len() as i64),
            XlsxCell::Int(*cnt),
            XlsxCell::Number(round2(*reg as f64 / 60.0)),
            XlsxCell::Number(round2(*ot as f64 / 60.0)),
            XlsxCell::Number(round2((*reg + *ot) as f64 / 60.0)),
        ]);
    }

    // Sheet 3: 每日明细
    let mut daily_rows = vec![vec![
        XlsxCell::text("日期"),
        XlsxCell::text("成员"),
        XlsxCell::text("条数"),
        XlsxCell::text("正常工时(小时)"),
        XlsxCell::text("加班工时(小时)"),
        XlsxCell::text("合计工时(小时)"),
    ]];
    for ((wdate, uid), (reg, ot, cnt)) in &daily_summary {
        daily_rows.push(vec![
            XlsxCell::text(wdate.as_str()),
            XlsxCell::text(user_display_name(&users, uid)),
            XlsxCell::Int(*cnt),
            XlsxCell::Number(round2(*reg as f64 / 60.0)),
            XlsxCell::Number(round2(*ot as f64 / 60.0)),
            XlsxCell::Number(round2((*reg + *ot) as f64 / 60.0)),
        ]);
    }

    let sheets = vec![
        XlsxSheet {
            name: "结算总表".into(),
            rows: summary_rows,
        },
        XlsxSheet {
            name: "项目明细".into(),
            rows: proj_rows,
        },
        XlsxSheet {
            name: "每日明细".into(),
            rows: daily_rows,
        },
        XlsxSheet {
            name: "时段明细".into(),
            rows: slice_rows,
        },
        XlsxSheet {
            name: "报销明细".into(),
            rows: reimb_rows,
        },
    ];
    let xlsx_bytes = build_xlsx(&sheets).map_err(|_| ApiError::new("internal_error"))?;
    Ok((xlsx_bytes, file_plans))
}

fn stream_zip_response(
    filename: &str,
    xlsx_bytes: Vec<u8>,
    plans: Vec<ArchiveFilePlan>,
) -> Response {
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

    Response::stream(200, "application/zip", move |out| {
        let mut zip = ZipStreamWriter::new(out);
        zip.add_bytes("settlement.xlsx", &xlsx_bytes)?;
        let mut missing = Vec::new();
        for plan in plans {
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
    .with_header("Content-Disposition", cd)
}

/// `POST /api/admin/exports/settlement.zip`
pub fn post_admin_export_zip(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    let input = parse_selection_input(&json, None)?;

    let (xlsx, plans) = {
        let store = state.lock_store();
        let eval = evaluate_selection(&store, &input, true);
        let ctx = ExportContext {
            from: &input.from,
            to: &input.to,
            tz: &eval.tz,
            settlement_id: None,
            entries: &eval.selected_entries,
            reimbursements: &eval.selected_reimbursements,
        };
        build_export_plan(&store, &state.config.files_dir, &ctx)?
    };
    let fname = format!("settlement-{}-to-{}.zip", input.from, input.to);
    Ok(stream_zip_response(&fname, xlsx, plans))
}

/// `POST /api/me/exports/settlement.zip`
pub fn post_me_export_zip(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let body_str = std::str::from_utf8(&req.body).map_err(|_| ApiError::validation("body"))?;
    let json = parse_json(body_str).map_err(|_| ApiError::validation("body"))?;
    // Server strictly forces userIds = [caller.id] regardless of request payload.
    let input = parse_selection_input(&json, Some(uid))?;

    let (xlsx, plans) = {
        let store = state.lock_store();
        let eval = evaluate_selection(&store, &input, true);
        let ctx = ExportContext {
            from: &input.from,
            to: &input.to,
            tz: &eval.tz,
            settlement_id: None,
            entries: &eval.selected_entries,
            reimbursements: &eval.selected_reimbursements,
        };
        build_export_plan(&store, &state.config.files_dir, &ctx)?
    };
    let fname = format!("my-timesheet-{}-to-{}.zip", input.from, input.to);
    Ok(stream_zip_response(&fname, xlsx, plans))
}

fn export_settlement_by_id_impl(
    state: &AppState,
    id: &str,
    slice_user_id: Option<&str>,
    prefix: &str,
) -> Result<Response, ApiError> {
    let (fname, xlsx, plans) = {
        let store = state.lock_store();
        let srow = store
            .get_row("settlements", &[Value::Text(id.into())])
            .ok()
            .flatten()
            .ok_or_else(|| ApiError::new("not_found"))?;
        if !row_str(&srow, "undone_at").is_empty() {
            return Err(ApiError::new("settlement_already_undone"));
        }

        let mut te_lines = store
            .query_index_eq(
                "settlement_time_entry_lines",
                "stel_settlement_idx",
                &[Value::Text(id.into())],
            )
            .unwrap_or_default();
        let mut rb_lines = store
            .query_index_eq(
                "settlement_reimbursement_lines",
                "srl_settlement_idx",
                &[Value::Text(id.into())],
            )
            .unwrap_or_default();

        if let Some(uid) = slice_user_id {
            te_lines.retain(|r| row_str(r, "user_id") == uid);
            rb_lines.retain(|r| row_str(r, "user_id") == uid);
            if te_lines.is_empty() && rb_lines.is_empty() {
                return Err(ApiError::new("not_found"));
            }
        }

        let entries: Vec<Row> = te_lines
            .iter()
            .filter_map(|l| {
                store
                    .get_row(
                        "time_entries",
                        &[Value::Text(row_str(l, "time_entry_id").into())],
                    )
                    .ok()
                    .flatten()
            })
            .collect();
        let reimbs: Vec<Row> = rb_lines
            .iter()
            .filter_map(|l| {
                store
                    .get_row(
                        "reimbursements",
                        &[Value::Text(row_str(l, "reimbursement_id").into())],
                    )
                    .ok()
                    .flatten()
            })
            .collect();

        let from = row_str(&srow, "from_date");
        let to = row_str(&srow, "to_date");
        let tz = ledger_timezone(&store);
        let ctx = ExportContext {
            from,
            to,
            tz: &tz,
            settlement_id: Some(id),
            entries: &entries,
            reimbursements: &reimbs,
        };
        let (xlsx, plans) = build_export_plan(&store, &state.config.files_dir, &ctx)?;
        let fname = format!("{prefix}-{id}-{from}-to-{to}.zip");
        (fname, xlsx, plans)
    };
    Ok(stream_zip_response(&fname, xlsx, plans))
}

/// `GET /api/admin/settlements/:id/export.zip`
pub fn get_admin_settlement_export_zip(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    export_settlement_by_id_impl(state, id, None, "settlement")
}

/// `GET /api/me/settlements/:id/export.zip`
pub fn get_me_settlement_export_zip(
    state: &AppState,
    req: &Request,
    id: &str,
) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    export_settlement_by_id_impl(state, id, Some(uid), "my-timesheet")
}

fn percent_encode_utf8(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(*b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn render_employee_timesheet_xlsx(
    state: &AppState,
    user_id: &str,
    month_raw: &str,
    tz_query: Option<&str>,
) -> Result<Response, ApiError> {
    let (year, month) = parse_year_month(month_raw).ok_or_else(|| ApiError::validation("month"))?;
    let store = state.lock_store();
    let user = store
        .get_row("users", &[Value::Text(user_id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;
    let display_name = {
        let dn = row_str(&user, "display_name");
        if dn.is_empty() {
            row_str(&user, "username")
        } else {
            dn
        }
    }
    .to_string();
    let tz = tz_query
        .map(str::trim)
        .filter(|s| !s.is_empty() && crate::time::is_valid_iana_timezone(s))
        .map(str::to_string)
        .unwrap_or_else(|| {
            let utz = row_str(&user, "timezone");
            if !utz.is_empty() && crate::time::is_valid_iana_timezone(utz) {
                utz.to_string()
            } else {
                "Europe/London".to_string()
            }
        });

    let all_entries = store.scan_rows("time_entries").unwrap_or_default();
    let user_entries: Vec<&Row> = all_entries
        .iter()
        .filter(|e| {
            row_str(e, "user_id") == user_id
                && row_str(e, "status") == "closed"
                && row_str(e, "deleted_at").is_empty()
        })
        .collect();
    let days = aggregate_month_days(&user_entries, &tz, year, month);
    drop(store);

    let xlsx_bytes = build_employee_monthly_xlsx(&MonthlyTimesheetInput {
        display_name: display_name.clone(),
        year,
        month,
        days,
    })
    .map_err(|_| ApiError::new("internal_error"))?;

    let mut used = BTreeSet::new();
    let utf8_name = safe_timesheet_filename(&display_name, year, month, &mut used);
    let ascii_fallback: String = utf8_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cd = format!(
        "attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{}",
        percent_encode_utf8(&utf8_name)
    );
    Ok(Response::bytes(
        200,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        xlsx_bytes,
    )
    .with_header("Content-Disposition", cd)
    .with_header("Cache-Control", "no-store".to_string()))
}

/// `GET /api/admin/exports/employee-timesheet.xlsx?userId=<id>&month=YYYY-MM[&tz=<iana>]`
pub fn get_admin_employee_timesheet_xlsx(
    state: &AppState,
    req: &Request,
) -> Result<Response, ApiError> {
    let _admin = state.require_admin(req)?;
    let user_id = req
        .query
        .get("userId")
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("userId"))?;
    let month = req
        .query
        .get("month")
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("month"))?;
    render_employee_timesheet_xlsx(
        state,
        user_id,
        month,
        req.query.get("tz").map(String::as_str),
    )
}

/// `GET /api/me/exports/timesheet.xlsx?month=YYYY-MM[&tz=<iana>]`
pub fn get_me_timesheet_xlsx(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let uid = row_str(&authed.user, "id");
    let month = req
        .query
        .get("month")
        .map(String::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::validation("month"))?;
    render_employee_timesheet_xlsx(state, uid, month, req.query.get("tz").map(String::as_str))
}
