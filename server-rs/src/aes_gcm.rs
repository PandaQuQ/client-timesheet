//! Pure-Rust FIPS 197 AES-256 + NIST SP 800-38D AES-256-GCM encrypt/decrypt.
//!
//! Wire format matches `server/mfa/totp.ts` byte-for-byte:
//! `base64(iv[12] || auth_tag[16] || ciphertext)` with `AAD = user_id.as_bytes()`.

use crate::crypto::{base64_decode, base64_encode, constant_time_eq, random_bytes};

const SBOX: [u8; 256] = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
];

const RCON: [u8; 8] = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80];

/// Encrypt `plaintext` with AES-256-GCM and return `base64(iv[12] || tag[16] || ciphertext)`.
pub fn encrypt_totp_secret(key: &[u8; 32], plaintext: &[u8], aad: &[u8]) -> String {
    let iv_vec = random_bytes(12);
    let iv: [u8; 12] = iv_vec.try_into().unwrap();
    let (ct, tag) = aes256_gcm_encrypt(key, &iv, aad, plaintext);
    let mut out = Vec::with_capacity(12 + 16 + ct.len());
    out.extend_from_slice(&iv);
    out.extend_from_slice(&tag);
    out.extend_from_slice(&ct);
    base64_encode(&out)
}

/// Decrypt `base64(iv[12] || tag[16] || ciphertext)` using AES-256-GCM with `AAD`.
pub fn decrypt_totp_secret(key: &[u8; 32], b64_blob: &str, aad: &[u8]) -> Option<Vec<u8>> {
    let raw = base64_decode(b64_blob.trim())?;
    if raw.len() < 28 {
        return None;
    }
    let iv: [u8; 12] = raw[..12].try_into().ok()?;
    let tag: [u8; 16] = raw[12..28].try_into().ok()?;
    let ct = &raw[28..];
    aes256_gcm_decrypt(key, &iv, aad, ct, &tag)
}

pub fn aes256_gcm_encrypt(
    key: &[u8; 32],
    iv: &[u8; 12],
    aad: &[u8],
    plaintext: &[u8],
) -> (Vec<u8>, [u8; 16]) {
    let rk = aes256_expand_key(key);
    let h = aes256_encrypt_block(&rk, &[0u8; 16]);
    let mut j0 = [0u8; 16];
    j0[..12].copy_from_slice(iv);
    j0[15] = 1;

    let mut ctr = j0;
    inc32(&mut ctr);
    let ciphertext = gctr(&rk, &ctr, plaintext);

    let s = ghash(&h, aad, &ciphertext);
    let j0_mask = aes256_encrypt_block(&rk, &j0);
    let mut tag = [0u8; 16];
    for i in 0..16 {
        tag[i] = s[i] ^ j0_mask[i];
    }
    (ciphertext, tag)
}

pub fn aes256_gcm_decrypt(
    key: &[u8; 32],
    iv: &[u8; 12],
    aad: &[u8],
    ciphertext: &[u8],
    tag: &[u8; 16],
) -> Option<Vec<u8>> {
    let rk = aes256_expand_key(key);
    let h = aes256_encrypt_block(&rk, &[0u8; 16]);
    let mut j0 = [0u8; 16];
    j0[..12].copy_from_slice(iv);
    j0[15] = 1;

    let s = ghash(&h, aad, ciphertext);
    let j0_mask = aes256_encrypt_block(&rk, &j0);
    let mut expected_tag = [0u8; 16];
    for i in 0..16 {
        expected_tag[i] = s[i] ^ j0_mask[i];
    }
    if !constant_time_eq(&expected_tag, tag) {
        return None;
    }

    let mut ctr = j0;
    inc32(&mut ctr);
    Some(gctr(&rk, &ctr, ciphertext))
}

fn inc32(block: &mut [u8; 16]) {
    let c = u32::from_be_bytes(block[12..16].try_into().unwrap()).wrapping_add(1);
    block[12..16].copy_from_slice(&c.to_be_bytes());
}

fn gctr(rk: &[[u8; 16]; 15], icb: &[u8; 16], input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut cb = *icb;
    for chunk in input.chunks(16) {
        let keystream = aes256_encrypt_block(rk, &cb);
        for (i, &b) in chunk.iter().enumerate() {
            out.push(b ^ keystream[i]);
        }
        inc32(&mut cb);
    }
    out
}

fn ghash(h: &[u8; 16], aad: &[u8], ct: &[u8]) -> [u8; 16] {
    let h_val = u128::from_be_bytes(*h);
    let mut y: u128 = 0;

    for chunk in aad.chunks(16) {
        let mut block = [0u8; 16];
        block[..chunk.len()].copy_from_slice(chunk);
        y = gf128_mul(y ^ u128::from_be_bytes(block), h_val);
    }
    for chunk in ct.chunks(16) {
        let mut block = [0u8; 16];
        block[..chunk.len()].copy_from_slice(chunk);
        y = gf128_mul(y ^ u128::from_be_bytes(block), h_val);
    }

    let mut len_block = [0u8; 16];
    let aad_bits = (aad.len() as u64).wrapping_mul(8);
    let ct_bits = (ct.len() as u64).wrapping_mul(8);
    len_block[..8].copy_from_slice(&aad_bits.to_be_bytes());
    len_block[8..16].copy_from_slice(&ct_bits.to_be_bytes());
    y = gf128_mul(y ^ u128::from_be_bytes(len_block), h_val);

    y.to_be_bytes()
}

/// GF(2^128) multiplication with NIST SP 800-38D polynomial R = 0xE1 << 120.
fn gf128_mul(x: u128, y: u128) -> u128 {
    const R: u128 = 0xe100_0000_0000_0000_0000_0000_0000_0000;
    let mut z: u128 = 0;
    let mut v = y;
    for i in 0..128 {
        if (x >> (127 - i)) & 1 == 1 {
            z ^= v;
        }
        let lsb = v & 1;
        v >>= 1;
        if lsb == 1 {
            v ^= R;
        }
    }
    z
}

fn aes256_expand_key(key: &[u8; 32]) -> [[u8; 16]; 15] {
    let mut w = [[0u8; 4]; 60];
    for i in 0..8 {
        w[i].copy_from_slice(&key[i * 4..(i + 1) * 4]);
    }
    for i in 8..60 {
        let mut temp = w[i - 1];
        if i % 8 == 0 {
            temp = [
                SBOX[temp[1] as usize] ^ RCON[i / 8 - 1],
                SBOX[temp[2] as usize],
                SBOX[temp[3] as usize],
                SBOX[temp[0] as usize],
            ];
        } else if i % 8 == 4 {
            temp = [
                SBOX[temp[0] as usize],
                SBOX[temp[1] as usize],
                SBOX[temp[2] as usize],
                SBOX[temp[3] as usize],
            ];
        }
        for j in 0..4 {
            w[i][j] = w[i - 8][j] ^ temp[j];
        }
    }
    let mut rk = [[0u8; 16]; 15];
    for r in 0..15 {
        for c in 0..4 {
            rk[r][c * 4..(c + 1) * 4].copy_from_slice(&w[r * 4 + c]);
        }
    }
    rk
}

#[inline]
fn xtime(a: u8) -> u8 {
    let shifted = a << 1;
    if (a & 0x80) != 0 {
        shifted ^ 0x1b
    } else {
        shifted
    }
}

fn aes256_encrypt_block(rk: &[[u8; 16]; 15], input: &[u8; 16]) -> [u8; 16] {
    let mut s = *input;
    for i in 0..16 {
        s[i] ^= rk[0][i];
    }
    for (round, rk_round) in rk.iter().enumerate().skip(1) {
        // SubBytes
        for b in &mut s {
            *b = SBOX[*b as usize];
        }
        // ShiftRows (column-major layout: index = col*4 + row)
        let t = s;
        s[1] = t[5];
        s[5] = t[9];
        s[9] = t[13];
        s[13] = t[1];

        s[2] = t[10];
        s[6] = t[14];
        s[10] = t[2];
        s[14] = t[6];

        s[3] = t[15];
        s[7] = t[3];
        s[11] = t[7];
        s[15] = t[11];

        // MixColumns (skip on final round)
        if round < 14 {
            for col in 0..4 {
                let c = col * 4;
                let a0 = s[c];
                let a1 = s[c + 1];
                let a2 = s[c + 2];
                let a3 = s[c + 3];
                let x = a0 ^ a1 ^ a2 ^ a3;
                s[c] ^= x ^ xtime(a0 ^ a1);
                s[c + 1] ^= x ^ xtime(a1 ^ a2);
                s[c + 2] ^= x ^ xtime(a2 ^ a3);
                s[c + 3] ^= x ^ xtime(a3 ^ a0);
            }
        }
        // AddRoundKey
        for i in 0..16 {
            s[i] ^= rk_round[i];
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_aad_binding() {
        let key = [0x42u8; 32];
        let secret = b"0123456789abcdefghij";
        let blob = encrypt_totp_secret(&key, secret, b"user-123");
        let dec = decrypt_totp_secret(&key, &blob, b"user-123").expect("decrypt");
        assert_eq!(dec, secret);
        // Wrong AAD must fail authentication
        assert!(decrypt_totp_secret(&key, &blob, b"user-456").is_none());
        // Wrong key must fail authentication
        let bad_key = [0x43u8; 32];
        assert!(decrypt_totp_secret(&bad_key, &blob, b"user-123").is_none());
    }
}
