//! Top-level HTTP router for `/api/*`, HTML entries with per-entry CSP, and static assets.

pub mod auth;
pub mod me;

use std::fs;

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::headers::{base_headers, entry_for_path, html_headers};
use crate::http::{Request, Response};
use crate::state::AppState;

pub fn dispatch(state: &AppState, req: &Request) -> Response {
    if req.path.starts_with("/api/") || req.path == "/api" {
        let req_id = new_id();
        match dispatch_api(state, req) {
            Ok(resp) => resp,
            Err(err) => {
                let mut resp = Response::json(err.status, &err.to_json(&req_id));
                for (k, v) in err.headers {
                    resp = resp.with_header(&k, v);
                }
                resp
            }
        }
    } else if let Some(entry) = entry_for_path(&req.path) {
        if !matches!(req.method.as_str(), "GET" | "HEAD") {
            return Response::text(405, "Method Not Allowed", base_headers())
                .with_header("Allow", "GET, HEAD".into());
        }
        let file_path = state.config.static_dir.join(entry.file_rel_path());
        match fs::read(&file_path) {
            Ok(bytes) => Response::html(200, bytes, html_headers(entry)),
            Err(_) => Response::text(404, "Not Found", html_headers(entry)),
        }
    } else {
        Response::text(404, "Not Found", base_headers())
    }
}

fn dispatch_api(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/config") => Ok(me::get_config(state)),
        ("GET", "/api/me") => me::get_me(state, req),
        ("PATCH", "/api/me/preferences") => me::patch_me_preferences(state, req),

        ("GET", "/api/auth/session") => auth::get_session(state, req),
        ("POST", "/api/auth/register") => auth::post_register(state, req),
        ("POST", "/api/auth/login") => auth::post_login(state, req),
        ("POST", "/api/auth/logout") => auth::post_logout(state, req),
        ("POST", "/api/auth/totp/enroll") => auth::post_totp_enroll(state, req),
        ("POST", "/api/auth/totp/confirm") => auth::post_totp_confirm(state, req),
        ("POST", "/api/auth/totp/verify") => auth::post_totp_verify(state, req),
        ("POST", "/api/auth/recovery-code/verify") => auth::post_recovery_verify(state, req),

        // Guard precedence: protected routes must return 401 before 404/CSRF when unauthenticated.
        (_, p) if p.starts_with("/api/admin/") => {
            let _ = state.require_session(req, &["active"])?;
            Err(ApiError::new("not_found"))
        }
        _ => Err(ApiError::new("not_found")),
    }
}
