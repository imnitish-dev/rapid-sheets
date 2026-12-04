// Files from SheetJS's test_files corpus (Apache-2.0) picked by bench/upstream-corpus.mjs, which
// compares every file there against SheetJS: each covers a feature or a bug that sweep found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readSync, readSheetSync, sheetNames } from 'rapid-sheets';

const fx = (f) => fs.readFileSync(new URL(`fixtures/sheetjs/${f}`, import.meta.url));
const iso = (s) => new Date(s);

test('date-formatted numbers Excel cannot show as dates stay numbers (negative serials)', () => {
  for (const f of ['LONumbers.xlsx', 'LONumbers.xls']) {
    const rows = readSheetSync(fx(f));
    // Row 3 is formatted "YY": positives are dates, negatives were clamped to 1899-12-31 before.
    assert.deepEqual(rows[2], ['YY', iso('1900-01-01'), -1.2, iso('1900-01-12T07:12:00Z'), -12.34, iso('1900-05-02T10:48:00Z'), -123.456, iso('1903-05-18T13:36:28.800Z'), -1234.5678, iso('1933-10-18T16:17:36.960Z')], f);
    assert.equal(rows[14][1], 1, `${f}: "[HH]" is a duration, in days`);
  }
  const neg = readSheetSync(fx('number_format.xlsb'), 'ImpliedNegative');
  assert.deepEqual(neg[11].slice(0, 2), [14, -12345.6789]); // "m/d/yy" on a negative number
  const pos = readSheetSync(fx('number_format.xlsb'), 'Implied');
  assert.deepEqual(pos[11].slice(0, 2), [14, iso('1933-10-18T16:17:36.960Z')]);
  assert.deepEqual(pos[25].slice(0, 2), [46, 12345.6789]); // [h]:mm:ss
});

test('dates keep milliseconds; built-in time and duration formats (XLSX, XLSB, XLS)', () => {
  for (const f of ['xlsx-stream-d-date-cell.xlsx', 'xlsx-stream-d-date-cell.xlsb', 'xlsx-stream-d-date-cell.xls']) {
    const rows = readSheetSync(fx(f));
    assert.deepEqual(rows.slice(0, 10).map((r) => r[1]), ['てすと', 1, 1.5, true, iso('2014-02-14T08:27:48.765Z'), 1.5, iso('1900-01-01T12:00:00Z'), 0.5, 0.5, 1.5], f);
    assert.deepEqual(rows[0].slice(2), ['&\'";<>', '&amp;'], f);
    assert.equal(rows[2][3], 1.23456789e22, f);
  }
});

test('error values in XLSX, XLSB and XLS', () => {
  const want = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A'];
  for (const f of ['ErrorTypes.xlsx', 'ErrorTypes.xlsb', 'ErrorTypes.xls']) {
    const rows = readSheetSync(fx(f), 'RawErrors');
    assert.deepEqual(rows.slice(1, 8).map((r) => r[0]), want, f);
  }
});

test('chart, macro and dialog sheets are listed and read as empty when blank', () => {
  for (const f of ['BlankSheetTypes.xlsm', 'BlankSheetTypes.xlsb', 'BlankSheetTypes.xls']) {
    assert.deepEqual(readSync(fx(f)).map((s) => [s.name, s.rows]), [['Sheet1', []], ['Chart1', []], ['Macro1', []], ['Dialog1', []]], f);
  }
  assert.deepEqual(sheetNames(fx('BlankSheetTypes.ods')), ['Sheet1', 'Chart1', 'Macro1']);
});

test('hidden and very hidden sheets read like visible ones', () => {
  for (const f of ['sheet_visibility.xlsb', 'sheet_visibility.xls', 'sheet_visibility.ods']) {
    const book = readSync(fx(f));
    assert.deepEqual(book.map((s) => s.name), ['Visible', 'Hidden', 'VeryHidden'], f);
    for (const [s, text] of book.map((s, i) => [s, ['visible', 'Hidden', 'VeryHidden'][i]])) {
      assert.deepEqual(s.rows, [[...text], [...text].map((c) => c.charCodeAt(0))], `${f} ${s.name}`);
    }
  }
});

test('RK numbers, mixed scripts, phonetic text, conditional General formats', () => {
  for (const f of ['RkNumber.xlsx', 'RkNumber.xlsb', 'RkNumber.xls']) {
    assert.deepEqual(readSheetSync(fx(f)).slice(1).map((r) => r[2]), [10000000, 1200455, 0.01, 12004.55], f);
  }
  for (const f of ['text_and_numbers.xlsx', 'text_and_numbers.xlsb', 'text_and_numbers.xls']) {
    assert.deepEqual(readSheetSync(fx(f)), [['English', 'Hello', 'World'], ['Hebrew', 'שלום', 'עולם'], [null, null, null], [1337, 13.37, 1337]], f);
  }
  for (const f of ['phonetic_text.xlsx', 'phonetic_text.xls']) assert.deepEqual(readSheetSync(fx(f)), [['漢字'], ['漢字withColor']], f);
  // "[Red][<-25]General;[Blue][>25]General;…": numbers, not dates. Also in BIFF5, where the format
  // string has a 1-byte length (calamine 0.39 dropped its first "[" and saw "d" in "Red" as a day).
  for (const f of ['NumberFormatCondition.xls', 'biff5/NumberFormatCondition.xls']) {
    assert.deepEqual(readSheetSync(fx(f)).slice(0, 3), [[50, 50, 50, 50], [26, 26, 51, 51], [25, 25, 49, 49]], f);
  }
});

test('XLSB whose workbook part is not at xl/workbook.bin (found from _rels/.rels)', () => {
  const book = readSync(fx('wtf_path.xlsb'));
  assert.deepEqual(book.map((s) => s.name), ['SheetJS', 'Hidden']);
  assert.deepEqual(book[0].rows.slice(0, 2), [[1, 2, 3, null], [true, false, null, 'sheetjs']]);
});
