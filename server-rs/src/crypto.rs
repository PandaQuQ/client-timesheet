//! Pure-Rust cryptographic primitives: CSPRNG (`/dev/urandom`), SHA-1/SHA-256 HMAC,
//! PBKDF2-HMAC-SHA256 password hashing, RFC 4648 Base32, RFC 6238 TOTP, and CSRF tokens.

use std::fmt::Write as _;
use std::fs::File;
use std::io::Read;

use ledger_store::Sha256;

/// Read `len` cryptographically secure random bytes from `/dev/urandom`.
pub fn random_bytes(len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    let mut f = File::open("/dev/urandom").expect("/dev/urandom available on Linux");
    f.read_exact(&mut buf).expect("read /dev/urandom");
    buf
}

pub fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

pub fn hex_decode(s: &str) -> Option<Vec<u8>> {
    if (s.len() & 1) != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let bytes = s.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let hi = nibble(bytes[i])?;
        let lo = nibble(bytes[i + 1])?;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

fn nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn random_hex(num_bytes: usize) -> String {
    hex_encode(&random_bytes(num_bytes))
}

/// Generate a 26-char time-sortable unique ID (hex timestamp + random).
pub fn new_id() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let rnd = random_bytes(8);
    format!("{secs:012x}{}", hex_encode(&rnd))
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    sha256_bytes(data)
}

pub fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex_encode(&sha256_bytes(data))
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let kh = sha256_bytes(key);
        k_block[..32].copy_from_slice(&kh);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k_block[i];
        opad[i] ^= k_block[i];
    }
    let mut inner = Sha256::new();
    inner.update(&ipad);
    inner.update(msg);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(&opad);
    outer.update(&inner_hash);
    outer.finalize()
}

pub fn csrf_token_for(hmac_key: &[u8], session_id_hash: &str) -> String {
    hex_encode(&hmac_sha256(hmac_key, session_id_hash.as_bytes()))
}

/// PBKDF2-HMAC-SHA256 (32-byte derived key).
pub fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut salt_block = Vec::with_capacity(salt.len() + 4);
    salt_block.extend_from_slice(salt);
    salt_block.extend_from_slice(&1u32.to_be_bytes());

    let mut u = hmac_sha256(password, &salt_block);
    let mut out = u;
    for _ in 1..iterations {
        u = hmac_sha256(password, &u);
        for (o, ui) in out.iter_mut().zip(u.iter()) {
            *o ^= *ui;
        }
    }
    out
}

const PASSWORD_ITERS: u32 = 100_000;

pub fn hash_password(password: &str) -> String {
    let salt = random_bytes(16);
    let dk = pbkdf2_sha256(password.as_bytes(), &salt, PASSWORD_ITERS);
    format!(
        "pbkdf2$sha256${PASSWORD_ITERS}${}${}",
        hex_encode(&salt),
        hex_encode(&dk)
    )
}

pub fn verify_password(password: &str, stored: &str) -> bool {
    if stored.starts_with("$argon2id$") {
        return crate::argon2id::verify_argon2id(password, stored);
    }
    let parts: Vec<&str> = stored.split('$').collect();
    if parts.len() != 5 || parts[0] != "pbkdf2" || parts[1] != "sha256" {
        return false;
    }
    let Ok(iters) = parts[2].parse::<u32>() else {
        return false;
    };
    let (Some(salt), Some(expected)) = (hex_decode(parts[3]), hex_decode(parts[4])) else {
        return false;
    };
    let actual = pbkdf2_sha256(password.as_bytes(), &salt, iters);
    constant_time_eq(&actual, &expected)
}

/// Pure-Rust SHA-1 (used strictly for RFC 6238 TOTP interoperability).
fn sha1_bytes(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for block_idx in 0..(msg.len() / 64) {
        let block = &msg[block_idx * 64..(block_idx + 1) * 64];
        let mut w = [0u32; 80];
        for (i, slot) in w.iter_mut().take(16).enumerate() {
            let o = i * 4;
            *slot = u32::from_be_bytes([block[o], block[o + 1], block[o + 2], block[o + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }

    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let kh = sha1_bytes(key);
        k_block[..20].copy_from_slice(&kh);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k_block[i];
        opad[i] ^= k_block[i];
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(msg);
    let ih = sha1_bytes(&inner);

    let mut outer = Vec::with_capacity(64 + 20);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&ih);
    sha1_bytes(&outer)
}

const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn base32_encode(data: &[u8]) -> String {
    let mut out = String::new();
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for &b in data {
        buf = (buf << 8) | (b as u32);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            let idx = ((buf >> bits) & 0x1F) as usize;
            out.push(BASE32_ALPHABET[idx] as char);
        }
    }
    if bits > 0 {
        let idx = ((buf << (5 - bits)) & 0x1F) as usize;
        out.push(BASE32_ALPHABET[idx] as char);
    }
    out
}

pub fn base32_decode(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for ch in input.bytes() {
        if ch == b'=' || ch == b' ' || ch == b'-' {
            continue;
        }
        let val = match ch.to_ascii_uppercase() {
            b'A'..=b'Z' => (ch.to_ascii_uppercase() - b'A') as u32,
            b'2'..=b'7' => (ch - b'2' + 26) as u32,
            _ => return None,
        };
        buf = (buf << 5) | val;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

pub fn totp_code_at(secret_b32: &str, unix_secs: u64) -> Option<String> {
    let key = base32_decode(secret_b32)?;
    let counter = unix_secs / 30;
    let mac = hmac_sha1(&key, &counter.to_be_bytes());
    let offset = (mac[19] & 0x0F) as usize;
    let code = u32::from_be_bytes([
        mac[offset] & 0x7F,
        mac[offset + 1],
        mac[offset + 2],
        mac[offset + 3],
    ]) % 1_000_000;
    Some(format!("{code:06}"))
}

pub fn verify_totp(secret_b32: &str, code: &str, now_secs: u64) -> bool {
    let clean = code.trim();
    if clean.len() != 6 || !clean.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    for delta in [-30i64, 0, 30] {
        let t = (now_secs as i64 + delta).max(0) as u64;
        if let Some(expected) = totp_code_at(secret_b32, t) {
            if constant_time_eq(clean.as_bytes(), expected.as_bytes()) {
                return true;
            }
        }
    }
    false
}

/// Generate a human-readable registration/reset code (`XXXX-XXXX-XXXX-XXXX`).
pub fn generate_human_code() -> String {
    const CHARS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let rnd = random_bytes(16);
    let mut s = String::with_capacity(19);
    for (i, b) in rnd.iter().enumerate() {
        if i > 0 && i % 4 == 0 {
            s.push('-');
        }
        s.push(CHARS[(*b as usize) % CHARS.len()] as char);
    }
    s
}

/// Generate 10 recovery codes (`XXXX-XXXX`).
pub fn generate_recovery_codes() -> Vec<String> {
    const CHARS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    (0..10)
        .map(|_| {
            let rnd = random_bytes(8);
            let mut s = String::with_capacity(9);
            for (i, b) in rnd.iter().enumerate() {
                if i == 4 {
                    s.push('-');
                }
                s.push(CHARS[(*b as usize) % CHARS.len()] as char);
            }
            s
        })
        .collect()
}

pub fn normalize_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Verify RFC 6238 TOTP against raw secret bytes with +/- 1 step skew and optional anti-replay.
/// Returns `Some(matched_step)` when valid and strictly greater than `last_used_step`.
fn hotp(key: &[u8], counter: u64) -> u32 {
    let mac = hmac_sha1(key, &counter.to_be_bytes());
    let offset = (mac[19] & 0x0F) as usize;
    u32::from_be_bytes([
        mac[offset] & 0x7F,
        mac[offset + 1],
        mac[offset + 2],
        mac[offset + 3],
    ]) % 1_000_000
}

pub fn totp_step_matches(
    secret: &[u8],
    code: &str,
    unix_secs: u64,
    last_used_step: Option<i64>,
) -> Option<i64> {
    let clean: String = code.chars().filter(char::is_ascii_digit).collect();
    if clean.len() != 6 || secret.is_empty() {
        return None;
    }
    let step = (unix_secs / 30) as i64;
    for delta in [-1i64, 0, 1] {
        let s = step + delta;
        if s < 0 {
            continue;
        }
        if let Some(last) = last_used_step {
            if s <= last {
                continue;
            }
        }
        let expected = format!("{:06}", hotp(secret, s as u64));
        if constant_time_eq(clean.as_bytes(), expected.as_bytes()) {
            return Some(s);
        }
    }
    None
}

/// Generate a 6-digit TOTP code directly from raw secret bytes (used in tests).
pub fn totp_code_raw(secret: &[u8], unix_secs: u64) -> String {
    format!("{:06}", hotp(secret, unix_secs / 30))
}

const B64_STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn base64_encode(input: &[u8]) -> String {
    b64_encode_impl(input, B64_STD, true)
}

pub fn base64url_encode(input: &[u8]) -> String {
    b64_encode_impl(input, B64_URL, false)
}

fn b64_encode_impl(input: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut i = 0;
    while i + 3 <= input.len() {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | (input[i + 2] as u32);
        out.push(alphabet[((n >> 18) & 63) as usize] as char);
        out.push(alphabet[((n >> 12) & 63) as usize] as char);
        out.push(alphabet[((n >> 6) & 63) as usize] as char);
        out.push(alphabet[(n & 63) as usize] as char);
        i += 3;
    }
    let rem = input.len() - i;
    if rem == 1 {
        let n = (input[i] as u32) << 16;
        out.push(alphabet[((n >> 18) & 63) as usize] as char);
        out.push(alphabet[((n >> 12) & 63) as usize] as char);
        if pad {
            out.push_str("==");
        }
    } else if rem == 2 {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8);
        out.push(alphabet[((n >> 18) & 63) as usize] as char);
        out.push(alphabet[((n >> 12) & 63) as usize] as char);
        out.push(alphabet[((n >> 6) & 63) as usize] as char);
        if pad {
            out.push('=');
        }
    }
    out
}

pub fn base64_decode(input: &str) -> Option<Vec<u8>> {
    b64_decode_impl(input, false)
}

pub fn base64_decode_nopad(input: &str) -> Option<Vec<u8>> {
    b64_decode_impl(input, false)
}

pub fn base64url_decode(input: &str) -> Option<Vec<u8>> {
    b64_decode_impl(input, true)
}

fn b64_decode_impl(input: &str, url: bool) -> Option<Vec<u8>> {
    let trimmed = input.trim().trim_end_matches('=');
    let mut out = Vec::with_capacity((trimmed.len() * 3) / 4);
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    for b in trimmed.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' if !url => 62,
            b'/' if !url => 63,
            b'-' if url => 62,
            b'_' if url => 63,
            b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return None,
        };
        acc = (acc << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

/// Decode a 32-byte key from either 64 hex chars or standard/url base64 (matches `server/config.ts`).
pub fn decode_key_32(raw: &str) -> Option<[u8; 32]> {
    let s = raw.trim();
    if s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()) {
        let bytes = hex_decode(s)?;
        return bytes.try_into().ok();
    }
    let bytes = base64_decode(s).or_else(|| base64url_decode(s))?;
    if bytes.len() == 32 {
        bytes.try_into().ok()
    } else {
        None
    }
}
