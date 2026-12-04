#![deny(unsafe_code)] // our code has none; napi macros opt in locally

//! Read XLSX/XLSM/XLSB/XLS/ODS (calamine) and CSV; write XLSX (rust_xlsxwriter).
//!
//! Results cross to JS as one JSON string: V8's `JSON.parse` builds the rows far faster than
//! creating each cell through the native API. Dates can't be JSON, so each sheet carries a flat
//! list of `[row, col, …]` positions holding epoch milliseconds (or an ISO string) that the JS
//! side turns into `Date` objects; nothing else is walked in JS.

use calamine::{Data, Reader};
use std::io::Cursor;

pub type Result<T> = std::result::Result<T, String>;

mod write;
pub use write::write_xlsx;

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ReadOptions {
    /// Sheet names or 0-based indexes; all sheets when empty.
    pub sheets: Vec<SheetRef>,
    /// Rows become objects keyed by the first row's values.
    pub header: bool,
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
pub enum SheetRef {
    Index(usize),
    Name(String),
}

enum Book {
    Sheets(calamine::Sheets<Cursor<Vec<u8>>>),
    Csv(Vec<u8>),
}

fn open(input: &[u8]) -> Result<Book> {
    let zip = input.starts_with(b"PK\x03\x04");
    let cfb = input.starts_with(&[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    if !zip && !cfb {
        // Not a spreadsheet container: CSV if it's text.
        return csv_text(input).map(Book::Csv).ok_or_else(|| {
            "unsupported input: expected an XLSX, XLSM, XLSB, XLS, ODS or CSV file".into()
        });
    }
    if cfb {
        // Open XLS directly so its real error surfaces (auto-detection only says "cannot detect").
        let xls =
            |b: Vec<u8>| calamine::open_workbook_from_rs::<calamine::Xls<_>, _>(Cursor::new(b));
        // A password-protected XLSX/XLSB is a compound file too (an encrypted package inside).
        let encrypted = || {
            matches!(
                calamine::open_workbook_from_rs::<calamine::Xlsx<_>, _>(Cursor::new(input)),
                Err(calamine::XlsxError::Password)
            )
        };
        return match xls(input.to_vec()) {
            Ok(x) => Ok(Book::Sheets(calamine::Sheets::Xls(x))),
            Err(_) if encrypted() => {
                Err("invalid spreadsheet: Workbook is password protected".into())
            }
            Err(e) => match cfb_padded(input) {
                Some(p) => xls(p)
                    .map(|x| Book::Sheets(calamine::Sheets::Xls(x)))
                    .map_err(|_| format!("invalid XLS: {e}")),
                None => Err(format!("invalid XLS: {e}")),
            },
        };
    }
    calamine::open_workbook_auto_from_rs(Cursor::new(input.to_vec()))
        .map(Book::Sheets)
        .map_err(|e| {
            format!(
                "invalid spreadsheet: {}",
                zip_error(input).unwrap_or(e.to_string())
            )
        })
}

/// CSV bytes as UTF-8. UTF-8 (BOM or not) stays as it is and UTF-16 with a BOM is decoded. Anything
/// else is read as Windows-1252, like Excel does on Western systems, unless it holds a NUL byte:
/// text doesn't, binary nearly always does.
fn csv_text(input: &[u8]) -> Option<Vec<u8>> {
    use encoding_rs::{Encoding, UTF_8, WINDOWS_1252};
    let decode = |e: &'static Encoding, b: &[u8]| {
        e.decode_without_bom_handling(b).0.into_owned().into_bytes()
    };
    match Encoding::for_bom(input) {
        Some((e, bom)) if e != UTF_8 => Some(decode(e, &input[bom..])),
        _ if std::str::from_utf8(input).is_ok() => Some(input.to_vec()),
        _ if input.contains(&0) => None,
        _ => Some(decode(WINDOWS_1252, input)),
    }
}

/// Why a ZIP that auto-detection gave up on ("cannot detect file format") failed: open it again
/// as the format it looks like. Entry names are stored uncompressed, so a byte search finds them.
fn zip_error(input: &[u8]) -> Option<String> {
    let has = |name: &[u8]| input.windows(name.len()).any(|w| w == name);
    let rs = || Cursor::new(input);
    if has(b"application/vnd.oasis.opendocument.spreadsheet") {
        calamine::open_workbook_from_rs::<calamine::Ods<_>, _>(rs())
            .err()
            .map(|e| e.to_string())
    } else if has(b"xl/workbook.bin") {
        calamine::open_workbook_from_rs::<calamine::Xlsb<_>, _>(rs())
            .err()
            .map(|e| e.to_string())
    } else {
        calamine::open_workbook_from_rs::<calamine::Xlsx<_>, _>(rs())
            .err()
            .map(|e| e.to_string())
    }
}

/// Some writers (SheetJS, used by millions) end an XLS file before the last sectors its own
/// allocation table lists; Excel reads those fine. Pad with empty sectors up to what the header
/// says, capped at 16 MiB so a forged header can't make us allocate much.
fn cfb_padded(b: &[u8]) -> Option<Vec<u8>> {
    let shift = u16::from_le_bytes(b.get(0x1e..0x20)?.try_into().ok()?);
    let fat_sectors = u32::from_le_bytes(b.get(0x2c..0x30)?.try_into().ok()?) as usize;
    if !(9..=12).contains(&shift) {
        return None;
    }
    let size = 1usize << shift;
    let need = fat_sectors
        .checked_mul(size / 4)?
        .checked_add(1)?
        .checked_mul(size)?;
    if need <= b.len() || need > 16 << 20 {
        return None;
    }
    let mut p = b.to_vec();
    p.resize(need, 0);
    Some(p)
}

/// Sheet names, in workbook order, without reading any cells.
pub fn sheet_names(input: &[u8]) -> Result<Vec<String>> {
    Ok(match open(input)? {
        Book::Sheets(s) => s.sheet_names(),
        Book::Csv(_) => vec!["Sheet1".into()],
    })
}

/// JSON: `[{ "name", "rows": [[…]] | [{…}], "dates": [r, c, …], "keys"?: […] }]`.
pub fn read(input: &[u8], o: &ReadOptions) -> Result<String> {
    let mut book = open(input)?;
    let names = match &book {
        Book::Sheets(s) => s.sheet_names(),
        Book::Csv(_) => vec!["Sheet1".to_string()],
    };
    // Chart and dialog sheets have no cells: they read as empty instead of failing. Macro sheets
    // do have cells (their cached values), so these are only emptied when calamine can't read them.
    let not_worksheets: Vec<String> = match &book {
        Book::Sheets(s) => s
            .sheets_metadata()
            .iter()
            .filter(|m| m.typ != calamine::SheetType::WorkSheet)
            .map(|m| m.name.clone())
            .collect(),
        Book::Csv(_) => Vec::new(),
    };
    let picked: Vec<String> = if o.sheets.is_empty() {
        names.clone()
    } else {
        o.sheets
            .iter()
            .map(|s| match s {
                SheetRef::Index(i) => names.get(*i).cloned().ok_or_else(|| {
                    format!(
                        "sheet {i} doesn't exist: the workbook has {} (counting from 0)",
                        names.len()
                    )
                }),
                SheetRef::Name(n) => names
                    .iter()
                    .find(|x| *x == n)
                    .cloned()
                    .ok_or_else(|| format!("no sheet named \"{n}\": the sheets are {names:?}")),
            })
            .collect::<Result<_>>()?
    };
    let mut out = Vec::with_capacity(input.len() * 2);
    out.push(b'[');
    for (i, name) in picked.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        let grid = match &mut book {
            Book::Sheets(s) => match s.worksheet_range(name) {
                Err(_) if not_worksheets.contains(name) => calamine::Range::empty(),
                r => r.map_err(|e| format!("sheet \"{name}\": {e}"))?,
            },
            Book::Csv(b) => csv_range(b)?,
        };
        write_sheet(&mut out, name, &grid, o.header);
    }
    out.push(b']');
    // Everything written is valid UTF-8: JSON syntax plus serde_json-escaped strings.
    String::from_utf8(out).map_err(|e| e.to_string())
}

/// CSV as one sheet: numbers where a field is a plain number, empty fields as null.
fn csv_range(b: &[u8]) -> Result<calamine::Range<Data>> {
    let mut r = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .from_reader(b);
    let mut rows: Vec<Vec<Data>> = Vec::new();
    let mut rec = csv::StringRecord::new();
    while r
        .read_record(&mut rec)
        .map_err(|e| format!("invalid CSV: {e}"))?
    {
        // The csv crate skips blank lines; Excel keeps them as empty rows, so row numbers match.
        // They are the line breaks a record starts with (after the "\n" of a previous "\r\n").
        let mut i = rec.position().map_or(0, |p| p.byte() as usize);
        if i > 0 && b[i - 1] == b'\r' && b.get(i) == Some(&b'\n') {
            i += 1;
        }
        while let Some(&c @ (b'\r' | b'\n')) = b.get(i) {
            rows.push(Vec::new());
            i += if c == b'\r' && b.get(i + 1) == Some(&b'\n') {
                2
            } else {
                1
            };
        }
        rows.push(
            rec.iter()
                .map(|f| {
                    if f.is_empty() {
                        Data::Empty
                    } else if let Some(n) = plain_number(f) {
                        Data::Float(n)
                    } else {
                        Data::String(f.to_string())
                    }
                })
                .collect(),
        );
    }
    let width = rows.iter().map(Vec::len).max().unwrap_or(0);
    if rows.is_empty() || width == 0 {
        return Ok(calamine::Range::empty());
    }
    let mut range = calamine::Range::new((0, 0), (rows.len() as u32 - 1, width as u32 - 1));
    for (y, row) in rows.into_iter().enumerate() {
        for (x, v) in row.into_iter().enumerate() {
            range.set_value((y as u32, x as u32), v);
        }
    }
    Ok(range)
}

/// "12", "-3.5", "1e3": yes. "007", "1,000", " 5", "0x1F", "Infinity": no (kept as text).
fn plain_number(f: &str) -> Option<f64> {
    let digits = f.strip_prefix('-').unwrap_or(f);
    let ok_start = digits.starts_with(|c: char| c.is_ascii_digit());
    let leading_zero = digits.len() > 1 && digits.starts_with('0') && !digits[1..].starts_with('.');
    if !ok_start
        || leading_zero
        || !f
            .bytes()
            .all(|c| c.is_ascii_digit() || b"+-.eE".contains(&c))
    {
        return None;
    }
    // Whole numbers past 2^53 (long IDs, card numbers) can't be held exactly: keep the text.
    let whole = !f.contains(['.', 'e', 'E']);
    f.parse::<f64>()
        .ok()
        .filter(|n| n.is_finite() && !(whole && n.abs() > 9_007_199_254_740_991.0))
}

fn json_str(out: &mut Vec<u8>, s: &str) {
    serde_json::to_writer(&mut *out, s).expect("writing to a Vec can't fail");
}

fn write_sheet(out: &mut Vec<u8>, name: &str, grid: &calamine::Range<Data>, header: bool) {
    // Pad to A1 so row/column indexes match Excel's (calamine starts at the first used cell).
    let (top, left) = grid
        .start()
        .map_or((0, 0), |(r, c)| (r as usize, c as usize));
    let rows: Vec<&[Data]> = grid.rows().collect();
    let width = left + grid.width();
    let mut dates: Vec<usize> = Vec::new();
    out.extend_from_slice(b"{\"name\":");
    json_str(out, name);

    // Header mode: keys come from the first row; the data starts below it.
    let mut keys: Vec<String> = Vec::new();
    let mut skip = 0;
    if header {
        let first: Vec<Option<&Data>> = (0..width)
            .map(|c| {
                if top == 0 && c >= left {
                    rows.first().and_then(|r| r.get(c - left))
                } else {
                    None
                }
            })
            .collect();
        let mut seen = std::collections::HashMap::new();
        for (c, v) in first.iter().enumerate() {
            let base = match v {
                Some(Data::Empty) | None => column_name(c),
                Some(d) => cell_text(d),
            };
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            keys.push(if *n == 1 { base } else { format!("{base}_{n}") });
        }
        skip = 1;
        out.extend_from_slice(b",\"keys\":");
        serde_json::to_writer(&mut *out, &keys).expect("Vec write");
    }

    out.extend_from_slice(b",\"rows\":[");
    let total = top + rows.len();
    for (i, y) in (skip..total).enumerate() {
        if i > 0 {
            out.push(b',');
        }
        let row = y.checked_sub(top).and_then(|r| rows.get(r));
        out.push(if header { b'{' } else { b'[' });
        let mut first = true;
        for x in 0..width {
            let cell = row.and_then(|r| x.checked_sub(left).and_then(|c| r.get(c)));
            if header {
                if matches!(cell, None | Some(Data::Empty)) {
                    continue; // objects leave out empty cells
                }
                if !first {
                    out.push(b',');
                }
                json_str(out, &keys[x]);
                out.push(b':');
            } else if !first {
                out.push(b',');
            }
            first = false;
            if write_cell(out, cell) {
                dates.extend([i, x]);
            }
        }
        out.push(if header { b'}' } else { b']' });
    }
    out.extend_from_slice(b"],\"dates\":");
    serde_json::to_writer(&mut *out, &dates).expect("Vec write");
    out.push(b'}');
}

/// Writes one cell; true when it is a date for the JS side to convert.
fn write_cell(out: &mut Vec<u8>, cell: Option<&Data>) -> bool {
    match cell {
        None | Some(Data::Empty) => out.extend_from_slice(b"null"),
        Some(Data::Int(i)) => out.extend_from_slice(i.to_string().as_bytes()),
        // Whole numbers without the ".0": shorter JSON, same value.
        Some(Data::Float(f)) if f.fract() == 0.0 && f.abs() < 9.007e15 => {
            out.extend_from_slice((*f as i64).to_string().as_bytes())
        }
        Some(Data::Float(f)) => serde_json::to_writer(&mut *out, f).expect("Vec write"),
        Some(Data::String(s)) => json_str(out, s),
        Some(Data::Bool(b)) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
        Some(Data::Error(e)) => json_str(out, &error_text(e)),
        Some(Data::DurationIso(s)) => match iso_duration_days(s) {
            Some(d) => serde_json::to_writer(&mut *out, &d).expect("Vec write"),
            None => json_str(out, s),
        },
        // Excel has no dates before its epoch or after 9999 (it shows ####), and calamine would clamp
        // them to the nearest end: give the stored number, like a duration's.
        Some(Data::DateTime(d)) if d.is_duration() || !(0.0..2_958_466.0).contains(&d.as_f64()) => {
            serde_json::to_writer(&mut *out, &d.as_f64()).expect("Vec write")
        }
        Some(Data::DateTime(d)) => {
            let (y, mo, da, h, mi, s, ms) = d.to_ymd_hms_milli();
            let days = days_from_civil(y as i64, mo as i64, da as i64);
            let t =
                ((days * 24 + h as i64) * 60 + mi as i64) * 60_000 + s as i64 * 1000 + ms as i64;
            out.extend_from_slice(t.to_string().as_bytes());
            return true;
        }
        Some(Data::DateTimeIso(s)) => {
            // ODS dates have no zone: read them as UTC, like every other date here.
            let zoned = s.ends_with('Z') || s.rfind(['+', '-']).is_some_and(|i| i > 10);
            if s.as_bytes().get(2) == Some(&b':') {
                // A time of day ("10:10:10"): on day 0, as XLSX times read (1900-01-00).
                json_str(out, &format!("1899-12-31T{s}Z"));
            } else if s.contains('T') && !zoned {
                json_str(out, &format!("{s}Z"));
            } else {
                json_str(out, s);
            }
            return true;
        }
    }
    false
}

/// The error as Excel shows it. calamine 0.39 prints `#GETTING_DATA` as "#DATA!".
fn error_text(e: &calamine::CellErrorType) -> String {
    match e {
        calamine::CellErrorType::GettingData => "#GETTING_DATA".into(),
        e => e.to_string(),
    }
}

/// ODS durations ("PT10H10M10S", "P1DT2H") as days, like XLS/XLSX durations.
fn iso_duration_days(s: &str) -> Option<f64> {
    let (neg, s) = s.strip_prefix('-').map_or((false, s), |r| (true, r));
    let s = s.strip_prefix('P')?;
    let (date, time) = s.split_once('T').unwrap_or((s, ""));
    // Summed in seconds and divided once: adding hours/24 + minutes/1440 + … drifts in the last bit.
    let mut secs = 0.0;
    let mut take = |part: &str, units: &[(char, f64)]| -> Option<()> {
        let mut num = String::new();
        for ch in part.chars() {
            if ch.is_ascii_digit() || ch == '.' {
                num.push(ch);
            } else {
                let (_, scale) = units.iter().find(|(u, _)| *u == ch)?;
                secs += num.parse::<f64>().ok()? * scale;
                num.clear();
            }
        }
        num.is_empty().then_some(())
    };
    take(date, &[('D', 86400.0), ('W', 604800.0)])?;
    take(time, &[('H', 3600.0), ('M', 60.0), ('S', 1.0)])?;
    let days = secs / 86400.0;
    Some(if neg { -days } else { days })
}

fn cell_text(d: &Data) -> String {
    match d {
        Data::String(s) | Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
        Data::Float(f) => f.to_string(),
        Data::Int(i) => i.to_string(),
        Data::Bool(b) => b.to_string(),
        Data::Error(e) => error_text(e),
        Data::DateTime(d) => d.as_f64().to_string(),
        Data::Empty => String::new(),
    }
}

/// 0 → "A", 25 → "Z", 26 → "AA".
fn column_name(mut c: usize) -> String {
    let mut s = Vec::new();
    loop {
        s.push(b'A' + (c % 26) as u8);
        if c < 26 {
            break;
        }
        c = c / 26 - 1;
    }
    s.reverse();
    String::from_utf8(s).unwrap()
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Rows to CSV text (RFC 4180 quoting). Dates arrive as ISO strings from the JS side.
pub fn write_csv(json: &str) -> Result<String> {
    let rows: Vec<Vec<serde_json::Value>> =
        serde_json::from_str(json).map_err(|e| format!("rows must be an array of arrays: {e}"))?;
    let mut w = csv::WriterBuilder::new()
        .flexible(true)
        .from_writer(Vec::new());
    for row in rows {
        let fields: Vec<String> = row
            .iter()
            .map(|v| match v {
                serde_json::Value::Null => String::new(),
                serde_json::Value::String(s) => s.clone(),
                v => v.to_string(),
            })
            .collect();
        w.write_record(&fields).map_err(|e| e.to_string())?;
    }
    String::from_utf8(w.into_inner().map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

// Both bindings expose the same raw API; lib/api.js turns it into the public one.

#[cfg(any(feature = "napi", feature = "wasm"))]
fn read_json(input: &[u8], options: &str) -> Result<String> {
    let o: ReadOptions = serde_json::from_str(options).map_err(|e| e.to_string())?;
    read(input, &o)
}

#[cfg(feature = "napi")]
mod node {
    use napi::bindgen_prelude::*;
    use napi::{Env, Task};
    use napi_derive::napi;

    pub struct Read(Uint8Array, String);
    impl Task for Read {
        type Output = String;
        type JsValue = String;
        fn compute(&mut self) -> napi::Result<String> {
            super::read_json(&self.0, &self.1).map_err(Error::from_reason)
        }
        fn resolve(&mut self, _: Env, out: String) -> napi::Result<String> {
            Ok(out)
        }
    }

    #[napi(ts_return_type = "Promise<string>")]
    pub fn read(input: Uint8Array, options: String) -> AsyncTask<Read> {
        AsyncTask::new(Read(input, options))
    }

    #[napi]
    pub fn read_sync(input: &[u8], options: String) -> napi::Result<String> {
        super::read_json(input, &options).map_err(Error::from_reason)
    }

    #[napi]
    pub fn sheet_names(input: &[u8]) -> napi::Result<Vec<String>> {
        super::sheet_names(input).map_err(Error::from_reason)
    }

    pub struct Write(String);
    impl Task for Write {
        type Output = Vec<u8>;
        type JsValue = Buffer;
        fn compute(&mut self) -> napi::Result<Vec<u8>> {
            super::write_xlsx(&self.0).map_err(Error::from_reason)
        }
        fn resolve(&mut self, _: Env, out: Vec<u8>) -> napi::Result<Buffer> {
            Ok(out.into())
        }
    }

    #[napi(ts_return_type = "Promise<Buffer>")]
    pub fn write(sheets: String) -> AsyncTask<Write> {
        AsyncTask::new(Write(sheets))
    }

    #[napi]
    pub fn write_sync(sheets: String) -> napi::Result<Buffer> {
        Ok(super::write_xlsx(&sheets)
            .map_err(Error::from_reason)?
            .into())
    }

    #[napi]
    pub fn write_csv(rows: String) -> napi::Result<String> {
        super::write_csv(&rows).map_err(Error::from_reason)
    }
}

#[cfg(feature = "wasm")]
mod web {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(js_name = readSync)]
    pub fn read_sync(input: &[u8], options: &str) -> Result<String, JsError> {
        super::read_json(input, options).map_err(|e| JsError::new(&e))
    }

    #[wasm_bindgen(js_name = sheetNames)]
    pub fn sheet_names(input: &[u8]) -> Result<Vec<String>, JsError> {
        super::sheet_names(input).map_err(|e| JsError::new(&e))
    }

    #[wasm_bindgen(js_name = writeSync)]
    pub fn write_sync(sheets: &str) -> Result<Vec<u8>, JsError> {
        super::write_xlsx(sheets).map_err(|e| JsError::new(&e))
    }

    #[wasm_bindgen(js_name = writeCsv)]
    pub fn write_csv(rows: &str) -> Result<String, JsError> {
        super::write_csv(rows).map_err(|e| JsError::new(&e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_columns() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11017);
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(701), "ZZ");
    }

    #[test]
    fn iso_durations() {
        assert_eq!(iso_duration_days("PT12H"), Some(0.5));
        assert_eq!(iso_duration_days("P1DT6H"), Some(1.25));
        assert_eq!(iso_duration_days("-PT36H"), Some(-1.5));
        assert_eq!(iso_duration_days("PT10H10M10S"), Some(36610.0 / 86400.0));
        assert_eq!(iso_duration_days("P1Y"), None); // months/years have no fixed length
        assert_eq!(iso_duration_days("10H"), None);
    }

    #[test]
    fn csv_numbers_only_when_plain() {
        for (s, n) in [
            ("12", Some(12.0)),
            ("-3.5", Some(-3.5)),
            ("1e3", Some(1000.0)),
            ("0.5", Some(0.5)),
        ] {
            assert_eq!(plain_number(s), n, "{s}");
        }
        for s in [
            "007", "1,000", " 5", "0x1F", "Infinity", "NaN", "1.2.3", "-", "abc",
        ] {
            assert_eq!(plain_number(s), None, "{s}");
        }
    }

    #[test]
    fn csv_encodings() {
        let text = |b: &[u8]| csv_text(b).map(|v| String::from_utf8(v).unwrap());
        assert_eq!(text("café,1".as_bytes()).unwrap(), "café,1");
        assert_eq!(text("\u{feff}a".as_bytes()).unwrap(), "\u{feff}a"); // the csv crate drops it
        assert_eq!(text(b"\xff\xfec\0\xe9\0").unwrap(), "cé");
        assert_eq!(text(b"\xfe\xff\0c\0\xe9").unwrap(), "cé");
        assert_eq!(text(b"caf\xe9,\x80").unwrap(), "café,€"); // Windows-1252
        assert_eq!(text(&[0, 159, 146, 150]), None); // binary
    }

    #[test]
    fn round_trip_through_xlsx() {
        let file = write_xlsx(r#"[{"name":"People","rows":[["name","age","joined"],["Ann",31,{"date":946684800000}],["Bob",null,{"formula":"=1+1"}],[{"formula":"=B2*2","result":62},{"formula":"=A2","result":"Ann"},{"formula":"=1=1","result":true}]]}]"#).unwrap();
        assert_eq!(sheet_names(&file).unwrap(), ["People"]);
        let json = read(&file, &ReadOptions::default()).unwrap();
        // Formulas read back as their cached result: 0 until Excel recalculates, unless given one.
        assert!(
            json.contains(r#"["Ann",31,946684800000],["Bob",null,0],[62,"Ann",true]"#),
            "{json}"
        );
        assert!(json.contains(r#""dates":[1,2]"#), "{json}");
    }
}
