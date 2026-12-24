//! File upload (magic-byte validated) and authenticated download routes.

use std::fs;

use ledger_store::{Row, Value};

use crate::crypto::{new_id, sha256_hex};
use crate::error::ApiError;
use crate::http::{parse_multipart_file, Request, Response};
use crate::json::JsonValue;
use crate::state::{row_str, AppState};
use crate::time::now_iso;

pub const MAX_FILE_BYTES: usize = 50 * 1024 * 1024;

pub fn post_file(state: &AppState, req: &Request) -> Result<Response, ApiError> {
    let authed = state.require_session(req, &["active"])?;
    let ct = req.header("content-type").unwrap_or("");
    let (filename, bytes) =
        parse_multipart_file(ct, &req.body).ok_or_else(|| ApiError::validation("file"))?;

    if bytes.is_empty() {
        return Err(ApiError::validation("file"));
    }
    if bytes.len() > MAX_FILE_BYTES {
        return Err(ApiError::new("file_too_large"));
    }

    let mime = sniff_magic_mime(&bytes).ok_or_else(|| ApiError::new("unsupported_file_type"))?;

    let uid = row_str(&authed.user, "id");
    let idem_key = req
        .header("idempotency-key")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let payload_hash = sha256_hex(&bytes);

    let mut store = state.lock_store();
    if let Some(key) = idem_key {
        if let Some(replay) =
            state.check_idempotency(&store, uid, "POST /api/files", key, &payload_hash)?
        {
            return Ok(replay);
        }
    }

    let id = new_id();
    let _ = fs::create_dir_all(&state.config.files_dir);
    let dest = state.config.files_dir.join(&id);
    fs::write(&dest, &bytes).map_err(|_| ApiError::new("internal_error"))?;

    let mut row = Row::new();
    row.insert("id".into(), Value::Text(id.clone()));
    row.insert("owner_user_id".into(), Value::Text(uid.into()));
    row.insert("filename".into(), Value::Text(filename));
    row.insert("mime_type".into(), Value::Text(mime.into()));
    row.insert("size_bytes".into(), Value::Int(bytes.len() as i64));
    row.insert("created_at".into(), Value::Text(now_iso()));

    {
        let mut tx = store.begin_write();
        tx.put_row("files", row)
            .map_err(|_| ApiError::new("internal_error"))?;
        tx.commit().map_err(|_| ApiError::new("internal_error"))?;
        state.sync_wal_len();
    }

    let body = JsonValue::obj(vec![
        ("id", JsonValue::from(id)),
        ("mime", JsonValue::from(mime)),
        ("sizeBytes", JsonValue::Int(bytes.len() as i64)),
    ]);
    if let Some(key) = idem_key {
        state.save_idempotency(
            &mut store,
            (uid, "POST /api/files", key),
            &payload_hash,
            201,
            &body,
        );
    }

    Ok(Response::json(201, &body))
}

fn is_safe_file_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn get_file(state: &AppState, req: &Request, id: &str) -> Result<Response, ApiError> {
    if !is_safe_file_id(id) {
        return Err(ApiError::new("not_found"));
    }
    let authed = state.require_session(req, &["active"])?;
    let store = state.lock_store();
    let row = store
        .get_row("files", &[Value::Text(id.into())])
        .map_err(|_| ApiError::new("internal_error"))?
        .ok_or_else(|| ApiError::new("not_found"))?;

    let uid = row_str(&authed.user, "id");
    let role = row_str(&authed.user, "role");
    if role != "admin"
        && row_str(&row, "owner_user_id") != uid
        && !crate::routes::work::user_can_read_linked_file(&store, uid, id)
    {
        return Err(ApiError::new("not_found"));
    }

    let disk_name = row_str(&row, "storage_key")
        .strip_prefix("files/")
        .filter(|s| is_safe_file_id(s))
        .unwrap_or(id);
    let data =
        fs::read(state.config.files_dir.join(disk_name)).map_err(|_| ApiError::new("not_found"))?;
    let mime = {
        let mt = row_str(&row, "mime_type");
        if mt.is_empty() {
            row_str(&row, "mime")
        } else {
            mt
        }
    };
    Ok(Response::bytes(200, mime, data))
}

fn is_avif_brand(b: &[u8]) -> bool {
    matches!(b, b"avif" | b"avis")
}

fn is_heic_brand(b: &[u8]) -> bool {
    matches!(b, b"heic" | b"heix" | b"hevc" | b"hevx")
}

fn is_heif_brand(b: &[u8]) -> bool {
    matches!(b, b"mif1" | b"msf1" | b"heif")
}

fn sniff_isobmff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 12 || &bytes[4..8] != b"ftyp" {
        return None;
    }
    let major = &bytes[8..12];
    if is_avif_brand(major) {
        return Some("image/avif");
    }
    if is_heic_brand(major) {
        return Some("image/heic");
    }

    // Inspect compatible brands inside the `ftyp` box (offset 16.., 4 bytes each).
    let box_size = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let scan_end = if box_size >= 16 {
        box_size.min(bytes.len()).min(128)
    } else {
        bytes.len().min(64)
    };

    let mut saw_heif = is_heif_brand(major);
    let mut off = 16;
    while off + 4 <= scan_end {
        let brand = &bytes[off..off + 4];
        if is_avif_brand(brand) {
            return Some("image/avif");
        }
        if is_heic_brand(brand) {
            return Some("image/heic");
        }
        if is_heif_brand(brand) {
            saw_heif = true;
        }
        off += 4;
    }
    if saw_heif {
        return Some("image/heif");
    }
    None
}

fn is_pdf_magic(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(1024)];
    // Reject HTML/XML/SVG polyglots that embed "%PDF-" later in the header.
    let trimmed = head.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(head);
    if trimmed
        .iter()
        .find(|b| !b.is_ascii_whitespace())
        .is_some_and(|&b| b == b'<')
    {
        return false;
    }
    head.windows(5)
        .enumerate()
        .any(|(i, w)| w == b"%PDF-" && head.get(i + 5).is_some_and(|b| b.is_ascii_digit()))
}

pub fn sniff_magic_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.len() >= 3 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        return Some("image/gif");
    }
    if bytes.len() >= 2 && bytes.starts_with(b"BM") {
        return Some("image/bmp");
    }
    if let Some(mime) = sniff_isobmff_image(bytes) {
        return Some(mime);
    }
    if is_pdf_magic(bytes) {
        return Some("application/pdf");
    }
    None
}
