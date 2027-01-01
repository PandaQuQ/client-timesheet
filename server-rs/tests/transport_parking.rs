//! Transport reimbursement subcategory parking: required location and optional destination.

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
    call_with_key(state, method, path_and_query, sess, body, None)
}

fn call_with_key(
    state: &Arc<AppState>,
    method: &str,
    path_and_query: &str,
    sess: Option<&(String, String)>,
    body: Option<&str>,
    key: Option<&str>,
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
    if let Some(key) = key {
        headers.insert("idempotency-key".into(), key.into());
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

const LOT: Option<&str> = Some(r#""Station car park""#);
const OLD: Option<&str> = Some(r#""City centre""#);

#[test]
fn parking_create_with_only_location_stores_null_destination() {
    let f = Fixture::new("parking-create");
    for to in MISSING {
        let j = ok(
            f.create("parking", Some(r#""  Station car park  ""#), to),
            201,
        );
        let rb = j.get("reimbursement").unwrap();
        assert_route(rb, "parking", Some("Station car park"), None);
        let id = text(rb, "id");
        assert_route(&f.detail(id), "parking", Some("Station car park"), None);
        let row = f.row(id);
        assert_eq!(row.get("transport_to"), Some(&Value::Null));
        assert_eq!(row_str(&row, "transport_from"), "Station car park");
    }
}

#[test]
fn parking_create_requires_location_with_standard_validation_error() {
    let f = Fixture::new("parking-required");
    let expected = ok(f.create("train", None, OLD), 422);
    for from in MISSING {
        for to in [None, OLD] {
            assert_invalid(f.create("parking", from, to), "transportFrom");
            let actual = ok(f.create("parking", from, to), 422);
            let actual = actual.get("error").unwrap();
            let expected = expected.get("error").unwrap();
            for key in ["code", "message", "details"] {
                assert_eq!(actual.get(key), expected.get(key), "{key}");
            }
        }
    }
    let long = format!("\"{}\"", "a".repeat(121));
    for bad in ["123", "true", "[]", "{}", long.as_str()] {
        assert_invalid(f.create("parking", Some(bad), None), "transportFrom");
        assert_invalid(f.create("parking", LOT, Some(bad)), "transportTo");
    }
    let list = ok(
        call(&f.state, "GET", "/api/reimbursements", Some(&f.emp), None),
        200,
    );
    let mut listed = Vec::new();
    find_objects(&list, "transportMode", &mut listed);
    assert!(listed.is_empty(), "{list:?}");
}

#[test]
fn historical_parking_with_both_fields_is_preserved() {
    let f = Fixture::new("parking-historical");
    let id = f.create_ok("parking", LOT, Some(r#""  City centre  ""#));
    assert_route(
        &f.detail(&id),
        "parking",
        Some("Station car park"),
        Some("City centre"),
    );
    let before = f.row(&id);
    let other = f.create_ok("parking", LOT, None);
    assert_eq!(f.row(&id), before);
    assert_ne!(id, other);
    ok(f.patch(&id, r#"{"transportFrom":" North car park "}"#), 200);
    assert_route(
        &f.detail(&id),
        "parking",
        Some("North car park"),
        Some("City centre"),
    );
    f.approve(&id);
    assert_route(
        &f.detail(&id),
        "parking",
        Some("North car park"),
        Some("City centre"),
    );
}

#[test]
fn parking_admin_edits_apply_parking_rules() {
    let f = Fixture::new("parking-edit");
    for value in MISSING.iter().flatten() {
        let id = f.create_ok("taxi", LOT, OLD);
        let body = format!(r#"{{"transportMode":"parking","transportTo":{value}}}"#);
        let j = ok(f.patch(&id, &body), 200);
        assert_route(
            j.get("reimbursement").unwrap(),
            "parking",
            Some("Station car park"),
            None,
        );
        assert_eq!(f.row(&id).get("transport_to"), Some(&Value::Null));
        ok(f.patch(&id, r#"{"amountMinor":5000}"#), 200);
        assert_route(&f.detail(&id), "parking", Some("Station car park"), None);

        let before = f.row(&id);
        assert_invalid(
            f.patch(&id, &format!(r#"{{"transportFrom":{value}}}"#)),
            "transportFrom",
        );
        assert_invalid(f.patch(&id, r#"{"transportMode":"taxi"}"#), "transportTo");
        assert_eq!(f.row(&id), before);

        let j = ok(
            f.admin_call(
                "PATCH",
                &format!("/api/reimbursements/{id}"),
                Some(r#"{"transportFrom":"South car park","transportTo":"City centre"}"#),
            ),
            200,
        );
        assert_route(
            j.get("reimbursement").unwrap(),
            "parking",
            Some("South car park"),
            Some("City centre"),
        );
        assert_invalid(
            f.admin_call(
                "PATCH",
                &format!("/api/reimbursements/{id}"),
                Some(r#"{"transportFrom":null}"#),
            ),
            "transportFrom",
        );
    }
    let fuel = f.create_ok("fuel", None, None);
    assert_invalid(
        f.patch(&fuel, r#"{"transportMode":"parking"}"#),
        "transportFrom",
    );
    ok(
        f.patch(
            &fuel,
            r#"{"transportMode":"parking","transportFrom":"Station car park"}"#,
        ),
        200,
    );
    assert_route(&f.detail(&fuel), "parking", Some("Station car park"), None);
}

fn apply_change(f: &Fixture, id: &str, diff: &str) -> JsonValue {
    let cr = ok(f.request_change(id, diff), 201);
    let cr_id = text(cr.get("changeRequest").unwrap(), "id").to_string();
    ok(
        f.admin_call(
            "POST",
            &format!("/api/change-requests/{cr_id}/approve"),
            Some("{}"),
        ),
        200,
    );
    let applied = ok(
        f.admin_call("GET", &format!("/api/change-requests/{cr_id}"), None),
        200,
    );
    applied
        .get("changeRequest")
        .cloned()
        .unwrap_or(applied)
        .get("appliedAfter")
        .cloned()
        .unwrap()
}

#[test]
fn parking_change_requests_and_approval_apply_parking_rules() {
    let f = Fixture::new("parking-change");
    for value in MISSING.iter().flatten() {
        let id = f.create_ok("taxi", LOT, OLD);
        let approved = ok(
            f.admin_call(
                "POST",
                &format!("/api/admin/reimbursements/{id}/decision"),
                Some(r#"{"decision":"approved","note":"ok"}"#),
            ),
            200,
        );
        assert_route(
            approved.get("reimbursement").unwrap(),
            "taxi",
            Some("Station car park"),
            Some("City centre"),
        );
        let after = apply_change(
            &f,
            &id,
            &format!(r#"{{"transportMode":"parking","transportTo":{value}}}"#),
        );
        assert_route(&after, "parking", Some("Station car park"), None);
        assert_eq!(f.row(&id).get("transport_to"), Some(&Value::Null));
        assert_invalid(
            f.request_change(&id, &format!(r#"{{"transportFrom":{value}}}"#)),
            "transportFrom",
        );
        assert_invalid(
            f.request_change(&id, r#"{"transportMode":"bus"}"#),
            "transportTo",
        );
        assert_route(&f.detail(&id), "parking", Some("Station car park"), None);
    }

    let historical = f.create_ok("parking", LOT, OLD);
    f.approve(&historical);
    let after = apply_change(&f, &historical, r#"{"transportFrom":"North car park"}"#);
    assert_route(
        &after,
        "parking",
        Some("North car park"),
        Some("City centre"),
    );
    let after = apply_change(&f, &historical, r#"{"transportTo":"West entrance"}"#);
    assert_route(
        &after,
        "parking",
        Some("North car park"),
        Some("West entrance"),
    );
}

#[test]
fn other_transport_modes_keep_existing_route_rules() {
    let f = Fixture::new("parking-other-modes");
    for mode in [
        "train",
        "flight",
        "taxi",
        "bus",
        "subway",
        "ferry",
        "car_rental",
        "toll",
        "other",
    ] {
        for missing in MISSING {
            assert_invalid(f.create(mode, missing, OLD), "transportFrom");
            assert_invalid(f.create(mode, LOT, missing), "transportTo");
        }
        let id = f.create_ok(mode, LOT, OLD);
        assert_route(
            &f.detail(&id),
            mode,
            Some("Station car park"),
            Some("City centre"),
        );
    }
    for missing in MISSING {
        let id = f.create_ok("fuel", missing, missing);
        assert_route(&f.detail(&id), "fuel", None, None);
    }
}

fn export_rows(bytes: &[u8]) -> BTreeMap<String, BTreeMap<String, String>> {
    let mut books = Vec::new();
    collect_workbooks(bytes, &mut books);
    assert!(!books.is_empty());
    let mut rows = BTreeMap::new();
    for book in books {
        for (name, data) in book {
            if !name.ends_with(".xml") {
                continue;
            }
            let xml = String::from_utf8_lossy(&data);
            assert!(!xml.contains('→'), "unexpected route arrow in {name}");
            if !name.starts_with("xl/worksheets/") {
                continue;
            }
            for row in xml.split("<row ").skip(1) {
                let row = row.split("</row>").next().unwrap();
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
                if let Some(desc) = cells.get("G") {
                    if desc.starts_with("parking test ") {
                        let desc = desc.clone();
                        assert!(rows.insert(desc, cells).is_none());
                    }
                }
            }
        }
    }
    rows
}

fn assert_parking_export(bytes: &[u8]) {
    let rows = export_rows(bytes);
    assert_eq!(rows.len(), 2, "{rows:?}");
    for (desc, destination) in [
        ("parking test single location", ""),
        ("parking test historical route", "City centre"),
    ] {
        let row = &rows[desc];
        let cell = |c: &str| row.get(c).map(String::as_str).unwrap_or("");
        assert_eq!(cell("C"), "交通", "{row:?}");
        assert_eq!(cell("D"), "停车费", "{row:?}");
        assert_eq!(cell("E"), "Station car park", "{row:?}");
        assert_eq!(cell("F"), destination, "{row:?}");
        assert_eq!(cell("H"), "GBP", "{row:?}");
        assert_eq!(cell("I"), "45", "{row:?}");
    }
}

fn assert_both_records(j: &JsonValue) {
    let mut objects = Vec::new();
    find_objects(j, "transportMode", &mut objects);
    assert_eq!(objects.len(), 2, "{j:?}");
    for o in objects {
        let destination = match text(o, "description") {
            "parking test single location" => None,
            "parking test historical route" => Some("City centre"),
            other => panic!("unexpected record {other}: {j:?}"),
        };
        assert_route(o, "parking", Some("Station car park"), destination);
        assert!(!o.to_json_string().contains('→'));
    }
}

#[test]
fn parking_renders_in_lists_settlements_share_and_all_excel_exports() {
    let f = Fixture::new("parking-export");
    let single = f.create_ok("parking", LOT, None);
    ok(
        f.patch(&single, r#"{"description":"parking test single location"}"#),
        200,
    );
    let historical = f.create_ok("parking", LOT, OLD);
    ok(
        f.patch(
            &historical,
            r#"{"description":"parking test historical route"}"#,
        ),
        200,
    );
    let admin_list = ok(f.admin_call("GET", "/api/reimbursements", None), 200);
    assert_both_records(&admin_list);
    for (id, destination) in [(&single, None), (&historical, Some("City centre"))] {
        let approved = ok(
            f.admin_call(
                "POST",
                &format!("/api/admin/reimbursements/{id}/decision"),
                Some(r#"{"decision":"approved","note":"ok"}"#),
            ),
            200,
        );
        assert_route(
            approved.get("reimbursement").unwrap(),
            "parking",
            Some("Station car park"),
            destination,
        );
    }
    let historical_before = f.row(&historical);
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
    assert_both_records(&list);
    assert_route(
        &f.detail(&single),
        "parking",
        Some("Station car park"),
        None,
    );
    assert_route(
        &f.detail(&historical),
        "parking",
        Some("Station car park"),
        Some("City centre"),
    );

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
    assert_both_records(public.get("reimbursements").unwrap());
    let share_zip = body_bytes(call(
        &f.state,
        "GET",
        &format!("/api/share/{token}/export.zip"),
        None,
        None,
    ));
    assert_parking_export(&share_zip);

    let range = r#"{"from":"2026-12-01","to":"2026-12-31"}"#;
    assert_parking_export(&body_bytes(f.admin_call(
        "POST",
        "/api/admin/exports/settlement.zip",
        Some(range),
    )));
    assert_parking_export(&body_bytes(call(
        &f.state,
        "POST",
        "/api/me/exports/settlement.zip",
        Some(&f.emp),
        Some(range),
    )));
    assert_eq!(f.row(&historical), historical_before);

    let confirmed = ok(
        call_with_key(
            &f.state,
            "POST",
            "/api/admin/settlements",
            Some(&f.admin),
            Some(range),
            Some("parking-settlement"),
        ),
        201,
    );
    let sid = text(confirmed.get("settlement").unwrap(), "id").to_string();
    let settlement = ok(
        f.admin_call("GET", &format!("/api/admin/settlements/{sid}"), None),
        200,
    );
    assert_both_records(&settlement);
    let member_settlement = ok(
        call(
            &f.state,
            "GET",
            &format!("/api/me/settlements/{sid}"),
            Some(&f.emp),
            None,
        ),
        200,
    );
    assert_both_records(&member_settlement);
    assert_parking_export(&body_bytes(f.admin_call(
        "GET",
        &format!("/api/admin/settlements/{sid}/export.zip"),
        None,
    )));
    assert_parking_export(&body_bytes(call(
        &f.state,
        "GET",
        &format!("/api/me/settlements/{sid}/export.zip"),
        Some(&f.emp),
        None,
    )));
}
