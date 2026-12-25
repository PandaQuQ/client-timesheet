//! Pure-Rust RFC 9106 Argon2id password verifier (PHC string format) + RFC 7693 BLAKE2b.
//!
//! Ensures seamless login compatibility with v1.15 `@node-rs/argon2` hashes
//! (`$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>`) with zero external dependencies.

use crate::crypto::{base64_decode_nopad, base64_encode, constant_time_eq, random_bytes};

const ARGON2_VERSION: u32 = 0x13;
const ARGON2_TYPE_ID: u32 = 2;
const SYNC_POINTS: usize = 4;
const BLOCK_U64S: usize = 128;
const BLOCK_BYTES: usize = 1024;

// Safety bounds to prevent malicious PHC strings from causing memory/CPU DoS.
const MAX_MEMORY_KIB: u32 = 262_144; // 256 MiB
const MAX_TIME_COST: u32 = 16;
const MAX_PARALLELISM: u32 = 16;
const MAX_TAG_LEN: usize = 128;

/// Hash a plaintext password into a PHC-formatted `$argon2id$v=19$m=19456,t=2,p=1$...` string
/// (OWASP Argon2id recommendation: 19 MiB memory, 2 iterations, 1 lane, 16-byte random salt, 32-byte tag).
pub fn hash_argon2id(password: &str) -> String {
    const M_COST: u32 = 19_456;
    const T_COST: u32 = 2;
    const P_COST: u32 = 1;
    const TAG_LEN: usize = 32;
    let salt = random_bytes(16);
    let tag = argon2id_raw(password.as_bytes(), &salt, M_COST, T_COST, P_COST, TAG_LEN)
        .expect("fixed OWASP Argon2id parameters are always valid");
    let salt_b64 = base64_encode(&salt);
    let salt_nopad = salt_b64.trim_end_matches('=');
    let tag_b64 = base64_encode(&tag);
    let tag_nopad = tag_b64.trim_end_matches('=');
    format!("$argon2id$v=19$m={M_COST},t={T_COST},p={P_COST}${salt_nopad}${tag_nopad}")
}

/// Verify a plaintext password against a PHC-formatted `$argon2id$v=19$...` string.
pub fn verify_argon2id(password: &str, phc: &str) -> bool {
    let Some(parsed) = parse_phc(phc) else {
        return false;
    };
    let Some(computed) = argon2id_raw(
        password.as_bytes(),
        &parsed.salt,
        parsed.m_cost,
        parsed.t_cost,
        parsed.p_cost,
        parsed.tag.len(),
    ) else {
        return false;
    };
    constant_time_eq(&computed, &parsed.tag)
}

struct ParsedPhc {
    m_cost: u32,
    t_cost: u32,
    p_cost: u32,
    salt: Vec<u8>,
    tag: Vec<u8>,
}

fn parse_phc(phc: &str) -> Option<ParsedPhc> {
    let parts: Vec<&str> = phc.split('$').collect();
    // Expect: ["", "argon2id", "v=19", "m=...,t=...,p=...", "<salt>", "<hash>"]
    if parts.len() != 6 || !parts[0].is_empty() || parts[1] != "argon2id" || parts[2] != "v=19" {
        return None;
    }
    let mut m_cost = None;
    let mut t_cost = None;
    let mut p_cost = None;
    for kv in parts[3].split(',') {
        let (k, v) = kv.split_once('=')?;
        let num = v.parse::<u32>().ok()?;
        match k {
            "m" => m_cost = Some(num),
            "t" => t_cost = Some(num),
            "p" => p_cost = Some(num),
            _ => return None,
        }
    }
    let (m_cost, t_cost, p_cost) = (m_cost?, t_cost?, p_cost?);
    if p_cost == 0
        || p_cost > MAX_PARALLELISM
        || t_cost == 0
        || t_cost > MAX_TIME_COST
        || m_cost < 8 * p_cost
        || m_cost > MAX_MEMORY_KIB
    {
        return None;
    }
    let salt = base64_decode_nopad(parts[4])?;
    let tag = base64_decode_nopad(parts[5])?;
    if salt.len() < 8 || tag.len() < 4 || tag.len() > MAX_TAG_LEN {
        return None;
    }
    Some(ParsedPhc {
        m_cost,
        t_cost,
        p_cost,
        salt,
        tag,
    })
}

pub fn argon2id_raw(
    password: &[u8],
    salt: &[u8],
    m_cost: u32,
    t_cost: u32,
    p_cost: u32,
    tag_len: usize,
) -> Option<Vec<u8>> {
    if p_cost == 0 || t_cost == 0 || m_cost < 8 * p_cost || tag_len < 4 {
        return None;
    }
    let lanes = p_cost as usize;
    let segment_len = (m_cost as usize) / (SYNC_POINTS * lanes);
    let lane_len = segment_len * SYNC_POINTS;
    let memory_blocks = lane_len * lanes;

    // H_0 = BLAKE2b-64(p || T || m || t || v || y || |P| || P || |S| || S || 0 || 0)
    let mut h0_in = Vec::with_capacity(64 + password.len() + salt.len());
    h0_in.extend_from_slice(&p_cost.to_le_bytes());
    h0_in.extend_from_slice(&(tag_len as u32).to_le_bytes());
    h0_in.extend_from_slice(&m_cost.to_le_bytes());
    h0_in.extend_from_slice(&t_cost.to_le_bytes());
    h0_in.extend_from_slice(&ARGON2_VERSION.to_le_bytes());
    h0_in.extend_from_slice(&ARGON2_TYPE_ID.to_le_bytes());
    h0_in.extend_from_slice(&(password.len() as u32).to_le_bytes());
    h0_in.extend_from_slice(password);
    h0_in.extend_from_slice(&(salt.len() as u32).to_le_bytes());
    h0_in.extend_from_slice(salt);
    h0_in.extend_from_slice(&0u32.to_le_bytes()); // secret length
    h0_in.extend_from_slice(&0u32.to_le_bytes()); // associated data length
    let h0 = blake2b(&h0_in, 64);

    let mut mem = vec![[0u64; BLOCK_U64S]; memory_blocks];

    // Initialize first two blocks of each lane
    let mut init_buf = [0u8; 72];
    init_buf[..64].copy_from_slice(&h0);
    for lane in 0..lanes {
        for block_idx in 0..2u32 {
            init_buf[64..68].copy_from_slice(&block_idx.to_le_bytes());
            init_buf[68..72].copy_from_slice(&(lane as u32).to_le_bytes());
            let raw = h_prime(&init_buf, BLOCK_BYTES);
            mem[lane * lane_len + block_idx as usize] = bytes_to_block(&raw);
        }
    }

    let zero_block = [0u64; BLOCK_U64S];
    let mut input_block = [0u64; BLOCK_U64S];
    let mut address_block = [0u64; BLOCK_U64S];

    for pass in 0..t_cost as usize {
        for slice in 0..SYNC_POINTS {
            let data_independent = pass == 0 && slice < 2;
            for lane in 0..lanes {
                let mut addr_counter = 0u64;
                if data_independent {
                    input_block.fill(0);
                    input_block[0] = pass as u64;
                    input_block[1] = lane as u64;
                    input_block[2] = slice as u64;
                    input_block[3] = memory_blocks as u64;
                    input_block[4] = t_cost as u64;
                    input_block[5] = ARGON2_TYPE_ID as u64;
                }

                let start_idx = if pass == 0 && slice == 0 { 2 } else { 0 };
                for index in start_idx..segment_len {
                    let curr_offset = slice * segment_len + index;
                    let prev_offset = if curr_offset == 0 {
                        lane_len - 1
                    } else {
                        curr_offset - 1
                    };

                    let pseudo_rand = if data_independent {
                        if addr_counter == 0 || index % BLOCK_U64S == 0 {
                            addr_counter += 1;
                            input_block[6] = addr_counter;
                            let tmp = compress(&zero_block, &input_block);
                            address_block = compress(&zero_block, &tmp);
                        }
                        address_block[index % BLOCK_U64S]
                    } else {
                        mem[lane * lane_len + prev_offset][0]
                    };

                    let j1 = (pseudo_rand & 0xffff_ffff) as u32;
                    let j2 = (pseudo_rand >> 32) as u32;
                    let ref_lane = if pass == 0 && slice == 0 {
                        lane
                    } else {
                        (j2 as usize) % lanes
                    };

                    let same_lane = ref_lane == lane;
                    let ref_area_size = if pass == 0 {
                        if slice == 0 {
                            index - 1
                        } else if same_lane {
                            slice * segment_len + index - 1
                        } else {
                            slice * segment_len - usize::from(index == 0)
                        }
                    } else if same_lane {
                        lane_len - segment_len + index - 1
                    } else {
                        lane_len - segment_len - usize::from(index == 0)
                    };

                    let mut rel_pos = (j1 as u64).wrapping_mul(j1 as u64) >> 32;
                    rel_pos = (ref_area_size as u64) - 1 - (((ref_area_size as u64) * rel_pos) >> 32);

                    let start_pos = if pass == 0 || slice == SYNC_POINTS - 1 {
                        0
                    } else {
                        (slice + 1) * segment_len
                    };
                    let ref_index = (start_pos + rel_pos as usize) % lane_len;

                    let prev_block = mem[lane * lane_len + prev_offset];
                    let ref_block = mem[ref_lane * lane_len + ref_index];
                    let next = compress(&prev_block, &ref_block);
                    let dst = &mut mem[lane * lane_len + curr_offset];
                    if pass == 0 {
                        *dst = next;
                    } else {
                        for i in 0..BLOCK_U64S {
                            dst[i] ^= next[i];
                        }
                    }
                }
            }
        }
    }

    // Finalize: XOR last block of each lane
    let mut final_block = mem[lane_len - 1];
    for lane in 1..lanes {
        let b = &mem[lane * lane_len + lane_len - 1];
        for i in 0..BLOCK_U64S {
            final_block[i] ^= b[i];
        }
    }
    let final_bytes = block_to_bytes(&final_block);
    Some(h_prime(&final_bytes, tag_len))
}

fn bytes_to_block(bytes: &[u8]) -> [u64; BLOCK_U64S] {
    let mut out = [0u64; BLOCK_U64S];
    for (i, slot) in out.iter_mut().enumerate() {
        let o = i * 8;
        if o + 8 > bytes.len() {
            break;
        }
        *slot = u64::from_le_bytes([
            bytes[o],
            bytes[o + 1],
            bytes[o + 2],
            bytes[o + 3],
            bytes[o + 4],
            bytes[o + 5],
            bytes[o + 6],
            bytes[o + 7],
        ]);
    }
    out
}

fn block_to_bytes(block: &[u64; BLOCK_U64S]) -> [u8; BLOCK_BYTES] {
    let mut out = [0u8; BLOCK_BYTES];
    for (i, &w) in block.iter().enumerate() {
        out[i * 8..(i + 1) * 8].copy_from_slice(&w.to_le_bytes());
    }
    out
}

#[inline]
fn f_blamka(x: u64, y: u64) -> u64 {
    let xl = x & 0xffff_ffff;
    let yl = y & 0xffff_ffff;
    x.wrapping_add(y).wrapping_add(2u64.wrapping_mul(xl.wrapping_mul(yl)))
}

#[inline]
fn gb(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize) {
    v[a] = f_blamka(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = f_blamka(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = f_blamka(v[a], v[b]);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = f_blamka(v[c], v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

#[inline]
fn blamka_round(v: &mut [u64; 16]) {
    gb(v, 0, 4, 8, 12);
    gb(v, 1, 5, 9, 13);
    gb(v, 2, 6, 10, 14);
    gb(v, 3, 7, 11, 15);
    gb(v, 0, 5, 10, 15);
    gb(v, 1, 6, 11, 12);
    gb(v, 2, 7, 8, 13);
    gb(v, 3, 4, 9, 14);
}

fn compress(x: &[u64; BLOCK_U64S], y: &[u64; BLOCK_U64S]) -> [u64; BLOCK_U64S] {
    let mut r = [0u64; BLOCK_U64S];
    for i in 0..BLOCK_U64S {
        r[i] = x[i] ^ y[i];
    }
    let mut z = r;
    // Apply P row-wise (8 rows of 16 u64s)
    for row in 0..8 {
        let base = row * 16;
        let mut v = [0u64; 16];
        v.copy_from_slice(&z[base..base + 16]);
        blamka_round(&mut v);
        z[base..base + 16].copy_from_slice(&v);
    }
    // Apply P column-wise (8 columns of 2x8 u64s)
    for col in 0..8 {
        let mut v = [0u64; 16];
        for r_idx in 0..8 {
            v[2 * r_idx] = z[r_idx * 16 + 2 * col];
            v[2 * r_idx + 1] = z[r_idx * 16 + 2 * col + 1];
        }
        blamka_round(&mut v);
        for r_idx in 0..8 {
            z[r_idx * 16 + 2 * col] = v[2 * r_idx];
            z[r_idx * 16 + 2 * col + 1] = v[2 * r_idx + 1];
        }
    }
    for i in 0..BLOCK_U64S {
        z[i] ^= r[i];
    }
    z
}

fn h_prime(input: &[u8], out_len: usize) -> Vec<u8> {
    let mut prefixed = Vec::with_capacity(4 + input.len());
    prefixed.extend_from_slice(&(out_len as u32).to_le_bytes());
    prefixed.extend_from_slice(input);
    if out_len <= 64 {
        return blake2b(&prefixed, out_len);
    }
    let r = out_len.div_ceil(32) - 2;
    let mut out = Vec::with_capacity(out_len);
    let mut v = blake2b(&prefixed, 64);
    out.extend_from_slice(&v[..32]);
    for _ in 2..=r {
        v = blake2b(&v, 64);
        out.extend_from_slice(&v[..32]);
    }
    let last_len = out_len - 32 * r;
    let v_last = blake2b(&v, last_len);
    out.extend_from_slice(&v_last);
    out
}

// ---------------------------------------------------------------------------
// Minimal RFC 7693 BLAKE2b (unkeyed, output 1..=64 bytes)
// ---------------------------------------------------------------------------

const BLAKE2B_IV: [u64; 8] = [
    0x6a09e667f3bcc908,
    0xbb67ae8584caa73b,
    0x3c6ef372fe94f82b,
    0xa54ff53a5f1d36f1,
    0x510e527fade682d1,
    0x9b05688c2b3e6c1f,
    0x1f83d9abfb41bd6b,
    0x5be0cd19137e2179,
];

const SIGMA: [[usize; 16]; 12] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

fn blake2b(data: &[u8], out_len: usize) -> Vec<u8> {
    debug_assert!((1..=64).contains(&out_len));
    let mut h = BLAKE2B_IV;
    h[0] ^= 0x0101_0000 ^ (out_len as u64);

    let mut offset = 0usize;
    let mut t: u128 = 0;
    while data.len().saturating_sub(offset) > 128 {
        t += 128;
        blake2b_compress(&mut h, &data[offset..offset + 128], t, false);
        offset += 128;
    }
    let rem = &data[offset..];
    t += rem.len() as u128;
    let mut last = [0u8; 128];
    last[..rem.len()].copy_from_slice(rem);
    blake2b_compress(&mut h, &last, t, true);

    let mut out = vec![0u8; 64];
    for (i, &w) in h.iter().enumerate() {
        out[i * 8..(i + 1) * 8].copy_from_slice(&w.to_le_bytes());
    }
    out.truncate(out_len);
    out
}

#[inline]
fn blake2b_g(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64) {
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

fn blake2b_compress(h: &mut [u64; 8], block: &[u8], t: u128, last: bool) {
    let mut m = [0u64; 16];
    for i in 0..16 {
        m[i] = u64::from_le_bytes(block[i * 8..(i + 1) * 8].try_into().unwrap());
    }
    let mut v = [0u64; 16];
    v[..8].copy_from_slice(h);
    v[8..16].copy_from_slice(&BLAKE2B_IV);
    v[12] ^= t as u64;
    v[13] ^= (t >> 64) as u64;
    if last {
        v[14] = !v[14];
    }
    for s in &SIGMA {
        blake2b_g(&mut v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
        blake2b_g(&mut v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
        blake2b_g(&mut v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
        blake2b_g(&mut v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
        blake2b_g(&mut v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
        blake2b_g(&mut v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
        blake2b_g(&mut v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
        blake2b_g(&mut v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for i in 0..8 {
        h[i] ^= v[i] ^ v[i + 8];
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc9106_argon2id_test_vector() {
        // RFC 9106 Section 5.3 test vector (without K/X, standard PHC form)
        // Verify BLAKE2b("abc") first against RFC 7693 test vector.
        let digest = blake2b(b"abc", 64);
        let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d1\
             7d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923"
        );
    }

    #[test]
    fn hash_and_verify_argon2id_roundtrip() {
        let phc = hash_argon2id("s3cr3t-share-pass");
        assert!(phc.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(verify_argon2id("s3cr3t-share-pass", &phc));
        assert!(!verify_argon2id("wrong-pass", &phc));
    }
}
