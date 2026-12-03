// One benchmark task per (library, job). run.mjs times them in a fresh process each.
import fs from 'node:fs';
const data = new URL('data/', import.meta.url);
export const file = (f) => fs.readFileSync(new URL(f, data));
export const ROWS = 100_000;
export const table = () => {
  const rows = [['id', 'name', 'email', 'amount', 'qty', 'date', 'active', 'city', 'score', 'note']];
  const cities = ['Delhi', 'Mumbai', 'Pune', 'Chennai', 'Kolkata'];
  for (let i = 1; i <= ROWS; i++) {
    rows.push([i, `User ${i}`, `user${i}@example.com`, (i * 37.13) % 10000, i % 97, new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 864e5), i % 3 === 0, cities[i % 5], i / 7, i % 10 ? '' : `note ${i}`]);
  }
  return rows;
};

export const TASKS = {
  'read 100k×10 XLSX': {
    'rapid-sheets': async (b) => (await import('rapid-sheets')).readSheet(b),
    'xlsx (SheetJS)': async (b) => { const X = (await import('xlsx')).default; const wb = X.read(b, { cellDates: true }); return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 }); },
    exceljs: async (b) => { const E = (await import('exceljs')).default; const wb = new E.Workbook(); await wb.xlsx.load(b); const out = []; wb.worksheets[0].eachRow((r) => out.push(r.values)); return out; },
    'read-excel-file': async (b) => (await import('read-excel-file/node')).default(b),
    input: () => file('big.xlsx'),
  },
  'write 100k×10 XLSX': {
    'rapid-sheets': async (rows) => (await import('rapid-sheets')).write({ rows }),
    'xlsx (SheetJS)': async (rows) => { const X = (await import('xlsx')).default; const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), 'S'); return X.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true }); },
    exceljs: async (rows) => { const E = (await import('exceljs')).default; const wb = new E.Workbook(); wb.addWorksheet('S').addRows(rows); return wb.xlsx.writeBuffer(); },
    'write-excel-file': async (rows) => (await import('write-excel-file/node')).default(rows.map((r) => r.map((value) => ({ value }))), { buffer: true, dateFormat: 'yyyy-mm-dd' }),
    input: table,
  },
};
