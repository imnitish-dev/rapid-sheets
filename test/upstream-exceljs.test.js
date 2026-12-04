// exceljs's reading and writing tests (spec/integration, master 5bed18b = v4.4.0) that map onto
// the rapid-sheets API: cell values, cached formula results, dates, sheet order and names. Tests
// about styles, images, data validation, hyperlinks, defined names and streaming have no
// counterpart here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readSync, readSheetSync, sheetNames, writeSync, writeCsv } from 'rapid-sheets';

const fx = (f) => fs.readFileSync(new URL(`fixtures/exceljs/${f}`, import.meta.url));

test('gold.xlsx: text, number, integer, date, cached formula result, hyperlink text', () => {
  const rows = readSheetSync(fx('gold.xlsx'), 'Values');
  assert.deepEqual(rows.map((r) => r[1]), ['I am Text', 3.14, 5, new Date('2016-05-17T00:00:00.000Z'), 'I am Text', 'exceljs']);
  assert.equal(rows.length, 6); // lastRow is 6, lastColumn is B
  assert.equal(rows[0].length, 2);
});

test('formulas: cached results, also through shared formulas (fibonacci.xlsx)', () => {
  assert.deepEqual(readSheetSync(fx('formulas.xlsx')).map((r) => r[0]), ['someone@example.com', 'someone@example.com']);
  const fib = readSheetSync(fx('fibonacci.xlsx'), 'fib');
  assert.equal(fib.length, 19);
  assert.deepEqual([fib[3][0], fib[4][0]], [4, 5]); // A4 = A3+1 (shared formula, result 4); A5 its copy
  for (let r = 2; r < 19; r++) assert.equal(fib[r][1], fib[r - 1][1] + fib[r - 2][1], `row ${r + 1}`);
});

test('dates: 1904 system (issue 219), cached date style (issue 1328)', () => {
  assert.deepEqual(readSheetSync(fx('1904.xlsx'), 'Sheet1')[3][1], new Date('1904-01-01T00:00:00.000Z'));
  assert.deepEqual(readSheetSync(fx('dateIssue.xlsx')).map((r) => r[0]), ['Date', new Date('2020-11-20T00:00:00.000Z')]);
});

test('strings: escaped underscore stays literal; numbers stored as text stay text (PR 1576)', () => {
  assert.equal(readSheetSync(fx('shared_string_with_escape.xlsx'))[0][0], '_x000D_');
  assert.deepEqual(readSheetSync(fx('test-issue-1575.xlsx')), [['A', 'B', 'C'], ['1.0', '2.0', '3.0'], ['4.0', '5.0', '6.0']]);
});

test('sheets: order (issue 257), names (issue 1364), hidden sheets still listed (PR 728), chart sheets', () => {
  assert.deepEqual(sheetNames(fx('test-issue-257.xlsx')), ['First', 'Second']);
  assert.deepEqual(sheetNames(fx('test-issue-1364.xlsx')), ['Sum Worksheet']);
  assert.deepEqual(readSheetSync(fx('test-issue-1364.xlsx')), [['Addend 1', 'Addend 2', 'Sum'], [1, 1, 2]]);
  assert.deepEqual(readSync(fx('test-pr-728.xlsx')).map((s) => [s.name, s.rows]), [['Sheet1', [['visible']]], ['Sheet2', [['hidden']]], ['Sheet3', [['visible']]]]);
  for (const f of ['hidden-google-sheets.xlsx', 'hidden-libre-calc-as-excel-2007-365.xlsx', 'hidden-libre-calc-as-office-open-xml-spreadsheet.xlsx']) {
    assert.deepEqual(readSheetSync(fx(f)), [['BEGIN', 'HIDDEN', 'VISIBLE'], ['HIDDEN', null, null], ['VISIBLE', null, null]], f);
  }
  const chart = readSync(fx('chart-sheet.xlsx'));
  assert.deepEqual(chart.map((s) => [s.name, s.rows.length]), [['Chart1', 0], ['Sheet1', 7]]);
  assert.deepEqual(chart[1].rows[1], ['Jan', 8, 150, 80]);
});

test('files exceljs must not choke on: odd defined names, many columns, an empty first sheet', () => {
  assert.deepEqual(readSheetSync(fx('bogus-defined-name.xlsx')), [['OFFSET($A$10;0;0;0;1)']]);
  assert.deepEqual(readSheetSync(fx('test-pr-567.xlsx')), [[' leading', 'trailing ', ' both ']]); // whole-column defined names
  assert.equal(readSheetSync(fx('many-columns.xlsx'))[1].length, 20);
  assert.equal(readSheetSync(fx('many-columns.xlsx'))[1][19], 'bla');
  const pr1220 = readSync(fx('test-pr-1220.xlsx'));
  assert.deepEqual(pr1220.map((s) => s.name), ['Sheet', 'KA lijst']);
  assert.equal(pr1220[1].rows.length, 341);
  assert.deepEqual(readSheetSync(fx('test-issue-163.xlsx')), [[1], [2], [3]]);
  assert.deepEqual(readSheetSync(fx('duplicateRowTest.xlsx')), []);
  // exceljs rejects invalid-xml.xlsx ("text data outside of root node"): the stray text is after the
  // root element, so calamine reads the cells.
  assert.deepEqual(readSheetSync(fx('invalid-xml.xlsx')), [['foo ', 'bar']]);
});

test('files that fail with a clear error', () => {
  // No workbook.xml, no _rels/.rels: just one sheet part. Nothing says what the sheets are.
  assert.throws(() => readSync(fx('missing-bits.xlsx')), /invalid spreadsheet: .*_rels\/\.rels/);
});

test('files calamine 0.39 rejected: whole-row dimension (issue 176), sheet state "show"', () => {
  // `<dimension ref="1:4"/>` (rows only): the dimension is just a hint, so it's ignored.
  assert.deepEqual(readSync(fx('test-issue-176.xlsx')).map((s) => [s.name, s.rows]), [['Sheet', [['Name', 'Rating'], ['First', null], ['Second', null], ['Third', 2]]]]);
  // `<sheet state="show">` isn't a value the spec allows ("visible"): read as visible, like exceljs.
  const rows = readSheetSync(fx('test-row-styles.xlsx'));
  assert.equal(rows.length, 38);
  assert.equal(rows[0][0], 'asdf');
});

test('CSV: text that looks like a date stays text (issue 991); UTF-8 round trip (issue 995)', () => {
  assert.deepEqual(readSheetSync(fx('test-issue-991.csv')).map((r) => r[0]), ['2019-11-04', '11-04-2019', '2019-11-04T10:17:55', '00210PRG1', '1234-5thisisnotadate']);
  const hebrew = 'משהו שכתוב בעברית';
  assert.deepEqual(readSheetSync(writeCsv([[hebrew]])), [[hebrew]]);
});

test('write → read: the values exceljs checks in its test book', () => {
  const date = new Date('2016-08-16T16:23:59.720Z');
  const str2 = '<a href="www.whatever.com">Talk to the H&</a>';
  const file = writeSync({
    name: 'sheet1',
    rows: [
      [7, 'Hello, World!', date, { formula: '=A1' }, null, 'www.link.com', str2, null, true, false],
      [5],
      [],
      [{ value: 1.5, format: '# ?/?' }, null, { value: 1.5, format: '[Green]#,##0 ;[Red](#,##0)' }],
      ['Hello, World!', null, null, { value: 1.6, format: '# ?/?' }, null, { value: date, format: 'dd, mmm yyyy' }],
    ],
  });
  const rows = readSheetSync(file, 'sheet1');
  assert.deepEqual(rows[0], [7, 'Hello, World!', date, 0, null, 'www.link.com', str2, null, true, false]);
  assert.deepEqual(rows[3].slice(0, 3), [1.5, null, 1.5]);
  assert.deepEqual(rows[4].slice(0, 6), ['Hello, World!', null, null, 1.6, null, date]);
});

test('write → read: sheet names with punctuation (workbook.spec), special words as values (issues 703, 1339), control characters (issue 234)', () => {
  const names = ['Hello, World!', 'Sheet2', 'This & That'];
  const file = writeSync(names.map((name) => ({ name, rows: [[name]] })));
  assert.deepEqual(sheetNames(file), names);
  assert.deepEqual(readSync(file).map((s) => s.rows[0][0]), names);
  const special = ['constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', '__proto__'];
  assert.deepEqual(readSheetSync(writeSync({ rows: special.map((v) => [v, v]) })), special.map((v) => [v, v]));
  // exceljs drops \x01 and \x0b; XLSX can carry them escaped (_x0001_), so they come back as written.
  const ctl = ['Hello, \x01World!', 'Hello, \x0bWorld!'];
  assert.deepEqual(readSheetSync(writeSync({ rows: ctl.map((v) => [v]) })), ctl.map((v) => [v]));
});
