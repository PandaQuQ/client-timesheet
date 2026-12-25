//! Regression tests for P0 admin-role bugs:
//! 1. Admin invitation code (`presetRole: "admin"`) registers a user with `role = "admin"` and `mfa_required = 1`.
//! 2. `PATCH /api/users/:id` with `{"role": "admin"}` promotes a member, revokes their sessions,
//!    returns top-level `UserSummary`, and persists across store restart.
//! 3. `409 last_admin` protects the last active admin from demotion or disabling.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use ledger_store::{Row, Value};
use timesheet_server::config::AppConfig;
use timesheet_server::crypto::{csrf_token_for, hash_password, new_id};
use timesheet_server::http::{Request, Response};
use timesheet_server::json::{parse_json, JsonValue};
use timesheet_server::routes;
use timesheet_server::state::AppState;
use timesheet_server::time::now_iso;
use timesheet_server::trusted_proxies::TrustedProxies;

struct Harness {
    state: Arc<AppState>,
    dir: PathBuf,
}

impl Harness {
    fn config_for(dir: &Path) -> AppConfig {
        let data_dir = dir.join("ledger");
        let files_dir = dir.join("files");
        let static_dir = dir.join("static");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(&files_dir).unwrap();
        std::fs::create_dir_all(&static_dir).unwrap();
        AppConfig {
            production: false,
            host: "127.0.0.1".into(),
            port: 0,
            app_name: "MKPM 账本".into(),
            app_origin: "http://127.0.0.1".into(),
            csrf_hmac_key: vec![0x33; 32],
            totp_enc_key: [0x44; 32],
            turnstile_site_key: String::new(),
            turnstile_secret: None,
            turnstile_verify_url: None,
            trusted_proxies: TrustedProxies::parse("127.0.0.1/32").unwrap(),
            webauthn_rp_id: "127.0.0.1".into(),
            webauthn_rp_name: "MKPM 账本".into(),
            android_apk_package: None,
            android_apk_sha256: vec![],
            app_download_url: None,
            harmony_download_url: None,
            ubuntu_download_url: None,
            data_dir,
            files_dir,
            static_dir,
        }
    }

    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "timesheet-admin-role-test-{}-{}",
            std::process::id(),
            new_id()
        ));
        let state = Arc::new(AppState::open(Self::config_for(&dir)).unwrap());
        Harness { state, dir }
    }

    fn reopen(&mut self) {
        let cfg = Self::config_for(&self.dir);
        let dummy_dir = std::env::temp_dir().join(format!("timesheet-dummy-{}", new_id()));
        // Drop the current state first so the store lock/files close cleanly before reopening.
        let prev = std::mem::replace(
            &mut self.state,
            Arc::new(AppState::open(Self::config_for(&dummy_dir)).unwrap()),
        );
        drop(prev);
        let _ = std::fs::remove_dir_all(&dummy_dir);
        self.state = Arc::new(AppState::open(cfg).unwrap());
    }

    fn seed_user(&self, email: &str, name: &str, role: &str) -> (String, String, String) {
        let uid = new_id();
        let now = now_iso();
        let mut u = Row::new();
        u.insert("id".into(), Value::Text(uid.clone()));
        u.insert("email".into(), Value::Text(email.into()));
        u.insert("display_name".into(), Value::Text(name.into()));
        u.insert("role".into(), Value::Text(role.into()));
        u.insert("status".into(), Value::Text("active".into()));
        u.insert("password_hash".into(), Value::Text(hash_password("TestPass12345!")));
        u.insert("timezone".into(), Value::Text("Europe/London".into()));
        u.insert("locale".into(), Value::Text("zh-CN".into()));
        u.insert(
            "mfa_required".into(),
            Value::Int(if role == "admin" { 1 } else { 0 }),
        );
        u.insert("created_at".into(), Value::Text(now.clone()));
        u.insert("updated_at".into(), Value::Text(now));

        let mut store = self.state.lock_store();
        {
            let mut tx = store.begin_write();
            tx.put_row("users", u.clone()).unwrap();
            tx.commit().unwrap();
            self.state.sync_wal_len();
        }
        let (_raw, id_hash, cookie) = self.state.create_session(&mut store, &u, "active").unwrap();
        let csrf = csrf_token_for(&self.state.config.csrf_hmac_key, &id_hash);
        (uid, cookie, csrf)
    }

    fn req(
        &self,
        method: &str,
        path: &str,
        auth: Option<(&str, &str)>,
        body: Option<&str>,
    ) -> Response {
        let (path_only, query_str) = match path.split_once('?') {
            Some((p, q)) => (p, Some(q)),
            None => (path, None),
        };
        let mut query = BTreeMap::new();
        if let Some(qs) = query_str {
            for pair in qs.split('&').filter(|s| !s.is_empty()) {
                let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
                query.insert(k.to_string(), v.to_string());
            }
        }
        let mut headers = BTreeMap::new();
        let mut cookies = BTreeMap::new();
        if let Some((cookie, csrf)) = auth {
            if let Some((k, v)) = cookie.split(';').next().and_then(|s| s.split_once('=')) {
                cookies.insert(k.trim().to_string(), v.trim().to_string());
            }
            headers.insert("x-csrf-token".into(), csrf.to_string());
            headers.insert("origin".into(), "http://127.0.0.1".into());
        }
        if body.is_some() {
            headers.insert("content-type".into(), "application/json".into());
        }
        let req = Request {
            method: method.into(),
            path: path_only.into(),
            query,
            headers,
            cookies,
            body: body.map(|s| s.as_bytes().to_vec()).unwrap_or_default(),
            peer_ip: "127.0.0.1".into(),
        };
        routes::dispatch(&self.state, &req)
    }
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn json_of(resp: &Response) -> JsonValue {
    parse_json(std::str::from_utf8(&resp.body).unwrap()).unwrap()
}

#[test]
fn admin_invite_code_registers_user_as_admin_and_persists_across_restart() {
    let mut h = Harness::new();
    let (_admin_id, admin_cookie, admin_csrf) =
        h.seed_user("owner@example.com", "Owner Admin", "admin");

    // 1. Create admin invite code using frontend's `presetRole` contract field.
    let create_resp = h.req(
        "POST",
        "/api/registration-codes",
        Some((&admin_cookie, &admin_csrf)),
        Some(r#"{"presetRole":"admin","presetDisplayName":"New Admin","note":"ops"}"#),
    );
    assert_eq!(create_resp.status, 201, "create code failed: {:?}", String::from_utf8_lossy(&create_resp.body));
    let created = json_of(&create_resp);
    let code = created.get("code").and_then(JsonValue::as_str).unwrap().to_string();
    assert_eq!(created.get("kind").and_then(JsonValue::as_str), Some("signup"));
    assert_eq!(created.get("presetRole").and_then(JsonValue::as_str), Some("admin"));

    // 2. Listing registration codes returns `kind: "signup"` and `presetRole: "admin"`.
    let list_resp = h.req(
        "GET",
        "/api/registration-codes?kind=signup",
        Some((&admin_cookie, &admin_csrf)),
        None,
    );
    assert_eq!(list_resp.status, 200);
    let items = match json_of(&list_resp).get("items") {
        Some(JsonValue::Array(arr)) => arr.clone(),
        other => panic!("expected items array, got {:?}", other),
    };
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].get("kind").and_then(JsonValue::as_str), Some("signup"));
    assert_eq!(items[0].get("presetRole").and_then(JsonValue::as_str), Some("admin"));
    assert_eq!(items[0].get("presetDisplayName").and_then(JsonValue::as_str), Some("New Admin"));

    // 3. Register-check reports `presetRole: "admin"`.
    let check_resp = h.req(
        "POST",
        "/api/auth/register/check",
        None,
        Some(&format!(r#"{{"code":"{code}","turnstileToken":"ok"}}"#)),
    );
    assert_eq!(check_resp.status, 200);
    let check_json = json_of(&check_resp);
    assert_eq!(check_json.get("kind").and_then(JsonValue::as_str), Some("signup"));
    assert_eq!(check_json.get("presetRole").and_then(JsonValue::as_str), Some("admin"));

    // 4. Registering with that code creates an `admin` account requiring MFA enrollment.
    let reg_resp = h.req(
        "POST",
        "/api/auth/register",
        None,
        Some(&format!(
            r#"{{"code":"{code}","email":"newadmin@example.com","password":"StrongPassword123!","displayName":"New Admin","turnstileToken":"ok"}}"#
        )),
    );
    assert_eq!(reg_resp.status, 201, "register failed: {:?}", String::from_utf8_lossy(&reg_resp.body));
    let reg_json = json_of(&reg_resp);
    let new_uid = reg_json
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(JsonValue::as_str)
        .unwrap()
        .to_string();
    assert_eq!(
        reg_json.get("user").and_then(|u| u.get("role")).and_then(JsonValue::as_str),
        Some("admin")
    );
    assert_eq!(
        reg_json.get("state").and_then(JsonValue::as_str),
        Some("enroll_required")
    );

    // 5. Reopen store from disk and verify `role = "admin"` and `mfa_required = 1` persisted.
    h.reopen();
    let store = h.state.lock_store();
    let stored = store
        .get_row("users", &[Value::Text(new_uid)])
        .unwrap()
        .expect("new admin user should exist after restart");
    assert_eq!(stored.get("role"), Some(&Value::Text("admin".into())));
    assert_eq!(stored.get("mfa_required"), Some(&Value::Int(1)));
}

#[test]
fn patch_user_role_to_admin_persists_revokes_session_and_guards_last_admin() {
    let mut h = Harness::new();
    let (admin_id, admin_cookie, admin_csrf) =
        h.seed_user("admin1@example.com", "Admin One", "admin");
    let (emp_id, emp_cookie, emp_csrf) =
        h.seed_user("emp1@example.com", "Employee One", "employee");

    // 1. Demoting or disabling the sole active admin is rejected with 409 last_admin.
    let demote_sole = h.req(
        "PATCH",
        &format!("/api/users/{admin_id}"),
        Some((&admin_cookie, &admin_csrf)),
        Some(r#"{"role":"employee"}"#),
    );
    assert_eq!(demote_sole.status, 409);
    assert_eq!(
        json_of(&demote_sole)
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(JsonValue::as_str),
        Some("last_admin")
    );

    // 2. Promoting employee to admin returns 200 with top-level UserSummary (`id`, `role: "admin"`).
    let promote = h.req(
        "PATCH",
        &format!("/api/users/{emp_id}"),
        Some((&admin_cookie, &admin_csrf)),
        Some(r#"{"role":"admin"}"#),
    );
    assert_eq!(promote.status, 200, "promote failed: {:?}", String::from_utf8_lossy(&promote.body));
    let promoted = json_of(&promote);
    assert_eq!(promoted.get("id").and_then(JsonValue::as_str), Some(emp_id.as_str()));
    assert_eq!(promoted.get("role").and_then(JsonValue::as_str), Some("admin"));

    // 3. Employee's previous session was revoked by role change.
    let me_after = h.req("GET", "/api/me", Some((&emp_cookie, &emp_csrf)), None);
    assert_eq!(me_after.status, 401);

    // 4. Reopen store from disk and re-query via GET /api/users: role is still `admin`, `mfa_required = 1`.
    h.reopen();
    {
        let store = h.state.lock_store();
        let stored = store
            .get_row("users", &[Value::Text(emp_id.clone())])
            .unwrap()
            .expect("promoted user should exist after restart");
        assert_eq!(stored.get("role"), Some(&Value::Text("admin".into())));
        assert_eq!(stored.get("mfa_required"), Some(&Value::Int(1)));
    }
    let list_after = h.req("GET", "/api/users", Some((&admin_cookie, &admin_csrf)), None);
    assert_eq!(list_after.status, 200);
    let users = match json_of(&list_after).get("items") {
        Some(JsonValue::Array(arr)) => arr.clone(),
        other => panic!("expected items array, got {:?}", other),
    };
    let emp_item = users
        .iter()
        .find(|u| u.get("id").and_then(JsonValue::as_str) == Some(emp_id.as_str()))
        .expect("promoted user should appear in GET /api/users");
    assert_eq!(emp_item.get("role").and_then(JsonValue::as_str), Some("admin"));

    // 5. Now that 2 active admins exist, demoting the promoted user back to employee succeeds.
    let demote = h.req(
        "PATCH",
        &format!("/api/users/{emp_id}"),
        Some((&admin_cookie, &admin_csrf)),
        Some(r#"{"role":"employee"}"#),
    );
    assert_eq!(demote.status, 200);
    assert_eq!(json_of(&demote).get("role").and_then(JsonValue::as_str), Some("employee"));
}
