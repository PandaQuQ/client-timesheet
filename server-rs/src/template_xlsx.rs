//! Single-employee monthly timesheet `.xlsx` export based on the sanitized
//! `monthly-timesheet-template.xlsx` asset.
//!
//! Preserves 100% of the template's OOXML styles, merges, column widths, row heights,
//! and non-money formulas while leaving every money cell blank and injecting only
//! `F2` (displayName), `H2` (year), `J2` (month), and daily `C/D/E/F` rows (`9..=39`).

use std::collections::{BTreeMap, BTreeSet};
use std::io;

use ledger_store::Row;

use crate::state::{row_i64, row_str};
use crate::time::{add_days, local_date_of, parse_iso_unix, tz_offset_secs_at};
use crate::zip_xlsx::ZipStreamWriter;

pub const TEMPLATE_XLSX_BYTES: &[u8] = include_bytes!("../assets/monthly-timesheet-template.xlsx");

#[derive(Debug, Clone, PartialEq)]
pub struct TemplateDayRow {
    pub start_frac: f64,
    pub end_frac: f64,
    pub break_minutes: i64,
    pub special: Option<&'static str>,
}

#[derive(Debug, Clone)]
pub struct MonthlyTimesheetInput {
    pub display_name: String,
    pub year: i32,
    pub month: u32,
    pub days: BTreeMap<u32, TemplateDayRow>,
}

/// Parse `"YYYY-MM"` into `(year, month)`.
pub fn parse_year_month(raw: &str) -> Option<(i32, u32)> {
    let s = raw.trim();
    if s.len() != 7 || s.as_bytes()[4] != b'-' {
        return None;
    }
    let year: i32 = s[0..4].parse().ok()?;
    let month: u32 = s[5..7].parse().ok()?;
    if !(1970..=2100).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    Some((year, month))
}

/// Format `(year, month)` as `"YYYY-MM"`.
pub fn format_year_month(year: i32, month: u32) -> String {
    format!("{year:04}-{month:02}")
}

/// Enumerate all `(year, month)` pairs spanned by `[from_date, to_date]` (`YYYY-MM-DD`).
pub fn months_in_date_range(from_date: &str, to_date: &str) -> Vec<(i32, u32)> {
    let Some((mut y, mut m)) = from_date.get(0..7).and_then(parse_year_month) else {
        return Vec::new();
    };
    let Some((end_y, end_m)) = to_date.get(0..7).and_then(parse_year_month) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    while (y, m) <= (end_y, end_m) && out.len() < 120 {
        out.push((y, m));
        if m == 12 {
            y += 1;
            m = 1;
        } else {
            m += 1;
        }
    }
    out
}

/// Build a sanitized, collision-free filename `<safeDisplayName>-<YYYY-MM>.xlsx`.
pub fn safe_timesheet_filename(
    display_name: &str,
    year: i32,
    month: u32,
    used_lower: &mut BTreeSet<String>,
) -> String {
    let mut clean: String = display_name
        .trim()
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    clean = clean
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string();
    if clean.is_empty() {
        clean = "employee".into();
    }
    // Limit base name to 60 Unicode chars to stay well within ZIP/OS path limits.
    if clean.chars().count() > 60 {
        clean = clean.chars().take(60).collect();
    }
    let ym = format_year_month(year, month);
    let mut candidate = format!("{clean}-{ym}.xlsx");
    if used_lower.insert(candidate.to_ascii_lowercase()) {
        return candidate;
    }
    for n in 2..=9999 {
        candidate = format!("{clean}-{n}-{ym}.xlsx");
        if used_lower.insert(candidate.to_ascii_lowercase()) {
            return candidate;
        }
    }
    format!("employee-{ym}.xlsx")
}

/// Aggregate an employee's `closed` time entries for a specific `(year, month)`
/// in the given IANA timezone, grouped by local start date (`1..=31`).
pub fn aggregate_month_days(
    entries: &[&Row],
    tz: &str,
    year: i32,
    month: u32,
) -> BTreeMap<u32, TemplateDayRow> {
    let target_ym = format_year_month(year, month);
    // day -> (min_start_secs, max_end_secs, total_work_mins)
    let mut grouped: BTreeMap<u32, (i64, i64, i64)> = BTreeMap::new();

    for entry in entries {
        if row_str(entry, "status") != "closed" {
            continue;
        }
        let Some(start_secs) = parse_iso_unix(row_str(entry, "started_at")) else {
            continue;
        };
        let Some(end_secs) = parse_iso_unix(row_str(entry, "ended_at")) else {
            continue;
        };
        if end_secs <= start_secs {
            continue;
        }
        let start_date = local_date_of(start_secs, tz);
        if start_date.get(0..7) != Some(target_ym.as_str()) {
            continue;
        }
        let Ok(day) = start_date[8..10].parse::<u32>() else {
            continue;
        };
        if !(1..=31).contains(&day) {
            continue;
        }
        let work_mins = row_i64(entry, "duration_minutes")
            .filter(|&m| m > 0)
            .unwrap_or_else(|| ((end_secs - start_secs) / 60).max(0));
        grouped
            .entry(day)
            .and_modify(|(min_s, max_e, sum_m)| {
                if start_secs < *min_s {
                    *min_s = start_secs;
                }
                if end_secs > *max_e {
                    *max_e = end_secs;
                }
                *sum_m += work_mins;
            })
            .or_insert((start_secs, end_secs, work_mins));
    }

    let mut out = BTreeMap::new();
    for (day, (min_start, max_end, work_mins)) in grouped {
        let start_local_sod = (min_start + tz_offset_secs_at(tz, min_start)).rem_euclid(86_400);
        let end_local_sod = (max_end + tz_offset_secs_at(tz, max_end)).rem_euclid(86_400);
        let start_mins_of_day = start_local_sod / 60;
        let end_mins_of_day = end_local_sod / 60;
        let start_frac = (start_mins_of_day as f64) / 1440.0;
        let end_frac = (end_mins_of_day as f64) / 1440.0;

        let start_date = local_date_of(min_start, tz);
        let end_date = local_date_of(max_end, tz);
        let next_day = add_days(&start_date, 1);
        let is_overnight = next_day.as_deref() == Some(end_date.as_str())
            && end_frac < start_frac
            && (max_end - min_start) < 86_400;
        let special = if is_overnight { Some("跨夜") } else { None };
        let span_mins = ((end_frac - start_frac + if is_overnight { 1.0 } else { 0.0 }) * 1440.0)
            .round() as i64;
        let break_minutes = (span_mins - work_mins).max(0);

        out.insert(
            day,
            TemplateDayRow {
                start_frac,
                end_frac,
                break_minutes,
                special,
            },
        );
    }
    out
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if c.is_control() && c != '\n' && c != '\r' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

fn read_u16_le(buf: &[u8], off: usize) -> io::Result<u16> {
    let b: [u8; 2] = buf
        .get(off..off + 2)
        .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "zip u16"))?
        .try_into()
        .unwrap();
    Ok(u16::from_le_bytes(b))
}

fn read_u32_le(buf: &[u8], off: usize) -> io::Result<u32> {
    let b: [u8; 4] = buf
        .get(off..off + 4)
        .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "zip u32"))?
        .try_into()
        .unwrap();
    Ok(u32::from_le_bytes(b))
}

/// Parse a `ZIP_STORED` archive (our embedded template asset) into `(filename, bytes)`.
fn parse_stored_zip(bytes: &[u8]) -> io::Result<Vec<(String, Vec<u8>)>> {
    // Locate EOCD signature 0x06054b50 from the end.
    let eocd_off = (0..=bytes.len().saturating_sub(22))
        .rev()
        .find(|&i| bytes[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing zip EOCD"))?;
    let entry_count = usize::from(read_u16_le(bytes, eocd_off + 10)?);
    let cd_offset = read_u32_le(bytes, eocd_off + 16)? as usize;

    let mut pos = cd_offset;
    let mut entries = Vec::with_capacity(entry_count);
    for _ in 0..entry_count {
        if read_u32_le(bytes, pos)? != 0x0201_4b50 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "bad zip central header",
            ));
        }
        let method = read_u16_le(bytes, pos + 10)?;
        if method != 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "template zip must use STORE compression",
            ));
        }
        let comp_size = read_u32_le(bytes, pos + 20)? as usize;
        let name_len = usize::from(read_u16_le(bytes, pos + 28)?);
        let extra_len = usize::from(read_u16_le(bytes, pos + 30)?);
        let comment_len = usize::from(read_u16_le(bytes, pos + 32)?);
        let local_off = read_u32_le(bytes, pos + 42)? as usize;

        let name_bytes = bytes
            .get(pos + 46..pos + 46 + name_len)
            .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "zip name"))?;
        let name = String::from_utf8(name_bytes.to_vec())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "zip utf8 name"))?;

        if read_u32_le(bytes, local_off)? != 0x0403_4b50 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "bad zip local header",
            ));
        }
        let l_name_len = usize::from(read_u16_le(bytes, local_off + 26)?);
        let l_extra_len = usize::from(read_u16_le(bytes, local_off + 28)?);
        let data_start = local_off + 30 + l_name_len + l_extra_len;
        let data = bytes
            .get(data_start..data_start + comp_size)
            .ok_or_else(|| io::Error::new(io::ErrorKind::UnexpectedEof, "zip entry data"))?
            .to_vec();

        entries.push((name, data));
        pos += 46 + name_len + extra_len + comment_len;
    }
    Ok(entries)
}

fn replace_empty_cell(xml: &mut String, ref_name: &str, style_idx: &str, replacement: &str) {
    let needle = format!(r#"<c r="{ref_name}" s="{style_idx}"/>"#);
    if let Some(idx) = xml.find(&needle) {
        xml.replace_range(idx..idx + needle.len(), replacement);
    }
}

/// Fill the template worksheet XML for one employee-month.
fn fill_sheet_xml(template_xml: &str, input: &MonthlyTimesheetInput) -> String {
    let mut xml = template_xml.to_string();
    let escaped_name = xml_escape(&input.display_name);
    replace_empty_cell(
        &mut xml,
        "F2",
        "2",
        &format!(r#"<c r="F2" s="2" t="inlineStr"><is><t>{escaped_name}</t></is></c>"#),
    );
    replace_empty_cell(
        &mut xml,
        "H2",
        "3",
        &format!(r#"<c r="H2" s="3"><v>{}</v></c>"#, input.year),
    );
    replace_empty_cell(
        &mut xml,
        "J2",
        "3",
        &format!(r#"<c r="J2" s="3"><v>{}</v></c>"#, input.month),
    );

    for (&day, row) in &input.days {
        if !(1..=31).contains(&day) {
            continue;
        }
        let r = day + 8;
        replace_empty_cell(
            &mut xml,
            &format!("C{r}"),
            "9",
            &format!(r#"<c r="C{r}" s="9"><v>{:.10}</v></c>"#, row.start_frac),
        );
        replace_empty_cell(
            &mut xml,
            &format!("D{r}"),
            "9",
            &format!(r#"<c r="D{r}" s="9"><v>{:.10}</v></c>"#, row.end_frac),
        );
        if row.break_minutes > 0 {
            replace_empty_cell(
                &mut xml,
                &format!("E{r}"),
                "10",
                &format!(r#"<c r="E{r}" s="10"><v>{}</v></c>"#, row.break_minutes),
            );
        }
        if let Some(sp) = row.special {
            replace_empty_cell(
                &mut xml,
                &format!("F{r}"),
                "11",
                &format!(
                    r#"<c r="F{r}" s="11" t="inlineStr"><is><t>{}</t></is></c>"#,
                    xml_escape(sp)
                ),
            );
        }
    }
    xml
}

/// Render a single-employee monthly `.xlsx` directly from the sanitized template.
pub fn build_employee_monthly_xlsx(input: &MonthlyTimesheetInput) -> io::Result<Vec<u8>> {
    let entries = parse_stored_zip(TEMPLATE_XLSX_BYTES)?;
    let mut out = Vec::with_capacity(TEMPLATE_XLSX_BYTES.len() + 4096);
    {
        let mut zw = ZipStreamWriter::new(&mut out);
        for (name, data) in entries {
            if name == "xl/worksheets/sheet1.xml" {
                let xml = String::from_utf8(data)
                    .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "sheet1.xml utf8"))?;
                zw.add_bytes(&name, fill_sheet_xml(&xml, input).as_bytes())?;
            } else {
                zw.add_bytes(&name, &data)?;
            }
        }
        zw.finish()?;
    }
    Ok(out)
}

/// One employee template sheet inside a multi-sheet template workbook.
#[derive(Debug, Clone)]
pub struct TemplateSheetSpec {
    pub sheet_name: String,
    pub input: MonthlyTimesheetInput,
}

/// Cell of the plain appended worksheet (e.g. the reimbursement detail sheet).
#[derive(Debug, Clone)]
pub enum PlainCell {
    Text(String),
    Number(f64),
    Empty,
}

impl PlainCell {
    pub fn text(s: impl Into<String>) -> Self {
        Self::Text(s.into())
    }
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

/// Prefix text that spreadsheet apps could interpret as a formula.
fn guard_formula_text(raw: &str) -> String {
    let needs_prefix = raw
        .chars()
        .next()
        .is_some_and(|c| matches!(c, '=' | '+' | '-' | '@' | '\t' | '\r'));
    if needs_prefix {
        format!("'{raw}")
    } else {
        raw.to_string()
    }
}

/// Plain worksheet using only inline strings and the default style (no style index),
/// so the template's `xl/styles.xml` is reused untouched.
fn plain_sheet_xml(rows: &[Vec<PlainCell>]) -> String {
    let mut xml = String::with_capacity(1024 + rows.len() * 128);
    xml.push_str(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
    );
    for (r_idx, row) in rows.iter().enumerate() {
        let r_num = r_idx + 1;
        xml.push_str(&format!(r#"<row r="{r_num}">"#));
        for (c_idx, cell) in row.iter().enumerate() {
            let cell_ref = format!("{}{r_num}", col_letter(c_idx + 1));
            match cell {
                PlainCell::Empty => {}
                PlainCell::Number(v) if v.is_finite() => {
                    xml.push_str(&format!(r#"<c r="{cell_ref}"><v>{v}</v></c>"#));
                }
                PlainCell::Number(_) => {}
                PlainCell::Text(s) => {
                    let safe = xml_escape(&guard_formula_text(s));
                    xml.push_str(&format!(
                        r#"<c r="{cell_ref}" t="inlineStr"><is><t xml:space="preserve">{safe}</t></is></c>"#
                    ));
                }
            }
        }
        xml.push_str("</row>");
    }
    xml.push_str("</sheetData></worksheet>");
    xml
}

fn invalid(msg: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg)
}

fn utf8(data: Vec<u8>, what: &str) -> io::Result<String> {
    String::from_utf8(data).map_err(|_| invalid(what))
}

/// Give a cloned template sheet unique `xr:uid` values (`n` >= 2).
fn uniquify_uids(xml: &str, n: usize) -> String {
    let mut out = xml.to_string();
    for k in 1..=9u32 {
        let from = format!(r#"xr:uid="{{00000000-{k:04X}-0000-0000-000000000000}}""#);
        let to = format!(r#"xr:uid="{{{n:08X}-{k:04X}-0000-0000-000000000000}}""#);
        out = out.replace(&from, &to);
    }
    out
}

/// Build a workbook from the sanitized template that contains one filled template
/// sheet per `sheets` entry (in order) followed by one plain `extra` worksheet.
///
/// Every template sheet keeps the template's `A1:J42` layout, styles, merges,
/// widths, heights and non-money formulas, with all money cells left blank.
/// Only the first sheet keeps `tabSelected="1"`. Package parts
/// (`[Content_Types].xml`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`,
/// `docProps/app.xml`) are rewritten so every sheet is declared exactly once.
pub fn build_template_workbook_with_extra_sheet(
    sheets: &[TemplateSheetSpec],
    extra_sheet_name: &str,
    extra_rows: &[Vec<PlainCell>],
) -> io::Result<Vec<u8>> {
    let entries = parse_stored_zip(TEMPLATE_XLSX_BYTES)?;
    let mut parts: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut order: Vec<String> = Vec::new();
    for (name, data) in entries {
        order.push(name.clone());
        parts.insert(name, data);
    }
    let template_sheet = utf8(
        parts
            .get("xl/worksheets/sheet1.xml")
            .cloned()
            .ok_or_else(|| invalid("template sheet1.xml missing"))?,
        "sheet1.xml utf8",
    )?;

    // Sheet list: template sheets, then the extra plain sheet. With no template
    // sheets the extra sheet takes the first slot.
    let mut names: Vec<String> = sheets.iter().map(|s| s.sheet_name.clone()).collect();
    names.push(extra_sheet_name.to_string());
    let total = names.len();

    let mut sheet_xmls: Vec<String> = Vec::with_capacity(total);
    for (idx, spec) in sheets.iter().enumerate() {
        let n = idx + 1;
        let mut xml = fill_sheet_xml(&template_sheet, &spec.input);
        if n > 1 {
            xml = xml.replacen(r#" tabSelected="1""#, "", 1);
            xml = uniquify_uids(&xml, n);
        }
        sheet_xmls.push(xml);
    }
    sheet_xmls.push(plain_sheet_xml(extra_rows));

    // Relationship ids: sheet 1 keeps rId1; further sheets use ids after the
    // template's existing rId1..rId4.
    let rid_for = |n: usize| if n == 1 { 1 } else { n + 3 };

    // [Content_Types].xml
    let mut ct = utf8(
        parts
            .remove("[Content_Types].xml")
            .ok_or_else(|| invalid("[Content_Types].xml missing"))?,
        "content types utf8",
    )?;
    let anchor = r#"<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#;
    if !ct.contains(anchor) {
        return Err(invalid("content types sheet1 override missing"));
    }
    let mut overrides = String::from(anchor);
    for n in 2..=total {
        overrides.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        ));
    }
    ct = ct.replacen(anchor, &overrides, 1);

    // xl/workbook.xml
    let mut wb = utf8(
        parts
            .remove("xl/workbook.xml")
            .ok_or_else(|| invalid("workbook.xml missing"))?,
        "workbook utf8",
    )?;
    let wb_anchor = r#"<sheets><sheet name="月度工时" sheetId="2" r:id="rId1"/></sheets>"#;
    if !wb.contains(wb_anchor) {
        return Err(invalid("workbook sheets element unexpected"));
    }
    let mut sheet_list = String::from("<sheets>");
    for (idx, name) in names.iter().enumerate() {
        let n = idx + 1;
        sheet_list.push_str(&format!(
            r#"<sheet name="{}" sheetId="{n}" r:id="rId{}"/>"#,
            xml_escape(name),
            rid_for(n)
        ));
    }
    sheet_list.push_str("</sheets>");
    wb = wb.replacen(wb_anchor, &sheet_list, 1);

    // xl/_rels/workbook.xml.rels
    let mut rels = utf8(
        parts
            .remove("xl/_rels/workbook.xml.rels")
            .ok_or_else(|| invalid("workbook.xml.rels missing"))?,
        "rels utf8",
    )?;
    let mut extra_rels = String::new();
    for n in 2..=total {
        extra_rels.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{n}.xml"/>"#,
            rid_for(n)
        ));
    }
    if !rels.contains("</Relationships>") {
        return Err(invalid("rels closing tag missing"));
    }
    rels = rels.replacen(
        "</Relationships>",
        &format!("{extra_rels}</Relationships>"),
        1,
    );

    // docProps/app.xml: keep HeadingPairs / TitlesOfParts consistent with the sheet list.
    let mut app = utf8(
        parts
            .remove("docProps/app.xml")
            .ok_or_else(|| invalid("app.xml missing"))?,
        "app utf8",
    )?;
    app = app.replacen(
        "<vt:variant><vt:i4>1</vt:i4></vt:variant>",
        &format!("<vt:variant><vt:i4>{total}</vt:i4></vt:variant>"),
        1,
    );
    let titles_anchor =
        r#"<vt:vector size="1" baseType="lpstr"><vt:lpstr>月度工时</vt:lpstr></vt:vector>"#;
    if app.contains(titles_anchor) {
        let mut titles = format!(r#"<vt:vector size="{total}" baseType="lpstr">"#);
        for name in &names {
            titles.push_str(&format!("<vt:lpstr>{}</vt:lpstr>", xml_escape(name)));
        }
        titles.push_str("</vt:vector>");
        app = app.replacen(titles_anchor, &titles, 1);
    }

    let mut out = Vec::with_capacity(TEMPLATE_XLSX_BYTES.len() * total + 4096);
    {
        let mut zw = ZipStreamWriter::new(&mut out);
        for name in &order {
            match name.as_str() {
                "[Content_Types].xml" => zw.add_bytes(name, ct.as_bytes())?,
                "xl/workbook.xml" => zw.add_bytes(name, wb.as_bytes())?,
                "xl/_rels/workbook.xml.rels" => zw.add_bytes(name, rels.as_bytes())?,
                "docProps/app.xml" => zw.add_bytes(name, app.as_bytes())?,
                "xl/worksheets/sheet1.xml" => {
                    zw.add_bytes(name, sheet_xmls[0].as_bytes())?;
                    for n in 2..=total {
                        zw.add_bytes(
                            &format!("xl/worksheets/sheet{n}.xml"),
                            sheet_xmls[n - 1].as_bytes(),
                        )?;
                    }
                }
                _ => zw.add_bytes(name, &parts[name])?,
            }
        }
        zw.finish()?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_build_preserves_structure_and_leaves_money_cells_empty() {
        let mut days = BTreeMap::new();
        days.insert(
            1,
            TemplateDayRow {
                start_frac: 9.0 / 24.0,
                end_frac: 18.0 / 24.0,
                break_minutes: 60,
                special: None,
            },
        );
        days.insert(
            2,
            TemplateDayRow {
                start_frac: 22.0 / 24.0,
                end_frac: 6.0 / 24.0,
                break_minutes: 0,
                special: Some("跨夜"),
            },
        );
        let bytes = build_employee_monthly_xlsx(&MonthlyTimesheetInput {
            display_name: "Alice & Bob".into(),
            year: 2026,
            month: 12,
            days,
        })
        .unwrap();
        let entries = parse_stored_zip(&bytes).unwrap();
        let (_, sheet_bytes) = entries
            .iter()
            .find(|(n, _)| n == "xl/worksheets/sheet1.xml")
            .unwrap();
        let xml = std::str::from_utf8(sheet_bytes).unwrap();
        assert!(xml.contains("Alice &amp; Bob"));
        assert!(xml.contains(r#"<c r="H2" s="3"><v>2026</v></c>"#));
        assert!(xml.contains(r#"<c r="J2" s="3"><v>12</v></c>"#));
        assert!(xml.contains(r#"<c r="E9" s="10"><v>60</v></c>"#));
        assert!(xml.contains(r#"<c r="F10" s="11" t="inlineStr"><is><t>跨夜</t></is></c>"#));
        // Money cells stay strictly empty and formula-free
        for ref_name in [
            "B5", "F5", "H5", "I7", "I9", "I39", "I40", "B41", "E41", "H41",
        ] {
            assert!(
                xml.contains(&format!(r#"<c r="{ref_name}" "#))
                    && !xml.contains(&format!(r#"<c r="{ref_name}" s="25"><f>"#)),
                "money cell {ref_name} should remain empty"
            );
        }
        assert!(xml.contains(r#"mergeCells count="20""#));
    }
}
