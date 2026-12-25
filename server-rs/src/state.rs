//! Shared application state wrapping `LedgerStore`, sessions, audit logging, and CLI operations.

use std::collections::BTreeMap;
use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use ledger_store::{LedgerStore, Row, Value};

use crate::config::AppConfig;
use crate::crypto::{
    constant_time_eq, csrf_token_for, generate_human_code, new_id, normalize_code, random_hex,
    sha256_hex,
};
use crate::error::ApiError;
use crate::http::{Request, Response};
use crate::json::{parse_json, JsonValue};
use crate::schema::register_all_tables;
use crate::time::{format_iso, now_iso, now_unix_secs};

pub const DEFAULT_ADMIN_SESSION_HOURS: i64 = 12;
pub const DEFAULT_EMPLOYEE_SESSION_HOURS: i64 = 168; // 7 days
pub const SEMI_SESSION_MINUTES: i64 = 15;
pub const SHARE_UNLOCK_MAX_FAILURES: usize = 5;
pub const SHARE_UNLOCK_WINDOW_SECS: i64 = 15 * 60;
pub const SHARE_EXPORT_MAX_PER_WINDOW: usize = 5;
pub const SHARE_EXPORT_WINDOW_SECS: i64 = 10 * 60;
pub const MAX_CONCURRENT_SHARE_EXPORTS: usize = 4;
const RATE_LIMITER_MAX_KEYS: usize = 4096;

pub struct ShareExportGuard {
    inflight: Arc<AtomicUsize>,
}

impl Drop for ShareExportGuard {
    fn drop(&mut self) {
        self.inflight.fetch_sub(1, Ordering::AcqRel);
    }
}

#[derive(Debug, Clone)]
pub struct AuthedSession {
    pub session_id_hash: String,
    pub state: String,
    pub user: Row,
}

pub struct AppState {
    pub config: AppConfig,
    pub store: Mutex<LedgerStore>,
    wal_len: Mutex<u64>,
    share_unlock_failures: Mutex<BTreeMap<String, Vec<i64>>>,
    share_export_hits: Mutex<BTreeMap<String, Vec<i64>>>,
    share_export_inflight: Arc<AtomicUsize>,
}

impl AppState {
    pub fn open(config: AppConfig) -> Result<Self, String> {
        let mut store = LedgerStore::open(&config.data_dir).map_err(|e| e.to_string())?;
        register_all_tables(&mut store).map_err(|e| e.to_string())?;
        crate::routes::positions::seed_builtin_positions(&mut store)?;
        let wal_len = Self::disk_wal_len(&config.data_dir);
        Ok(Self {
            config,
            store: Mutex::new(store),
            wal_len: Mutex::new(wal_len),
            share_unlock_failures: Mutex::new(BTreeMap::new()),
            share_export_hits: Mutex::new(BTreeMap::new()),
            share_export_inflight: Arc::new(AtomicUsize::new(0)),
        })
    }


    fn disk_wal_len(data_dir: &std::path::Path) -> u64 {
        fs::metadata(data_dir.join("ledger.wal"))
            .map(|m| m.len())
            .unwrap_or(0)
    }

    pub fn client_ip(&self, req: &Request) -> String {
        self.config
            .trusted_proxies
            .resolve_client_ip(&req.peer_ip, req.header("cf-connecting-ip"))
    }

    pub fn lock_store(&self) -> MutexGuard<'_, LedgerStore> {
        let mut guard = self.store.lock().unwrap();
        let disk = Self::disk_wal_len(&self.config.data_dir);
        let mut cached = self.wal_len.lock().unwrap();
        if disk != *cached {
            if let Ok(mut reopened) = LedgerStore::open(&self.config.data_dir) {
                if register_all_tables(&mut reopened).is_ok() {
                    *guard = reopened;
                    *cached = disk;
                }
            }
        }
        guard
    }

    pub fn sync_wal_len(&self) {
        *self.wal_len.lock().unwrap() = Self::disk_wal_len(&self.config.data_dir);
    }

    pub fn check_share_unlock_rate_limit(&self, ip: &str, token_hash: &str) -> Result<(), i64> {
        let now = now_unix_secs();
        let cutoff = now - SHARE_UNLOCK_WINDOW_SECS;
        let key = format!("{ip}|{token_hash}");
        let mut map = self.share_unlock_failures.lock().unwrap();
        if let Some(ts) = map.get_mut(&key) {
            ts.retain(|&t| t > cutoff);
            if ts.len() >= SHARE_UNLOCK_MAX_FAILURES {
                let oldest = ts[0];
                let retry = (oldest + SHARE_UNLOCK_WINDOW_SECS - now).max(1);
                return Err(retry);
            }
            if ts.is_empty() {
                map.remove(&key);
            }
        }
        Ok(())
    }

    pub fn record_share_unlock_failure(&self, ip: &str, token_hash: &str) {
        let now = now_unix_secs();
        let cutoff = now - SHARE_UNLOCK_WINDOW_SECS;
        let key = format!("{ip}|{token_hash}");
        let mut map = self.share_unlock_failures.lock().unwrap();
        if map.len() >= RATE_LIMITER_MAX_KEYS && !map.contains_key(&key) {
            map.retain(|_, v| {
                v.retain(|&t| t > cutoff);
                !v.is_empty()
            });
            if map.len() >= RATE_LIMITER_MAX_KEYS {
                map.clear();
            }
        }
        let entry = map.entry(key).or_default();
        entry.retain(|&t| t > cutoff);
        entry.push(now);
    }

    pub fn clear_share_unlock_failures(&self, ip: &str, token_hash: &str) {
        let key = format!("{ip}|{token_hash}");
        self.share_unlock_failures.lock().unwrap().remove(&key);
    }

    pub fn check_and_record_share_export_rate_limit(
        &self,
        ip: &str,
        token_hash: &str,
    ) -> Result<(), i64> {
        let now = now_unix_secs();
        let cutoff = now - SHARE_EXPORT_WINDOW_SECS;
        let key = format!("{ip}|{token_hash}");
        let mut map = self.share_export_hits.lock().unwrap();
        if map.len() >= RATE_LIMITER_MAX_KEYS && !map.contains_key(&key) {
            map.retain(|_, v| {
                v.retain(|&t| t > cutoff);
                !v.is_empty()
            });
            if map.len() >= RATE_LIMITER_MAX_KEYS {
                map.clear();
            }
        }
        let entry = map.entry(key).or_default();
        entry.retain(|&t| t > cutoff);
        if entry.len() >= SHARE_EXPORT_MAX_PER_WINDOW {
            let oldest = entry[0];
            let retry = (oldest + SHARE_EXPORT_WINDOW_SECS - now).max(1);
            return Err(retry);
        }
        entry.push(now);
        Ok(())
    }

    pub fn try_acquire_share_export_slot(&self) -> Option<ShareExportGuard> {
        loop {
            let cur = self.share_export_inflight.load(Ordering::Acquire);
            if cur >= MAX_CONCURRENT_SHARE_EXPORTS {
                return None;
            }
            if self
                .share_export_inflight
                .compare_exchange(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
            {
                return Some(ShareExportGuard {
                    inflight: Arc::clone(&self.share_export_inflight),
                });
            }
        }
    }


    pub fn require_admin(&self, req: &Request) -> Result<AuthedSession, ApiError> {
        let authed = self.require_session(req, &["active"])?;
        if row_str(&authed.user, "role") != "admin" {
            return Err(ApiError::new("not_found"));
        }
        Ok(authed)
    }

    pub fn check_idempotency(
        &self,
        store: &LedgerStore,
        user_id: &str,
        endpoint: &str,
        key: &str,
        payload_hash: &str,
    ) -> Result<Option<Response>, ApiError> {
        let existing = store
            .get_row(
                "idempotency_keys",
                &[
                    Value::Text(user_id.into()),
                    Value::Text(endpoint.into()),
                    Value::Text(key.into()),
                ],
            )
            .map_err(|_| ApiError::new("internal_error"))?;
        let Some(row) = existing else {
            return Ok(None);
        };
        if row_str(&row, "payload_hash") != payload_hash {
            return Err(ApiError::new("idempotency_key_reuse"));
        }
        let status = row_i64(&row, "status").unwrap_or(200) as u16;
        let parsed = parse_json(row_str(&row, "response_body")).unwrap_or(JsonValue::Null);
        Ok(Some(Response::json(status, &parsed)))
    }

    pub fn save_idempotency(
        &self,
        store: &mut LedgerStore,
        scope: (&str, &str, &str),
        payload_hash: &str,
        status: u16,
        body: &JsonValue,
    ) {
        let (user_id, endpoint, key) = scope;
        let mut row = Row::new();
        row.insert("user_id".into(), Value::Text(user_id.into()));
        row.insert("endpoint".into(), Value::Text(endpoint.into()));
        row.insert("key".into(), Value::Text(key.into()));
        row.insert("payload_hash".into(), Value::Text(payload_hash.into()));
        row.insert("status".into(), Value::Int(i64::from(status)));
        row.insert("response_body".into(), Value::Text(body.to_json_string()));
        row.insert("created_at".into(), Value::Text(now_iso()));
        let mut tx = store.begin_write();
        if tx.put_row("idempotency_keys", row).is_ok() {
            let _ = tx.commit();
            self.sync_wal_len();
        }
    }

    /// CLI: create a 72-hour bootstrap admin registration code and return the raw code.
    pub fn bootstrap_admin(&self, email: &str) -> Result<String, String> {
        let email_norm = email.trim().to_ascii_lowercase();
        let raw_code = generate_human_code();
        let code_hash = sha256_hex(normalize_code(&raw_code).as_bytes());
        let now = now_unix_secs();
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(new_id()));
        row.insert("code_hash".into(), Value::Text(code_hash));
        row.insert("kind".into(), Value::Text("bootstrap_admin".into()));
        row.insert("role".into(), Value::Text("admin".into()));
        row.insert("target_email".into(), Value::Text(email_norm));
        row.insert("target_user_id".into(), Value::Null);
        row.insert("created_at".into(), Value::Text(format_iso(now)));
        row.insert("expires_at".into(), Value::Text(format_iso(now + 72 * 3600)));
        row.insert("used_at".into(), Value::Null);
        row.insert("revoked_at".into(), Value::Null);

        let mut store = self.lock_store();
        let mut tx = store.begin_write();
        tx.put_row("registration_codes", row)
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        self.sync_wal_len();
        Ok(raw_code)
    }

    /// CLI: clear TOTP, recovery codes, and active sessions for `email`.
    pub fn reset_mfa(&self, email: &str) -> Result<(), String> {
        let email_norm = email.trim().to_ascii_lowercase();
        let mut store = self.lock_store();
        let users = store
            .query_index_eq("users", "users_email_live", &[Value::Text(email_norm)])
            .map_err(|e| e.to_string())?;
        let Some(user) = users.into_iter().next() else {
            return Err("user not found".into());
        };
        let uid = row_str(&user, "id").to_string();
        let sessions = store
            .query_index_eq("sessions", "sessions_user_idx", &[Value::Text(uid.clone())])
            .map_err(|e| e.to_string())?;
        let rec_codes = store
            .query_index_eq("recovery_codes", "recovery_user_idx", &[Value::Text(uid.clone())])
            .map_err(|e| e.to_string())?;

        let mut tx = store.begin_write();
        let _ = tx.delete_row("user_totp", &[Value::Text(uid.clone())]);
        for rc in rec_codes {
            let _ = tx.delete_row("recovery_codes", &[Value::Text(row_str(&rc, "id").into())]);
        }
        for s in sessions {
            let _ = tx.delete_row("sessions", &[Value::Text(row_str(&s, "id_hash").into())]);
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.sync_wal_len();
        Ok(())
    }

    /// Create a new session row and return `(raw_cookie_token, id_hash, set_cookie_header)`.
    pub fn create_session(
        &self,
        store: &mut LedgerStore,
        user: &Row,
        state: &str,
    ) -> Result<(String, String, String), ApiError> {
        let raw_token = random_hex(32);
        let id_hash = sha256_hex(raw_token.as_bytes());
        let now = now_unix_secs();
        let ttl_secs = session_ttl_secs(user, state);

        let mut row = Row::new();
        row.insert("id_hash".into(), Value::Text(id_hash.clone()));
        row.insert("user_id".into(), Value::Text(row_str(user, "id").into()));
        row.insert("state".into(), Value::Text(state.into()));
        row.insert("created_at".into(), Value::Int(now));
        row.insert("expires_at".into(), Value::Int(now + ttl_secs));

        let mut tx = store.begin_write();
        tx.put_row("sessions", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        self.sync_wal_len();

        let cookie = self.format_session_cookie(&raw_token, ttl_secs);
        Ok((raw_token, id_hash, cookie))
    }

    pub fn format_session_cookie(&self, raw_token: &str, max_age_secs: i64) -> String {
        let name = self.config.session_cookie_name();
        let secure = if self.config.production { "; Secure" } else { "" };
        format!("{name}={raw_token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age_secs}{secure}")
    }

    pub fn clear_session_cookie(&self) -> String {
        let name = self.config.session_cookie_name();
        let secure = if self.config.production { "; Secure" } else { "" };
        format!("{name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure}")
    }

    /// Authenticate request cookie and enforce allowed states + CSRF/Origin for mutating methods.
    pub fn require_session(
        &self,
        req: &Request,
        allowed_states: &[&str],
    ) -> Result<AuthedSession, ApiError> {
        // 1. Cookie & session lookup FIRST -> 401 unauthenticated before CSRF/role.
        let raw_cookie = req
            .cookie(self.config.session_cookie_name())
            .ok_or_else(|| ApiError::new("unauthenticated"))?;
        let id_hash = sha256_hex(raw_cookie.as_bytes());
        let now = now_unix_secs();

        let (sess_state, user) = {
            let store = self.lock_store();
            let sess = store
                .get_row("sessions", &[Value::Text(id_hash.clone())])
                .map_err(|_| ApiError::new("internal_error"))?
                .ok_or_else(|| ApiError::new("unauthenticated"))?;
            let exp = row_i64(&sess, "expires_at").unwrap_or(0);
            if exp <= now {
                return Err(ApiError::new("unauthenticated"));
            }
            let uid = row_str(&sess, "user_id").to_string();
            let user = store
                .get_row("users", &[Value::Text(uid)])
                .map_err(|_| ApiError::new("internal_error"))?
                .ok_or_else(|| ApiError::new("unauthenticated"))?;
            if row_str(&user, "status") != "active" {
                return Err(ApiError::new("unauthenticated"));
            }
            (row_str(&sess, "state").to_string(), user)
        };

        // 2. CSRF & Origin check on mutating requests.
        if !matches!(req.method.as_str(), "GET" | "HEAD" | "OPTIONS") {
            let origin = req.header("origin").unwrap_or("");
            if origin != self.config.app_origin {
                return Err(ApiError::new("csrf_invalid"));
            }
            let token = req.header("x-csrf-token").unwrap_or("");
            let expected = csrf_token_for(&self.config.csrf_hmac_key, &id_hash);
            if !constant_time_eq(token.as_bytes(), expected.as_bytes()) {
                return Err(ApiError::new("csrf_invalid"));
            }
        }

        // 3. State check (e.g. active-only routes reject enroll_required / mfa_pending with 403 mfa_required).
        if !allowed_states.contains(&sess_state.as_str()) {
            return Err(ApiError::new("mfa_required"));
        }

        Ok(AuthedSession {
            session_id_hash: id_hash,
            state: sess_state,
            user,
        })
    }

    pub fn append_audit(
        &self,
        store: &mut LedgerStore,
        actor_id: Option<&str>,
        action: &str,
        target_kind: &str,
        target_id: &str,
        detail: JsonValue,
    ) {
        let mut row = Row::new();
        row.insert("id".into(), Value::Text(new_id()));
        row.insert(
            "actor_user_id".into(),
            actor_id
                .map(|s| Value::Text(s.to_string()))
                .unwrap_or(Value::Null),
        );
        row.insert("action".into(), Value::Text(action.to_string()));
        row.insert("target_kind".into(), Value::Text(target_kind.to_string()));
        row.insert("target_id".into(), Value::Text(target_id.to_string()));
        row.insert("detail_json".into(), Value::Text(detail.to_json_string()));
        row.insert("created_at".into(), Value::Text(now_iso()));
        let mut tx = store.begin_write();
        if tx.put_row("audit_log", row).is_ok() {
            let _ = tx.commit();
            self.sync_wal_len();
        }
    }
}

pub fn session_ttl_secs(user: &Row, state: &str) -> i64 {
    if state != "active" {
        return SEMI_SESSION_MINUTES * 60;
    }
    if let Some(custom_h) = row_i64(user, "session_timeout_hours") {
        return custom_h * 3600;
    }
    if row_str(user, "role") == "admin" {
        DEFAULT_ADMIN_SESSION_HOURS * 3600
    } else {
        DEFAULT_EMPLOYEE_SESSION_HOURS * 3600
    }
}

pub fn row_str<'a>(row: &'a Row, col: &str) -> &'a str {
    match row.get(col) {
        Some(Value::Text(s)) => s.as_str(),
        _ => "",
    }
}

pub fn row_i64(row: &Row, col: &str) -> Option<i64> {
    match row.get(col) {
        Some(Value::Int(n)) => Some(*n),
        _ => None,
    }
}

pub fn row_bool(row: &Row, col: &str) -> bool {
    match row.get(col) {
        Some(Value::Int(n)) => *n != 0,
        _ => false,
    }
}

pub fn to_session_user_json(user: &Row) -> JsonValue {
    to_session_user_json_with_store(None, user)
}

pub fn to_session_user_json_with_store(store: Option<&LedgerStore>, user: &Row) -> JsonValue {
    let mut m = BTreeMap::new();
    m.insert("id".into(), JsonValue::from(row_str(user, "id")));
    m.insert("email".into(), JsonValue::from(row_str(user, "email")));
    m.insert(
        "displayName".into(),
        JsonValue::from(row_str(user, "display_name")),
    );
    m.insert("role".into(), JsonValue::from(row_str(user, "role")));
    m.insert("timezone".into(), JsonValue::from(row_str(user, "timezone")));
    let pos_id = row_str(user, "position_id");
    m.insert(
        "positionId".into(),
        if pos_id.is_empty() {
            JsonValue::Null
        } else {
            JsonValue::from(pos_id)
        },
    );
    m.insert(
        "position".into(),
        match store {
            Some(s) => crate::routes::positions::lookup_position_brief(s, pos_id),
            None => JsonValue::Null,
        },
    );
    JsonValue::Object(m)
}

pub fn to_preferences_json(user: &Row) -> JsonValue {
    let mut m = BTreeMap::new();
    m.insert(
        "sessionTimeoutHours".into(),
        row_i64(user, "session_timeout_hours")
            .map(JsonValue::Int)
            .unwrap_or(JsonValue::Null),
    );
    let loc = row_str(user, "locale");
    m.insert(
        "locale".into(),
        JsonValue::from(if loc.is_empty() { "zh-CN" } else { loc }),
    );
    JsonValue::Object(m)
}

pub fn user_mfa_methods(store: &LedgerStore, user_id: &str) -> (bool, Vec<JsonValue>) {
    let has_totp = store
        .get_row("user_totp", &[Value::Text(user_id.to_string())])
        .ok()
        .flatten()
        .is_some_and(|r| {
            (!row_str(&r, "confirmed_at").is_empty() || !row_str(&r, "verified_at").is_empty())
                && row_str(&r, "disabled_at").is_empty()
        });
    let has_webauthn = store
        .query_index_eq(
            "webauthn_credentials",
            "webauthn_user_idx",
            &[Value::Text(user_id.to_string())],
        )
        .unwrap_or_default()
        .into_iter()
        .any(|r| row_str(&r, "revoked_at").is_empty());
    let enrolled = has_totp || has_webauthn;
    let has_recovery = if enrolled {
        store
            .query_index_eq(
                "recovery_codes",
                "recovery_user_idx",
                &[Value::Text(user_id.to_string())],
            )
            .unwrap_or_default()
            .into_iter()
            .any(|r| row_str(&r, "used_at").is_empty())
    } else {
        false
    };
    let mut methods = Vec::new();
    if has_totp {
        methods.push(JsonValue::from("totp"));
    }
    if has_webauthn {
        methods.push(JsonValue::from("webauthn"));
    }
    if has_recovery {
        methods.push(JsonValue::from("recovery"));
    }
    (enrolled, methods)
}
