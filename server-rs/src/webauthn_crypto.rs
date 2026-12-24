//! In-process WebAuthn public-key parsing and signature verification.
//!
//! Supports the two public-key encodings stored by this service:
//! - COSE keys, as saved by the v1.15 Node backend (`@simplewebauthn/server`) and as
//!   embedded in a registration `attestationObject`.
//! - DER SubjectPublicKeyInfo keys.
//!
//! Verification uses `ring` inside the process and never starts an external `openssl` process.

use ring::signature::{
    RsaPublicKeyComponents, UnparsedPublicKey, ECDSA_P256_SHA256_ASN1, RSA_PKCS1_2048_8192_SHA256,
};

use crate::crypto::sha256;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Cbor {
    Uint(u64),
    Nint(i64),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Other,
}

const MAX_CBOR_DEPTH: usize = 16;

fn read_len(data: &[u8], pos: &mut usize, additional: u8) -> Option<u64> {
    let width = match additional {
        n if n < 24 => return Some(n as u64),
        24 => 1,
        25 => 2,
        26 => 4,
        27 => 8,
        _ => return None,
    };
    if *pos + width > data.len() {
        return None;
    }
    let mut value = 0u64;
    for b in &data[*pos..*pos + width] {
        value = (value << 8) | (*b as u64);
    }
    *pos += width;
    Some(value)
}

fn parse_cbor(data: &[u8], pos: &mut usize, depth: usize) -> Option<Cbor> {
    if depth > MAX_CBOR_DEPTH || *pos >= data.len() {
        return None;
    }
    let initial = data[*pos];
    *pos += 1;
    let major = initial >> 5;
    let additional = initial & 0x1f;
    if major == 7 {
        return Some(Cbor::Other);
    }
    let len = read_len(data, pos, additional)?;
    match major {
        0 => Some(Cbor::Uint(len)),
        1 => {
            let n = i64::try_from(len).ok()?;
            Some(Cbor::Nint(-1 - n))
        }
        2 | 3 => {
            let len = usize::try_from(len).ok()?;
            if *pos + len > data.len() {
                return None;
            }
            let slice = data[*pos..*pos + len].to_vec();
            *pos += len;
            if major == 2 {
                Some(Cbor::Bytes(slice))
            } else {
                Some(Cbor::Text(String::from_utf8(slice).ok()?))
            }
        }
        4 => {
            let len = usize::try_from(len).ok()?;
            if len > data.len() {
                return None;
            }
            let mut items = Vec::with_capacity(len);
            for _ in 0..len {
                items.push(parse_cbor(data, pos, depth + 1)?);
            }
            Some(Cbor::Array(items))
        }
        5 => {
            let len = usize::try_from(len).ok()?;
            if len > data.len() {
                return None;
            }
            let mut items = Vec::with_capacity(len);
            for _ in 0..len {
                let k = parse_cbor(data, pos, depth + 1)?;
                let v = parse_cbor(data, pos, depth + 1)?;
                items.push((k, v));
            }
            Some(Cbor::Map(items))
        }
        6 => {
            // Tag: skip the tag number already read and parse the enclosed item.
            let _ = len;
            parse_cbor(data, pos, depth + 1)
        }
        _ => None,
    }
}

fn map_get<'a>(map: &'a [(Cbor, Cbor)], key: &Cbor) -> Option<&'a Cbor> {
    map.iter().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn int_value(v: &Cbor) -> Option<i64> {
    match v {
        Cbor::Uint(n) => i64::try_from(*n).ok(),
        Cbor::Nint(n) => Some(*n),
        _ => None,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PublicKey {
    /// Uncompressed SEC1 point `04 || x || y`.
    P256(Vec<u8>),
    Rsa { n: Vec<u8>, e: Vec<u8> },
}

fn parse_cose_key(item: &Cbor) -> Option<PublicKey> {
    let Cbor::Map(map) = item else {
        return None;
    };
    let kty = int_value(map_get(map, &Cbor::Uint(1))?)?;
    let alg = map_get(map, &Cbor::Uint(3)).and_then(int_value);
    match kty {
        2 => {
            // EC2, P-256, ES256.
            if alg.is_some_and(|a| a != -7) {
                return None;
            }
            if int_value(map_get(map, &Cbor::Nint(-1))?)? != 1 {
                return None;
            }
            let Cbor::Bytes(x) = map_get(map, &Cbor::Nint(-2))? else {
                return None;
            };
            let Cbor::Bytes(y) = map_get(map, &Cbor::Nint(-3))? else {
                return None;
            };
            if x.len() != 32 || y.len() != 32 {
                return None;
            }
            let mut point = Vec::with_capacity(65);
            point.push(0x04);
            point.extend_from_slice(x);
            point.extend_from_slice(y);
            Some(PublicKey::P256(point))
        }
        3 => {
            // RSA, RS256.
            if alg.is_some_and(|a| a != -257) {
                return None;
            }
            let Cbor::Bytes(n) = map_get(map, &Cbor::Nint(-1))? else {
                return None;
            };
            let Cbor::Bytes(e) = map_get(map, &Cbor::Nint(-2))? else {
                return None;
            };
            if n.is_empty() || e.is_empty() {
                return None;
            }
            Some(PublicKey::Rsa {
                n: strip_leading_zeros(n),
                e: strip_leading_zeros(e),
            })
        }
        _ => None,
    }
}

fn strip_leading_zeros(bytes: &[u8]) -> Vec<u8> {
    let start = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len());
    bytes[start..].to_vec()
}

// ---------- DER ----------

struct Der<'a> {
    tag: u8,
    content: &'a [u8],
    total: usize,
}

fn read_der(data: &[u8]) -> Option<Der<'_>> {
    if data.len() < 2 {
        return None;
    }
    let tag = data[0];
    let first = data[1];
    let (len, header) = if first < 0x80 {
        (first as usize, 2)
    } else {
        let count = (first & 0x7f) as usize;
        if count == 0 || count > 4 || data.len() < 2 + count {
            return None;
        }
        let mut len = 0usize;
        for b in &data[2..2 + count] {
            len = (len << 8) | (*b as usize);
        }
        (len, 2 + count)
    };
    if header + len > data.len() {
        return None;
    }
    Some(Der {
        tag,
        content: &data[header..header + len],
        total: header + len,
    })
}

const OID_EC_PUBLIC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
const OID_PRIME256V1: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
const OID_RSA_ENCRYPTION: &[u8] = &[0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];

fn parse_spki(data: &[u8]) -> Option<PublicKey> {
    let outer = read_der(data)?;
    if outer.tag != 0x30 || outer.total != data.len() {
        return None;
    }
    let alg = read_der(outer.content)?;
    if alg.tag != 0x30 {
        return None;
    }
    let oid = read_der(alg.content)?;
    if oid.tag != 0x06 {
        return None;
    }
    let bit_string = read_der(&outer.content[alg.total..])?;
    if bit_string.tag != 0x03 || bit_string.content.first() != Some(&0) {
        return None;
    }
    let key_bits = &bit_string.content[1..];

    if oid.content == OID_EC_PUBLIC_KEY {
        let curve = read_der(&alg.content[oid.total..])?;
        if curve.tag != 0x06 || curve.content != OID_PRIME256V1 {
            return None;
        }
        if key_bits.len() != 65 || key_bits[0] != 0x04 {
            return None;
        }
        return Some(PublicKey::P256(key_bits.to_vec()));
    }
    if oid.content == OID_RSA_ENCRYPTION {
        let seq = read_der(key_bits)?;
        if seq.tag != 0x30 {
            return None;
        }
        let n = read_der(seq.content)?;
        if n.tag != 0x02 {
            return None;
        }
        let e = read_der(&seq.content[n.total..])?;
        if e.tag != 0x02 {
            return None;
        }
        return Some(PublicKey::Rsa {
            n: strip_leading_zeros(n.content),
            e: strip_leading_zeros(e.content),
        });
    }
    None
}

/// Parse a stored public key in either COSE or DER SubjectPublicKeyInfo form.
pub fn parse_public_key(bytes: &[u8]) -> Option<PublicKey> {
    if bytes.is_empty() {
        return None;
    }
    if bytes[0] == 0x30 {
        if let Some(key) = parse_spki(bytes) {
            return Some(key);
        }
    }
    let mut pos = 0;
    let item = parse_cbor(bytes, &mut pos, 0)?;
    parse_cose_key(&item)
}

/// Verify `signature` over `data` using a stored COSE or SPKI public key.
pub fn verify_signature(public_key: &[u8], data: &[u8], signature: &[u8]) -> bool {
    match parse_public_key(public_key) {
        Some(PublicKey::P256(point)) => {
            UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, point)
                .verify(data, signature)
                .is_ok()
        }
        Some(PublicKey::Rsa { n, e }) => RsaPublicKeyComponents { n, e }
            .verify(&RSA_PKCS1_2048_8192_SHA256, data, signature)
            .is_ok(),
        None => false,
    }
}

/// Credential data extracted from a registration `attestationObject`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AttestedCredential {
    pub credential_id: Vec<u8>,
    /// Raw COSE public key bytes, stored as-is.
    pub public_key: Vec<u8>,
    pub sign_count: u32,
}

/// Extract `authData` from a CBOR attestation object.
pub fn attestation_auth_data(attestation_object: &[u8]) -> Option<Vec<u8>> {
    let mut pos = 0;
    let item = parse_cbor(attestation_object, &mut pos, 0)?;
    let Cbor::Map(map) = item else {
        return None;
    };
    match map_get(&map, &Cbor::Text("authData".into()))? {
        Cbor::Bytes(b) => Some(b.clone()),
        _ => None,
    }
}

/// Check the RP ID hash and the user-present and user-verified flags, and return the signature counter.
pub fn check_authenticator_data(auth_data: &[u8], rp_id: &str) -> Option<u32> {
    if auth_data.len() < 37 {
        return None;
    }
    if auth_data[..32] != sha256(rp_id.as_bytes()) {
        return None;
    }
    let flags = auth_data[32];
    // UP (0x01) and UV (0x04) are both required, matching v1.15 `requireUserVerification: true`.
    if flags & 0x01 == 0 || flags & 0x04 == 0 {
        return None;
    }
    Some(u32::from_be_bytes(auth_data[33..37].try_into().ok()?))
}

/// Parse attested credential data (credential id and COSE public key) from registration `authData`.
pub fn parse_attested_credential(auth_data: &[u8], rp_id: &str) -> Option<AttestedCredential> {
    let sign_count = check_authenticator_data(auth_data, rp_id)?;
    // AT flag (0x40) marks attested credential data.
    if auth_data[32] & 0x40 == 0 || auth_data.len() < 55 {
        return None;
    }
    let cred_len = u16::from_be_bytes([auth_data[53], auth_data[54]]) as usize;
    let id_start = 55;
    let id_end = id_start + cred_len;
    if cred_len == 0 || id_end > auth_data.len() {
        return None;
    }
    let credential_id = auth_data[id_start..id_end].to_vec();
    let key_bytes = &auth_data[id_end..];
    let mut pos = 0;
    let item = parse_cbor(key_bytes, &mut pos, 0)?;
    // Reject keys we cannot verify later.
    parse_cose_key(&item)?;
    Some(AttestedCredential {
        credential_id,
        public_key: key_bytes[..pos].to_vec(),
        sign_count,
    })
}
