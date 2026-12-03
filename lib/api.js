// The public API. Each function calls the Rust binding (same shape for native and WASM).
import { raw } from './binding.js';

const bytes = (input) => {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (typeof input === 'string') return new TextEncoder().encode(input); // CSV text
  throw new TypeError('input must be a Buffer, Uint8Array, ArrayBuffer or CSV string');
};

// Rust sends one JSON string (V8 parses it far faster than building cells one native call at a
// time). Dates can't be JSON, so each sheet lists their [row, col] positions; only those cells
// are touched here.
const decode = (json) => {
  const book = JSON.parse(json);
  for (const s of book) {
    const { rows, dates, keys } = s;
    for (let i = 0; i < dates.length; i += 2) {
      const row = rows[dates[i]];
      const k = keys ? keys[dates[i + 1]] : dates[i + 1];
      row[k] = new Date(row[k]);
    }
    delete s.dates;
    delete s.keys;
  }
  return book;
};

const readOpts = (o = {}) => JSON.stringify({ sheets: o.sheets ?? [], header: !!o.header });

/** Every sheet (or `options.sheets`) as `{ name, rows }`. Native: runs off the main thread. */
export const read = async (input, options) => decode(await (raw.read ?? raw.readSync)(bytes(input), readOpts(options)));

/** Same as `read`, but blocks until done. */
export const readSync = (input, options) => decode(raw.readSync(bytes(input), readOpts(options)));

/** One sheet's rows (the first by default). With `{ header: true }`, objects keyed by the first row. */
export const readSheet = async (input, sheet = 0, options) => (await read(input, { ...options, sheets: [sheet] }))[0].rows;

/** Same as `readSheet`, but blocks until done. */
export const readSheetSync = (input, sheet = 0, options) => readSync(input, { ...options, sheets: [sheet] })[0].rows;

/** Sheet names in workbook order, without reading any cells. */
export const sheetNames = (input) => raw.sheetNames(bytes(input));

const cell = (v) => {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) throw new RangeError('Invalid Date in rows');
    return { date: v.getTime() };
  }
  if (v !== null && typeof v === 'object' && v.value instanceof Date) return { ...v, value: cell(v.value) };
  return v;
};

// Rows given as objects become a header row (the union of their keys, in first-seen order) plus values.
const sheet = (s, i) => {
  if (!s || !Array.isArray(s.rows)) throw new TypeError(`sheet ${i} needs a rows array`);
  let { rows, header } = s;
  if (rows.length && !Array.isArray(rows[0])) {
    const keys = [...new Set(rows.flatMap(Object.keys))];
    rows = [keys, ...rows.map((r) => keys.map((k) => r[k] ?? null))];
    header ??= true;
  }
  return { ...s, header: !!header, rows: rows.map((r) => r.map(cell)) };
};

const encode = (sheets) => {
  if (!Array.isArray(sheets)) sheets = [sheets];
  return JSON.stringify(sheets.map(sheet));
};

/** An XLSX file from one sheet or an array of `{ name?, rows, columns?, header? }`. Native: off the main thread. */
export const write = async (sheets) => (raw.write ?? raw.writeSync)(encode(sheets));

/** Same as `write`, but blocks until done. */
export const writeSync = (sheets) => raw.writeSync(encode(sheets));

/** Rows (arrays) to CSV text. Dates become ISO 8601 strings. */
export const writeCsv = (rows) => {
  if (!Array.isArray(rows)) throw new TypeError('rows must be an array of arrays');
  return raw.writeCsv(JSON.stringify(rows.map((r) => r.map((v) => (v instanceof Date ? v.toISOString() : v)))));
};
