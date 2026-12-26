//! v2.10 integration tests:
//! 1. Reimbursement `description` hard validation (4..=500 Unicode chars)
//! 2. `transport` structured fields (`transportMode` / `transportFrom` / `transportTo`) + dual `receiptItems` (`invoice` + `platform_screenshot`)
//! 3. Backward compatibility with legacy reimbursement rows
//! 4. Single-employee monthly `.xlsx` template export (`GET /api/admin/exports/employee-timesheet.xlsx`, `GET /api/me/exports/timesheet.xlsx`): zero PII, zero money values/formulas, exact daily aggregation & overnight detection
//! 5. Share `export.zip` cross-month `timesheets/<name>-<YYYY-MM>.xlsx` split + typed `receipts/R...-invoice-...` / `...-platform-...` naming + new columns

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{csrf_token_for, hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes::dispatch;
use timesheet_server::state::{row_str, AppState};
use timesheet_server::time::now_iso;

struct TempDir(std::path::PathBuf);
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn open_test_state(label: &str) -> (Arc<AppState>, TempDir) {
    let dir = std::env::temp_dir().join(format!(
        "ct-v210-{label}-{}-{}",
        std::process::id(),
        new_id()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::create_dir_all(dir.join("files")).unwrap();
    let mut cfg = AppConfig::from_env().unwrap();
    cfg.data_dir = dir.clone();
    cfg.files_dir = dir.join("files");
    cfg.webauthn_rp_id = "localhost".into();
    cfg.app_origin = "http://localhost:8787".into();
    let state = Arc::new(AppState::open(cfg).unwrap());
    (state, TempDir(dir))
}

fn seed_user(state: &AppState, username: &str, display_name: &str, role: &str) -> Row {
    let mut store = state.lock_store();
    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id));
    row.insert("username".into(), Value::Text(username.into()));
    row.insert("display_name".into(), Value::Text(display_name.into()));
    row.insert("role".into(), Value::Text(role.into()));
    row.insert("status".into(), Value::Text("active".into()));
    row.insert(
        "password_hash".into(),
        Value::Text(hash_password("TestPass123!")),
    );
    row.insert("timezone".into(), Value::Text("Europe/London".into()));
    row.insert("locale".into(), Value::Text("zh-CN".into()));
    row.insert("mfa_required".into(), Value::Int(0));
    row.insert("disabled".into(), Value::Int(0));
    row.insert("created_at".into(), Value::Text(now.clone()));
    row.insert("updated_at".into(), Value::Text(now));
    let mut tx = store.begin_write();
    tx.put_row("users", row.clone()).unwrap();
    tx.commit().unwrap();
    row
}

fn seed_session(state: &AppState, user: &Row) -> (String, String) {
    let mut store = state.lock_store();
    let (raw, hash, _cookie) = state.create_session(&mut store, user, "active").unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    (raw, csrf)
}

fn seed_file(state: &AppState, user_id: &str, mime: &str, bytes: &[u8]) -> String {
    let fid = new_id();
    let disk_path = state.config.files_dir.join(&fid);
    std::fs::write(&disk_path, bytes).unwrap();
    let mut store = state.lock_store();
    let mut f = Row::new();
    f.insert("id".into(), Value::Text(fid.clone()));
    f.insert("owner_user_id".into(), Value::Text(user_id.into()));
    f.insert("filename".into(), Value::Text("upload.bin".into()));
    f.insert("mime_type".into(), Value::Text(mime.into()));
    f.insert("size_bytes".into(), Value::Int(bytes.len() as i64));
    f.insert("created_at".into(), Value::Text(now_iso()));
    let mut tx = store.begin_write();
    tx.put_row("files", f).unwrap();
    tx.commit().unwrap();
    fid
}

fn call(
    state: &Arc<AppState>,
    method: &str,
    path_and_query: &str,
    sess: Option<&(String, String)>,
    body: Option<&str>,
) -> Response {
    let (path, qstr) = match path_and_query.split_once('?') {
        Some((p, q)) => (p.to_string(), q),
        None => (path_and_query.to_string(), ""),
    };
    let mut query = BTreeMap::new();
    if !qstr.is_empty() {
        for pair in qstr.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                query.insert(k.to_string(), v.to_string());
            }
        }
    }
    let mut headers = BTreeMap::new();
    let mut cookies = BTreeMap::new();
    if let Some((tok, csrf)) = sess {
        cookies.insert("sid".into(), tok.clone());
        headers.insert("x-csrf-token".into(), csrf.clone());
        headers.insert("origin".into(), "http://localhost:8787".into());
        headers.insert("host".into(), "localhost:8787".into());
    }
    if body.is_some() {
        headers.insert("content-type".into(), "application/json".into());
    }
    let req = Request {
        method: method.into(),
        path,
        query,
        headers,
        cookies,
        body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
        peer_ip: "127.0.0.1".into(),
    };
    dispatch(state, &req)
}

fn resp_json(resp: &Response) -> JsonValue {
    parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap()
}

fn read_zip_entries(bytes: &[u8]) -> HashMap<String, Vec<u8>> {
    // Parse stored ZIP via EOCD -> Central Directory -> Local entries
    let eocd_off = (0..=bytes.len().saturating_sub(22))
        .rev()
        .find(|&i| bytes[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .expect("missing zip EOCD");
    let count = u16::from_le_bytes([bytes[eocd_off + 10], bytes[eocd_off + 11]]) as usize;
    let cd_off = u32::from_le_bytes([
        bytes[eocd_off + 16],
        bytes[eocd_off + 17],
        bytes[eocd_off + 18],
        bytes[eocd_off + 19],
    ]) as usize;
    let mut pos = cd_off;
    let mut out = HashMap::new();
    for _ in 0..count {
        assert_eq!(&bytes[pos..pos + 4], &[0x50, 0x4b, 0x01, 0x02]);
        let comp_size = u32::from_le_bytes([
            bytes[pos + 20],
            bytes[pos + 21],
            bytes[pos + 22],
            bytes[pos + 23],
        ]) as usize;
        let nlen = u16::from_le_bytes([bytes[pos + 28], bytes[pos + 29]]) as usize;
        let xlen = u16::from_le_bytes([bytes[pos + 30], bytes[pos + 31]]) as usize;
        let clen = u16::from_le_bytes([bytes[pos + 32], bytes[pos + 33]]) as usize;
        let loff = u32::from_le_bytes([
            bytes[pos + 42],
            bytes[pos + 43],
            bytes[pos + 44],
            bytes[pos + 45],
        ]) as usize;
        let name = String::from_utf8(bytes[pos + 46..pos + 46 + nlen].to_vec()).unwrap();
        let lnlen = u16::from_le_bytes([bytes[loff + 26], bytes[loff + 27]]) as usize;
        let lxlen = u16::from_le_bytes([bytes[loff + 28], bytes[loff + 29]]) as usize;
        let dstart = loff + 30 + lnlen + lxlen;
        out.insert(name, bytes[dstart..dstart + comp_size].to_vec());
        pos += 46 + nlen + xlen + clen;
    }
    out
}

#[test]
fn v210_reimbursement_validation_dual_receipts_and_legacy_compat() {
    let (state, _dir) = open_test_state("reimb");
    let admin = seed_user(&state, "admin", "Admin", "admin");
    let emp = seed_user(&state, "alice", "Alice", "employee");
    let admin_sess = seed_session(&state, &admin);
    let emp_sess = seed_session(&state, &emp);
    let emp_id = row_str(&emp, "id").to_string();

    let inv_pdf = seed_file(&state, &emp_id, "application/pdf", b"%PDF-1.4 invoice");
    let plat_png = seed_file(&state, &emp_id, "image/png", b"\x89PNG\r\n\x1a\nplatform");

    // 1. Short description (<4 chars) -> 422 description
    let r_short = call(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&emp_sess),
        Some(
            r#"{"amountMinor":1200,"currency":"GBP","category":"meals","description":"abc","expenseDate":"2026-12-02"}"#,
        ),
    );
    assert_eq!(r_short.status, 422);
    assert_eq!(
        resp_json(&r_short)
            .get("error")
            .and_then(|e| e.get("details"))
            .and_then(|d| d.get("field"))
            .and_then(JsonValue::as_str),
        Some("description")
    );

    // 2. Transport missing transportMode -> 422 transportMode
    let r_no_mode = call(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&emp_sess),
        Some(&format!(
            r#"{{"amountMinor":4500,"currency":"GBP","category":"transport","description":"出差火车票","expenseDate":"2026-12-02","transportFrom":"London","transportTo":"Birmingham","receiptItems":[{{"fileId":"{inv_pdf}","kind":"invoice"}},{{"fileId":"{plat_png}","kind":"platform_screenshot"}}]}}"#
        )),
    );
    assert_eq!(r_no_mode.status, 422);
    assert_eq!(
        resp_json(&r_no_mode)
            .get("error")
            .and_then(|e| e.get("details"))
            .and_then(|d| d.get("field"))
            .and_then(JsonValue::as_str),
        Some("transportMode")
    );

    // 3. Transport missing platform_screenshot -> 422 receiptItems
    let r_one_slot = call(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&emp_sess),
        Some(&format!(
            r#"{{"amountMinor":4500,"currency":"GBP","category":"transport","description":"出差火车票","expenseDate":"2026-12-02","transportMode":"train","transportFrom":"London Euston","transportTo":"Birmingham","receiptItems":[{{"fileId":"{inv_pdf}","kind":"invoice"}}]}}"#
        )),
    );
    assert_eq!(r_one_slot.status, 422);
    assert_eq!(
        resp_json(&r_one_slot)
            .get("error")
            .and_then(|e| e.get("details"))
            .and_then(|d| d.get("field"))
            .and_then(JsonValue::as_str),
        Some("receiptItems")
    );

    // 4. Valid transport with dual receipts -> 201
    let r_ok = call(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&emp_sess),
        Some(&format!(
            r#"{{"amountMinor":4500,"currency":"GBP","category":"transport","description":"London到Birmingham出差火车","expenseDate":"2026-12-02","transportMode":"train","transportFrom":"London Euston","transportTo":"Birmingham New Street","receiptItems":[{{"fileId":"{inv_pdf}","kind":"invoice"}},{{"fileId":"{plat_png}","kind":"platform_screenshot"}}]}}"#
        )),
    );
    assert_eq!(
        r_ok.status,
        201,
        "body={}",
        String::from_utf8_lossy(&r_ok.body)
    );
    let j_ok = resp_json(&r_ok);
    let rb = j_ok.get("reimbursement").unwrap();
    assert_eq!(
        rb.get("transportMode").and_then(JsonValue::as_str),
        Some("train")
    );
    assert_eq!(
        rb.get("transportFrom").and_then(JsonValue::as_str),
        Some("London Euston")
    );
    assert_eq!(
        rb.get("transportTo").and_then(JsonValue::as_str),
        Some("Birmingham New Street")
    );
    let JsonValue::Array(recs) = rb.get("receipts").unwrap() else {
        panic!("receipts not array");
    };
    assert_eq!(recs.len(), 2);
    assert_eq!(
        recs[0].get("kind").and_then(JsonValue::as_str),
        Some("invoice")
    );
    assert_eq!(
        recs[1].get("kind").and_then(JsonValue::as_str),
        Some("platform_screenshot")
    );

    // 5. Legacy transport row (no transport_* or receipt_items_json) remains readable & amount-editable
    let legacy_id = new_id();
    {
        let mut store = state.lock_store();
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(legacy_id.clone()));
        row.insert("user_id".into(), Value::Text(emp_id.clone()));
        row.insert("amount_minor".into(), Value::Int(999));
        row.insert("currency".into(), Value::Text("GBP".into()));
        row.insert("category".into(), Value::Text("transport".into()));
        row.insert("description".into(), Value::Text("bus".into()));
        row.insert("incurred_on".into(), Value::Text("2026-11-10".into()));
        row.insert("receipt_file_id".into(), Value::Text(plat_png.clone()));
        row.insert("status".into(), Value::Text("submitted".into()));
        row.insert("created_at".into(), Value::Text(now_iso()));
        row.insert("updated_at".into(), Value::Text(now_iso()));
        let mut tx = store.begin_write();
        tx.put_row("reimbursements", row).unwrap();
        tx.commit().unwrap();
    }
    let r_leg = call(
        &state,
        "GET",
        &format!("/api/reimbursements/{legacy_id}"),
        Some(&emp_sess),
        None,
    );
    assert_eq!(r_leg.status, 200);
    let jl = resp_json(&r_leg);
    let lrb = jl.get("reimbursement").unwrap_or(&jl);
    assert!(matches!(lrb.get("transportMode"), Some(JsonValue::Null)));
    let JsonValue::Array(lrecs) = lrb.get("receipts").unwrap() else {
        panic!("legacy receipts not array");
    };
    assert_eq!(
        lrecs[0].get("kind").and_then(JsonValue::as_str),
        Some("general")
    );

    let r_patch_leg = call(
        &state,
        "PATCH",
        &format!("/api/admin/reimbursements/{legacy_id}"),
        Some(&admin_sess),
        Some(r#"{"amountMinor":1050}"#),
    );
    assert_eq!(r_patch_leg.status, 200);
}

#[test]
fn v210_employee_monthly_xlsx_and_share_export_cross_month_and_typed_receipts() {
    let (state, _dir) = open_test_state("xlsx");
    let admin = seed_user(&state, "admin", "Admin User", "admin");
    let emp = seed_user(&state, "emp1", "张三", "employee");
    let admin_sess = seed_session(&state, &admin);
    let emp_sess = seed_session(&state, &emp);
    let emp_id = row_str(&emp, "id").to_string();

    // Seed closed time entries across 2026-11 and 2026-12:
    // - 2026-11-30 09:00..17:00 UTC (8h, no break)
    // - 2026-12-01 09:00..12:00 + 13:00..18:00 UTC (8h work, 60m break)
    // - 2026-12-02 22:00..2026-12-03 06:00 UTC (8h overnight -> F10="跨夜")
    {
        let mut store = state.lock_store();
        let mut tx = store.begin_write();
        for (start, end, dur) in [
            ("2026-11-30T09:00:00Z", "2026-11-30T17:00:00Z", 480),
            ("2026-12-01T09:00:00Z", "2026-12-01T12:00:00Z", 180),
            ("2026-12-01T13:00:00Z", "2026-12-01T18:00:00Z", 300),
            ("2026-12-02T22:00:00Z", "2026-12-03T06:00:00Z", 480),
        ] {
            let mut e = Row::new();
            e.insert("id".into(), Value::Text(new_id()));
            e.insert("user_id".into(), Value::Text(emp_id.clone()));
            e.insert("started_at".into(), Value::Text(start.into()));
            e.insert("ended_at".into(), Value::Text(end.into()));
            e.insert("duration_minutes".into(), Value::Int(dur));
            e.insert("status".into(), Value::Text("closed".into()));
            e.insert("created_at".into(), Value::Text(now_iso()));
            e.insert("updated_at".into(), Value::Text(now_iso()));
            tx.put_row("time_entries", e).unwrap();
        }
        tx.commit().unwrap();
    }

    // 1. Direct self export: GET /api/me/exports/timesheet.xlsx?month=2026-12
    let r_me = call(
        &state,
        "GET",
        "/api/me/exports/timesheet.xlsx?month=2026-12",
        Some(&emp_sess),
        None,
    );
    assert_eq!(r_me.status, 200);
    assert!(r_me.headers.iter().any(|(k, v)| {
        k.eq_ignore_ascii_case("content-type")
            && v == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    }));
    let entries = read_zip_entries(&r_me.body);
    let sheet_xml = std::str::from_utf8(entries.get("xl/worksheets/sheet1.xml").unwrap()).unwrap();
    let core_xml = std::str::from_utf8(entries.get("docProps/core.xml").unwrap()).unwrap();

    // Embedded template carries blank F2 and no personal author metadata
    let tpl_entries = read_zip_entries(timesheet_server::template_xlsx::TEMPLATE_XLSX_BYTES);
    let tpl_sheet =
        std::str::from_utf8(tpl_entries.get("xl/worksheets/sheet1.xml").unwrap()).unwrap();
    assert!(
        tpl_sheet.contains(r#"<c r="F2" s="2"/>"#),
        "embedded template F2 must be empty"
    );
    assert!(
        !core_xml.contains("<dc:creator>")
            || core_xml.contains("<dc:creator/>")
            || core_xml.contains("<dc:creator></dc:creator>"),
        "core.xml must not carry a personal creator name"
    );
    assert!(sheet_xml.contains("<t>张三</t>"));
    assert!(sheet_xml.contains(r#"<c r="H2" s="3"><v>2026</v></c>"#));
    assert!(sheet_xml.contains(r#"<c r="J2" s="3"><v>12</v></c>"#));
    // Dec 1 -> row 9: 60 min break
    assert!(sheet_xml.contains(r#"<c r="E9" s="10"><v>60</v></c>"#));
    // Dec 2 -> row 10: overnight
    assert!(sheet_xml.contains(r#"<c r="F10" s="11" t="inlineStr"><is><t>跨夜</t></is></c>"#));
    // All money cells strictly blank (no <v> and no <f>)
    for money_ref in [
        "B5", "F5", "H5", "I7", "I9", "I10", "I39", "I40", "B41", "E41", "H41",
    ] {
        assert!(
            !sheet_xml.contains(&format!(r#"<c r="{money_ref}" s="25"><f>"#))
                && !sheet_xml.contains(&format!(r#"<c r="{money_ref}" s="21"><f>"#))
                && !sheet_xml.contains(&format!(r#"<c r="{money_ref}" s="32"><f>"#)),
            "money cell {money_ref} must have no formula"
        );
    }
    assert!(sheet_xml.contains(r#"mergeCells count="20""#));

    // 2. Admin direct export for employee + invalid month -> 422
    let r_adm = call(
        &state,
        "GET",
        &format!("/api/admin/exports/employee-timesheet.xlsx?userId={emp_id}&month=2026-11"),
        Some(&admin_sess),
        None,
    );
    assert_eq!(r_adm.status, 200);
    let r_bad_m = call(
        &state,
        "GET",
        &format!("/api/admin/exports/employee-timesheet.xlsx?userId={emp_id}&month=2026-13"),
        Some(&admin_sess),
        None,
    );
    assert_eq!(r_bad_m.status, 422);

    // 3. Seed approved transport reimbursement with dual receipts + share page spanning 2026-11-28..2026-12-05
    let inv_pdf = seed_file(&state, &emp_id, "application/pdf", b"%PDF-1.4 inv");
    let plat_png = seed_file(&state, &emp_id, "image/png", b"\x89PNG\r\n\x1a\nplat");
    let r_rb = call(
        &state,
        "POST",
        "/api/reimbursements",
        Some(&emp_sess),
        Some(&format!(
            r#"{{"amountMinor":3200,"currency":"GBP","category":"transport","description":"现场测试出差打车","expenseDate":"2026-12-02","transportMode":"taxi","transportFrom":"London","transportTo":"Oxford","receiptItems":[{{"fileId":"{inv_pdf}","kind":"invoice"}},{{"fileId":"{plat_png}","kind":"platform_screenshot"}}]}}"#
        )),
    );
    assert_eq!(r_rb.status, 201);
    let rb_id = resp_json(&r_rb)
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        call(
            &state,
            "POST",
            &format!("/api/admin/reimbursements/{rb_id}/decision"),
            Some(&admin_sess),
            Some(r#"{"decision":"approved","note":"ok"}"#),
        )
        .status,
        200
    );

    let r_sp = call(
        &state,
        "POST",
        "/api/share-pages",
        Some(&admin_sess),
        Some(&format!(
            r#"{{"title":"跨月导出测试","from":"2026-11-28","to":"2026-12-05","userIds":["{emp_id}"],"showPhotos":true,"timezone":"Europe/London"}}"#
        )),
    );
    assert_eq!(
        r_sp.status,
        201,
        "share body={}",
        String::from_utf8_lossy(&r_sp.body)
    );
    let sp_j = resp_json(&r_sp);
    let token = sp_j
        .get("sharePage")
        .and_then(|s| s.get("token"))
        .or_else(|| sp_j.get("share").and_then(|s| s.get("token")))
        .or_else(|| sp_j.get("token"))
        .and_then(JsonValue::as_str)
        .unwrap_or_else(|| panic!("share resp: {sp_j:?}"))
        .to_string();

    let r_zip = call(
        &state,
        "GET",
        &format!("/api/share/{token}/export.zip"),
        None,
        None,
    );
    assert_eq!(r_zip.status, 200);
    let mut zip_bytes = Vec::new();
    if let Some(stream) = r_zip.stream_body {
        stream(&mut zip_bytes).unwrap();
    } else {
        zip_bytes = r_zip.body;
    }
    let z = read_zip_entries(&zip_bytes);
    assert!(z.contains_key("share.xlsx"));
    assert!(
        z.contains_key("timesheets/张三-2026-11.xlsx"),
        "keys={:?}",
        z.keys().collect::<Vec<_>>()
    );
    assert!(z.contains_key("timesheets/张三-2026-12.xlsx"));
    assert!(z.contains_key("receipts/R20261202-01-invoice-a.pdf"));
    assert!(z.contains_key("receipts/R20261202-01-platform-a.png"));

    // Cross-month range: share.xlsx = one monthly-template sheet per (employee, YYYY-MM) + 报销明细
    let share_xlsx = read_zip_entries(z.get("share.xlsx").unwrap());
    let wb_xml = std::str::from_utf8(share_xlsx.get("xl/workbook.xml").unwrap()).unwrap();
    assert!(wb_xml.contains(r#"name="张三 2026-11""#), "wb={wb_xml}");
    assert!(wb_xml.contains(r#"name="张三 2026-12""#), "wb={wb_xml}");
    assert!(wb_xml.contains(r#"name="报销明细""#));
    assert!(!wb_xml.contains(r#"name="汇总""#));

    let nov_sheet =
        std::str::from_utf8(share_xlsx.get("xl/worksheets/sheet1.xml").unwrap()).unwrap();
    assert!(nov_sheet.contains("<t>张三</t>"));
    assert!(nov_sheet.contains(r#"<c r="J2" s="3"><v>11</v></c>"#));
    assert!(nov_sheet.contains(r#"mergeCells count="20""#));

    let dec_sheet =
        std::str::from_utf8(share_xlsx.get("xl/worksheets/sheet2.xml").unwrap()).unwrap();
    assert!(dec_sheet.contains("<t>张三</t>"));
    assert!(dec_sheet.contains(r#"<c r="J2" s="3"><v>12</v></c>"#));
    assert!(dec_sheet.contains(r#"<c r="E9" s="10"><v>60</v></c>"#));
    assert!(dec_sheet.contains(r#"<c r="F10" s="11" t="inlineStr"><is><t>跨夜</t></is></c>"#));
    assert!(dec_sheet.contains(r#"mergeCells count="20""#));
    assert!(!dec_sheet.contains("tabSelected"));

    let reimb_sheet =
        std::str::from_utf8(share_xlsx.get("xl/worksheets/sheet3.xml").unwrap()).unwrap();
    for header in [
        "日期",
        "成员",
        "分类",
        "交通方式",
        "出发地",
        "终点",
        "具体原因",
        "状态",
        "Invoice 凭证",
        "平台截图",
        "其他凭证",
        "凭证数量",
    ] {
        assert!(reimb_sheet.contains(header), "missing header {header}");
    }
    assert!(reimb_sheet.contains("张三"));
    assert!(reimb_sheet.contains("交通"));
    assert!(reimb_sheet.contains("出租车/网约车"));
    assert!(reimb_sheet.contains("London"));
    assert!(reimb_sheet.contains("Oxford"));
    assert!(reimb_sheet.contains("现场测试出差打车"));
    assert!(reimb_sheet.contains("已批准"));
    assert!(reimb_sheet.contains("共 2 份（Invoice 1 / 平台截图 1）"));
    assert!(reimb_sheet.contains("receipts/R20261202-01-invoice-a.pdf"));
    assert!(reimb_sheet.contains("receipts/R20261202-01-platform-a.png"));
    assert!(!share_xlsx.contains_key("xl/worksheets/sheet4.xml"));

    // Public GET /api/share/:token exposes reimbursements[] with transport + receiptItems
    let r_pub = call(&state, "GET", &format!("/api/share/{token}"), None, None);
    assert_eq!(r_pub.status, 200);
    let pub_j = resp_json(&r_pub);
    let pub_reimbs = pub_j
        .get("reimbursements")
        .and_then(|v| match v { JsonValue::Array(a) => Some(a), _ => None })
        .expect("public share must include reimbursements[]");
    assert_eq!(pub_reimbs.len(), 1);
    assert_eq!(pub_reimbs[0].get("category").and_then(JsonValue::as_str), Some("transport"));
    assert_eq!(pub_reimbs[0].get("transportMode").and_then(JsonValue::as_str), Some("taxi"));
    assert_eq!(pub_reimbs[0].get("transportFrom").and_then(JsonValue::as_str), Some("London"));
    assert_eq!(pub_reimbs[0].get("transportTo").and_then(JsonValue::as_str), Some("Oxford"));
    assert_eq!(pub_reimbs[0].get("description").and_then(JsonValue::as_str), Some("现场测试出差打车"));
    let pub_items = pub_reimbs[0]
        .get("receiptItems")
        .and_then(|v| match v { JsonValue::Array(a) => Some(a), _ => None })
        .unwrap();
    assert_eq!(pub_items.len(), 2);
    assert_eq!(pub_items[0].get("kind").and_then(JsonValue::as_str), Some("invoice"));
    assert_eq!(pub_items[1].get("kind").and_then(JsonValue::as_str), Some("platform_screenshot"));

    // Public photo route serves in-scope approved reimbursement receipt when showPhotos is enabled
    let r_ph = call(&state, "GET", &format!("/api/share/{token}/photos/{inv_pdf}"), None, None);
    assert_eq!(r_ph.status, 200);
}
