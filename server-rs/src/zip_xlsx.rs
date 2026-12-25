//! Zero-dependency streaming ZIP writer (`STORE`) and 5-sheet OOXML `.xlsx` builder
//! for v2.7 settlement and timesheet archive exports.

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

const ZIP_LOCAL_HEADER_SIG: u32 = 0x0403_4b50;
const ZIP_DATA_DESC_SIG: u32 = 0x0807_4b50;
const ZIP_CENTRAL_HEADER_SIG: u32 = 0x0201_4b50;
const ZIP_EOCD_SIG: u32 = 0x0605_4b50;
const ZIP_VERSION_NEEDED: u16 = 20;
const ZIP_METHOD_STORE: u16 = 0;
const ZIP_FLAG_UTF8: u16 = 0x0800;
const ZIP_FLAG_DATA_DESC: u16 = 0x0008;

/// Standard IEEE 802.3 CRC-32 (polynomial 0xEDB88320).
struct Crc32 {
    state: u32,
}

impl Crc32 {
    fn new() -> Self {
        Self { state: 0xFFFF_FFFF }
    }

    fn update(&mut self, data: &[u8]) {
        let mut crc = self.state;
        for &b in data {
            crc ^= u32::from(b);
            for _ in 0..8 {
                let mask = (crc & 1).wrapping_neg();
                crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
            }
        }
        self.state = crc;
    }

    fn finalize(self) -> u32 {
        !self.state
    }
}

fn crc32_bytes(data: &[u8]) -> u32 {
    let mut c = Crc32::new();
    c.update(data);
    c.finalize()
}

struct CentralEntry {
    name: Vec<u8>,
    flags: u16,
    crc32: u32,
    size: u32,
    local_offset: u32,
    dos_time: u16,
    dos_date: u16,
}

/// Forward-only streaming ZIP writer that emits `STORE` entries directly to `W`
/// without buffering large disk files in memory.
pub struct ZipStreamWriter<W: Write> {
    out: W,
    written: u64,
    entries: Vec<CentralEntry>,
    dos_time: u16,
    dos_date: u16,
}

impl<W: Write> ZipStreamWriter<W> {
    pub fn new(out: W) -> Self {
        // Default DOS timestamp: 2026-01-01 00:00:00 (valid across all ZIP readers).
        Self {
            out,
            written: 0,
            entries: Vec::new(),
            dos_time: 0,
            dos_date: ((2026u16 - 1980) << 9) | (1 << 5) | 1,
        }
    }

    fn write_all_counted(&mut self, buf: &[u8]) -> io::Result<()> {
        self.out.write_all(buf)?;
        self.written += buf.len() as u64;
        Ok(())
    }

    /// Writes an in-memory entry with exact CRC-32 and length in the local header
    /// (no data descriptor — maximal compatibility for `.xlsx` and small text files).
    pub fn add_bytes(&mut self, name: &str, data: &[u8]) -> io::Result<()> {
        let name_bytes = name.as_bytes().to_vec();
        let size = u32::try_from(data.len())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip entry > 4GiB"))?;
        let local_offset = u32::try_from(self.written)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip offset > 4GiB"))?;
        let crc = crc32_bytes(data);
        let flags = ZIP_FLAG_UTF8;

        let mut hdr = Vec::with_capacity(30 + name_bytes.len());
        hdr.extend_from_slice(&ZIP_LOCAL_HEADER_SIG.to_le_bytes());
        hdr.extend_from_slice(&ZIP_VERSION_NEEDED.to_le_bytes());
        hdr.extend_from_slice(&flags.to_le_bytes());
        hdr.extend_from_slice(&ZIP_METHOD_STORE.to_le_bytes());
        hdr.extend_from_slice(&self.dos_time.to_le_bytes());
        hdr.extend_from_slice(&self.dos_date.to_le_bytes());
        hdr.extend_from_slice(&crc.to_le_bytes());
        hdr.extend_from_slice(&size.to_le_bytes());
        hdr.extend_from_slice(&size.to_le_bytes());
        hdr.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        hdr.extend_from_slice(&0u16.to_le_bytes()); // extra len
        hdr.extend_from_slice(&name_bytes);

        self.write_all_counted(&hdr)?;
        self.write_all_counted(data)?;

        self.entries.push(CentralEntry {
            name: name_bytes,
            flags,
            crc32: crc,
            size,
            local_offset,
            dos_time: self.dos_time,
            dos_date: self.dos_date,
        });
        Ok(())
    }

    /// Streams a file from disk into the ZIP using `STORE` + bit-3 data descriptor
    /// in 64 KiB chunks so large receipts/attachments never bloat RAM.
    pub fn add_file_from_path(&mut self, name: &str, path: &Path) -> io::Result<()> {
        let mut file = File::open(path)?;
        let name_bytes = name.as_bytes().to_vec();
        let local_offset = u32::try_from(self.written)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip offset > 4GiB"))?;
        let flags = ZIP_FLAG_UTF8 | ZIP_FLAG_DATA_DESC;

        let mut hdr = Vec::with_capacity(30 + name_bytes.len());
        hdr.extend_from_slice(&ZIP_LOCAL_HEADER_SIG.to_le_bytes());
        hdr.extend_from_slice(&ZIP_VERSION_NEEDED.to_le_bytes());
        hdr.extend_from_slice(&flags.to_le_bytes());
        hdr.extend_from_slice(&ZIP_METHOD_STORE.to_le_bytes());
        hdr.extend_from_slice(&self.dos_time.to_le_bytes());
        hdr.extend_from_slice(&self.dos_date.to_le_bytes());
        hdr.extend_from_slice(&0u32.to_le_bytes()); // crc in data descriptor
        hdr.extend_from_slice(&0u32.to_le_bytes()); // comp size in data descriptor
        hdr.extend_from_slice(&0u32.to_le_bytes()); // uncomp size in data descriptor
        hdr.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        hdr.extend_from_slice(&0u16.to_le_bytes());
        hdr.extend_from_slice(&name_bytes);
        self.write_all_counted(&hdr)?;

        let mut crc = Crc32::new();
        let mut total: u64 = 0;
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            crc.update(&buf[..n]);
            self.write_all_counted(&buf[..n])?;
            total += n as u64;
        }
        let size = u32::try_from(total)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip entry > 4GiB"))?;
        let crc_val = crc.finalize();

        let mut dd = [0u8; 16];
        dd[0..4].copy_from_slice(&ZIP_DATA_DESC_SIG.to_le_bytes());
        dd[4..8].copy_from_slice(&crc_val.to_le_bytes());
        dd[8..12].copy_from_slice(&size.to_le_bytes());
        dd[12..16].copy_from_slice(&size.to_le_bytes());
        self.write_all_counted(&dd)?;

        self.entries.push(CentralEntry {
            name: name_bytes,
            flags,
            crc32: crc_val,
            size,
            local_offset,
            dos_time: self.dos_time,
            dos_date: self.dos_date,
        });
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<W> {
        let cd_offset = u32::try_from(self.written)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip cd offset > 4GiB"))?;
        let cd_start = self.written;

        for e in &self.entries {
            let mut ch = Vec::with_capacity(46 + e.name.len());
            ch.extend_from_slice(&ZIP_CENTRAL_HEADER_SIG.to_le_bytes());
            ch.extend_from_slice(&ZIP_VERSION_NEEDED.to_le_bytes()); // version made by
            ch.extend_from_slice(&ZIP_VERSION_NEEDED.to_le_bytes()); // version needed
            ch.extend_from_slice(&e.flags.to_le_bytes());
            ch.extend_from_slice(&ZIP_METHOD_STORE.to_le_bytes());
            ch.extend_from_slice(&e.dos_time.to_le_bytes());
            ch.extend_from_slice(&e.dos_date.to_le_bytes());
            ch.extend_from_slice(&e.crc32.to_le_bytes());
            ch.extend_from_slice(&e.size.to_le_bytes());
            ch.extend_from_slice(&e.size.to_le_bytes());
            ch.extend_from_slice(&(e.name.len() as u16).to_le_bytes());
            ch.extend_from_slice(&0u16.to_le_bytes()); // extra len
            ch.extend_from_slice(&0u16.to_le_bytes()); // comment len
            ch.extend_from_slice(&0u16.to_le_bytes()); // disk start
            ch.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
            ch.extend_from_slice(&0u32.to_le_bytes()); // external attrs
            ch.extend_from_slice(&e.local_offset.to_le_bytes());
            ch.extend_from_slice(&e.name);
            self.out.write_all(&ch)?;
            self.written += ch.len() as u64;
        }

        let cd_size = u32::try_from(self.written - cd_start)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "zip cd > 4GiB"))?;
        let count = u16::try_from(self.entries.len())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "too many zip entries"))?;

        let mut eocd = [0u8; 22];
        eocd[0..4].copy_from_slice(&ZIP_EOCD_SIG.to_le_bytes());
        eocd[4..6].copy_from_slice(&0u16.to_le_bytes());
        eocd[6..8].copy_from_slice(&0u16.to_le_bytes());
        eocd[8..10].copy_from_slice(&count.to_le_bytes());
        eocd[10..12].copy_from_slice(&count.to_le_bytes());
        eocd[12..16].copy_from_slice(&cd_size.to_le_bytes());
        eocd[16..20].copy_from_slice(&cd_offset.to_le_bytes());
        eocd[20..22].copy_from_slice(&0u16.to_le_bytes());
        self.out.write_all(&eocd)?;
        self.out.flush()?;
        Ok(self.out)
    }
}

/// Cell value for OOXML worksheet generation.
#[derive(Debug, Clone)]
pub enum XlsxCell {
    Text(String),
    Number(f64),
    Int(i64),
    Empty,
}

impl XlsxCell {
    pub fn text(s: impl Into<String>) -> Self {
        Self::Text(s.into())
    }
}

pub struct XlsxSheet {
    pub name: String,
    pub rows: Vec<Vec<XlsxCell>>,
}

/// Guard against spreadsheet formula injection on user-supplied text cells.
fn sanitize_spreadsheet_text(raw: &str) -> String {
    let needs_prefix = raw
        .chars()
        .next()
        .is_some_and(|c| matches!(c, '=' | '+' | '-' | '@' | '\t' | '\r'));
    let cleaned: String = raw
        .chars()
        .filter(|&c| {
            // Strip illegal XML 1.0 control characters (keep tab/LF/CR).
            matches!(c, '\t' | '\n' | '\r') || c >= ' '
        })
        .collect();
    if needs_prefix {
        format!("'{cleaned}")
    } else {
        cleaned
    }
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(c),
        }
    }
    out
}

fn col_letter(mut col_1based: usize) -> String {
    let mut chars = Vec::new();
    while col_1based > 0 {
        let rem = (col_1based - 1) % 26;
        chars.push((b'A' + rem as u8) as char);
        col_1based = (col_1based - 1) / 26;
    }
    chars.into_iter().rev().collect()
}

fn build_worksheet_xml(rows: &[Vec<XlsxCell>]) -> Vec<u8> {
    let mut xml = String::with_capacity(1024 + rows.len() * 128);
    xml.push_str(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
    );
    for (r_idx, row) in rows.iter().enumerate() {
        let r_num = r_idx + 1;
        let is_header = r_idx == 0;
        xml.push_str(&format!("<row r=\"{r_num}\">"));
        for (c_idx, cell) in row.iter().enumerate() {
            let cell_ref = format!("{}{r_num}", col_letter(c_idx + 1));
            let style_attr = if is_header { " s=\"1\"" } else { "" };
            match cell {
                XlsxCell::Empty => {}
                XlsxCell::Int(n) => {
                    xml.push_str(&format!("<c r=\"{cell_ref}\"{style_attr}><v>{n}</v></c>"));
                }
                XlsxCell::Number(v) => {
                    if v.is_finite() {
                        xml.push_str(&format!("<c r=\"{cell_ref}\"{style_attr}><v>{v}</v></c>"));
                    }
                }
                XlsxCell::Text(s) => {
                    let safe = xml_escape(&sanitize_spreadsheet_text(s));
                    xml.push_str(&format!(
                        "<c r=\"{cell_ref}\"{style_attr} t=\"inlineStr\"><is><t xml:space=\"preserve\">{safe}</t></is></c>"
                    ));
                }
            }
        }
        xml.push_str("</row>");
    }
    xml.push_str("</sheetData></worksheet>");
    xml.into_bytes()
}

/// Builds a standards-compliant OOXML `.xlsx` archive in memory from the provided sheets.
pub fn build_xlsx(sheets: &[XlsxSheet]) -> io::Result<Vec<u8>> {
    let mut buf = Vec::with_capacity(16 * 1024);
    let mut zip = ZipStreamWriter::new(&mut buf);

    let mut content_types = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#,
    );
    let mut wb_sheets = String::new();
    let mut wb_rels = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>"#,
    );

    for (i, sheet) in sheets.iter().enumerate() {
        let idx = i + 1;
        content_types.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        ));
        wb_sheets.push_str(&format!(
            r#"<sheet name="{}" sheetId="{idx}" r:id="rId{idx}"/>"#,
            xml_escape(&sheet.name)
        ));
        wb_rels.push_str(&format!(
            r#"<Relationship Id="rId{idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{idx}.xml"/>"#
        ));
    }
    content_types.push_str("</Types>");
    wb_rels.push_str("</Relationships>");

    let root_rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;
    let workbook = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>{wb_sheets}</sheets></workbook>"#
    );
    let styles = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>"#;

    zip.add_bytes("[Content_Types].xml", content_types.as_bytes())?;
    zip.add_bytes("_rels/.rels", root_rels.as_bytes())?;
    zip.add_bytes("xl/workbook.xml", workbook.as_bytes())?;
    zip.add_bytes("xl/_rels/workbook.xml.rels", wb_rels.as_bytes())?;
    zip.add_bytes("xl/styles.xml", styles.as_bytes())?;

    for (i, sheet) in sheets.iter().enumerate() {
        let xml = build_worksheet_xml(&sheet.rows);
        zip.add_bytes(&format!("xl/worksheets/sheet{}.xml", i + 1), &xml)?;
    }

    zip.finish()?;
    Ok(buf)
}

/// Maps MIME type or magic bytes to a clean archive file extension.
pub fn extension_for_file(mime: &str, bytes_prefix: Option<&[u8]>) -> &'static str {
    if let Some(b) = bytes_prefix {
        if b.len() >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF {
            return ".jpg";
        }
        if b.len() >= 8 && &b[0..8] == b"\x89PNG\r\n\x1a\n" {
            return ".png";
        }
        if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
            return ".webp";
        }
        if b.len() >= 5 && &b[0..5] == b"%PDF-" {
            return ".pdf";
        }
        if b.len() >= 6 && (&b[0..6] == b"GIF87a" || &b[0..6] == b"GIF89a") {
            return ".gif";
        }
        if b.len() >= 2 && &b[0..2] == b"BM" {
            return ".bmp";
        }
        if b.len() >= 12 && &b[4..8] == b"ftyp" {
            let brand = &b[8..12];
            if brand == b"avif" || brand == b"avis" {
                return ".avif";
            }
            if matches!(brand, b"heic" | b"heix" | b"hevc" | b"hevx") {
                return ".heic";
            }
            if matches!(brand, b"mif1" | b"msf1" | b"heif") {
                return ".heif";
            }
        }
    }
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => ".jpg",
        "image/png" => ".png",
        "image/webp" => ".webp",
        "image/heic" => ".heic",
        "image/heif" => ".heif",
        "image/avif" => ".avif",
        "image/gif" => ".gif",
        "image/bmp" => ".bmp",
        "application/pdf" => ".pdf",
        _ => ".bin",
    }
}

/// Converts a 0-based index into Excel-style lowercase letters (`0 -> a`, `25 -> z`, `26 -> aa`).
pub fn letter_suffix(mut idx: usize) -> String {
    let mut out = Vec::new();
    loop {
        out.push((b'a' + (idx % 26) as u8) as char);
        if idx < 26 {
            break;
        }
        idx = idx / 26 - 1;
    }
    out.into_iter().rev().collect()
}


/// Sanitize a worksheet name for Excel (max 31 chars, no `\ / ? * [ ] :`, no leading/trailing `'`,
/// case-insensitively deduplicated against `used_lower`).
pub fn sanitize_excel_sheet_name(raw: &str, used_lower: &mut std::collections::BTreeSet<String>) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '\\' | '/' | '?' | '*' | '[' | ']' | ':') || (c as u32) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('\'').trim();
    let base: String = if trimmed.is_empty() {
        "成员".to_string()
    } else {
        trimmed.chars().take(31).collect()
    };
    let base = base.trim_matches('\'').trim().to_string();
    let base = if base.is_empty() {
        "成员".to_string()
    } else {
        base
    };

    let lower = base.to_lowercase();
    if used_lower.insert(lower) {
        return base;
    }
    for n in 2usize.. {
        let suffix = format!(" ({n})");
        let max_prefix = 31usize.saturating_sub(suffix.chars().count());
        let prefix: String = base.chars().take(max_prefix).collect();
        let prefix = prefix.trim_end_matches('\'').trim_end();
        let candidate = format!("{prefix}{suffix}");
        let cand_lower = candidate.to_lowercase();
        if used_lower.insert(cand_lower) {
            return candidate;
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_standard_check_vector() {
        assert_eq!(crc32_bytes(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn build_xlsx_produces_valid_zip_with_five_sheets() {
        let sheets = vec![
            XlsxSheet {
                name: "结算总表".into(),
                rows: vec![
                    vec![XlsxCell::text("成员"), XlsxCell::text("正常工时")],
                    vec![XlsxCell::text("=SUM(A1)"), XlsxCell::Number(7.5)],
                ],
            },
            XlsxSheet {
                name: "项目明细".into(),
                rows: vec![],
            },
            XlsxSheet {
                name: "每日明细".into(),
                rows: vec![],
            },
            XlsxSheet {
                name: "时段明细".into(),
                rows: vec![],
            },
            XlsxSheet {
                name: "报销明细".into(),
                rows: vec![],
            },
        ];
        let xlsx = build_xlsx(&sheets).expect("xlsx");
        assert_eq!(&xlsx[0..4], b"PK\x03\x04");
        let text = String::from_utf8_lossy(&xlsx);
        assert!(text.contains("xl/worksheets/sheet5.xml"));
        assert!(text.contains("&apos;=SUM(A1)"));
        assert!(text.contains("结算总表"));
    }

    #[test]
    fn letter_suffix_handles_multi_letter_indices() {
        assert_eq!(letter_suffix(0), "a");
        assert_eq!(letter_suffix(1), "b");
        assert_eq!(letter_suffix(25), "z");
        assert_eq!(letter_suffix(26), "aa");
    }

    #[test]
    fn sanitizes_and_deduplicates_excel_sheet_names() {
        let mut used = std::collections::BTreeSet::new();
        used.insert("汇总".to_lowercase());
        assert_eq!(sanitize_excel_sheet_name("Alice/Bob:Test?*[]", &mut used), "Alice_Bob_Test____");
        assert_eq!(sanitize_excel_sheet_name("汇总", &mut used), "汇总 (2)");
        assert_eq!(sanitize_excel_sheet_name("汇总", &mut used), "汇总 (3)");
        let long = "VeryLongMemberDisplayNameExceedingThirtyOneCharacters";
        let s1 = sanitize_excel_sheet_name(long, &mut used);
        let s2 = sanitize_excel_sheet_name(long, &mut used);
        assert!(s1.chars().count() <= 31);
        assert!(s2.chars().count() <= 31);
        assert_ne!(s1.to_lowercase(), s2.to_lowercase());
        assert_eq!(sanitize_excel_sheet_name("", &mut used), "成员");
    }
}
