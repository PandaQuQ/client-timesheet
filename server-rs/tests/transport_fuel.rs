//! Transport reimbursement subcategory fuel: optional origin and destination.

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

struct Fixture {
    state: Arc<AppState>,
    _dir: TempDir,
    admin: (String, String),
    emp: (String, String),
    emp_id: String,
    inv: String,
    plat: String,
}

impl Fixture {
    fn new(label: &str) -> Self {
        let (state, dir) = open_test_state(label);
        let admin = seed_user(&state, "admin", "Admin", "admin");
        let emp = seed_user(&state, "alice", "Alice", "employee");
        let emp_id = row_str(&emp, "id").to_string();
        let inv = seed_file(&state, &emp_id, "application/pdf", b"%PDF-1.4 invoice");
        let plat = seed_file(&state, &emp_id, "image/png", b"\x89PNG\r\n\x1a\nplatform");
        Self {
            admin: seed_session(&state, &admin),
            emp: seed_session(&state, &emp),
            state,
            _dir: dir,
            emp_id,
            inv,
            plat,
        }
    }

    fn create(&self, mode: &str, from: Option<&str>, to: Option<&str>) -> Response {
        let mut fields = vec![
            r#""amountMinor":4500"#.to_string(),
            r#""currency":"GBP""#.to_string(),
            r#""category":"transport""#.to_string(),
            r#""description":"site visit transport""#.to_string(),
            r#""expenseDate":"2026-12-02""#.to_string(),
            format!(r#""transportMode":"{mode}""#),
            format!(
                r#""receiptItems":[{{"fileId":"{}","kind":"invoice"}},{{"fileId":"{}","kind":"platform_screenshot"}}]"#,
                self.inv, self.plat
            ),
        ];
        if let Some(v) = from {
            fields.push(format!(r#""transportFrom":{v}"#));
        }
        if let Some(v) = to {
            fields.push(format!(r#""transportTo":{v}"#));
        }
        let body = format!("{{{}}}", fields.join(","));
        call(
            &self.state,
            "POST",
            "/api/reimbursements",
            Some(&self.emp),
            Some(&body),
        )
    }

    fn create_ok(&self, mode: &str, from: Option<&str>, to: Option<&str>) -> String {
        let j = ok(self.create(mode, from, to), 201);
        text(j.get("reimbursement").unwrap(), "id").to_string()
    }

    fn admin_call(&self, method: &str, path: &str, body: Option<&str>) -> Response {
        call(&self.state, method, path, Some(&self.admin), body)
    }

    fn patch(&self, id: &str, body: &str) -> Response {
        self.admin_call(
            "PATCH",
            &format!("/api/admin/reimbursements/{id}"),
            Some(body),
        )
    }

    fn detail(&self, id: &str) -> JsonValue {
        let j = ok(
            call(
                &self.state,
                "GET",
                &format!("/api/reimbursements/{id}"),
                Some(&self.emp),
                None,
            ),
            200,
        );
        j.get("reimbursement").cloned().unwrap_or(j)
    }

    fn row(&self, id: &str) -> Row {
        self.state
            .lock_store()
            .get_row("reimbursements", &[Value::Text(id.into())])
            .unwrap()
            .unwrap()
    }

    fn approve(&self, id: &str) {
        ok(
            self.admin_call(
                "POST",
                &format!("/api/admin/reimbursements/{id}/decision"),
                Some(r#"{"decision":"approved","note":"ok"}"#),
            ),
            200,
        );
    }

    fn request_change(&self, id: &str, diff: &str) -> Response {
        let body = format!(r#"{{"reason":"correct transport details","proposedDiff":{diff}}}"#);
        call(
            &self.state,
            "POST",
            &format!("/api/reimbursements/{id}/change-request"),
            Some(&self.emp),
            Some(&body),
        )
    }
}

fn ok(r: Response, status: u16) -> JsonValue {
    assert_eq!(
        r.status,
        status,
        "body={}",
        String::from_utf8_lossy(&r.body)
    );
    resp_json(&r)
}

fn text<'a>(j: &'a JsonValue, key: &str) -> &'a str {
    j.get(key)
        .and_then(JsonValue::as_str)
        .unwrap_or_else(|| panic!("missing {key}: {j:?}"))
}

fn assert_route(j: &JsonValue, mode: &str, from: Option<&str>, to: Option<&str>) {
    assert_eq!(text(j, "transportMode"), mode, "{j:?}");
    for (key, expected) in [("transportFrom", from), ("transportTo", to)] {
        let expected = expected.map(JsonValue::from).unwrap_or(JsonValue::Null);
        assert_eq!(j.get(key), Some(&expected), "{key}: {j:?}");
    }
}

fn assert_invalid(r: Response, field: &str) {
    let j = ok(r, 422);
    let e = j.get("error").unwrap();
    assert_eq!(text(e, "code"), "validation_failed", "{j:?}");
    assert_eq!(text(e.get("details").unwrap(), "field"), field, "{j:?}");
}

const MISSING: [Option<&str>; 5] = [
    None,
    Some("null"),
    Some(r#""""#),
    Some(r#""   ""#),
    Some(r#""\t\n\u3000""#),
];

#[test]
fn fuel_create_accepts_missing_null_and_blank_routes() {
    let f = Fixture::new("fuel-create");
    for from in MISSING {
        for to in MISSING {
            let j = ok(f.create("fuel", from, to), 201);
            let rb = j.get("reimbursement").unwrap();
            assert_route(rb, "fuel", None, None);
            let id = text(rb, "id");
            assert_route(&f.detail(id), "fuel", None, None);
            let row = f.row(id);
            assert_eq!(row.get("transport_from"), Some(&Value::Null));
            assert_eq!(row.get("transport_to"), Some(&Value::Null));
        }
    }
    let id = f.create_ok("fuel", Some(r#""  London  ""#), Some(r#"" Oxford ""#));
    assert_route(&f.detail(&id), "fuel", Some("London"), Some("Oxford"));
    let id = f.create_ok("fuel", Some(r#""London""#), None);
    assert_route(&f.detail(&id), "fuel", Some("London"), None);
}

#[test]
fn fuel_create_still_rejects_invalid_route_types_and_lengths() {
    let f = Fixture::new("fuel-invalid");
    let long = format!("\"{}\"", "a".repeat(121));
    for bad in ["123", "true", "[]", "{}", long.as_str()] {
        assert_invalid(f.create("fuel", Some(bad), None), "transportFrom");
        assert_invalid(f.create("fuel", None, Some(bad)), "transportTo");
    }
    assert_invalid(f.create("unknown", None, None), "transportMode");
}

#[test]
fn non_fuel_transport_still_requires_origin_and_destination() {
    let f = Fixture::new("non-fuel");
    for mode in [
        "train",
        "flight",
        "taxi",
        "bus",
        "subway",
        "ferry",
        "car_rental",
        "parking",
        "toll",
        "other",
    ] {
        for missing in MISSING {
            assert_invalid(
                f.create(mode, missing, Some(r#""Oxford""#)),
                "transportFrom",
            );
            assert_invalid(f.create(mode, Some(r#""London""#), missing), "transportTo");
        }
    }
    let fuel = f.create_ok("fuel", None, None);
    assert_invalid(
        f.patch(&fuel, r#"{"transportMode":"taxi"}"#),
        "transportFrom",
    );
    assert_invalid(
        f.patch(
            &fuel,
            r#"{"transportMode":"taxi","transportFrom":"London"}"#,
        ),
        "transportTo",
    );
    assert_route(&f.detail(&fuel), "fuel", None, None);
}

#[test]
fn fuel_admin_edit_clears_and_preserves_optional_routes() {
    let f = Fixture::new("fuel-edit");
    let historical = f.create_ok("taxi", Some(r#""Leeds""#), Some(r#""York""#));
    let historical_row = f.row(&historical);

    for value in MISSING.iter().flatten() {
        let id = f.create_ok("train", Some(r#""London""#), Some(r#""Oxford""#));
        let body =
            format!(r#"{{"transportMode":"fuel","transportFrom":{value},"transportTo":{value}}}"#);
        let j = ok(f.patch(&id, &body), 200);
        assert_route(j.get("reimbursement").unwrap(), "fuel", None, None);
        ok(f.patch(&id, r#"{"amountMinor":5000}"#), 200);
        assert_route(&f.detail(&id), "fuel", None, None);

        ok(
            f.patch(&id, r#"{"transportFrom":" Leeds ","transportTo":" York "}"#),
            200,
        );
        ok(
            f.patch(&id, r#"{"description":"updated transport details"}"#),
            200,
        );
        assert_route(&f.detail(&id), "fuel", Some("Leeds"), Some("York"));
        ok(f.patch(&id, r#"{"transportFrom":""}"#), 200);
        assert_route(&f.detail(&id), "fuel", None, Some("York"));
    }

    let meals = ok(
        call(
            &f.state,
            "POST",
            "/api/reimbursements",
            Some(&f.emp),
            Some(&format!(
                r#"{{"amountMinor":1200,"currency":"GBP","category":"meals","description":"site visit lunch","expenseDate":"2026-12-02","receiptItems":[{{"fileId":"{}","kind":"invoice"}},{{"fileId":"{}","kind":"platform_screenshot"}}]}}"#,
                f.inv, f.plat
            )),
        ),
        201,
    );
    let meals_id = text(meals.get("reimbursement").unwrap(), "id");
    let j = ok(
        f.patch(
            meals_id,
            r#"{"category":"transport","transportMode":"fuel"}"#,
        ),
        200,
    );
    assert_route(j.get("reimbursement").unwrap(), "fuel", None, None);
    assert_eq!(f.row(&historical), historical_row);
}

fn find_objects<'a>(j: &'a JsonValue, key: &str, out: &mut Vec<&'a JsonValue>) {
    match j {
        JsonValue::Object(map) => {
            if map.contains_key(key) {
                out.push(j);
            }
            for v in map.values() {
                find_objects(v, key, out);
            }
        }
        JsonValue::Array(items) => {
            for v in items {
                find_objects(v, key, out);
            }
        }
        _ => {}
    }
}

#[test]
fn fuel_change_request_and_approval_allow_clearing_routes() {
    let f = Fixture::new("fuel-change");
    let id = f.create_ok("taxi", Some(r#""London""#), Some(r#""Oxford""#));
    f.approve(&id);
    let cr = ok(
        f.request_change(
            &id,
            r#"{"transportMode":"fuel","transportFrom":"","transportTo":null}"#,
        ),
        201,
    );
    let cr_id = text(cr.get("changeRequest").unwrap(), "id").to_string();
    ok(
        f.admin_call(
            "POST",
            &format!("/api/change-requests/{cr_id}/approve"),
            Some("{}"),
        ),
        200,
    );
    assert_route(&f.detail(&id), "fuel", None, None);

    let approvals = ok(f.admin_call("GET", "/api/change-requests", None), 200);
    let mut snapshots = Vec::new();
    find_objects(&approvals, "appliedAfter", &mut snapshots);
    assert_eq!(snapshots.len(), 1, "{approvals:?}");
    for key in ["appliedAfter", "proposedDiff"] {
        let value = snapshots[0].get(key).unwrap();
        assert_eq!(text(value, "transportMode"), "fuel", "{approvals:?}");
    }
    assert_route(
        snapshots[0].get("appliedAfter").unwrap(),
        "fuel",
        None,
        None,
    );

    assert_invalid(
        f.request_change(&id, r#"{"transportMode":"bus"}"#),
        "transportFrom",
    );
    assert_route(&f.detail(&id), "fuel", None, None);
}

fn body_bytes(r: Response) -> Vec<u8> {
    assert_eq!(r.status, 200, "body={}", String::from_utf8_lossy(&r.body));
    if let Some(stream) = r.stream_body {
        let mut out = Vec::new();
        stream(&mut out).unwrap();
        out
    } else {
        r.body
    }
}

fn collect_workbooks(bytes: &[u8], out: &mut Vec<HashMap<String, Vec<u8>>>) {
    let entries = read_zip_entries(bytes);
    if entries.contains_key("xl/workbook.xml") {
        out.push(entries);
        return;
    }
    for (name, data) in entries {
        if name.ends_with(".xlsx") {
            collect_workbooks(&data, out);
        }
    }
}

/// Return the text of each cell in rows containing the test reimbursement.
fn assert_fuel_export(bytes: &[u8]) {
    let mut books = Vec::new();
    collect_workbooks(bytes, &mut books);
    assert!(!books.is_empty());
    let mut rows = Vec::new();
    for book in books {
        for (name, data) in book {
            if !name.ends_with(".xml") {
                continue;
            }
            let xml = String::from_utf8_lossy(&data);
            assert!(
                !xml.contains('→'),
                "unexpected route arrow in {name}: {xml}"
            );
            if !name.starts_with("xl/worksheets/") {
                continue;
            }
            for row in xml.split("<row ").skip(1) {
                let row = row.split("</row>").next().unwrap();
                if !row.contains("site visit transport") {
                    continue;
                }
                let mut cells = BTreeMap::new();
                for cell in row.split("<c ").skip(1) {
                    let Some(reference) =
                        cell.strip_prefix("r=\"").and_then(|s| s.split('"').next())
                    else {
                        continue;
                    };
                    let col: String = reference
                        .chars()
                        .take_while(|c| c.is_ascii_alphabetic())
                        .collect();
                    let content = cell.split("</c>").next().unwrap();
                    let value = content
                        .split("<is>")
                        .nth(1)
                        .and_then(|s| s.split_once('>'))
                        .and_then(|(_, s)| s.split("</t>").next())
                        .or_else(|| {
                            content
                                .split("<v>")
                                .nth(1)
                                .and_then(|s| s.split("</v>").next())
                        })
                        .unwrap_or("");
                    cells.insert(col, value.to_string());
                }
                rows.push(cells);
            }
        }
    }
    assert_eq!(rows.len(), 1, "{rows:?}");
    let row = &rows[0];
    let cell = |c: &str| row.get(c).map(String::as_str).unwrap_or("");
    assert_eq!(cell("C"), "交通", "{row:?}");
    assert_eq!(cell("D"), "加油费", "{row:?}");
    assert_eq!(cell("E"), "", "{row:?}");
    assert_eq!(cell("F"), "", "{row:?}");
    assert_eq!(cell("G"), "site visit transport", "{row:?}");
}

#[test]
fn fuel_without_routes_renders_in_lists_share_and_all_excel_exports() {
    let f = Fixture::new("fuel-export");
    let id = f.create_ok("fuel", Some(r#""  ""#), None);
    f.approve(&id);

    // A time entry makes the share export include the money-free monthly template.
    {
        let mut store = f.state.lock_store();
        let mut e = Row::new();
        e.insert("id".into(), Value::Text(new_id()));
        e.insert("user_id".into(), Value::Text(f.emp_id.clone()));
        e.insert(
            "started_at".into(),
            Value::Text("2026-12-02T09:00:00Z".into()),
        );
        e.insert(
            "ended_at".into(),
            Value::Text("2026-12-02T17:00:00Z".into()),
        );
        e.insert("duration_minutes".into(), Value::Int(480));
        e.insert("status".into(), Value::Text("closed".into()));
        e.insert("created_at".into(), Value::Text(now_iso()));
        e.insert("updated_at".into(), Value::Text(now_iso()));
        let mut tx = store.begin_write();
        tx.put_row("time_entries", e).unwrap();
        tx.commit().unwrap();
    }

    let list = ok(
        call(&f.state, "GET", "/api/reimbursements", Some(&f.emp), None),
        200,
    );
    let mut listed = Vec::new();
    find_objects(&list, "transportMode", &mut listed);
    assert_eq!(listed.len(), 1, "{list:?}");
    assert_route(listed[0], "fuel", None, None);
    assert_route(&f.detail(&id), "fuel", None, None);

    let sp = ok(
        f.admin_call(
            "POST",
            "/api/share-pages",
            Some(&format!(
                r#"{{"title":"share export","from":"2026-12-01","to":"2026-12-05","userIds":["{}"],"showPhotos":true,"timezone":"Europe/London"}}"#,
                f.emp_id
            )),
        ),
        201,
    );
    let token = sp
        .get("sharePage")
        .and_then(|s| s.get("token"))
        .or_else(|| sp.get("share").and_then(|s| s.get("token")))
        .or_else(|| sp.get("token"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    let public = ok(
        call(&f.state, "GET", &format!("/api/share/{token}"), None, None),
        200,
    );
    let Some(JsonValue::Array(shared)) = public.get("reimbursements") else {
        panic!("missing shared reimbursements: {public:?}");
    };
    assert_eq!(shared.len(), 1);
    assert_route(&shared[0], "fuel", None, None);
    assert!(!shared[0].to_json_string().contains('→'));

    let share_zip = body_bytes(call(
        &f.state,
        "GET",
        &format!("/api/share/{token}/export.zip"),
        None,
        None,
    ));
    assert_fuel_export(&share_zip);
    let z = read_zip_entries(&share_zip);
    assert!(z.contains_key("share.xlsx"));
    let monthly = read_zip_entries(
        z.get("timesheets/Alice-2026-12.xlsx")
            .expect("monthly template"),
    );
    let monthly_xml = String::from_utf8_lossy(monthly.get("xl/worksheets/sheet1.xml").unwrap());
    assert!(monthly_xml.contains("Alice"));
    assert!(!monthly_xml.contains('→'));

    let range = r#"{"from":"2026-12-01","to":"2026-12-31"}"#;
    let admin_zip =
        body_bytes(f.admin_call("POST", "/api/admin/exports/settlement.zip", Some(range)));
    assert_fuel_export(&admin_zip);
    let member_zip = body_bytes(call(
        &f.state,
        "POST",
        "/api/me/exports/settlement.zip",
        Some(&f.emp),
        Some(range),
    ));
    assert_fuel_export(&member_zip);
}
