//! Top-level HTTP router for `/api/*`, HTML entries with per-entry CSP, and static assets.

pub mod admin;
pub mod auth;
pub mod files;
pub mod me;
pub mod positions;
pub mod projects;
pub mod shares;
pub mod webauthn;
pub mod work;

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
    } else if matches!(req.method.as_str(), "GET" | "HEAD") {
        serve_static_asset(state, &req.path)
    } else {
        Response::text(404, "Not Found", base_headers())
    }
}

fn serve_static_asset(state: &AppState, req_path: &str) -> Response {
    let rel = req_path.trim_start_matches('/');
    if rel.is_empty()
        || rel.contains("..")
        || rel.contains('\\')
        || rel.contains('\0')
        || rel.starts_with('/')
    {
        return Response::text(404, "Not Found", base_headers());
    }
    let Ok(base) = fs::canonicalize(&state.config.static_dir) else {
        return Response::text(404, "Not Found", base_headers());
    };
    let candidate = base.join(rel);
    let Ok(resolved) = fs::canonicalize(&candidate) else {
        return Response::text(404, "Not Found", base_headers());
    };
    if !resolved.starts_with(&base) || !resolved.is_file() {
        return Response::text(404, "Not Found", base_headers());
    }
    let Ok(bytes) = fs::read(&resolved) else {
        return Response::text(404, "Not Found", base_headers());
    };
    let content_type = match resolved.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "webmanifest" => "application/manifest+json; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        _ => "application/octet-stream",
    };
    let cache = if rel.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else if rel == "sw.js" || rel == "manifest.webmanifest" {
        "no-cache"
    } else {
        "public, max-age=3600"
    };
    let mut resp = Response::bytes(200, content_type, bytes)
        .with_header("Cache-Control", cache.to_string());
    for (k, v) in base_headers() {
        resp = resp.with_header(&k, v);
    }
    resp
}

fn dispatch_api(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let method = req.method.as_str();
    let path = req.path.as_str();

    match (method, path) {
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
        ("DELETE", "/api/auth/totp") => auth::delete_totp(state, req),
        ("GET", "/api/auth/webauthn/credentials") => webauthn::get_credentials(state, req),
        ("POST", "/api/auth/webauthn/register/options") => webauthn::post_register_options(state, req),
        ("POST", "/api/auth/webauthn/register/verify") => webauthn::post_register_verify(state, req),
        ("POST", "/api/auth/webauthn/authenticate/options") => webauthn::post_authenticate_options(state, req),
        ("POST", "/api/auth/webauthn/authenticate/verify") => webauthn::post_authenticate_verify(state, req),
        ("POST", "/api/auth/recovery-code/verify") | ("POST", "/api/auth/mfa/recovery") => {
            auth::post_recovery_verify(state, req)
        }

        // Registration codes
        ("POST", "/api/registration-codes") => admin::post_registration_code(state, req),
        ("GET", "/api/registration-codes") => admin::get_registration_codes(state, req),

        // Users
        ("GET", "/api/users") => admin::get_users(state, req),

        // Positions (v2.1)
        ("GET", "/api/admin/positions") => positions::get_admin_positions(state, req),
        ("POST", "/api/admin/positions") => positions::post_admin_position(state, req),

        // Projects
        ("POST", "/api/admin/projects") => projects::post_admin_project(state, req),
        ("GET", "/api/projects") => projects::get_projects(state, req),

        // Files
        ("POST", "/api/files") => files::post_file(state, req),

        // Time entries, reimbursements, change requests
        ("POST", "/api/time-entries/manual") => work::post_manual_time_entry(state, req),
        ("POST", "/api/reimbursements") => work::post_reimbursement(state, req),
        ("POST", "/api/change-requests") => work::post_change_request(state, req),

        // Share pages
        ("POST", "/api/share-pages") => shares::post_share_page(state, req),

        // Admin audit & settings
        ("GET", "/api/admin/audit-log") => admin::get_audit_log(state, req),
        ("GET", "/api/admin/settings") => admin::get_admin_settings(state, req),

        _ => dispatch_dynamic(state, req, method, path),
    }
}

fn dispatch_dynamic(
    state: &AppState,
    req: &Request,
    method: &str,
    path: &str,
) -> Result<Response, ApiError> {
    // /api/registration-codes/:id/revoke & DELETE /api/registration-codes/:id
    if let Some(rest) = path.strip_prefix("/api/registration-codes/") {
        if let Some(id) = rest.strip_suffix("/revoke") {
            if method == "POST" && !id.contains('/') {
                return admin::post_revoke_registration_code(state, req, id);
            }
        } else if method == "DELETE" && !rest.contains('/') {
            return admin::delete_registration_code(state, req, rest);
        }
    }

    // /api/users/:id
    if let Some(id) = path.strip_prefix("/api/users/") {
        if !id.contains('/') {
            return match method {
                "PATCH" => admin::patch_user(state, req, id),
                "DELETE" => admin::delete_user(state, req, id),
                _ => Err(ApiError::new("not_found")),
            };
        }
    }

    // /api/admin/projects/:id/members
    if let Some(rest) = path.strip_prefix("/api/admin/projects/") {
        if let Some(id) = rest.strip_suffix("/members") {
            if method == "PUT" && !id.contains('/') {
                return projects::put_project_members(state, req, id);
            }
        }
    }

    // DELETE /api/auth/webauthn/credentials/:id
    if let Some(id) = path.strip_prefix("/api/auth/webauthn/credentials/") {
        if method == "DELETE" && !id.contains('/') {
            return webauthn::delete_credential(state, req, id);
        }
    }

    // PATCH /api/time-entries/:id
    if let Some(id) = path.strip_prefix("/api/time-entries/") {
        if method == "PATCH" && !id.contains('/') {
            return work::patch_time_entry(state, req, id);
        }
    }

    // /api/files/:id
    if let Some(id) = path.strip_prefix("/api/files/") {
        if method == "GET" && !id.contains('/') {
            return files::get_file(state, req, id);
        }
    }

    // PATCH /api/admin/positions/:id
    if let Some(id) = path.strip_prefix("/api/admin/positions/") {
        if method == "PATCH" && !id.contains('/') {
            return positions::patch_admin_position(state, req, id);
        }
    }

    // PATCH /api/reimbursements/:id (admin edit alias)
    if let Some(id) = path.strip_prefix("/api/reimbursements/") {
        if method == "PATCH" && !id.contains('/') {
            return work::patch_reimbursement(state, req, id);
        }
    }

    // /api/admin/reimbursements/:id/decision & PATCH /api/admin/reimbursements/:id
    if let Some(rest) = path.strip_prefix("/api/admin/reimbursements/") {
        if let Some(id) = rest.strip_suffix("/decision") {
            if method == "POST" && !id.contains('/') {
                return work::post_reimbursement_decision(state, req, id);
            }
        } else if method == "PATCH" && !rest.contains('/') {
            return work::patch_reimbursement(state, req, rest);
        }
    }

    // /api/change-requests/:id/approve
    if let Some(rest) = path.strip_prefix("/api/change-requests/") {
        if let Some(id) = rest.strip_suffix("/approve") {
            if method == "POST" && !id.contains('/') {
                return work::post_approve_change_request(state, req, id);
            }
        }
    }

    // Public share routes: /api/share/:token and /api/share/:token/photos/:photoId
    if let Some(rest) = path.strip_prefix("/api/share/") {
        if method == "GET" {
            if let Some((token, photo_id)) = rest.split_once("/photos/") {
                if !token.contains('/') && !photo_id.contains('/') {
                    return Ok(shares::get_public_share_photo(state, token, photo_id));
                }
            } else if !rest.contains('/') {
                return Ok(shares::get_public_share(state, rest));
            }
        }
    }

    // Guard precedence: protected admin routes must return 401 before 404/CSRF when unauthenticated.
    if path.starts_with("/api/admin/") {
        let _ = state.require_session(req, &["active"])?;
    }
    Err(ApiError::new("not_found"))
}
