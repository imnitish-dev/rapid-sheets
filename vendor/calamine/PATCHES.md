# Patches to calamine 0.39.0

This is calamine 0.39.0 (tag `v0.39.0`, commit `9a0d474`) with the reading fixes below, used by
rapid-sheets through `[patch.crates-io]` in the root `Cargo.toml` until they are released upstream.
Each one is small and on its own, so it can be sent upstream as a separate PR. Each has a test in
`tests/test.rs` (or a unit test next to the code) that fails on 0.39.0 and passes here, and a
JavaScript test in rapid-sheets' `test/` folder.

To see the whole change: `diff -ru <calamine-0.39.0>/src src`.

## 1. XLSX: a whole-row `<dimension>` no longer fails the sheet

- **What:** `<dimension ref="1:4"/>` (rows only, no columns) gave "Range is missing the expected
  column component" and the sheet couldn't be read.
- **Why:** the dimension is only a size hint for the cell reader. A ref without a row or column
  part is now ignored (an empty hint) instead of being an error. Other bad refs (overflow,
  non-alphanumeric) still error as before.
- **File:** `src/xlsx/cells_reader.rs`, `XlsxCellReader::new`.
- **Test:** `test_xlsx_dimension_with_whole_rows`, fixture `tests/dimension_whole_rows.xlsx`
  (exceljs `spec/integration/data/test-issue-176.xlsx`, MIT).

## 2. XLSX: an unknown sheet `state` is read as visible

- **What:** `<sheet state="show">` gave "Unrecognized sheet:state: show" and the workbook couldn't
  be opened.
- **Why:** the state only says whether the sheet is hidden. `hidden` and `veryHidden` are kept;
  `visible` and anything else are now `SheetVisible::Visible`.
- **File:** `src/xlsx/mod.rs`, `Xlsx::read_workbook`.
- **Test:** `test_xlsx_sheet_state_show`, fixture `tests/sheet_state_show.xlsx` (exceljs
  `test-row-styles.xlsx`, MIT).

## 3. XLSX: `_xHHHH_` escapes in sheet names are decoded

- **What:** a sheet named `Caf_x00E9_` in `workbook.xml` read as `Caf_x00E9_`, not `Café`.
- **Why:** sheet names are `ST_Xstring` like cell text, which calamine already decodes with
  `unescape_xml`. The same is now done for the `name` attribute of `<sheet>`.
- **File:** `src/xlsx/mod.rs`, `Xlsx::read_workbook`.
- **Test:** `test_xlsx_sheet_name_x_escape`, fixture `tests/sheet_name_x_escape.xlsx`
  (read-excel-file `test/testCases/x-escaped-characters.xlsx`, MIT).

## 4. Number formats: `aaa` / `aaaa` (day of the week) is a date format

- **What:** `[$-804]aaaa;@` (the weekday name in a Chinese locale; Japanese uses it too) wasn't
  detected as a date format, so the cell read as a number.
- **Why:** `detect_custom_number_format` only knew `a` as the start of `AM/PM` or `A/P`. Three or
  more `a`s outside quotes and brackets are now a date token. `aa` alone and quoted `"aaa"` are not.
  (SheetJS doesn't treat `aaa` as a date either, so this goes beyond what it does; Excel shows the
  weekday for it, which only makes sense for a date.)
- **File:** `src/formats.rs`, `detect_custom_number_format`.
- **Test:** cases added to `test_is_date_format` (unit test in `src/formats.rs`) and
  `test_xlsx_date_format_day_of_week`, fixture `tests/date_formats_locales.xlsx`
  (read-excel-file `date-formats.xlsx`, MIT).

## 5. XLS: BIFF4/BIFF5 `Format` records are read with their 1-byte length

- **What:** in BIFF5 files, `[Red][<-25]General;…` was detected as a date format, so 50 read as
  1900-02-19.
- **Why:** before BIFF8, the format string in a `Format` record (0x041E) has a 1-byte length and
  no flags byte. It was read as a BIFF8-style 2-byte length, so the first character of every
  format was lost (`Red][<-25]General…`) and the `d` of `Red` was then outside brackets. Now
  `parse_short_string` reads it for BIFF2-5.
- **File:** `src/xls.rs`, `parse_format`.
- **Test:** `test_xls_biff5_format_with_condition`, fixture `tests/biff5_number_format_condition.xls`
  (SheetJS test_files `biff5/NumberFormatCondition.xls`, Apache-2.0).

## 6. XLS: formula string values that go on in `Continue` records are read in full

- **What:** a formula's cached string longer than one record (here 8,300 characters) was cut at
  the end of the first record.
- **Why:** the `String` record (0x0207) was read with `parse_string`, which ignores `Continue`
  records. In BIFF8 it is now read with `read_dbcs`, like SST strings, which follows `Continue`
  records and the `fHighByte` flag each one starts with.
- **File:** `src/xls.rs`, new `parse_string_record`, used for record 0x0207.
- **Test:** `test_xls_formula_string_in_continue_record`, fixture `tests/long_formula_string.xls`
  (made for this test: a BIFF8 workbook with one formula cell and a `String` + `Continue` record;
  xlrd reads it the same way). Found with SheetJS `large_strings.xls` (58 MB, not included).

## 7. XLS: BIFF8 strings are Unicode whatever the `CodePage` record says

- **What:** in BIFF8 files whose `CodePage` record is a single-byte codepage such as 1252, text read
  as `T\0i\0t\0e\0l\0`.
- **Why:** BIFF8 strings with an `fHighByte` flag (`XLUnicodeString` and friends) are always UTF-16:
  compressed (one byte per character, the low byte) or not. `XlsEncoding::decode_to` padded the
  compressed bytes with zero high bytes and then decoded them with the codepage. Now
  `Some(false)` maps each byte to the character with that value and `Some(true)` decodes UTF-16LE;
  the codepage is only used for 8-bit strings without the flag (`None`, BIFF2-5).
- **File:** `src/cfb.rs`, `XlsEncoding::decode_to`.
- **Test:** unit test `unicode_flags_ignore_the_codepage` in `src/cfb.rs`, and
  `test_xls_unicode_strings_ignore_codepage` with calamine's own `tests/sheet_name_parsing.xls`.
  SheetJS `crlf/CRLFR9.XLS` had the same problem.

## 8. XLS: codepage ids 32768/32769, and unknown codepages no longer fail the file

- **What:** a file with `CodePage` 32769 (0x8001) failed with "Codepage 8001 not found".
- **Why:** [MS-XLS] 2.4.52 lists 32768 (Mac Roman) and 32769 (Windows-1252) as codepage ids
  of old (BIFF2/BIFF3) files; some writers still use them, here in a BIFF5 file. They are now mapped to 10000 and 1252. Any other unknown id in a `CodePage`
  record now logs a warning and uses Windows-1252 instead of making the whole file unreadable.
  An unknown `force_codepage` passed by the caller is still an error.
- **Files:** `src/cfb.rs`, `XlsEncoding::from_codepage`; `src/xls.rs`, `Xls::parse_workbook`
  (CodePage record).
- **Test:** `test_xls_biff5_codepage_32769`, fixture `tests/biff5_codepage_32769.xls` (made for
  this test: a BIFF5 workbook with CodePage 32769 and the label `café` in Windows-1252). Found with
  SheetJS `artifacts/quattro/write_57.xls`.

## 9. XLSB: the workbook part is found from the package relationships

- **What:** an XLSB whose workbook part isn't at `xl/workbook.bin` (here `wtf/workbook.bin`) couldn't
  be read.
- **Why:** the XLSB reader hard-coded `xl/` for every part. It now reads `_rels/.rels` for the
  `officeDocument` target, as the XLSX reader already does, and finds the workbook relationships,
  styles, shared strings, sheets, VBA project and media from there. Without `_rels/.rels` it keeps
  using `xl/workbook.bin`. The sheet type now comes from the folder the sheet part is in, rather
  than from the second path segment.
- **File:** `src/xlsb/mod.rs` (`Xlsb` fields `xl_path`/`workbook_name`, new
  `read_package_relationships`, and the paths that used `xl/`).
- **Test:** `test_xlsb_workbook_part_from_package_relationships`, fixture
  `tests/xlsb_workbook_path.xlsb` (SheetJS test_files `wtf_path.xlsb`, Apache-2.0).

## Not changed

- **XLSX `<t>` whitespace without `xml:space="preserve"`** stays trimmed (calamine PR #671/#673).
  We couldn't confirm that Excel keeps it: Excel itself always writes `xml:space="preserve"` when
  text has edge whitespace, so its own files never test this, and the common advice for Open XML
  SDK users is to set it or lose leading spaces. Worth checking by opening
  `tests/whitespace_trim.xlsx` in Excel before changing calamine's `test_xlsx_whitespace_trim_*`.
- **SheetJS `biff5/phonetic_text.xls`** (漢字 read as `äø`): the file is inconsistent rather than
  misread. Its `CodePage` record says 10000 (Mac Roman) but the text is Shift-JIS (`8A BF 8E 9A`),
  its label lengths count characters rather than bytes, and the sheet's BOF says BIFF8 in a BIFF5
  workbook. xlrd fails on it ("unpack requires a buffer of 2 bytes") and SheetJS reads `¿`.

## Fixture licenses

Fixtures from exceljs and read-excel-file are MIT; those from SheetJS test_files are Apache-2.0.
When sending a patch upstream, either credit them or rebuild an equivalent minimal file.
