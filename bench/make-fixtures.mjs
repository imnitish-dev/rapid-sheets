// Writes test/fixtures/* with other libraries, so tests read files we didn't make ourselves.
// Run once: node bench/make-fixtures.mjs (needs bench deps installed).
import fs from 'node:fs';
import XLSX from 'xlsx';
import ExcelJS from 'exceljs';

const out = new URL('../test/fixtures/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const people = [
  ['Name', 'Age', 'Joined', 'Active', 'Score'],
  ['Ann', 31, new Date(Date.UTC(2020, 0, 15)), true, 9.5],
  ['Bob', null, new Date(Date.UTC(1999, 11, 31, 23, 59, 30)), false, -2],
  ['Chloé "C" ünïcode', 45, null, true, 0.1],
];

// SheetJS: XLSX, XLS (BIFF8), XLSB, ODS. cellDates writes real date cells; UTC so tests are timezone-proof.
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(people, { cellDates: true, UTC: true }), 'People');
const offset = XLSX.utils.aoa_to_sheet([['x', 'y'], [1, 2]], { origin: 'C3' });
XLSX.utils.book_append_sheet(wb, offset, 'Offset');
for (const [ext, bookType] of [['xlsx', 'xlsx'], ['xls', 'biff8'], ['xlsb', 'xlsb'], ['ods', 'ods']]) {
  fs.writeFileSync(new URL(`sheetjs.${ext}`, out), XLSX.write(wb, { bookType, type: 'buffer', cellDates: true }));
}

// exceljs: XLSX with a formula and its cached result, styles and a number format.
const ex = new ExcelJS.Workbook();
const ws = ex.addWorksheet('People');
people.forEach((r) => ws.addRow(r));
ws.getRow(1).font = { bold: true };
ws.getCell('B6').value = { formula: 'SUM(B2:B4)', result: 76 };
ws.getColumn(5).numFmt = '0.00';
ex.addWorksheet('Empty');
fs.writeFileSync(new URL('exceljs.xlsx', out), Buffer.from(await ex.xlsx.writeBuffer()));
console.log(fs.readdirSync(out).join(' '));
