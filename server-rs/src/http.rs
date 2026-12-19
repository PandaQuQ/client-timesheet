//! Minimal multi-threaded HTTP/1.1 server built on `std::net::TcpListener`.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;
use std::thread;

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
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(&name.to_ascii_lowercase()).map(String::as_str)
    }

    pub fn cookie(&self, name: &str) -> Option<&str> {
        self.cookies.get(name).map(String::as_str)
    }
}

#[derive(Debug, Clone)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub cookies: Vec<String>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn json(status: u16, value: &JsonValue) -> Self {
        let mut headers = base_headers();
        set_header(&mut headers, "Content-Type", "application/json; charset=utf-8".into());
        set_header(&mut headers, "Cache-Control", "no-store".into());
        Self {
            status,
            headers,
            cookies: Vec::new(),
            body: value.to_json_string().into_bytes(),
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

/// Bind a `TcpListener` and spawn a background accept loop returning its bound address.
pub fn spawn_server<F>(addr: &str, handler: Arc<F>) -> std::io::Result<ServerHandle>
where
    F: Fn(&Request) -> Response + Send + Sync + 'static,
{
    let listener = TcpListener::bind(addr)?;
    let local_addr = listener.local_addr()?;
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let h = Arc::clone(&handler);
            thread::spawn(move || {
                let _ = handle_connection(stream, &*h);
            });
        }
    });
    Ok(ServerHandle { addr: local_addr })
}

/// Run the HTTP server on the current thread (blocking).
pub fn serve_blocking<F>(addr: &str, handler: Arc<F>) -> std::io::Result<()>
where
    F: Fn(&Request) -> Response + Send + Sync + 'static,
{
    let listener = TcpListener::bind(addr)?;
    for stream in listener.incoming().flatten() {
        let h = Arc::clone(&handler);
        thread::spawn(move || {
            let _ = handle_connection(stream, &*h);
        });
    }
    Ok(())
}

fn handle_connection<F>(mut stream: TcpStream, handler: &F) -> std::io::Result<()>
where
    F: Fn(&Request) -> Response,
{
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.trim_end().split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }
    let method = parts[0].to_ascii_uppercase();
    let raw_target = parts[1];
    let (path, query) = split_target(raw_target);

    let mut headers = BTreeMap::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let cookies = headers
        .get("cookie")
        .map(|s| parse_cookies(s))
        .unwrap_or_default();

    let content_len = headers
        .get("content-length")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0)
        .min(8 * 1024 * 1024);

    let mut body = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut body)?;
    }

    let req = Request {
        method,
        path,
        query,
        headers,
        cookies,
        body,
    };
    let resp = handler(&req);
    write_response(&mut stream, &req.method, &resp)
}

fn write_response(stream: &mut TcpStream, req_method: &str, resp: &Response) -> std::io::Result<()> {
    let reason = status_reason(resp.status);
    let mut head = format!("HTTP/1.1 {} {reason}\r\n", resp.status);
    head.push_str(&format!("Content-Length: {}\r\n", resp.body.len()));
    head.push_str("Connection: close\r\n");
    for (k, v) in &resp.headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    for c in &resp.cookies {
        head.push_str(&format!("Set-Cookie: {c}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if req_method != "HEAD" {
        stream.write_all(&resp.body)?;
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
        422 => "Unprocessable Entity",
        429 => "Too Many Requests",
        _ => "Internal Server Error",
    }
}
