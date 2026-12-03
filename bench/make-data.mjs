// bench/data/big.xlsx: written by exceljs (shared strings, like Excel), so it isn't tuned for us.
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { table } from './tasks.mjs';
fs.mkdirSync(new URL('data/', import.meta.url), { recursive: true });
const wb = new ExcelJS.Workbook();
wb.addWorksheet('Data').addRows(table());
fs.writeFileSync(new URL('data/big.xlsx', import.meta.url), Buffer.from(await wb.xlsx.writeBuffer()));
console.log('bench/data/big.xlsx', fs.statSync(new URL('data/big.xlsx', import.meta.url)).size, 'bytes');
