//! Pure-Rust UTC ISO-8601, local-date, and IANA timezone (TZif) helpers.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_LEDGER_TZ: &str = "Europe/London";

pub fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn now_iso() -> String {
    format_iso(now_unix_secs())
}

pub fn now_iso_millis() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let secs = dur.as_secs() as i64;
    let millis = dur.subsec_millis();
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let h = sod / 3600;
    let m = (sod % 3600) / 60;
    let s = sod % 60;
    let (y, mo, d) = civil_from_days(days);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}.{millis:03}Z")
}

pub fn now_iso_minute() -> String {
    format_iso_minute(now_unix_secs())
}

pub fn floor_minute(unix_secs: i64) -> i64 {
    unix_secs - unix_secs.rem_euclid(60)
}

pub fn format_iso_minute(unix_secs: i64) -> String {
    format_iso(floor_minute(unix_secs))
}

pub fn format_iso(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(86_400);
    let sod = unix_secs.rem_euclid(86_400);
    let h = sod / 3600;
    let m = (sod % 3600) / 60;
    let s = sod % 60;
    let (y, mo, d) = civil_from_days(days);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

/// Howard Hinnant's algorithm: days since 1970-01-01 -> (year, month 1..=12, day 1..=31).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y, m as u32, d as u32)
}

/// Parse `YYYY-MM-DDTHH:MM:SS(.fff)?Z` into Unix seconds.
pub fn parse_iso_unix(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || (b[10] != b'T' && b[10] != b' ') {
        return None;
    }
    let y: i64 = s.get(0..4)?.parse().ok()?;
    let mo: i64 = s.get(5..7)?.parse().ok()?;
    let d: i64 = s.get(8..10)?.parse().ok()?;
    let h: i64 = s.get(11..13)?.parse().ok()?;
    let mi: i64 = s.get(14..16)?.parse().ok()?;
    let sec: i64 = s.get(17..19)?.parse().ok()?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || sec > 59 {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    let (cy, cmo, cd) = civil_from_days(days);
    if cy != y || cmo as i64 != mo || cd as i64 != d {
        return None;
    }
    Some(days * 86_400 + h * 3600 + mi * 60 + sec)
}

/// Parse a strict UTC ISO-8601 timestamp (ending in `Z`) and floor to the minute.
pub fn parse_utc_iso_to_minute(s: &str) -> Option<(i64, String)> {
    if !s.ends_with('Z') {
        return None;
    }
    let secs = parse_iso_unix(s)?;
    let floored = floor_minute(secs);
    Some((floored, format_iso(floored)))
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parse `YYYY-MM-DD` into days since 1970-01-01, verifying calendar validity.
pub fn date_to_days(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = s.get(0..4)?.parse().ok()?;
    let mo: i64 = s.get(5..7)?.parse().ok()?;
    let d: i64 = s.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let days = days_from_civil(y, mo, d);
    let (cy, cmo, cd) = civil_from_days(days);
    if cy != y || cmo as i64 != mo || cd as i64 != d {
        return None;
    }
    Some(days)
}

pub fn is_valid_date(s: &str) -> bool {
    date_to_days(s).is_some()
}

pub fn days_to_date(days: i64) -> String {
    let (y, mo, d) = civil_from_days(days);
    format!("{y:04}-{mo:02}-{d:02}")
}

pub fn add_days(date: &str, delta: i64) -> Option<String> {
    Some(days_to_date(date_to_days(date)? + delta))
}

/// Inclusive day count between `from` and `to` (1 when equal).
pub fn day_span(from: &str, to: &str) -> Option<i64> {
    let a = date_to_days(from)?;
    let b = date_to_days(to)?;
    Some(b - a + 1)
}

/// List of supported IANA `Area/Location` timezones from `/usr/share/zoneinfo/zone1970.tab`
/// (with a built-in fallback list when tzdata is unavailable).
pub fn supported_timezones() -> &'static [String] {
    static LIST: OnceLock<Vec<String>> = OnceLock::new();
    LIST.get_or_init(|| {
        let mut set = BTreeSet::new();
        if let Ok(text) = fs::read_to_string("/usr/share/zoneinfo/zone1970.tab") {
            for line in text.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                let mut parts = trimmed.split('\t');
                let _cc = parts.next();
                let _coords = parts.next();
                if let Some(tz) = parts.next() {
                    if tz.contains('/') && !tz.starts_with("Etc/") && tz.len() <= 64 {
                        set.insert(tz.to_string());
                    }
                }
            }
        }
        if set.is_empty() {
            for tz in [
                "Africa/Cairo",
                "Africa/Johannesburg",
                "America/Chicago",
                "America/Denver",
                "America/Los_Angeles",
                "America/New_York",
                "America/Sao_Paulo",
                "America/Toronto",
                "Asia/Bangkok",
                "Asia/Dubai",
                "Asia/Hong_Kong",
                "Asia/Karachi",
                "Asia/Kolkata",
                "Asia/Seoul",
                "Asia/Shanghai",
                "Asia/Singapore",
                "Asia/Tokyo",
                "Australia/Melbourne",
                "Australia/Sydney",
                "Europe/Amsterdam",
                "Europe/Berlin",
                "Europe/Dublin",
                "Europe/London",
                "Europe/Madrid",
                "Europe/Paris",
                "Europe/Rome",
                "Europe/Zurich",
                "Pacific/Auckland",
            ] {
                set.insert(tz.to_string());
            }
        }
        set.into_iter().collect()
    })
}

/// Canonical IANA timezone check matching contract §5.6: non-empty, <= 64 chars, contains `/`,
/// not `Etc/*`, and present in `supported_timezones()`.
pub fn is_valid_iana_timezone(tz: &str) -> bool {
    if tz.is_empty() || tz.chars().count() > 64 || !tz.contains('/') || tz.starts_with("Etc/") {
        return false;
    }
    supported_timezones().binary_search(&tz.to_string()).is_ok()
}

/// User profile timezone check (allows `UTC` in addition to IANA `Area/Location` names).
pub fn is_valid_user_timezone(tz: &str) -> bool {
    if tz == "UTC" {
        return true;
    }
    is_valid_iana_timezone(tz)
}

/// Read UTC offset in seconds for `tz` at `unix_secs` using `/usr/share/zoneinfo/<tz>` (TZif v1/v2/v3).
/// Returns 0 (UTC) if the zoneinfo file cannot be read or parsed.
pub fn tz_offset_secs_at(tz: &str, unix_secs: i64) -> i64 {
    if tz == "UTC" || tz.contains("..") || tz.starts_with('/') {
        return 0;
    }
    let path = Path::new("/usr/share/zoneinfo").join(tz);
    let Ok(bytes) = fs::read(&path) else {
        return 0;
    };
    parse_tzif_offset(&bytes, unix_secs).unwrap_or(0)
}

fn read_be_u32(b: &[u8], off: usize) -> Option<usize> {
    let arr: [u8; 4] = b.get(off..off + 4)?.try_into().ok()?;
    Some(u32::from_be_bytes(arr) as usize)
}

fn read_be_i32(b: &[u8], off: usize) -> Option<i32> {
    let arr: [u8; 4] = b.get(off..off + 4)?.try_into().ok()?;
    Some(i32::from_be_bytes(arr))
}

fn read_be_i64(b: &[u8], off: usize) -> Option<i64> {
    let arr: [u8; 8] = b.get(off..off + 8)?.try_into().ok()?;
    Some(i64::from_be_bytes(arr))
}

fn parse_tzif_offset(data: &[u8], unix_secs: i64) -> Option<i64> {
    if data.len() < 44 || &data[0..4] != b"TZif" {
        return None;
    }
    let version = data[4];
    let (hdr_off, is_64) = if version == b'2' || version == b'3' {
        // Skip v1 block to reach v2/v3 64-bit block.
        let isutcnt = read_be_u32(data, 20)?;
        let isstdcnt = read_be_u32(data, 24)?;
        let leapcnt = read_be_u32(data, 28)?;
        let timecnt = read_be_u32(data, 32)?;
        let typecnt = read_be_u32(data, 36)?;
        let charcnt = read_be_u32(data, 40)?;
        let v1_end = 44
            + timecnt * 4
            + timecnt
            + typecnt * 6
            + charcnt
            + leapcnt * 8
            + isstdcnt
            + isutcnt;
        if v1_end + 44 <= data.len() && &data[v1_end..v1_end + 4] == b"TZif" {
            (v1_end, true)
        } else {
            (0, false)
        }
    } else {
        (0, false)
    };

    let timecnt = read_be_u32(data, hdr_off + 32)?;
    let typecnt = read_be_u32(data, hdr_off + 36)?;
    if typecnt == 0 {
        return None;
    }
    let t_size = if is_64 { 8 } else { 4 };
    let times_off = hdr_off + 44;
    let types_idx_off = times_off + timecnt * t_size;
    let ttinfo_off = types_idx_off + timecnt;

    let mut chosen_type: usize = 0;
    for i in 0..timecnt {
        let t = if is_64 {
            read_be_i64(data, times_off + i * 8)?
        } else {
            read_be_i32(data, times_off + i * 4)? as i64
        };
        if t <= unix_secs {
            chosen_type = *data.get(types_idx_off + i)? as usize;
        } else {
            break;
        }
    }
    if chosen_type >= typecnt {
        return None;
    }
    let utoff = read_be_i32(data, ttinfo_off + chosen_type * 6)?;
    Some(utoff as i64)
}

/// UTC Unix timestamp of `YYYY-MM-DD 00:00:00` in `tz`.
pub fn local_midnight_utc(date: &str, tz: &str) -> Option<i64> {
    let utc_mid = date_to_days(date)? * 86_400;
    // Two-pass fixed-point iteration handles DST transitions accurately.
    let off1 = tz_offset_secs_at(tz, utc_mid);
    let cand = utc_mid - off1;
    let off2 = tz_offset_secs_at(tz, cand);
    Some(utc_mid - off2)
}

/// Ledger-local date `YYYY-MM-DD` for `unix_secs` in `tz`.
pub fn local_date_of(unix_secs: i64, tz: &str) -> String {
    let off = tz_offset_secs_at(tz, unix_secs);
    let local_days = (unix_secs + off).div_euclid(86_400);
    days_to_date(local_days)
}

/// Split a UTC interval `[start_secs, end_secs)` at real local midnights in `tz`,
/// returning `(local_date, minutes)` pairs.
pub fn slice_by_local_day(start_secs: i64, end_secs: i64, tz: &str) -> Vec<(String, i64)> {
    if end_secs <= start_secs {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut cur = start_secs;
    while cur < end_secs {
        let date = local_date_of(cur, tz);
        let next_date = match add_days(&date, 1) {
            Some(d) => d,
            None => break,
        };
        let next_mid = local_midnight_utc(&next_date, tz).unwrap_or(end_secs);
        let seg_end = if next_mid > cur && next_mid < end_secs {
            next_mid
        } else {
            end_secs
        };
        let mins = (seg_end - cur) / 60;
        if mins > 0 {
            out.push((date, mins));
        }
        if seg_end <= cur {
            break;
        }
        cur = seg_end;
    }
    out
}

/// ISO weekday (1 = Monday .. 7 = Sunday) for `days` since 1970-01-01 (Thursday).
pub fn iso_weekday(days: i64) -> u8 {
    ((days + 3).rem_euclid(7) + 1) as u8
}

/// UTC Unix timestamp of local wall-clock `(days, hour, minute)` in `tz`.
pub fn local_wall_to_utc(days: i64, hour: u32, minute: u32, tz: &str) -> i64 {
    let wall = days * 86_400 + (hour as i64) * 3600 + (minute as i64) * 60;
    let off1 = tz_offset_secs_at(tz, wall);
    let cand = wall - off1;
    let off2 = tz_offset_secs_at(tz, cand);
    wall - off2
}
