// calamine's own integration tests (tests/test.rs at v0.39.0), run against the rapid-sheets API.
// calamine is the reader underneath, so this checks we pass its values through unchanged, in our
// representation: dates are UTC Dates, durations are days, errors are their text, empty is null.
// Tests about calamine-only APIs (formulas text, styles, VBA, tables, pictures, merged-region
// lists, properties) have no counterpart here and are left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readSync, readSheetSync, sheetNames } from 'rapid-sheets';

const fx = (f) => fs.readFileSync(new URL(`fixtures/calamine/${f}`, import.meta.url));

// calamine's `get_value((r, c))` counts from the range start, which is A1 for these files unless
// noted: our rows always start at A1.
const range = (f, sheet = 0) => readSheetSync(fx(f), sheet);

// calamine's ExcelDateTime(serial, DateTime, is1904) as a UTC Date. Below 61 the 1900 system is a
// day off (Excel's phantom 1900-02-29): serial 0.5 is "1900-01-00 12:00", i.e. 1899-12-31 12:00.
const xl = (serial, is1904 = false) => new Date(Math.round((serial - (is1904 ? 24107 : serial < 61 ? 25568 : 25569)) * 864e5));
const issue2 = [[1, 'a'], [2, 'b'], [3, 'c']];
const specialChars = [['&'], ['<'], ['>'], ["aaa ' aaa"], ['"'], ['☺'], ['֍'], ['àâéêèçöïî«»']];

test('issue fixtures: rows split, single row, zero-precision float, cached formula values', () => {
  for (const f of ['issues.xlsx', 'issues.xlsb', 'issues.ods', 'issues.xls']) assert.deepEqual(range(f, 'issue2'), issue2, f);
  assert.deepEqual(range('single_row_sheet.xlsm'), [[1, 'a']]);
  assert.deepEqual(range('issues.xlsx', 'issue5'), [[0.5]]);
  assert.deepEqual(range('issues.ods', 'issue5'), [[0.5]]);
  assert.deepEqual(range('issues.xlsx', 'issue6'), [[1], [2], ['ab'], [false]]);
  assert.deepEqual(range('issues.ods', 'datatypes'), [[1], [1.5], ['ab'], [false], ['test'], [new Date('2016-10-20T00:00:00Z')]]);
  // get_value past the end is None: our rows end where the range ends.
  const rows = readSheetSync(fx('issues.xlsx'), 'issue2');
  assert.equal(rows[0].length, 2);
  assert.equal(rows[0][0], 1);
});

test('errors: classic and newer Excel error values, unrecognised ones kept as written', () => {
  assert.deepEqual(range('errors.xlsx').flat(), ['#DIV/0!', '#NAME?', '#VALUE!', '#NULL!', '#REF!', '#NUM!', '#N/A']);
  const cached = range('new_error_values.xlsx', 'Cached');
  const want = ['#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!', '#BUSY!', '#UNKNOWN!', '#PYTHON!', '#GETTING_DATA'];
  assert.deepEqual(want.map((_, i) => cached[i + 1][1]), want);
  assert.deepEqual(range('unrecognized_error_value.xlsx'), [['#FOO!'], ['#A&B!'], ['#N/A'], [1]]);
  assert.deepEqual(range('formula_error_values.xlsb'), [
    ['=NA()', '#N/A'],
    ['=1/0', '#DIV/0!'],
    ['="a"+1', '#VALUE!'],
    ['=SQRT(-1)', '#NUM!'],
    ['=INDEX(A1:A2,3)', '#REF!'],
    ['=NOSUCHFUNC()', '#NAME?'],
    ['=VLOOKUP("x",A1:A6,1,FALSE)', '#N/A'],
  ]);
});

test('strings: rich text, special characters, entities, _x000D_ escapes, phonetic runs, whitespace', () => {
  assert.deepEqual(range('rich_text_shared_strings.xlsx'), [['test1'], ['test2 other'], ['test3 aaa'], ['test4']]);
  for (const f of ['issues.xlsx', 'issues.xlsb', 'issues.ods']) assert.deepEqual(range(f, 'spc_chrs'), specialChars, f);
  const ent = readSheetSync(fx('encoded_entities.xlsx'));
  assert.equal(ent[0][0], '&');
  assert.equal(ent[1][0], '');
  for (const f of ['has_x000D_.xlsx', 'has_x000D_inline.xlsx', 'has_x000D_str.xlsx']) assert.equal(range(f)[0][0], 'ABC\r\nDEF', f);
  assert.deepEqual(range('richtext_issue.ods', 'datatypes'), [['abc']]);
  assert.deepEqual(range('richtext-namespaced.xlsx'), [['inline string\nLine 2\nLine 3', null, null, null, null, null, null, 'shared string\nLine 2\nLine 3']]);
  assert.equal(range('rph.xlsx')[0][0], '課きく　毛こ');
  assert.equal(range('richtext-after-plain.xlsx')[1][0], 'tvalrval1rval2');
  assert.deepEqual(range('inlineStr_cdata.xlsx'), [['Hello CDATA', 'World'], ['12345', 'NormalText']]);
  const inl = range('inlineStr_with_value.xlsx');
  assert.deepEqual([inl[0][4], inl[1][4], inl[1][3]], ['ID', 'RQ11610', '1.']);
  assert.deepEqual(range('empty_shared_string.xlsx'), [['abc'], ['']]);
  assert.deepEqual(range('empty_shared_string_value.xlsx'), [['Name', 'City', 'Status'], ['Alice', null, 'Active'], [null, 'Berlin', null]]);
  assert.equal(range('empty-string.xls')[0][0], '');
  assert.equal(range('biff5-rich-text-string.xls')[0][0], 'ELECTORAL DIVISION OF SOMERSET EAST ; FIELD-CÓRNËTCY No. 5, ZWAGERSHÓÊN.');
  assert.deepEqual(range('formula-utf16-string.xls'), [['店舗', 100, 100]]);
  const inline = range('whitespace_trim.xlsx', 'inlineStr');
  assert.deepEqual([inline[0], inline[1].slice(0, 2), inline[2][0]], [['trimmed value', 'value with tabs', ' \t\n', 'clean text'], ['line1\nline2', '  line1\nline2  '], '日期 时间']);
  const shared = range('whitespace_trim.xlsx', 'SharedStrings');
  assert.deepEqual([shared[0], shared[1].slice(0, 2), shared[2][0]], [['trimmed value', '  preserved value  ', '', 'clean text'], ['line1\nline2', '  line1\nline2  '], '日期 时间']);
  assert.equal(range('incorrect_sst_unique_count.xls', 'System Level Data')[9][2], '11th May 2023');
  assert.equal(range('sst_continue.xls')[135][0], 'New CONTINUE block');
});

test('ODS: whitespace, special cells, tabs, repeated rows and cells, merged and covered cells, annotations', () => {
  const sheets = ['Compact', 'Indented', 'Space', 'Tab', 'Carriage return', 'Line feed', 'Mixed'];
  assert.deepEqual(sheetNames(fx('ods-row-whitespace.ods')), sheets);
  for (const s of sheets) assert.deepEqual(range('ods-row-whitespace.ods', s), [['  INV-SEC-1  ', 125.5, true]], s);
  assert.deepEqual(range('special_cells.ods'), [['Split\nLine'], ['Value  With spaces'], ['Value   With 3 spaces'], [' Value   With spaces before and after '], ['  Value   With 2 spaces before and after  ']]);
  assert.deepEqual(range('ods_tabs_line_breaks.ods'), [['tab\tchar'], ['two\ttabs\t'], ['line\nbreak'], ['a  b']]);
  const cd = ['C', 'D'];
  const repeated = [['A', 'B'], cd, cd, [null, null], [null, null], cd, [null, null], cd];
  // Ours start at A1, like calamine's `range.range((0, 0), end)`: leading empty rows stay.
  assert.deepEqual(readSheetSync(fx('number_rows_repeated.ods'), 0), repeated);
  assert.deepEqual(readSheetSync(fx('number_rows_repeated.ods'), 1), [[null, null], ...repeated]);
  assert.deepEqual(readSheetSync(fx('number_rows_repeated.ods'), 2), [[null, null], [null, null], ...repeated]);
  for (const f of ['single-empty.ods', 'multi-empty.ods']) {
    assert.deepEqual(range(f), [['StringCol'], ['bbb'], ['ccc'], ['ddd'], ['eee'], ...Array(7).fill([null]), ['zzz']], f);
  }
  assert.deepEqual(range('merged_cells.ods'), [['A', 'B', 'C'], ['A', 'B', 'C'], [null, null, 'C']]);
  assert.deepEqual(range('covered.ods'), [['a1'], ['a2'], ['a3']]);
  assert.deepEqual(range('with-annotation.ods'), [['cell a.1']]);
  assert.deepEqual(range('cached_error_text.ods'), [['#DIV/0!'], ['#DIV/0!'], [''], ['cached']]);
});

test('numbers: floats in XLSB and XLS, MULRK, formula cached values', () => {
  assert.deepEqual(range('float_values.xlsb'), [[1.23], [12.34], [123.45], [1234.56], [12345.67]]);
  assert.equal(range('xls_wrong_decimals.xls')[0][0], 0.525625);
  assert.deepEqual(range('formula_values.xlsb', 'formula_vals'), [[3], ['Ab'], [false]]);
  assert.deepEqual(range('xls_formula.xls'), [[10], [20], [110], [65]]);
  assert.deepEqual(range('xls_ref_String.xls'), [['aa'], ['bb'], ['aa'], ['bb']]);
  const fmt = range('format_id_overrides_builtin.xls');
  assert.deepEqual([fmt[1][1], fmt[2][1], fmt[3][1]], [3.505, 286.5, 5]);
  const q = range('date_quoted_escape_chars.xlsx');
  assert.deepEqual([q[0][0], q[1][0], q[2][0], q[3][0]], [42, 1.5, xl(40801), xl(40801)]);
});

test('dates: 1900 and 1904 systems, durations as days, ISO dates, East Asian and quoted formats', () => {
  for (const [f, is1904, serial] of [['date.xls', false, 44197], ['date.xlsx', false, 44197], ['date.xlsb', false, 44197], ['date_1904.xls', true, 42735], ['date_1904.xlsx', true, 42735], ['date_1904.xlsb', true, 42735]]) {
    const rows = range(f);
    assert.deepEqual(rows[0][0], xl(serial, is1904), f);
    assert.deepEqual(rows[0][0], new Date('2021-01-01T00:00:00Z'), f);
    assert.ok(Math.abs(rows[2][0] - 10.632060185185185) < 1e-12, `${f}: ${rows[2][0]}`); // 255:10:10 as days
  }
  const rk = range('date_rk_int.xlsb');
  assert.deepEqual(rk[0].slice(0, 2), [xl(44197), 15]);
  // Only extLst's workbookPr: still 1904.
  assert.deepEqual(range('date_1904_extlst.xlsx')[0][0] instanceof Date, true);
  const iso = range('date_iso.xlsx');
  assert.deepEqual([iso[0][0], iso[1][0]], [new Date('2021-01-01T00:00:00Z'), new Date('2021-01-01T10:10:10Z')]);
  assert.deepEqual(iso[2][0], new Date('1899-12-31T10:10:10Z')); // "10:10:10": a time of day, on day 0 like XLSX times
  const ods = range('date.ods');
  assert.deepEqual([ods[0][0], ods[1][0]], [new Date('2021-01-01T00:00:00Z'), new Date('2021-01-01T10:10:10Z')]);
  assert.equal(ods[2][0], (10 * 3600 + 10 * 60 + 10) / 86400);
  assert.ok(Math.abs(ods[3][0] - (10 * 3600 + 10 * 60 + 10.123456) / 86400) < 1e-12);
  for (const [f, general] of [['date_east_asian.xlsx', 45306], ['date_east_asian.xls', 45306]]) {
    const rows = range(f);
    for (let r = 0; r < 19; r++) assert.deepEqual(rows[r].slice(0, 3), [xl(45306), xl(0.5), xl(45306.123456789)], `${f} row ${r}`);
    for (const r of [19, 27]) assert.deepEqual(rows[r].slice(0, 3), [general, 0.5, 45306.123456789], `${f} row ${r}`);
    for (const r of [20, 21, 22, 24, 26]) assert.deepEqual(rows[r].slice(0, 3), [xl(45306), xl(0.5), xl(45306.123456789)], `${f} row ${r}`);
    for (const r of [23, 25]) assert.deepEqual(rows[r].slice(0, 3), [45306, 0.5, 45306.123456789], `${f} duration row ${r}`);
  }
  const explicit = range('date_east_asian_explicit.xlsx');
  assert.deepEqual(explicit.slice(0, 2).map((r) => r.slice(0, 3)), [[45306, 0.5, 45306.123456789], [45306, 0.5, 45306.123456789]]);
  assert.deepEqual(explicit.slice(2, 4).map((r) => r.slice(0, 3)), [[xl(45306), xl(0.5), xl(45306.123456789)], [xl(45306), xl(0.5), xl(45306.123456789)]]);
  assert.deepEqual(range('date_quoted_format.xlsx').slice(0, 4), [[xl(44197)], [xl(44197)], [xl(44197)], [xl(44197)]]);
  assert.deepEqual(range('formula-date-format.xls').slice(0, 2), [[xl(41331, true)], [xl(41332, true)]]);
});

test('sheet names and order in every format; sheets found by unusual part names', () => {
  const eight = ['Sheet1', 'Sheet2', 'Sheet3', 'Sheet4', 'Sheet5', 'Sheet6', 'Sheet7', 'Sheet8'];
  for (const ext of ['ods', 'xls', 'xlsx', 'xlsb']) assert.deepEqual(sheetNames(fx(`sheet_names_order.${ext}`)), eight, ext);
  assert.deepEqual(sheetNames(fx('sheet_name_parsing.xls')), ['Sheet1']);
  // BIFF8 text is Unicode even when the CodePage record says 1252 (it read as "T\0i\0t\0e\0l\0").
  assert.deepEqual(range('sheet_name_parsing.xls')[0], ['Titel', 'Orginaltitel', 'År', 'Regissör', 'Ditt betyg', 'Datum', 'IMDB#']);
  assert.deepEqual(sheetNames(fx('biff5_write.xls'))[0], 'SheetJS');
  assert.equal(String(readSheetSync(fx('biff5_write.xls'), 'SheetJS')[1][3]), 'sheetjs');
  for (const f of ['case_insensitive_part_name.xlsx', 'case_insensitive_part_name.xlsb']) assert.deepEqual(range(f), [['Hello']], f);
  assert.deepEqual(range('simple_range.xlsm'), [['Cell_A1', 'Cell_B1'], ['Cell_A2', 'Cell_B2']]);
  assert.deepEqual(range('nonstandard-xml-ns-prefix.xlsx'), [['a', 'b'], [1, 3], [2, 4]]);
  assert.deepEqual(sheetNames(fx('renamed_workbook_part.xlsx')), ['Sheet1']);
  assert.deepEqual(range('renamed_workbook_part.xlsx')[0].slice(0, 2), ['name', 42]);
  assert.deepEqual(sheetNames(fx('unmatched_workbook_record_does_not_lose_sheet.xlsb')), ['Sheet1']);
  assert.deepEqual(sheetNames(fx('unmatched_workbook_record_does_not_panic.xlsb')), ['Sheet1']);
  assert.deepEqual(sheetNames(fx('unknown_record_before_names.xlsb')), ['Sheet1']);
  assert.equal(sheetNames(fx('misc_biff5_parsing.xls')).length, 11);
  assert.deepEqual(sheetNames(fx('any_sheets.xlsx')), ['Visible', 'Hidden', 'VeryHidden', 'Chart']);
  assert.deepEqual(sheetNames(fx('any_sheets.ods')), ['Visible', 'Hidden', 'VeryHidden', 'Chart']);
  for (const f of ['backward_slash_part_name.xlsx', 'strict_iso_paths.xlsx', 'continued_extended_string.xls', 'unrecognized_error_0x3.xls', 'malformed_format.xls', 'capitalized_wbook_stream.xls', 'worksheet_range_does_not_overflow.xlsx', 'OOM_alloc.xls', 'ptgexp-truncated-operand.xls', 'unsupported_formula_function.xls']) {
    assert.ok(readSync(fx(f)).length > 0, f);
  }
  assert.deepEqual(sheetNames(fx('OOM_alloc2.xls')), ['Colsale (Aug']);
  assert.equal(range('minimal_package.xlsx')[2][0], 'BKG_NUM');
  assert.deepEqual(range('string-ref.xlsx', 0), [['col1'], ['-8086931554011838357']]);
  assert.deepEqual(range('string-ref.xlsx', 1), [['col1'], ['-8086931554011838357']]);
});

test('macro sheets keep their cached values; chart sheets read as empty', () => {
  for (const f of ['macro_sheets.xlsm', 'macro_sheets.xlsb', 'macro_sheets.xls']) {
    assert.deepEqual(sheetNames(fx(f)), ['Data', 'Macro1', 'Intl1'], f);
    assert.deepEqual(range(f, 'Macro1'), [[false], [false]], f);
    assert.deepEqual(range(f, 'Intl1'), [[false]], f);
  }
  assert.deepEqual(readSheetSync(fx('chart_sheet_range.xlsx'), 'Chart1'), []);
});

test('assorted layouts: empty sheets, missing r attributes, empty s attribute, chart in a sheet, dimensions', () => {
  for (const s of readSync(fx('empty_sheet.xlsx'))) assert.deepEqual(s.rows, [], s.name);
  const fixed = range('missing_r_attributes_fixed_by_excel.xlsx', 'Some Sheet');
  const missing = range('missing_r_attributes.xlsx', 'Some Sheet');
  assert.equal(fixed.length, 66);
  assert.equal(missing.length, 66);
  assert.equal(fixed.flat().filter((v) => v !== null).length, missing.flat().filter((v) => v !== null).length);
  assert.equal(missing[0][0], 'String Value 32');
  assert.ok(missing[4].every((v) => v === null));
  assert.deepEqual([missing[60][6], missing[65][0], missing[65][3]], [939, 'String Value 42', 'String Value 8']);
  assert.deepEqual(range('empty_s_attribute.xlsx').slice(0, 5), [['Name', 'Value'], ['John', 1], ['Sophia', 2], ['Peter', 3], ['Sam', 4]]);
  const chart = range('xls_cross_sheet_chart.xls', 'Report');
  assert.deepEqual([chart[0][0], chart[5][0], chart[5][2]], ['HEADER TEXT A1', 'LABEL A6', 'VALUE C6']);
  const dims = range('dimensions_16_bytes.xls');
  assert.equal(dims.flat().filter((v) => v !== null).length, 232);
  assert.deepEqual([dims[11][1], dims[35][0]], [167943, 'TOTAL']);
  assert.deepEqual(range('forged_dimensions.xls'), [[true]]);
  const merged = readSheetSync(fx('merged_regions_memory_allocation.xls'));
  assert.ok(merged.length >= 10);
  const repeated = new Set(Array.from({ length: 5 }, () => range('repeated_reads_are_consistent.xls')[2][2]));
  assert.deepEqual([...repeated], ['yyy_name']);
  const nonUtf8 = range('non_utf8_zip_entry_name.xlsx');
  assert.deepEqual(nonUtf8, [['label', 'value'], ['celsius', 22.2222], ['fahrenheit', 72]]);
  // Values read via header-row fixtures (calamine's header-row option has no counterpart: we always start at A1).
  assert.deepEqual(range('temperature.xlsx'), [['label', 'value'], ['celsius', 22.2222], ['fahrenheit', 72]]);
  assert.deepEqual(readSheetSync(fx('temperature-in-middle.xlsx')).slice(3, 4), [[null, 'label', 'value']]);
  assert.deepEqual(range('header-row.xlsx')[2], [null, null, 'Note 1', null]);
});

test('broken, hostile or encrypted files fail with an error instead of crashing or hanging', () => {
  for (const f of [
    'invalid_relationship_errors.xlsx',
    'password_protected.xlsx',
    'password_protected.xls',
    'password_protected.xlsb',
    'password_protected.ods',
    'dos_protection.ods',
    'biff5_truncated_defined_name.xls',
    'cfb_huge_sector_counts.xls',
    'truncated_name_record.xlsb',
    'sheet_relationship_not_found.xlsb',
    'short_ws_dim_record.xlsb',
    'short_bundle_sh_record.xlsb',
    'empty_wb_prop_record.xlsb',
    'short_cell_record.xlsb',
    'shared_string_index_out_of_range.xlsb',
    'cfb_dir_short_chunk_panic.xls',
    'cfb_difat_oom.xls',
    'boundsheet_offset_past_end.xls',
    'short_bof.xls',
    'short_codepage.xls',
    'short_externsheet.xls',
    'oversized_sparse_range.xlsx',
    'zip_local_header_mismatch.xlsx',
    'zip_local_header_mismatch.xlsb',
    'zip_local_header_mismatch.ods',
    'ods-row-unexpected-text.ods',
    'ods-row-non-xml-whitespace.ods',
    'unclosed_table.ods',
    'OOM_alloc3.xls',
    'bool_cell_values.xlsx',
  ]) {
    assert.throws(() => readSync(fx(f)), Error, f);
  }
  assert.throws(() => readSync(fx('dos_protection.ods')), /Cell limit exceeded/);
  // calamine rejects too_small.xls ("too small" compound file). We pad short XLS files up to the
  // size their header declares (see cfb_padded in src/lib.rs), so its one cell reads.
  assert.deepEqual(range('too_small.xls'), [['Attachment f:\\attachcus\\arnold-j\\Summer trading shots.xls not found!']]);
  for (const ext of ['xlsx', 'xls', 'xlsb', 'ods']) assert.throws(() => readSync(fx(`password_protected.${ext}`)), /password protected/, ext);
});
