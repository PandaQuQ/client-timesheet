//! Top-level HTTP router for `/api/*`, HTML entries with per-entry CSP, and static assets.

pub mod admin;
pub mod auth;
pub mod clock;
pub mod common;
pub mod files;
pub mod me;
pub mod pay_rates;
pub mod positions;
pub mod projects;
pub mod reports;
pub mod settlements;
pub mod shares;
pub mod webauthn;
pub mod work;
pub mod work_schedule;

use std::fs;

use crate::crypto::new_id;
use crate::error::ApiError;
use crate::headers::{base_headers, entry_for_path, html_headers};
use crate::http::{Request, Response};
use crate::state::AppState;

pub fn dispatch(state: &AppState, req: &Request) -> Response {
    if req.path == "/.well-known/assetlinks.json" {
        if !matches!(req.method.as_str(), "GET" | "HEAD") {
            return Response::text(405, "Method Not Allowed", base_headers())
                .with_header("Allow", "GET, HEAD".into());
        }
        return webauthn::get_assetlinks(state);
    }
    if req.path.starts_with("/api/") || req.path == "/api" {
        let req_id = new_id();
        match dispatch_api(state, req) {
            Ok(resp) => resp,
            Err(err) => {
                if err.status >= 500 {
                    eprintln!(
                        "{{\"ts\":\"{}\",\"level\":\"error\",\"reqId\":\"{}\",\"method\":\"{}\",\"path\":\"{}\",\"status\":{},\"code\":\"{}\"}}",
                        crate::time::now_iso(),
                        req_id,
                        req.method,
                        req.path,
                        err.status,
                        err.code
                    );
                }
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

/// Install packages served as downloads: `.apk` (Android / HarmonyOS 4 and earlier),
/// `.hap` (HarmonyOS NEXT) and `.click` (Ubuntu Touch). Returns a header-safe file name
/// and the lower-cased extension; `None` for every other file.
fn install_package_download_name(path: &std::path::Path) -> Option<(String, &'static str)> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    let kind = match ext.as_str() {
        "apk" => "apk",
        "hap" => "hap",
        "click" => "click",
        _ => return None,
    };
    let raw = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let mut name: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if name.is_empty() || name.starts_with('.') {
        name = format!("download.{kind}");
    }
    Some((name, kind))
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
    let download_name = install_package_download_name(&resolved);
    let content_type = match download_name.as_ref().map(|(_, kind)| *kind) {
        Some("apk") => "application/vnd.android.package-archive",
        Some(_) => "application/octet-stream",
        None => content_type,
    };
    let mut resp =
        Response::bytes(200, content_type, bytes).with_header("Cache-Control", cache.to_string());
    if let Some((name, _)) = download_name {
        resp = resp.with_header(
            "Content-Disposition",
            format!("attachment; filename=\"{name}\""),
        );
    }
    for (k, v) in base_headers() {
        resp = resp.with_header(&k, v);
    }
    resp
}

fn dispatch_api(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let method = req.method.as_str();
    let path = req.path.as_str();

    match (method, path) {
        // Config & profile
        ("GET", "/api/probe") | ("HEAD", "/api/probe") => Ok(me::get_probe()),
        ("OPTIONS", "/api/probe") => Ok(me::options_probe()),
        ("GET", "/api/config") => Ok(me::get_config(state)),
        ("GET", "/api/me") | ("GET", "/api/auth/me") => me::get_me(state, req),
        ("PATCH", "/api/me") => me::patch_me(state, req),
        ("PATCH", "/api/me/preferences") => me::patch_me_preferences(state, req),
        ("GET", "/api/me/work-schedule") => work_schedule::get_me_work_schedule(state, req),
        ("PUT", "/api/me/work-schedule") => work_schedule::put_me_work_schedule(state, req),
        ("GET", "/api/me/pay-rates") => pay_rates::get_me_pay_rates(state, req),
        ("POST", "/api/me/pay-rate-requests") => pay_rates::post_me_pay_rate_request(state, req),
        ("GET", "/api/admin/pay-rate-requests") => {
            pay_rates::get_admin_pay_rate_requests(state, req)
        }
        ("GET", "/api/me/totals") => reports::get_me_totals(state, req),

        // Auth & MFA
        ("GET", "/api/auth/session") => auth::get_session(state, req),
        ("POST", "/api/auth/register/check") => auth::post_register_check(state, req),
        ("POST", "/api/auth/register") => auth::post_register(state, req),
        ("POST", "/api/auth/login") => auth::post_login(state, req),
        ("POST", "/api/auth/logout") => auth::post_logout(state, req),
        ("POST", "/api/auth/logout-all") => auth::post_logout_all(state, req),
        ("POST", "/api/auth/password") => auth::post_password(state, req),
        ("POST", "/api/auth/password/reset") => auth::post_password_reset(state, req),
        ("POST", "/api/auth/totp/enroll") => auth::post_totp_enroll(state, req),
        ("POST", "/api/auth/totp/confirm") => auth::post_totp_confirm(state, req),
        ("POST", "/api/auth/totp/verify") | ("POST", "/api/auth/mfa/totp") => {
            auth::post_totp_verify(state, req)
        }
        ("DELETE", "/api/auth/totp") => auth::delete_totp(state, req),
        ("GET", "/api/auth/webauthn/credentials") => webauthn::get_credentials(state, req),
        ("POST", "/api/auth/webauthn/register/options") => {
            webauthn::post_register_options(state, req)
        }
        ("POST", "/api/auth/webauthn/register/verify") => {
            webauthn::post_register_verify(state, req)
        }
        ("POST", "/api/auth/webauthn/authenticate/options") => {
            webauthn::post_authenticate_options(state, req)
        }
        ("POST", "/api/auth/webauthn/authenticate/verify") => {
            webauthn::post_authenticate_verify(state, req)
        }
        ("POST", "/api/auth/recovery-code/verify") | ("POST", "/api/auth/mfa/recovery") => {
            auth::post_recovery_verify(state, req)
        }
        ("POST", "/api/auth/recovery-codes/regenerate") => {
            auth::post_recovery_codes_regenerate(state, req)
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
        ("GET", "/api/projects") => projects::get_projects(state, req),
        ("GET", "/api/admin/projects") => projects::get_admin_projects(state, req),
        ("POST", "/api/admin/projects") => projects::post_admin_project(state, req),

        // Files
        ("POST", "/api/files") => files::post_file(state, req),

        // Clock
        ("GET", "/api/clock/status") => clock::get_clock_status(state, req),
        ("POST", "/api/clock/in") => clock::post_clock_in(state, req),
        ("POST", "/api/clock/out") => clock::post_clock_out(state, req),

        // Time entries, reimbursements, change requests
        ("GET", "/api/time-entries") => work::get_time_entries(state, req),
        ("POST", "/api/time-entries/manual") => work::post_manual_time_entry(state, req),
        ("POST", "/api/admin/time-entries") => work::post_admin_time_entry(state, req),
        ("GET", "/api/reimbursements") => work::get_reimbursements(state, req),
        ("POST", "/api/reimbursements") => work::post_reimbursement(state, req),
        ("GET", "/api/change-requests") => work::get_change_requests(state, req),
        ("POST", "/api/change-requests") => work::post_change_request(state, req),

        // Share pages
        ("GET", "/api/share-pages") => shares::get_share_pages(state, req),
        ("POST", "/api/share-pages") => shares::post_share_page(state, req),

        // Admin reports, audit & settings
        ("GET", "/api/admin/totals") => reports::get_admin_totals(state, req),
        // Settlements & streaming ZIP exports (v2.7)
        ("POST", "/api/admin/settlements/preview") => {
            settlements::post_admin_settlement_preview(state, req)
        }
        ("POST", "/api/admin/settlements") => {
            settlements::post_admin_settlement_confirm(state, req)
        }
        ("GET", "/api/admin/settlements") => settlements::get_admin_settlements(state, req),
        ("GET", "/api/admin/exports/employee-timesheet.xlsx") => {
            settlements::get_admin_employee_timesheet_xlsx(state, req)
        }
        ("POST", "/api/admin/exports/settlement.zip") => {
            settlements::post_admin_export_zip(state, req)
        }
        ("POST", "/api/me/settlements/preview") => {
            settlements::post_me_settlement_preview(state, req)
        }
        ("POST", "/api/me/settlements") => settlements::post_me_settlement_confirm(state, req),
        ("GET", "/api/me/settlements") => settlements::get_me_settlements(state, req),
        ("GET", "/api/me/exports/timesheet.xlsx") => settlements::get_me_timesheet_xlsx(state, req),
        ("POST", "/api/me/exports/settlement.zip") => settlements::post_me_export_zip(state, req),
        ("GET", "/api/admin/audit-log") => admin::get_audit_log(state, req),
        ("GET", "/api/admin/settings") => admin::get_admin_settings(state, req),
        ("GET", "/api/admin/settings/timezones") => admin::get_admin_settings_timezones(state, req),
        ("PATCH", "/api/admin/settings") => admin::patch_admin_settings(state, req),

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

    // /api/users/:id, /mfa/reset, /sessions/revoke, /password-reset-code
    if let Some(rest) = path.strip_prefix("/api/users/") {
        if let Some(id) = rest.strip_suffix("/mfa/reset") {
            if method == "POST" && !id.contains('/') {
                return admin::post_user_mfa_reset(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/sessions/revoke") {
            if method == "POST" && !id.contains('/') {
                return admin::post_user_sessions_revoke(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/password-reset-code") {
            if method == "POST" && !id.contains('/') {
                return admin::post_user_password_reset_code(state, req, id);
            }
        } else if !rest.contains('/') {
            return match method {
                "PATCH" => admin::patch_user(state, req, rest),
                "DELETE" => admin::delete_user(state, req, rest),
                _ => Err(ApiError::new("not_found")),
            };
        }
    }

    // /api/admin/projects/:id and /api/admin/projects/:id/members
    if let Some(rest) = path.strip_prefix("/api/admin/projects/") {
        if let Some(id) = rest.strip_suffix("/members") {
            if method == "PUT" && !id.contains('/') {
                return projects::put_project_members(state, req, id);
            }
        } else if method == "PATCH" && !rest.contains('/') {
            return projects::patch_admin_project(state, req, rest);
        }
    }

    // DELETE /api/auth/webauthn/credentials/:id
    if let Some(id) = path.strip_prefix("/api/auth/webauthn/credentials/") {
        if method == "DELETE" && !id.contains('/') {
            return webauthn::delete_credential(state, req, id);
        }
    }

    // /api/time-entries/:id, /self-void, and /revisions
    if let Some(rest) = path.strip_prefix("/api/time-entries/") {
        if let Some(id) = rest.strip_suffix("/split-overtime") {
            if method == "POST" && !id.contains('/') {
                return work_schedule::post_split_overtime(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/self-void") {
            if method == "POST" && !id.contains('/') {
                return work::post_self_void_time_entry(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/revisions") {
            if method == "GET" && !id.contains('/') {
                return work::get_time_entry_revisions(state, req, id);
            }
        } else if !rest.contains('/') {
            return match method {
                "GET" => work::get_time_entry(state, req, rest),
                "PATCH" => work::patch_time_entry(state, req, rest),
                "DELETE" => work::delete_time_entry(state, req, rest),
                _ => Err(ApiError::new("not_found")),
            };
        }
    }

    // /api/admin/time-entries/:id and /api/admin/time-entries/:id/void
    if let Some(rest) = path.strip_prefix("/api/admin/time-entries/") {
        if let Some(id) = rest.strip_suffix("/void") {
            if method == "POST" && !id.contains('/') {
                return work::post_admin_void_time_entry(state, req, id);
            }
        } else if method == "PATCH" && !rest.contains('/') {
            return work::patch_admin_time_entry(state, req, rest);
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

    // /api/reimbursements/:id, /change-request, and /revisions
    if let Some(rest) = path.strip_prefix("/api/reimbursements/") {
        if let Some(id) = rest.strip_suffix("/change-request") {
            if method == "POST" && !id.contains('/') {
                return work::post_reimbursement_change_request(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/revisions") {
            if method == "GET" && !id.contains('/') {
                return work::get_reimbursement_revisions(state, req, id);
            }
        } else if !rest.contains('/') {
            return match method {
                "GET" => work::get_reimbursement(state, req, rest),
                "PATCH" => work::patch_reimbursement(state, req, rest),
                _ => Err(ApiError::new("not_found")),
            };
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

    // /api/change-requests/:id, /approve, /reject, /withdraw
    if let Some(rest) = path.strip_prefix("/api/change-requests/") {
        if let Some(id) = rest.strip_suffix("/approve") {
            if method == "POST" && !id.contains('/') {
                return work::post_approve_change_request(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/reject") {
            if method == "POST" && !id.contains('/') {
                return work::post_reject_change_request(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/withdraw") {
            if method == "POST" && !id.contains('/') {
                return work::post_withdraw_change_request(state, req, id);
            }
        } else if method == "GET" && !rest.contains('/') {
            return work::get_change_request(state, req, rest);
        }
    }

    // /api/share-pages/:id and /api/share-pages/:id/revoke
    if let Some(rest) = path.strip_prefix("/api/share-pages/") {
        if let Some(id) = rest.strip_suffix("/revoke") {
            if method == "POST" && !id.contains('/') {
                return shares::post_revoke_share_page(state, req, id);
            }
        } else if method == "PATCH" && !rest.contains('/') {
            return shares::patch_share_page(state, req, rest);
        } else if method == "DELETE" && !rest.contains('/') {
            return shares::delete_share_page(state, req, rest);
        }
    }

    // /api/admin/settlements/:id, /undo, and /export.zip (v2.7)
    if let Some(rest) = path.strip_prefix("/api/admin/settlements/") {
        if let Some(id) = rest.strip_suffix("/undo") {
            if method == "POST" && !id.contains('/') {
                return settlements::post_admin_settlement_undo(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/export.zip") {
            if method == "GET" && !id.contains('/') {
                return settlements::get_admin_settlement_export_zip(state, req, id);
            }
        } else if method == "GET" && !rest.contains('/') {
            return settlements::get_admin_settlement_detail(state, req, rest);
        }
    }

    // /api/admin/pay-rate-requests/:id/decision (v2.8.2)
    if let Some(rest) = path.strip_prefix("/api/admin/pay-rate-requests/") {
        if let Some(id) = rest.strip_suffix("/decision") {
            if method == "POST" && !id.is_empty() && !id.contains('/') {
                return pay_rates::post_admin_pay_rate_request_decision(state, req, id);
            }
        }
    }

    // /api/admin/users/:userId/pay-rates & /api/admin/users/:userId/projects/:projectId/pay-rate (v2.8.2)
    if let Some(rest) = path.strip_prefix("/api/admin/users/") {
        if let Some(uid) = rest.strip_suffix("/pay-rates") {
            if method == "GET" && !uid.is_empty() && !uid.contains('/') {
                return pay_rates::get_admin_user_pay_rates(state, req, uid);
            }
        }
        if let Some(before_tail) = rest.strip_suffix("/pay-rate") {
            if let Some((uid, pid)) = before_tail.split_once("/projects/") {
                if !uid.is_empty() && !uid.contains('/') && !pid.is_empty() && !pid.contains('/') {
                    match method {
                        "PUT" => {
                            return pay_rates::put_admin_user_project_pay_rate(
                                state, req, uid, pid,
                            );
                        }
                        "DELETE" => {
                            return pay_rates::delete_admin_user_project_pay_rate(
                                state, req, uid, pid,
                            );
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    // /api/me/work-schedule/projects/:projectId (v2.8)
    if let Some(pid) = path.strip_prefix("/api/me/work-schedule/projects/") {
        if !pid.is_empty() && !pid.contains('/') {
            return match method {
                "PUT" => work_schedule::put_me_project_work_schedule(state, req, pid),
                "DELETE" => work_schedule::delete_me_project_work_schedule(state, req, pid),
                _ => Err(ApiError::new("not_found")),
            };
        }
    }

    // /api/me/settlements/:id, /undo, and /export.zip (v2.7 + v2.7.1)
    if let Some(rest) = path.strip_prefix("/api/me/settlements/") {
        if let Some(id) = rest.strip_suffix("/undo") {
            if method == "POST" && !id.is_empty() && !id.contains('/') {
                return settlements::post_me_settlement_undo(state, req, id);
            }
        } else if let Some(id) = rest.strip_suffix("/export.zip") {
            if method == "GET" && !id.is_empty() && !id.contains('/') {
                return settlements::get_me_settlement_export_zip(state, req, id);
            }
        } else if method == "GET" && !rest.is_empty() && !rest.contains('/') {
            return settlements::get_me_settlement_detail(state, req, rest);
        }
    }

    // Public share routes: /api/share/:token, /unlock, /photos/:photoId, and /export.zip
    if let Some(rest) = path.strip_prefix("/api/share/") {
        if method == "POST" {
            if let Some(token) = rest.strip_suffix("/unlock") {
                if !token.is_empty() && !token.contains('/') {
                    return Ok(shares::post_public_share_unlock(state, req, token));
                }
            }
        } else if method == "GET" {
            if let Some(token) = rest.strip_suffix("/export.zip") {
                if !token.is_empty() && !token.contains('/') {
                    return Ok(shares::get_public_share_export_zip(state, req, token));
                }
            } else if let Some((token, photo_id)) = rest.split_once("/photos/") {
                if !token.contains('/') && !photo_id.contains('/') {
                    return Ok(shares::get_public_share_photo(state, req, token, photo_id));
                }
            } else if !rest.contains('/') {
                return Ok(shares::get_public_share(state, req, rest));
            }
        }
    }

    // Guard precedence: protected admin routes must return 401 before 404/CSRF when unauthenticated.
    if path.starts_with("/api/admin/") {
        let _ = state.require_session(req, &["active"])?;
    }
    Err(ApiError::new("not_found"))
}
