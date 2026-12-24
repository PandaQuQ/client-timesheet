//! Minimal multi-threaded HTTP/1.1 server built on `std::net::TcpListener`,
//! supporting `Content-Length`, `Transfer-Encoding: chunked`, and `multipart/form-data`.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use crate::headers::{base_headers, set_header};
use crate::json::JsonValue;

#[derive(Debug, Clone)]
pub struct Request {
    pub method: String,
    pub path: String,
    pub query: BTreeMap<String, String>,
    pub headers: BTreeMap<String, String>,
    pub cookies: BTreeMap<String, String>,
    pub body: Vec<u8>,
    pub peer_ip: String,
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.to_ascii_lowercase())
            .map(String::as_str)
    }

    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies.get(name).map(String::as_str)
    }
}

pub type StreamBodyFn = Box<dyn FnOnce(&mut dyn Write) -> std::io::Result<()> + Send>;

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub cookies: Vec<String>,
    pub body: Vec<u8>,
    pub stream_body: Option<StreamBodyFn>,
}

impl Response {
    pub fn json(status: u16, value: &JsonValue) -> Self {
        let mut headers = base_headers();
        set_header(
            &mut headers,
            "Content-Type",
            "application/json; charset=utf-8".into(),
        );
        set_header(&mut headers, "Cache-Control", "no-store".into());
        Self {
            status,
            headers,
            cookies: Vec::new(),
            body: value.to_json_string().into_bytes(),
            stream_body: None,
        }
    }

    pub fn no_content() -> Self {
        let mut headers = base_headers();
        set_header(&mut headers, "Cache-Control", "no-store".into());
        Self {
            status: 204,
            headers,
            cookies: Vec::new(),
            body: Vec::new(),
            stream_body: None,
        }
    }

    pub fn bytes(status: u16, content_type: &str, body: Vec<u8>) -> Self {
        let mut headers = base_headers();
        set_header(&mut headers, "Content-Type", content_type.to_string());
        set_header(&mut headers, "Cache-Control", "no-store".into());
        Self {
            status,
            headers,
            cookies: Vec::new(),
            body,
            stream_body: None,
        }
    }

    pub fn stream<F>(status: u16, content_type: &str, writer: F) -> Self
    where
        F: FnOnce(&mut dyn Write) -> std::io::Result<()> + Send + 'static,
    {
        let mut headers = base_headers();
        set_header(&mut headers, "Content-Type", content_type.to_string());
        set_header(&mut headers, "Cache-Control", "no-store".into());
        Self {
            status,
            headers,
            cookies: Vec::new(),
            body: Vec::new(),
            stream_body: Some(Box::new(writer)),
        }
    }

    pub fn text(status: u16, content: &str, headers: Vec<(String, String)>) -> Self {
        let mut h = headers;
        set_header(&mut h, "Content-Type", "text/plain; charset=utf-8".into());
        Self {
            status,
            headers: h,
            cookies: Vec::new(),
            body: content.as_bytes().to_vec(),
            stream_body: None,
        }
    }

    pub fn html(status: u16, bytes: Vec<u8>, headers: Vec<(String, String)>) -> Self {
        let mut h = headers;
        set_header(&mut h, "Content-Type", "text/html; charset=utf-8".into());
        Self {
            status,
            headers: h,
            cookies: Vec::new(),
            body: bytes,
            stream_body: None,
        }
    }

    pub fn with_cookie(mut self, set_cookie: String) -> Self {
        self.cookies.push(set_cookie);
        self
    }

    pub fn with_header(mut self, name: &str, value: String) -> Self {
        set_header(&mut self.headers, name, value);
        self
    }
}

pub struct ServerHandle {
    pub addr: SocketAddr,
}

const MAX_CONCURRENT_CONNS: usize = 256;
const MAX_LINE_BYTES: usize = 8 * 1024;
const MAX_HEADER_COUNT: usize = 64;
const MAX_TOTAL_HEADER_BYTES: usize = 32 * 1024;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_UPLOAD_BODY_BYTES: usize = 55 * 1024 * 1024;
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const UPLOAD_IO_TIMEOUT: Duration = Duration::from_secs(120);

struct ConnGuard(Arc<AtomicUsize>);
impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

fn spawn_limited<F>(active: &Arc<AtomicUsize>, mut stream: TcpStream, handler: Arc<F>)
where
    F: Fn(&Request) -> Response + Send + Sync + 'static,
{
    if active.fetch_add(1, Ordering::AcqRel) >= MAX_CONCURRENT_CONNS {
        active.fetch_sub(1, Ordering::AcqRel);
        let _ = write_simple_error(&mut stream, 503, "Service Unavailable");
        return;
    }
    let guard = ConnGuard(Arc::clone(active));
    thread::spawn(move || {
        let _guard = guard;
        let _ = handle_connection(stream, &*handler);
    });
}

fn read_line_limited<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let mut buf = Vec::with_capacity(128);
    let mut limited = reader.take((max_bytes + 1) as u64);
    let n = limited.read_until(b'\n', &mut buf)?;
    if n == 0 {
        return Ok(None);
    }
    if buf.len() > max_bytes {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "line_too_long",
        ));
    }
    String::from_utf8(buf)
        .map(Some)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid_utf8"))
}

fn write_simple_error(stream: &mut TcpStream, status: u16, msg: &str) -> std::io::Result<()> {
    let resp = Response::text(status, msg, Vec::new());
    write_response(stream, "GET", resp)
}

pub fn spawn_server<F>(addr: &str, handler: Arc<F>) -> std::io::Result<ServerHandle>
where
    F: Fn(&Request) -> Response + Send + Sync + 'static,
{
    let listener = TcpListener::bind(addr)?;
    let local_addr = listener.local_addr()?;
    let active = Arc::new(AtomicUsize::new(0));
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            spawn_limited(&active, stream, Arc::clone(&handler));
        }
    });
    Ok(ServerHandle { addr: local_addr })
}

pub fn serve_blocking<F>(addr: &str, handler: Arc<F>) -> std::io::Result<()>
where
    F: Fn(&Request) -> Response + Send + Sync + 'static,
{
    let listener = TcpListener::bind(addr)?;
    let active = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming().flatten() {
        spawn_limited(&active, stream, Arc::clone(&handler));
    }
    Ok(())
}

/// Extract the first file part from a `multipart/form-data` request body.
pub fn parse_multipart_file(content_type: &str, body: &[u8]) -> Option<(String, Vec<u8>)> {
    let boundary = content_type
        .split(';')
        .map(str::trim)
        .find_map(|p| p.strip_prefix("boundary="))?
        .trim_matches('"');
    let delim = format!("--{boundary}").into_bytes();

    let mut pos = find_subslice(body, &delim)?;
    while pos + delim.len() <= body.len() {
        pos += delim.len();
        if body[pos..].starts_with(b"--") {
            break;
        }
        if body[pos..].starts_with(b"\r\n") {
            pos += 2;
        }
        let header_end = find_subslice(&body[pos..], b"\r\n\r\n")?;
        let header_str = std::str::from_utf8(&body[pos..pos + header_end]).ok()?;
        let data_start = pos + header_end + 4;
        let next_delim = find_subslice(&body[data_start..], &delim)?;
        let mut data_end = data_start + next_delim;
        if data_end >= 2 && &body[data_end - 2..data_end] == b"\r\n" {
            data_end -= 2;
        }
        if header_str.contains("filename=") || header_str.contains("name=\"file\"") {
            let filename = header_str
                .split("filename=\"")
                .nth(1)
                .and_then(|s| s.split('"').next())
                .unwrap_or("upload.bin")
                .to_string();
            return Some((filename, body[data_start..data_end].to_vec()));
        }
        pos = data_start + next_delim;
    }
    None
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn handle_connection<F>(mut stream: TcpStream, handler: &F) -> std::io::Result<()>
where
    F: Fn(&Request) -> Response,
{
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut reader = BufReader::new(stream.try_clone()?);
    let request_line = match read_line_limited(&mut reader, MAX_LINE_BYTES) {
        Ok(Some(line)) => line,
        Ok(None) => return Ok(()),
        Err(_) => return write_simple_error(&mut stream, 414, "URI Too Long"),
    };
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return write_simple_error(&mut stream, 400, "Bad Request");
    }
    let method = parts[0].to_ascii_uppercase();
    let (path, query) = split_target(parts[1]);

    let mut headers = BTreeMap::new();
    let mut total_header_bytes: usize = 0;
    let mut content_length_seen = false;
    loop {
        let line = match read_line_limited(&mut reader, MAX_LINE_BYTES) {
            Ok(Some(l)) => l,
            Ok(None) => break,
            Err(_) => {
                return write_simple_error(&mut stream, 431, "Request Header Fields Too Large")
            }
        };
        total_header_bytes = total_header_bytes.saturating_add(line.len());
        if total_header_bytes > MAX_TOTAL_HEADER_BYTES {
            return write_simple_error(&mut stream, 431, "Request Header Fields Too Large");
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if headers.len() >= MAX_HEADER_COUNT {
            return write_simple_error(&mut stream, 431, "Request Header Fields Too Large");
        }
        let Some((k, v)) = trimmed.split_once(':') else {
            return write_simple_error(&mut stream, 400, "Bad Request");
        };
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim().to_string();
        if key == "content-length" {
            if content_length_seen {
                // Reject duplicate Content-Length (RFC 9112 smuggling defense).
                return write_simple_error(&mut stream, 400, "Bad Request");
            }
            content_length_seen = true;
        }
        headers.insert(key, val);
    }

    let has_te = headers.contains_key("transfer-encoding");
    if has_te && content_length_seen {
        // Reject CL.TE / TE.CL request smuggling attempts.
        return write_simple_error(&mut stream, 400, "Bad Request");
    }

    let cookies = headers
        .get("cookie")
        .map(|s| parse_cookies(s))
        .unwrap_or_default();

    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));

    let body_limit = if method == "POST" && path == "/api/files" {
        let _ = stream.set_read_timeout(Some(UPLOAD_IO_TIMEOUT));
        MAX_UPLOAD_BODY_BYTES
    } else {
        MAX_BODY_BYTES
    };
    let mut body = Vec::new();
    if is_chunked {
        loop {
            let size_line = match read_line_limited(&mut reader, 256) {
                Ok(Some(l)) => l,
                Ok(None) => return write_simple_error(&mut stream, 400, "Bad Request"),
                Err(_) => return write_simple_error(&mut stream, 400, "Bad Request"),
            };
            let hex = size_line.trim().split(';').next().unwrap_or("");
            let Ok(chunk_size) = usize::from_str_radix(hex, 16) else {
                return write_simple_error(&mut stream, 400, "Bad Request");
            };
            if chunk_size == 0 {
                let _ = read_line_limited(&mut reader, 256);
                break;
            }
            if body.len().saturating_add(chunk_size) > body_limit {
                return write_simple_error(&mut stream, 413, "Payload Too Large");
            }
            let start = body.len();
            body.resize(start + chunk_size, 0);
            reader.read_exact(&mut body[start..])?;
            let mut crlf = [0u8; 2];
            reader.read_exact(&mut crlf)?;
            if &crlf != b"\r\n" {
                return write_simple_error(&mut stream, 400, "Bad Request");
            }
        }
    } else if let Some(cl_raw) = headers.get("content-length") {
        let Ok(content_len) = cl_raw.parse::<usize>() else {
            return write_simple_error(&mut stream, 400, "Bad Request");
        };
        if content_len > body_limit {
            return write_simple_error(&mut stream, 413, "Payload Too Large");
        }
        if content_len > 0 {
            body.resize(content_len, 0);
            reader.read_exact(&mut body)?;
        }
    }

    let req = Request {
        method,
        path,
        query,
        headers,
        cookies,
        body,
        peer_ip: stream
            .peer_addr()
            .map(|a| a.ip().to_string())
            .unwrap_or_else(|_| "127.0.0.1".into()),
    };
    let resp = handler(&req);
    write_response(&mut stream, &req.method, resp)
}

struct ChunkedWriter<'a, W: Write> {
    inner: &'a mut W,
}

impl<W: Write> Write for ChunkedWriter<'_, W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        write!(self.inner, "{:x}\r\n", buf.len())?;
        self.inner.write_all(buf)?;
        self.inner.write_all(b"\r\n")?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

fn write_response(stream: &mut TcpStream, req_method: &str, resp: Response) -> std::io::Result<()> {
    let reason = status_reason(resp.status);
    let mut head = format!("HTTP/1.1 {} {reason}\r\n", resp.status);
    let is_stream = resp.stream_body.is_some();
    if is_stream {
        head.push_str("Transfer-Encoding: chunked\r\n");
    } else {
        head.push_str(&format!("Content-Length: {}\r\n", resp.body.len()));
    }
    head.push_str("Connection: close\r\n");
    for (k, v) in &resp.headers {
        if !k.contains(['\r', '\n']) && !v.contains(['\r', '\n']) {
            head.push_str(&format!("{k}: {v}\r\n"));
        }
    }
    for c in &resp.cookies {
        if !c.contains(['\r', '\n']) {
            head.push_str(&format!("Set-Cookie: {c}\r\n"));
        }
    }
    head.push_str("\r\n");
    if is_stream {
        let _ = stream.set_write_timeout(Some(UPLOAD_IO_TIMEOUT));
    }
    stream.write_all(head.as_bytes())?;
    if req_method != "HEAD" && resp.status != 204 {
        if let Some(writer_fn) = resp.stream_body {
            let mut cw = ChunkedWriter { inner: stream };
            writer_fn(&mut cw)?;
            cw.inner.write_all(b"0\r\n\r\n")?;
        } else {
            stream.write_all(&resp.body)?;
        }
    }
    stream.flush()
}

fn split_target(raw: &str) -> (String, BTreeMap<String, String>) {
    let mut query = BTreeMap::new();
    let Some((path, qs)) = raw.split_once('?') else {
        return (raw.to_string(), query);
    };
    for pair in qs.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            query.insert(percent_decode(k), percent_decode(v));
        } else {
            query.insert(percent_decode(pair), String::new());
        }
    }
    (path.to_string(), query)
}

fn parse_cookies(raw: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    for part in raw.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    map
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn status_reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        422 => "Unprocessable Entity",
        429 => "Too Many Requests",
        _ => "Internal Server Error",
    }
}
