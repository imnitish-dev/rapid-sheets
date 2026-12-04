import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { read, readSync, readSheet, readSheetSync, sheetNames, write, writeSync, writeCsv, backend } from 'rapid-sheets';

const fixture = (f) => fs.readFileSync(new URL(`fixtures/${f}`, import.meta.url));
const utc = (...a) => new Date(Date.UTC(...a));

// What test/fixtures/{sheetjs,exceljs}.* hold (written by SheetJS and exceljs: bench/make-fixtures.mjs).
const people = [
  ['Name', 'Age', 'Joined', 'Active', 'Score'],
  ['Ann', 31, utc(2020, 0, 15), true, 9.5],
  ['Bob', null, utc(1999, 11, 31, 23, 59, 30), false, -2],
  ['Chloé "C" ünïcode', 45, null, true, 0.1],
];

test(`backend is ${backend}`, () => {
  assert.ok(['native', 'wasm'].includes(backend));
  // CI sets this so a missing or broken native binary fails loudly instead of silently using WASM.
  if (process.env.RAPID_SHEETS_EXPECT) assert.equal(backend, process.env.RAPID_SHEETS_EXPECT);
});

test('reads XLSX, XLS and ODS written by other libraries: values, dates (UTC), booleans, empty cells', async () => {
  for (const f of ['sheetjs.xlsx', 'sheetjs.xls', 'sheetjs.ods', 'exceljs.xlsx']) {
    const [first] = await read(fixture(f));
    assert.equal(first.name, 'People', f);
    assert.deepEqual(first.rows.slice(0, 4), people, f);
  }
});

test('formula cells give their cached result; empty sheets give no rows', async () => {
  const book = await read(fixture('exceljs.xlsx'));
  assert.deepEqual(book.map((s) => s.name), ['People', 'Empty']);
  assert.equal(book[0].rows[5][1], 76); // =SUM(B2:B4)
  assert.deepEqual(book[1].rows, []);
});

test('rows and columns line up with Excel even when data starts further in', async () => {
  const [offset] = await read(fixture('sheetjs.xlsx'), { sheets: ['Offset'] });
  assert.deepEqual(offset.rows, [[null, null, null, null], [null, null, null, null], [null, null, 'x', 'y'], [null, null, 1, 2]]);
});

test('Excel-made files: XLS, XLSB, XLSX, ODS; 1900 and 1904 date systems; durations as days', async () => {
  for (const f of ['date.xls', 'date.xlsb', 'date.xlsx', 'date.ods', 'date_1904.xls', 'date_1904.xlsb']) {
    const rows = await readSheet(fixture(`calamine/${f}`));
    assert.deepEqual(rows[0], [utc(2021, 0, 1), 15], f);
    assert.ok(Math.abs(rows[2][0] - 0.4237) < 1e-3 || Math.abs(rows[2][0] - 10.632) < 1e-3, `${f}: ${rows[2][0]}`);
  }
  assert.deepEqual((await readSheet(fixture('calamine/date.ods')))[1][0], utc(2021, 0, 1, 10, 10, 10));
});

test('chart sheets read as empty; Excel errors read as their text', async () => {
  const book = await read(fixture('calamine/any_sheets.xlsb'));
  assert.deepEqual(book.map((s) => [s.name, s.rows.length]), [['Visible', 5], ['Hidden', 0], ['VeryHidden', 0], ['Chart', 0]]);
  assert.deepEqual((await readSheet(fixture('calamine/errors.xlsx'))).flat(), ['#DIV/0!', '#NAME?', '#VALUE!', '#NULL!', '#REF!', '#NUM!', '#N/A']);
});

test('XLS text: old codepage ids; formula strings longer than one record', () => {
  // A BIFF5 file whose CodePage record is 32769 (Windows-1252 in BIFF2/BIFF3), and one whose A1
  // formula string goes on in a Continue record (calamine 0.39 cut both short or failed).
  assert.deepEqual(readSheetSync(fixture('codepage_32769.xls')), [['café']]);
  const long = readSheetSync(fixture('long_formula_string.xls'))[0][0];
  assert.equal(long, Array.from({ length: 8300 }, (_, i) => String.fromCharCode(97 + (i % 26))).join(''));
});

test('header: rows as objects keyed by the first row, empty cells left out', async () => {
  const rows = await readSheet(fixture('sheetjs.xlsx'), 'People', { header: true });
  assert.deepEqual(rows[0], { Name: 'Ann', Age: 31, Joined: utc(2020, 0, 15), Active: true, Score: 9.5 });
  assert.deepEqual(rows[1], { Name: 'Bob', Joined: utc(1999, 11, 31, 23, 59, 30), Active: false, Score: -2 });
  const odd = await readSheet('a,,a\n1,2,3', 0, { header: true });
  assert.deepEqual(odd, [{ a: 1, B: 2, a_2: 3 }]);
});

test('pick sheets by name or index; clear errors otherwise', async () => {
  assert.deepEqual(sheetNames(fixture('sheetjs.ods')), ['People', 'Offset']);
  assert.equal((await read(fixture('sheetjs.ods'), { sheets: [1] }))[0].name, 'Offset');
  await assert.rejects(read(fixture('sheetjs.ods'), { sheets: ['Nope'] }), /no sheet named "Nope"/);
  await assert.rejects(read(fixture('sheetjs.ods'), { sheets: [7] }), /sheet 7 doesn't exist: the workbook has 2/);
  await assert.rejects(read(new Uint8Array([0, 159, 146, 150])), /unsupported input/);
  await assert.rejects(read(fixture('sheetjs.xlsx').subarray(0, 200)), /invalid spreadsheet/);
  assert.throws(() => readSync(42), /Buffer, Uint8Array, ArrayBuffer or CSV string/);
});

test('write → read round trip: values, dates, formulas, formats, objects as rows', async () => {
  const file = await write([
    {
      name: 'Data',
      rows: [
        ['text', 'num', 'when', 'flag', 'formula', 'styled'],
        ['a', 1.5, utc(2024, 1, 29), true, { formula: '=B2*2' }, { value: 0.25, format: '0%', bold: true }],
        [null, -7, utc(2024, 1, 29, 13, 45, 10), false, { formula: '=B3*2', result: -14 }, { value: utc(2001, 0, 1) }],
        [{ formula: '="x"&"y"', result: 'xy' }, { formula: '=1>2', result: false }, { formula: '=1', result: null }],
      ],
      columns: [{ width: 20 }, { format: '0.00' }],
      header: true,
    },
    { name: 'People', rows: [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', extra: 'x' }] },
  ]);
  assert.ok(file instanceof Uint8Array);
  const [data, objects] = await read(file);
  assert.deepEqual(data.rows, [
    ['text', 'num', 'when', 'flag', 'formula', 'styled'],
    ['a', 1.5, utc(2024, 1, 29), true, 0, 0.25], // formulas: no cached result until Excel recalculates…
    [null, -7, utc(2024, 1, 29, 13, 45, 10), false, -14, utc(2001, 0, 1)], // …unless given one
    ['xy', false, 0, null, null, null],
  ]);
  assert.deepEqual(objects.rows, [['id', 'name', 'extra'], [1, 'Ann', null], [2, 'Bob', 'x']]);
  assert.deepEqual(readSheetSync(writeSync({ rows: [[1]] })), [[1]]);
  assert.deepEqual(sheetNames(writeSync([{ rows: [] }, { rows: [] }])), ['Sheet1', 'Sheet2']);
  // Excel's phantom 1900-02-29: dates before March 1900 still round-trip.
  const early = [utc(1900, 0, 1), utc(1900, 1, 28), utc(1900, 2, 1)];
  assert.deepEqual(readSheetSync(writeSync({ rows: [early] })), [early]);
});

test('write: clear errors', async () => {
  await assert.rejects(write([{ name: 'bad[name]', rows: [] }]), /sheet name "bad\[name\]"/);
  await assert.rejects(write([{ rows: [[new Date('nope')]] }]), /Invalid Date/);
  await assert.rejects(write([{ rows: [[{ weird: 1 }]] }]), /row 0 column 0: cell objects need `value`, `date` or `formula`/);
  await assert.rejects(write([{ rows: [[utc(1850, 0, 1)]] }]), /before 1900/);
  await assert.rejects(write([]), /at least one sheet/);
  assert.throws(() => writeSync([{ name: 'x' }]), /sheet 0 needs a rows array/);
});

test('CSV: read (string or bytes) with numbers detected; write with quoting', async () => {
  const csv = 'name,qty,code\n"Doe, Jane",3,007\n"say ""hi""",-1.5e2,\n';
  const rows = await readSheet(csv);
  assert.deepEqual(rows, [['name', 'qty', 'code'], ['Doe, Jane', 3, '007'], ['say "hi"', -150, null]]);
  // Whole numbers too big to hold exactly stay text.
  assert.deepEqual(await readSheet('9007199254740991,9007199254740993,1e300'), [[9007199254740991, '9007199254740993', 1e300]]);
  assert.deepEqual(await readSheet(new TextEncoder().encode(csv)), rows);
  // Blank lines stay as empty rows, so row numbers match Excel's (LF, CRLF and CR line ends).
  assert.deepEqual(await readSheet('\na,b\n\n"x\n\ny",1\r\n\r\nz\r\rq\n\n'), [[null, null], ['a', 'b'], [null, null], ['x\n\ny', 1], [null, null], ['z', null], [null, null], ['q', null]]);
  assert.equal(writeCsv([['a,b', 1, null, true, utc(2020, 0, 1)], ['x"y']]), '"a,b",1,,true,2020-01-01T00:00:00.000Z\n"x""y"\n');
  assert.deepEqual(await readSheet(writeCsv(rows.slice(0, 2))), [['name', 'qty', 'code'], ['Doe, Jane', 3, '007']]);
  // Encodings: UTF-8 with a BOM, UTF-16 with a BOM, and anything else as Windows-1252 (as Excel does).
  const utf16 = (s, be) => new Uint8Array(Buffer.from('\ufeff' + s, 'utf16le').map((b, i, a) => (be ? a[i ^ 1] : b)));
  for (const bytes of [new TextEncoder().encode('\ufeffcafé,1'), utf16('café,1'), utf16('café,1', true), new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x2c, 0x31])]) {
    assert.deepEqual(await readSheet(bytes), [['café', 1]]);
  }
  assert.deepEqual(await readSheet(new Uint8Array([0x93, 0x80, 0x94, 0x0a])), [['“€”']]);
});

test('async and sync give the same result', async () => {
  for (const f of ['exceljs.xlsx', 'sheetjs.ods']) assert.deepEqual(await read(fixture(f)), readSync(fixture(f)));
});

test('CommonJS require works too', () => {
  const cjs = createRequire(import.meta.url)('rapid-sheets');
  assert.deepEqual(cjs.readSheetSync('a,1'), [['a', 1]]);
});

test('index.d.cts matches index.d.ts', () => {
  assert.equal(fs.readFileSync(new URL('../index.d.cts', import.meta.url), 'utf8'), fs.readFileSync(new URL('../index.d.ts', import.meta.url), 'utf8'));
});
