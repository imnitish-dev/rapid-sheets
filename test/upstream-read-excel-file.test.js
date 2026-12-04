// read-excel-file's test cases (test/testCases, master 74763bd = v9.3.20) and write-excel-file's
// sample data (test/writeXlsxFile.testCases.js, master ed283cb = v4.1.1), against the rapid-sheets
// API. Differences in representation, kept on purpose: we don't trim text or drop trailing empty
// cells, errors are their text (read-excel-file gives null), and a duration format such as
// [h]:mm:ss gives days, not a Date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readSync, readSheetSync, sheetNames, writeSync } from 'rapid-sheets';

const fx = (f) => fs.readFileSync(new URL(`fixtures/read-excel-file/${f}.xlsx`, import.meta.url));
const sheet = (f, s = 0) => readSheetSync(fx(f), s);
const jan1 = new Date('2001-01-01T00:00:00.000Z');

test('values: booleans, inline strings, phonetic runs skipped, number formats, formulas, gaps', () => {
  assert.deepEqual(sheet('boolean'), [['Boolean'], [true], [false], [1], [0]]);
  assert.deepEqual(sheet('inline-string'), [['Test 123']]);
  assert.deepEqual(sheet('advanced-shared-strings'), [['Str']]);
  assert.deepEqual(sheet('number-formats'), [Array(14).fill(1)]);
  const f = sheet('formula');
  assert.deepEqual([f.length, f[0][1], f[0][2], f[0][3], f[2][1], f[3][1]], [4, 1, 'Value2', 'Value3', 'Value2Value3', 0.8414709848078965]);
  assert.deepEqual(sheet('gaps'), [[null, null, null], [null, 'B2', null], [null, null, null], [null, null, 'C4']]);
  assert.deepEqual(sheet('dimensions-absent'), [[1, 2], [3, 4]]);
  assert.deepEqual(sheet('merged-cells'), [['A1', 'B1', 'C1', 'D1'], ['A2', 'B2', 'C2', 'D2']]);
  assert.deepEqual(sheet('custom-number-parser'), [
    ['START DATE', 'NUMBER OF STUDENTS', 'IS FREE', 'COST', 'COURSE TITLE', 'CONTACT'],
    [new Date(Date.UTC(2018, 2, 24)), 123, false, 210.45, 'Chemistry', '(123) 456-7890'],
  ]);
  const [schema] = readSync(fx('schema'), { header: true });
  assert.deepEqual(schema.rows, [
    { Name: 'John Smith', 'Date of Birth': new Date(Date.UTC(2000, 0, 5)), Income: 120000, Married: true },
    { Name: 'Alice Brown', 'Date of Birth': new Date(Date.UTC(2005, 3, 3)), Income: 60000, Married: false },
  ]);
  const err = sheet('error-in-cell');
  assert.deepEqual(err[0], ['#NAME?', 'B1']);
});

test('dates: 1904 system, many date and time formats, milliseconds', () => {
  assert.deepEqual(sheet('1904-based-dates'), [['Date'], ...Array(5).fill([new Date('2018-05-05T00:00:00.000Z')])]);
  assert.deepEqual(sheet('date'), [[new Date('2021-06-10T00:47:45.700Z')]]);
  const d = sheet('date-formats');
  assert.equal(d.length, 5);
  assert.deepEqual(d.map((r) => r[0]), ['United States', 'Japan', 'China', 'Korea', 'Russia']);
  assert.deepEqual(d[0].slice(1, 17), Array(16).fill(jan1));
  for (const r of [1, 3, 4]) assert.deepEqual(d[r].slice(1, 5), [jan1, jan1, jan1, null], d[r][0]);
  // China B3 is "[$-804]aaaa" (weekday name): calamine 0.39 doesn't see "aaaa" as a date token.
  assert.deepEqual(d[2].slice(1, 5), [36892, jan1, jan1, null]);
  const t = sheet('time-formats');
  assert.deepEqual(t.map((r) => r[0]), ['United States', 'Japan', 'China', 'Korea']);
  // F1 is "[h]:mm:ss", a duration: days, like every duration here.
  assert.deepEqual(t[0].slice(1, 7), [jan1, jan1, jan1, jan1, 36892, jan1]);
  assert.deepEqual([t[1][1], t[2][1], t[3][1], t[3][2]], [jan1, jan1, jan1, jan1]);
});

test('text: untrimmed, _xHHHH_ escapes, UTF-8, macOS Excel 2011 files, namespaces, strict OOXML', () => {
  assert.deepEqual(sheet('trim'), [[' text ']]);
  assert.deepEqual(sheet('color-styles-and-utf8-sheet-name'), [['id', 'memo'], [1, 'abc def ghi '], [2, 'pqr stu']]);
  assert.deepEqual(sheetNames(fx('color-styles-and-utf8-sheet-name')), ['ロックスケジュール']);
  assert.deepEqual(sheet('made-in-macos-excel-2011-with-custom-font'), [['Hey', 'now', 'so'], ['cool', null, null]]);
  assert.deepEqual(sheet('made-in-macos-excel-2011'), [['One', 'Two'], ['Three', 'Four']]);
  assert.deepEqual(sheet('x-escaped-characters'), [['a\r\nb\tc', '_x0041_ and _', 'line1\nline2', '_x00zz_ _x00_ x000D _x000D', 'smile \u{1F600} !', 'inl\r\nine_x0041_', 'r1\tr2', '="Café"']]);
  // read-excel-file decodes the sheet name to "Café"; calamine 0.39 keeps "Caf_x00E9_".
  assert.deepEqual(sheetNames(fx('x-escaped-characters')), ['Caf_x00E9_']);
  assert.equal(sheet('xml-namespace')[0][0], 'Phrase');
  assert.deepEqual(sheet('large-metadata-before-sheet-data'), [['Test']]);
  const row = sheet('non-ascii-character-encoding').find((r) => r[1] === 'Песчано-гравийные породы, строительный камень' && r[2] === '"К9, Даргинский", Амурский район');
  assert.equal(row[14], 'ООО "Транснефть-Дальний Восток, лицензия АМУ00432ТЭ');
  for (const f of ['strict', 'strict.transitional']) {
    const book = readSync(fx(f));
    assert.deepEqual(book.map((s) => [s.name, s.rows.length]), [['Sheet1', 10], ['rich test', 6], ['Sheet3', 0]], f);
    assert.deepEqual(book[0].rows[0], ['Lorem', 111], f);
    assert.deepEqual(book[1].rows[0], ['The quick brown fox jumps over the lazy dog', null, null, null], f);
  }
});

test('sheet selection by name and index; missing sheets give clear errors', () => {
  assert.deepEqual(sheet('multiple-sheets', 'sheet 1'), [['First sheet']]);
  assert.deepEqual(sheet('multiple-sheets', 'sheet 2'), [['Second sheet']]); // huge, but blank past A1
  assert.deepEqual(sheet('multiple-sheets'), [['First sheet']]);
  assert.deepEqual(sheet('multiple-sheets', 1), [['Second sheet']]); // ours count from 0
  assert.deepEqual(readSync(fx('multiple-sheets')).map((s) => [s.name, s.rows]), [['sheet 1', [['First sheet']]], ['sheet 2', [['Second sheet']]]]);
  assert.deepEqual(sheet('read-sheet', 'Sheet1'), [['Test 123']]);
  assert.throws(() => sheet('read-sheet', 1), /sheet 1 doesn't exist: the workbook has 1/);
  assert.throws(() => sheet('read-sheet', 'Sheet2'), /no sheet named "Sheet2": the sheets are \["Sheet1"\]/);
});

test('damaged files: a repairable one reads, one missing its workbook part has no sheets', () => {
  assert.deepEqual(sheet('repairable-spreadsheet'), [[null, null, null, null, null, '#DIV/0!'], ['', null, null, null, '', '#DIV/0!']]);
  // read-excel-file: '"xl/workbook.xml" file not found'. calamine finds no sheets to list.
  assert.deepEqual(readSync(fx('internal-file-missing')).map((s) => s.rows), sheetNames(fx('internal-file-missing')).map(() => []));
});

test("write → read: write-excel-file's sample data (numbers with formats, dates, multi-line text, booleans, formulas)", () => {
  const when = new Date(Date.UTC(2024, 4, 17));
  const rows = [
    [{ value: 'Cost', bold: true }, { value: 'Date of Birth', bold: true }, { value: 'Name', bold: true }],
    [{ value: 180.0, format: '#,##0.00' }, { value: when, format: 'mm/dd/yyyy' }, 'John Smith', true, { formula: '=HYPERLINK("https://example.com", "A link")' }],
    [{ value: 200.5, format: '#,##0.00' }, { value: when, format: 'mm/dd/yyyy' }, 'Alice Brown\nNew line', false, { formula: '=HYPERLINK("https://google.com", "Google.com")' }],
  ];
  assert.deepEqual(readSheetSync(writeSync({ name: 'Sheet1', rows })), [
    ['Cost', 'Date of Birth', 'Name', null, null],
    [180, when, 'John Smith', true, 0], // formulas have no cached result until Excel recalculates
    [200.5, when, 'Alice Brown\nNew line', false, 0],
  ]);
  // Objects as rows, like write-excel-file's schema mode: a header row from the keys.
  const objects = [{ name: 'John Smith', dateOfBirth: when, cost: 180, paid: true }, { name: 'Alice Brown', dateOfBirth: when, cost: 200.5, paid: false }];
  assert.deepEqual(readSheetSync(writeSync({ rows: objects }), 0, { header: true }), objects);
});
