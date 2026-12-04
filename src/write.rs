//! XLSX writing. Input is JSON from lib/api.js:
//! `[{ name, rows: Cell[][], columns?: [{ width?, format? }], header?: bool }]` where a cell is
//! null, a string, number or boolean, `{ date: epochMs }`, `{ formula: "=…", result? }`, or
//! `{ value, format?, bold? }` (value being any of the others).

use super::Result;
use rust_xlsxwriter::{Format, Formula, Workbook, Worksheet};
use serde_json::Value;
use std::collections::HashMap;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sheet {
    name: Option<String>,
    #[serde(default)]
    rows: Vec<Vec<Value>>,
    #[serde(default)]
    columns: Vec<Option<Column>>,
    /// Bold first row, frozen while scrolling.
    #[serde(default)]
    header: bool,
}

#[derive(serde::Deserialize, Default, Clone)]
struct Column {
    width: Option<f64>,
    /// Excel number format for this column, e.g. "0.00", "#,##0", "yyyy-mm-dd".
    format: Option<String>,
}

const DAY_MS: f64 = 86_400_000.0;
/// Days from Excel's 1900 epoch (as Excel counts, with its 1900 leap-year bug) to 1970-01-01.
const EXCEL_UNIX_DAYS: f64 = 25_569.0;

/// Formats are made once per distinct (number format, bold) and reused.
#[derive(Default)]
struct Formats(HashMap<(String, bool), Format>);

impl Formats {
    fn get(&mut self, num: &str, bold: bool) -> &Format {
        self.0.entry((num.to_string(), bold)).or_insert_with(|| {
            let f = Format::new();
            let f = if num.is_empty() {
                f
            } else {
                f.set_num_format(num)
            };
            if bold {
                f.set_bold()
            } else {
                f
            }
        })
    }
}

pub fn write_xlsx(json: &str) -> Result<Vec<u8>> {
    let sheets: Vec<Sheet> = serde_json::from_str(json)
        .map_err(|e| format!("sheets must be an array of {{ name, rows }}: {e}"))?;
    if sheets.is_empty() {
        return Err("a workbook needs at least one sheet".into());
    }
    let mut wb = Workbook::new();
    let mut formats = Formats::default();
    for (i, s) in sheets.iter().enumerate() {
        let ws = wb.add_worksheet();
        let name = s.name.clone().unwrap_or_else(|| format!("Sheet{}", i + 1));
        ws.set_name(&name)
            .map_err(|e| format!("sheet name \"{name}\": {e}"))?;
        for (c, col) in s.columns.iter().enumerate() {
            if let Some(w) = col.as_ref().and_then(|c| c.width) {
                ws.set_column_width(c as u16, w)
                    .map_err(|e| e.to_string())?;
            }
        }
        if s.header && !s.rows.is_empty() {
            ws.set_freeze_panes(1, 0).map_err(|e| e.to_string())?;
        }
        for (r, row) in s.rows.iter().enumerate() {
            let r = u32::try_from(r).map_err(|_| "too many rows")?;
            for (c, v) in row.iter().enumerate() {
                let c = u16::try_from(c).map_err(|_| "too many columns")?;
                let col_fmt = s
                    .columns
                    .get(c as usize)
                    .and_then(|c| c.as_ref())
                    .and_then(|c| c.format.as_deref());
                let bold = s.header && r == 0;
                cell(ws, &mut formats, r, c, v, col_fmt, bold)
                    .map_err(|e| format!("sheet \"{name}\" row {r} column {c}: {e}"))?;
            }
        }
    }
    wb.save_to_buffer().map_err(|e| e.to_string())
}

fn cell(
    ws: &mut Worksheet,
    formats: &mut Formats,
    r: u32,
    c: u16,
    v: &Value,
    col_fmt: Option<&str>,
    bold: bool,
) -> Result<()> {
    let e = |e: rust_xlsxwriter::XlsxError| e.to_string();
    // `{ value, format, bold }` wraps any other cell.
    if let Value::Object(o) = v {
        if let Some(inner) = o.get("value") {
            let fmt = o.get("format").and_then(Value::as_str).or(col_fmt);
            let bold = bold || o.get("bold").and_then(Value::as_bool).unwrap_or(false);
            return cell(ws, formats, r, c, inner, fmt, bold);
        }
    }
    match v {
        Value::Null => {
            if bold {
                ws.write_blank(r, c, formats.get("", true)).map_err(e)?;
            }
        }
        Value::String(s) if bold => drop(
            ws.write_string_with_format(r, c, s, formats.get(col_fmt.unwrap_or(""), true))
                .map_err(e)?,
        ),
        Value::String(s) => drop(ws.write_string(r, c, s).map_err(e)?),
        Value::Bool(b) => drop(
            ws.write_boolean_with_format(r, c, *b, formats.get("", bold))
                .map_err(e)?,
        ),
        Value::Number(n) => {
            let n = n.as_f64().ok_or("number out of range")?;
            match (col_fmt, bold) {
                (None, false) => drop(ws.write_number(r, c, n).map_err(e)?),
                (f, b) => drop(
                    ws.write_number_with_format(r, c, n, formats.get(f.unwrap_or(""), b))
                        .map_err(e)?,
                ),
            }
        }
        Value::Object(o) if o.contains_key("date") => {
            let ms = o["date"].as_f64().ok_or("invalid date")?;
            let midnight = ms.rem_euclid(DAY_MS) == 0.0;
            let fmt = col_fmt.unwrap_or(if midnight {
                "yyyy-mm-dd"
            } else {
                "yyyy-mm-dd hh:mm:ss"
            });
            let mut serial = ms / DAY_MS + EXCEL_UNIX_DAYS;
            // Excel counts a 1900-02-29 that never happened, so earlier dates sit one lower.
            if serial < 61.0 {
                serial -= 1.0;
            }
            if serial < 1.0 {
                return Err("dates before 1900-01-01 can't be stored in Excel".into());
            }
            ws.write_number_with_format(r, c, serial, formats.get(fmt, bold))
                .map_err(e)?;
        }
        Value::Object(o) if o.contains_key("formula") => {
            let f = o["formula"].as_str().ok_or("formula must be a string")?;
            // The cached result readers see until Excel recalculates (0 without one).
            let f = match o.get("result") {
                None | Some(Value::Null) => Formula::new(f),
                Some(Value::Bool(b)) => {
                    Formula::new(f).set_result(if *b { "TRUE" } else { "FALSE" })
                }
                Some(Value::Number(n)) => Formula::new(f).set_result(n.to_string()),
                Some(Value::String(s)) => Formula::new(f).set_result(s),
                Some(_) => return Err("formula result must be a string, number or boolean".into()),
            };
            ws.write_formula_with_format(r, c, f, formats.get(col_fmt.unwrap_or(""), bold))
                .map_err(e)?;
        }
        Value::Object(_) => return Err("cell objects need `value`, `date` or `formula`".into()),
        Value::Array(_) => return Err("a cell can't be an array".into()),
    }
    Ok(())
}
