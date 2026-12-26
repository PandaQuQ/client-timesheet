//! Share-page `export.zip` -> `share.xlsx` uses the monthly timesheet template
//! for every employee sheet (single-month: one sheet per employee; cross-month:
//! one sheet per employee-month), keeps the reimbursement detail sheet, and
//! produces a structurally valid OOXML package.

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
        "ct-share-tpl-{label}-{}-{}",
        std::process::id(),
        new_id()
    ));
    std::fs::create_dir_all(dir.join("files")).unwrap();
    let mut cfg = AppConfig::from_env().unwrap();
    cfg.data_dir = dir.clone();
    cfg.files_dir = dir.join("files");
    cfg.webauthn_rp_id = "localhost".into();
    cfg.app_origin = "http://localhost:8787".into();
    let state = Arc::new(AppState::open(cfg).unwrap());
    (state, TempDir(dir))
}

fn seed_user(state: &AppState, username: &str, display_name: &str, role: &str) -> String {
    let mut store = state.lock_store();
    let id = new_id();
    let now = now_iso();
    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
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
    tx.put_row("users", row).unwrap();
    tx.commit().unwrap();
    id
}

fn seed_session(state: &AppState, user_id: &str) -> (String, String) {
    let user = {
        let store = state.lock_store();
        store
            .scan_rows("users")
            .unwrap()
            .into_iter()
            .find(|u| row_str(u, "id") == user_id)
            .unwrap()
    };
    let mut store = state.lock_store();
    let (raw, hash, _cookie) = state.create_session(&mut store, &user, "active").unwrap();
    let csrf = csrf_token_for(&state.config.csrf_hmac_key, &hash);
    (raw, csrf)
}

fn seed_closed_entry(state: &AppState, user_id: &str, start: &str, end: &str, mins: i64) {
    let mut store = state.lock_store();
    let mut e = Row::new();
    e.insert("id".into(), Value::Text(new_id()));
    e.insert("user_id".into(), Value::Text(user_id.into()));
    e.insert("started_at".into(), Value::Text(start.into()));
    e.insert("ended_at".into(), Value::Text(end.into()));
    e.insert("duration_minutes".into(), Value::Int(mins));
    e.insert("status".into(), Value::Text("closed".into()));
    e.insert("created_at".into(), Value::Text(now_iso()));
    e.insert("updated_at".into(), Value::Text(now_iso()));
    let mut tx = store.begin_write();
    tx.put_row("time_entries", e).unwrap();
    tx.commit().unwrap();
}

fn seed_file(state: &AppState, user_id: &str, mime: &str, bytes: &[u8]) -> String {
    let fid = new_id();
    std::fs::write(state.config.files_dir.join(&fid), bytes).unwrap();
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
    cookie: Option<&str>,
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
    if let Some(c) = cookie {
        if let Some((k, v)) = c.split_once('=') {
            cookies.insert(k.to_string(), v.to_string());
        }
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

fn body_bytes(resp: Response) -> Vec<u8> {
    let mut out = Vec::new();
    if let Some(stream) = resp.stream_body {
        stream(&mut out).unwrap();
    } else {
        out = resp.body;
    }
    out
}

fn read_zip_entries(bytes: &[u8]) -> HashMap<String, Vec<u8>> {
    let eocd_off = (0..=bytes.len().saturating_sub(22))
        .rev()
        .find(|&i| bytes[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .expect("missing zip EOCD");
    let count = u16::from_le_bytes([bytes[eocd_off + 10], bytes[eocd_off + 11]]) as usize;
    let cd_off =
        u32::from_le_bytes(bytes[eocd_off + 16..eocd_off + 20].try_into().unwrap()) as usize;
    let mut pos = cd_off;
    let mut out = HashMap::new();
    for _ in 0..count {
        assert_eq!(&bytes[pos..pos + 4], &[0x50, 0x4b, 0x01, 0x02]);
        let comp_size = u32::from_le_bytes(bytes[pos + 20..pos + 24].try_into().unwrap()) as usize;
        let nlen = u16::from_le_bytes([bytes[pos + 28], bytes[pos + 29]]) as usize;
        let xlen = u16::from_le_bytes([bytes[pos + 30], bytes[pos + 31]]) as usize;
        let clen = u16::from_le_bytes([bytes[pos + 32], bytes[pos + 33]]) as usize;
        let loff = u32::from_le_bytes(bytes[pos + 42..pos + 46].try_into().unwrap()) as usize;
        let name = String::from_utf8(bytes[pos + 46..pos + 46 + nlen].to_vec()).unwrap();
        let lnlen = u16::from_le_bytes([bytes[loff + 26], bytes[loff + 27]]) as usize;
        let lxlen = u16::from_le_bytes([bytes[loff + 28], bytes[loff + 29]]) as usize;
        let dstart = loff + 30 + lnlen + lxlen;
        out.insert(name, bytes[dstart..dstart + comp_size].to_vec());
        pos += 46 + nlen + xlen + clen;
    }
    out
}

fn text(parts: &HashMap<String, Vec<u8>>, name: &str) -> String {
    String::from_utf8(
        parts
            .get(name)
            .unwrap_or_else(|| panic!("missing part {name}; have {:?}", parts.keys()))
            .clone(),
    )
    .unwrap()
}

fn sheet_names(wb: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = wb;
    while let Some(i) = rest.find("<sheet ") {
        rest = &rest[i + 7..];
        let j = rest.find("name=\"").unwrap() + 6;
        let k = rest[j..].find('"').unwrap();
        out.push(rest[j..j + k].to_string());
    }
    out
}

const MONEY_CELLS: [&str; 39] = [
    "B5", "F5", "H5", "I7", "I9", "I10", "I11", "I12", "I13", "I14", "I15", "I16", "I17", "I18",
    "I19", "I20", "I21", "I22", "I23", "I24", "I25", "I26", "I27", "I28", "I29", "I30", "I31",
    "I32", "I33", "I34", "I35", "I36", "I37", "I38", "I39", "I40", "B41", "E41", "H41",
];

fn cell_xml<'a>(sheet: &'a str, ref_name: &str) -> &'a str {
    let needle = format!(r#"<c r="{ref_name}" "#);
    let i = sheet
        .find(&needle)
        .unwrap_or_else(|| panic!("cell {ref_name} missing"));
    let tail = &sheet[i..];
    if let Some(sc) = tail.find("/>") {
        if let Some(close) = tail.find("</c>") {
            if sc < close {
                return &tail[..sc + 2];
            }
            return &tail[..close + 4];
        }
        return &tail[..sc + 2];
    }
    let close = tail.find("</c>").unwrap();
    &tail[..close + 4]
}

fn assert_template_sheet(sheet: &str, label: &str) {
    assert!(
        sheet.contains(r#"mergeCells count="20""#),
        "{label}: merges lost"
    );
    assert_eq!(
        sheet.matches("<mergeCell ").count(),
        20,
        "{label}: merge count"
    );
    assert!(
        sheet.contains(r#"<dimension ref="A1:J43"/>"#),
        "{label}: dimension"
    );
    assert!(sheet.contains("<cols>"), "{label}: column widths");
    assert!(
        sheet.contains(r#"customHeight="1""#),
        "{label}: row heights"
    );
    assert!(
        sheet.contains(r#"<c r="D5" s="4"><v>8</v></c>"#),
        "{label}: D5=8"
    );
    assert!(sheet.contains("<f"), "{label}: non-money formulas lost");
    for m in MONEY_CELLS {
        let c = cell_xml(sheet, m);
        assert!(
            !c.contains("<v>") && !c.contains("<v ") && !c.contains("<f"),
            "{label}: money cell {m} not blank: {c}"
        );
    }
}

/// Structural OOXML checks: every XML part parses, sheet declarations match the
/// sheet count exactly, relationships resolve, no calcChain.
fn assert_ooxml_structure(xlsx: &[u8], expected_names: &[&str]) {
    let parts = read_zip_entries(xlsx);
    let n = expected_names.len();
    assert!(!parts.contains_key("xl/calcChain.xml"));
    for i in 1..=n {
        assert!(parts.contains_key(&format!("xl/worksheets/sheet{i}.xml")));
    }
    assert!(!parts.contains_key(&format!("xl/worksheets/sheet{}.xml", n + 1)));

    let wb = text(&parts, "xl/workbook.xml");
    assert_eq!(sheet_names(&wb), expected_names);
    assert!(wb.contains(r#"fullCalcOnLoad="1""#));
    let mut ids = Vec::new();
    let mut rest = wb.as_str();
    while let Some(i) = rest.find("sheetId=\"") {
        rest = &rest[i + 9..];
        let k = rest.find('"').unwrap();
        ids.push(rest[..k].to_string());
    }
    let mut uniq = ids.clone();
    uniq.sort();
    uniq.dedup();
    assert_eq!(uniq.len(), n, "sheetIds must be unique: {ids:?}");

    let ct = text(&parts, "[Content_Types].xml");
    let rels = text(&parts, "xl/_rels/workbook.xml.rels");
    for i in 1..=n {
        let ov = format!(r#"PartName="/xl/worksheets/sheet{i}.xml""#);
        assert_eq!(ct.matches(&ov).count(), 1, "content type override sheet{i}");
        let tgt = format!(r#"Target="worksheets/sheet{i}.xml""#);
        assert_eq!(rels.matches(&tgt).count(), 1, "rels target sheet{i}");
    }
    assert!(!ct.contains(&format!(r#"sheet{}.xml"#, n + 1)));
    // Every sheet r:id resolves to a relationship.
    let mut rest = wb.as_str();
    while let Some(i) = rest.find("<sheet ") {
        rest = &rest[i..];
        let j = rest.find("r:id=\"").unwrap() + 6;
        let k = rest[j..].find('"').unwrap();
        let rid = &rest[j..j + k];
        assert!(
            rels.contains(&format!(r#"Id="{rid}""#)),
            "unresolved relationship {rid}"
        );
        rest = &rest[j..];
    }
    // Relationship ids unique.
    let mut rel_ids = Vec::new();
    let mut rest = rels.as_str();
    while let Some(i) = rest.find(" Id=\"") {
        rest = &rest[i + 5..];
        let k = rest.find('"').unwrap();
        rel_ids.push(rest[..k].to_string());
    }
    let mut uniq = rel_ids.clone();
    uniq.sort();
    uniq.dedup();
    assert_eq!(uniq.len(), rel_ids.len(), "duplicate rIds: {rel_ids:?}");

    // tabSelected only on the first sheet.
    assert!(text(&parts, "xl/worksheets/sheet1.xml").contains(r#"tabSelected="1""#));
    for i in 2..=n {
        assert!(
            !text(&parts, &format!("xl/worksheets/sheet{i}.xml")).contains("tabSelected"),
            "sheet{i} must not be tabSelected"
        );
    }
    let app = text(&parts, "docProps/app.xml");
    assert!(
        app.contains(&format!("<vt:i4>{n}</vt:i4>")),
        "app.xml sheet count: {app}"
    );

    // External validation with Python (stdlib XML parser + openpyxl when installed).
    let dir = std::env::temp_dir().join(format!("ct-share-tpl-validate-{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("share.xlsx");
    std::fs::write(&path, xlsx).unwrap();
    let script = r#"
import sys, zipfile, xml.etree.ElementTree as ET
p = sys.argv[1]
n = int(sys.argv[2])
z = zipfile.ZipFile(p)
assert z.testzip() is None
for name in z.namelist():
    if name.endswith('.xml') or name.endswith('.rels'):
        ET.fromstring(z.read(name))
wb = ET.fromstring(z.read('xl/workbook.xml'))
ns = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
sheets = wb.find('m:sheets', ns)
assert len(sheets) == n, (len(sheets), n)
try:
    import openpyxl
except ImportError:
    print('openpyxl missing'); sys.exit(0)
wb2 = openpyxl.load_workbook(p)
assert len(wb2.sheetnames) == n, wb2.sheetnames
print('openpyxl ok', wb2.sheetnames)
"#;
    let out = std::process::Command::new("python3")
        .arg("-c")
        .arg(script)
        .arg(&path)
        .arg(n.to_string())
        .output();
    if let Ok(out) = out {
        assert!(
            out.status.success(),
            "python validation failed: {} {}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

fn create_share(
    state: &Arc<AppState>,
    admin: &(String, String),
    from: &str,
    to: &str,
    users: &[&str],
    show_photos: bool,
    password: Option<&str>,
) -> String {
    let ids = users
        .iter()
        .map(|u| format!("\"{u}\""))
        .collect::<Vec<_>>()
        .join(",");
    let pw = password
        .map(|p| format!(r#","password":"{p}""#))
        .unwrap_or_default();
    let body = format!(
        r#"{{"title":"Template export","from":"{from}","to":"{to}","userIds":[{ids}],"showPhotos":{show_photos},"allowExport":true{pw}}}"#
    );
    let r = call(
        state,
        "POST",
        "/api/share-pages",
        Some(admin),
        Some(&body),
        None,
    );
    assert_eq!(r.status, 201, "{}", String::from_utf8_lossy(&r.body));
    let j = parse_json(std::str::from_utf8(&r.body).unwrap()).unwrap();
    j.get("sharePage")
        .and_then(|s| s.get("token"))
        .or_else(|| j.get("share").and_then(|s| s.get("token")))
        .or_else(|| j.get("token"))
        .and_then(JsonValue::as_str)
        .unwrap_or_else(|| panic!("share resp: {j:?}"))
        .to_string()
}

fn export_share_xlsx(
    state: &Arc<AppState>,
    token: &str,
    cookie: Option<&str>,
) -> (HashMap<String, Vec<u8>>, Vec<u8>) {
    let r = call(
        state,
        "GET",
        &format!("/api/share/{token}/export.zip"),
        None,
        None,
        cookie,
    );
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
    let z = read_zip_entries(&body_bytes(r));
    let xlsx = z.get("share.xlsx").expect("share.xlsx").clone();
    (z, xlsx)
}

fn approve_transport_reimbursement(
    state: &Arc<AppState>,
    emp: &(String, String),
    admin: &(String, String),
    emp_id: &str,
    date: &str,
) {
    let inv = seed_file(state, emp_id, "application/pdf", b"%PDF-1.4 inv");
    let plat = seed_file(state, emp_id, "image/png", b"\x89PNG\r\n\x1a\nplat");
    let r = call(
        state,
        "POST",
        "/api/reimbursements",
        Some(emp),
        Some(&format!(
            r#"{{"amountMinor":3200,"currency":"GBP","category":"transport","description":"site visit taxi ride","expenseDate":"{date}","transportMode":"taxi","transportFrom":"London","transportTo":"Oxford","receiptItems":[{{"fileId":"{inv}","kind":"invoice"}},{{"fileId":"{plat}","kind":"platform_screenshot"}}]}}"#
        )),
        None,
    );
    assert_eq!(r.status, 201, "{}", String::from_utf8_lossy(&r.body));
    let j = parse_json(std::str::from_utf8(&r.body).unwrap()).unwrap();
    let id = j
        .get("reimbursement")
        .and_then(|r| r.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let r = call(
        state,
        "POST",
        &format!("/api/admin/reimbursements/{id}/decision"),
        Some(admin),
        Some(r#"{"decision":"approved","note":"ok"}"#),
        None,
    );
    assert_eq!(r.status, 200, "{}", String::from_utf8_lossy(&r.body));
}

#[test]
fn single_month_share_export_uses_template_per_employee() {
    let (state, _dir) = open_test_state("single");
    let admin_id = seed_user(&state, "admin", "Admin", "admin");
    let alice = seed_user(&state, "alice", "Alice", "employee");
    let bob = seed_user(&state, "bob", "Bob", "employee");
    let carol = seed_user(&state, "carol", "Carol", "employee");
    let admin = seed_session(&state, &admin_id);
    let alice_s = seed_session(&state, &alice);

    seed_closed_entry(
        &state,
        &alice,
        "2026-12-01T09:00:00Z",
        "2026-12-01T12:00:00Z",
        180,
    );
    seed_closed_entry(
        &state,
        &alice,
        "2026-12-01T13:00:00Z",
        "2026-12-01T18:00:00Z",
        300,
    );
    seed_closed_entry(
        &state,
        &bob,
        "2026-12-02T22:00:00Z",
        "2026-12-03T06:00:00Z",
        480,
    );
    // Carol has no entries: still gets her own template sheet.
    approve_transport_reimbursement(&state, &alice_s, &admin, &alice, "2026-12-02");

    let token = create_share(
        &state,
        &admin,
        "2026-12-01",
        "2026-12-31",
        &[&alice, &bob, &carol],
        true,
        None,
    );
    let (z, xlsx) = export_share_xlsx(&state, &token, None);
    assert!(z.contains_key("timesheets/Alice-2026-12.xlsx"));
    let parts = read_zip_entries(&xlsx);
    let wb = text(&parts, "xl/workbook.xml");
    assert_eq!(sheet_names(&wb), vec!["Alice", "Bob", "Carol", "报销明细"]);
    assert_ooxml_structure(&xlsx, &["Alice", "Bob", "Carol", "报销明细"]);

    let s1 = text(&parts, "xl/worksheets/sheet1.xml");
    assert_template_sheet(&s1, "Alice");
    assert!(s1.contains(r#"<c r="F2" s="2" t="inlineStr"><is><t>Alice</t></is></c>"#));
    assert!(s1.contains(r#"<c r="H2" s="3"><v>2026</v></c>"#));
    assert!(s1.contains(r#"<c r="J2" s="3"><v>12</v></c>"#));
    // Dec 1 -> row 9: 09:00 start, 18:00 end, 60 min break
    assert!(
        s1.contains(r#"<c r="C9" s="9"><v>0.3750000000</v></c>"#),
        "{s1}"
    );
    assert!(s1.contains(r#"<c r="D9" s="9"><v>0.7500000000</v></c>"#));
    assert!(s1.contains(r#"<c r="E9" s="10"><v>60</v></c>"#));

    let s2 = text(&parts, "xl/worksheets/sheet2.xml");
    assert_template_sheet(&s2, "Bob");
    assert!(s2.contains(r#"<c r="F2" s="2" t="inlineStr"><is><t>Bob</t></is></c>"#));
    assert!(s2.contains(r#"<c r="F10" s="11" t="inlineStr"><is><t>跨夜</t></is></c>"#));

    let s3 = text(&parts, "xl/worksheets/sheet3.xml");
    assert_template_sheet(&s3, "Carol");
    assert!(s3.contains(r#"<c r="F2" s="2" t="inlineStr"><is><t>Carol</t></is></c>"#));

    let s4 = text(&parts, "xl/worksheets/sheet4.xml");
    for h in [
        "日期",
        "成员",
        "分类",
        "交通方式",
        "出发地",
        "终点",
        "具体原因",
        "币种",
        "金额",
        "状态",
        "Invoice 凭证",
        "平台截图",
        "其他凭证",
        "凭证数量",
    ] {
        assert!(s4.contains(h), "reimbursement header {h}");
    }
    assert!(s4.contains("Alice"));
    assert!(s4.contains("出租车/网约车"));
    assert!(s4.contains("London"));
    assert!(s4.contains("Oxford"));
    assert!(s4.contains("site visit taxi ride"));
    assert!(s4.contains("<v>32</v>"));
    assert!(s4.contains("receipts/R20261202-01-invoice-a.pdf"));
    assert!(s4.contains("receipts/R20261202-01-platform-a.png"));
    assert!(s4.contains("共 2 份（Invoice 1 / 平台截图 1）"));
    assert!(z.contains_key("receipts/R20261202-01-invoice-a.pdf"));

    // Money-free personal template endpoints are no longer exposed (template is share-page only).
    let r = call(
        &state,
        "GET",
        "/api/me/exports/timesheet.xlsx?month=2026-12",
        Some(&alice_s),
        None,
        None,
    );
    assert_eq!(r.status, 404);
    let r = call(
        &state,
        "GET",
        &format!("/api/admin/exports/employee-timesheet.xlsx?userId={bob}&month=2026-12"),
        Some(&admin),
        None,
        None,
    );
    assert_eq!(r.status, 404);
    let r = call(
        &state,
        "GET",
        &format!("/api/share/{token}"),
        None,
        None,
        None,
    );
    assert_eq!(r.status, 200);
}

#[test]
fn cross_month_share_export_uses_template_per_employee_month() {
    let (state, _dir) = open_test_state("cross");
    let admin_id = seed_user(&state, "admin", "Admin", "admin");
    let alice = seed_user(&state, "alice", "Alice", "employee");
    let bob = seed_user(&state, "bob", "Bob", "employee");
    let carol = seed_user(&state, "carol", "Carol", "employee");
    let admin = seed_session(&state, &admin_id);
    let bob_s = seed_session(&state, &bob);

    seed_closed_entry(
        &state,
        &alice,
        "2026-11-30T09:00:00Z",
        "2026-11-30T17:00:00Z",
        480,
    );
    seed_closed_entry(
        &state,
        &alice,
        "2026-12-01T09:00:00Z",
        "2026-12-01T17:00:00Z",
        480,
    );
    seed_closed_entry(
        &state,
        &bob,
        "2026-12-03T09:00:00Z",
        "2026-12-03T17:00:00Z",
        480,
    );
    approve_transport_reimbursement(&state, &bob_s, &admin, &bob, "2026-12-03");

    let token = create_share(
        &state,
        &admin,
        "2026-11-28",
        "2026-12-05",
        &[&alice, &bob, &carol],
        false,
        None,
    );
    let (_z, xlsx) = export_share_xlsx(&state, &token, None);
    let parts = read_zip_entries(&xlsx);
    let expected = [
        "Alice 2026-11",
        "Alice 2026-12",
        "Bob 2026-12",
        "Carol 2026-11",
        "报销明细",
    ];
    assert_eq!(sheet_names(&text(&parts, "xl/workbook.xml")), expected);
    assert_ooxml_structure(&xlsx, &expected);

    let checks = [
        (1, "Alice", 11),
        (2, "Alice", 12),
        (3, "Bob", 12),
        (4, "Carol", 11),
    ];
    for (i, name, month) in checks {
        let s = text(&parts, &format!("xl/worksheets/sheet{i}.xml"));
        assert_template_sheet(&s, name);
        assert!(s.contains(&format!(
            r#"<c r="F2" s="2" t="inlineStr"><is><t>{name}</t></is></c>"#
        )));
        assert!(s.contains(&format!(r#"<c r="J2" s="3"><v>{month}</v></c>"#)));
    }
    let nov = text(&parts, "xl/worksheets/sheet1.xml");
    // Nov 30 -> row 38
    assert!(
        nov.contains(r#"<c r="C38" s="9"><v>0.3750000000</v></c>"#),
        "{nov}"
    );

    // showPhotos=false: counts only, no receipt paths.
    let reimb = text(&parts, "xl/worksheets/sheet5.xml");
    assert!(reimb.contains("Bob"));
    assert!(reimb.contains("1 份"));
    assert!(!reimb.contains("receipts/"));
}

#[test]
fn password_locked_share_export_still_unlocks_and_exports_template() {
    let (state, _dir) = open_test_state("locked");
    let admin_id = seed_user(&state, "admin", "Admin", "admin");
    let alice = seed_user(&state, "alice", "Alice", "employee");
    let admin = seed_session(&state, &admin_id);
    seed_closed_entry(
        &state,
        &alice,
        "2026-12-04T09:00:00Z",
        "2026-12-04T17:00:00Z",
        480,
    );

    let token = create_share(
        &state,
        &admin,
        "2026-12-01",
        "2026-12-31",
        &[&alice],
        true,
        Some("SecretPass123"),
    );
    let r = call(
        &state,
        "GET",
        &format!("/api/share/{token}/export.zip"),
        None,
        None,
        None,
    );
    assert_eq!(r.status, 401);

    let unlock = call(
        &state,
        "POST",
        &format!("/api/share/{token}/unlock"),
        None,
        Some(r#"{"password":"SecretPass123"}"#),
        None,
    );
    assert_eq!(
        unlock.status,
        200,
        "{}",
        String::from_utf8_lossy(&unlock.body)
    );
    let set_cookie = unlock.cookies.first().expect("unlock cookie").clone();
    let cookie = set_cookie.split(';').next().unwrap().trim().to_string();

    let (_z, xlsx) = export_share_xlsx(&state, &token, Some(&cookie));
    assert_ooxml_structure(&xlsx, &["Alice", "报销明细"]);
    let parts = read_zip_entries(&xlsx);
    let s1 = text(&parts, "xl/worksheets/sheet1.xml");
    assert_template_sheet(&s1, "Alice");
    assert!(s1.contains(r#"<c r="C12" s="9"><v>0.3750000000</v></c>"#));
}
