/** A cell as read: empty cells are `null`. Dates are UTC `Date`s; formula cells hold their last calculated value. */
export type Cell = string | number | boolean | Date | null;

/** Accepted input: an XLSX, XLSM, XLSB, XLS or ODS file, or CSV (as bytes or a string). */
export type Input = Uint8Array | ArrayBuffer | string;

export interface ReadOptions {
  /** Sheets to read, by name or 0-based index. Default: all. */
  sheets?: Array<string | number>;
  /** Rows become objects keyed by the first row (empty header cells are named by column letter, duplicates get `_2`, `_3`…). Empty cells are left out of each object. */
  header?: boolean;
}

export interface Sheet<Row = Cell[]> {
  name: string;
  /** Row 0 is the sheet's row 1, column 0 is column A, even when the data starts further in. */
  rows: Row[];
}

/** Every sheet (or `options.sheets`). Native: runs off the main thread. */
export function read(input: Input, options?: ReadOptions & { header?: false }): Promise<Sheet[]>;
export function read(input: Input, options: ReadOptions & { header: true }): Promise<Sheet<Record<string, Cell>>[]>;
/** Same as `read`, but blocks until done. */
export function readSync(input: Input, options?: ReadOptions & { header?: false }): Sheet[];
export function readSync(input: Input, options: ReadOptions & { header: true }): Sheet<Record<string, Cell>>[];

/** One sheet's rows, the first sheet by default. */
export function readSheet(input: Input, sheet?: string | number, options?: { header?: false }): Promise<Cell[][]>;
export function readSheet(input: Input, sheet: string | number, options: { header: true }): Promise<Record<string, Cell>[]>;
/** Same as `readSheet`, but blocks until done. */
export function readSheetSync(input: Input, sheet?: string | number, options?: { header?: false }): Cell[][];
export function readSheetSync(input: Input, sheet: string | number, options: { header: true }): Record<string, Cell>[];

/** Sheet names in workbook order, without reading any cells. */
export function sheetNames(input: Input): string[];

/**
 * A cell to write. Plain values, a `Date` (stored as an Excel date), a formula, or a value with
 * its own number format / bold.
 */
export type WriteCell =
  | string
  | number
  | boolean
  | Date
  | null
  | undefined
  /** `result`: the value readers see until Excel recalculates (otherwise `0`). */
  | { formula: string; result?: string | number | boolean }
  | { value: string | number | boolean | Date | null; format?: string; bold?: boolean };

export interface WriteSheet {
  /** Default `Sheet1`, `Sheet2`… Excel limits names to 31 characters, without `[]:*?/\`. */
  name?: string;
  /** Arrays of cells, or objects: then the header row is made from their keys (and `header` defaults to true). */
  rows: WriteCell[][] | Record<string, WriteCell>[];
  /** Per column: width in characters, and an Excel number format such as `'0.00'`, `'#,##0'` or `'yyyy-mm-dd'`. */
  columns?: Array<{ width?: number; format?: string } | null | undefined>;
  /** Bold first row that stays visible while scrolling. */
  header?: boolean;
}

/** An XLSX file. Native: runs off the main thread. */
export function write(sheets: WriteSheet | WriteSheet[]): Promise<Uint8Array>;
/** Same as `write`, but blocks until done. */
export function writeSync(sheets: WriteSheet | WriteSheet[]): Uint8Array;

/** Rows to CSV text (RFC 4180 quoting). Dates become ISO 8601 strings. */
export function writeCsv(rows: Array<Array<string | number | boolean | Date | null | undefined>>): string;

/** Which engine is running: the native addon, or the WASM build. */
export const backend: 'native' | 'wasm';
