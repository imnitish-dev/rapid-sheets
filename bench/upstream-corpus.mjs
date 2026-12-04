// Reads every spreadsheet in the other libraries' test corpora with rapid-sheets and with SheetJS,
// and reports (a) files rapid-sheets fails on, crashes on or hangs on, and (b) cells where the two
// disagree, grouped by kind. Not part of `npm test`: the corpus is ~2 GB.
//
//   cd bench && npm ci && node upstream-corpus.mjs [corpus-dir]
//
// Without a directory it fetches, into $TMPDIR/rapid-sheets-upstream:
// - SheetJS test_files (Apache-2.0): the GitHub repo is no longer public, so the last full snapshot
//   Software Heritage archived (master fb4bdf0, 2022-12-01, ~240 MB download).
// - exceljs spec/integration/data and read-excel-file test/testCases (MIT), shallow git clones.
// Every file runs in a child process with a timeout, so a crash or hang is recorded, not fatal.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, fork } from 'node:child_process';

const EXTS = /\.(xlsx|xlsm|xlsb|xls|xls5|biff5|ods|csv)$/i;
const TIMEOUT_MS = 120_000;
const SWH = 'https://archive.softwareheritage.org/api/1/vault/flat/swh:1:dir:d23be0099ee04887ba8f17eebeeee9559d72a140/raw/';

if (process.argv[2] === '--child') child();
else await parent(process.argv[2]);

async function parent(dir) {
  dir ??= fetchCorpus(path.join(os.tmpdir(), 'rapid-sheets-upstream'));
  const files = walk(dir).filter((f) => EXTS.test(f)).sort();
  console.error(`${files.length} files under ${dir}`);
  const results = [];
  let worker;
  const spawn = () => (worker = fork(new URL(import.meta.url).pathname, ['--child'], { env: { ...process.env, TZ: 'UTC' }, execArgv: ['--max-old-space-size=8192'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
  spawn();
  for (const [i, file] of files.entries()) {
    const rel = path.relative(dir, file);
    let stage = 'rapid-sheets';
    const r = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        worker.kill('SIGKILL');
        resolve({ outcome: stage === 'rapid-sheets' ? 'hang' : 'sheetjs-hang' });
      }, TIMEOUT_MS);
      const onMsg = (m) => {
        if (m.stage) return void (stage = m.stage);
        clearTimeout(timer);
        worker.off('exit', onExit);
        worker.off('message', onMsg);
        resolve(m);
      };
      const onExit = (code, sig) => {
        clearTimeout(timer);
        worker.off('message', onMsg);
        resolve({ outcome: stage === 'rapid-sheets' ? 'crash' : 'sheetjs-crash', detail: `${code ?? sig}` });
      };
      worker.on('message', onMsg);
      worker.once('exit', onExit);
      worker.send(file);
    });
    if (r.outcome.endsWith('hang') || r.outcome.endsWith('crash')) spawn();
    results.push({ file: rel, ...r });
    if (i % 100 === 0) console.error(`${i}/${files.length}`);
  }
  worker.kill();
  report(results);
}

function report(results) {
  const by = (k) => Object.groupBy(results, (r) => r[k]);
  console.log(`\n${results.length} files`);
  for (const [outcome, rs] of Object.entries(by('outcome'))) console.log(`  ${outcome}: ${rs.length}`);
  console.log('\nrapid-sheets errors, by message:');
  const errs = Object.groupBy(results.filter((r) => r.outcome === 'error'), (r) => r.detail.replace(/\d+/g, 'N').replace(/"[^"]*"|'[^']*'/g, '…').slice(0, 110));
  for (const [msg, rs] of Object.entries(errs).sort((a, b) => b[1].length - a[1].length)) console.log(`  ${rs.length} × ${msg}\n      ${rs.slice(0, 6).map((r) => r.file).join(', ')}`);
  console.log('\nmismatch buckets (files with at least one cell of that kind):');
  const buckets = {};
  for (const r of results) for (const [b, ex] of Object.entries(r.buckets ?? {})) (buckets[b] ??= []).push(`${r.file}: ${ex}`);
  for (const [b, list] of Object.entries(buckets).sort((a, c) => c[1].length - a[1].length)) console.log(`  ${list.length} × ${b}\n      ${list.slice(0, 4).join('\n      ')}`);
  for (const r of results.filter((x) => /hang|crash/.test(x.outcome))) console.log(`${r.outcome}: ${r.file} ${r.detail ?? ''}`);
  fs.writeFileSync(path.join(os.tmpdir(), 'rapid-sheets-corpus.json'), JSON.stringify(results, null, 1));
  console.log(`\nfull results: ${path.join(os.tmpdir(), 'rapid-sheets-corpus.json')}`);
}

function fetchCorpus(dir) {
  const sh = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' });
  fs.mkdirSync(dir, { recursive: true });
  const tf = path.join(dir, 'sheetjs-test_files');
  if (!fs.existsSync(tf)) {
    fs.mkdirSync(tf);
    sh('sh', '-c', `curl -sSfL '${SWH}' | tar -xz -C '${tf}' --strip-components 1`);
  }
  for (const [name, url] of [['exceljs', 'https://github.com/exceljs/exceljs'], ['read-excel-file', 'https://github.com/catamphetamine/read-excel-file']]) {
    if (!fs.existsSync(path.join(dir, name))) sh('git', 'clone', '-q', '--depth', '1', url, path.join(dir, name));
  }
  return dir;
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.name === '.git' || e.name === 'node_modules') return [];
    return e.isDirectory() ? walk(p) : e.isFile() ? [p] : [];
  });
}

async function child() {
  const { readSync } = await import('../lib/node.mjs');
  const { default: XLSX } = await import('xlsx');
  process.on('message', (file) => {
    const buf = fs.readFileSync(file);
    let ours;
    try {
      ours = readSync(buf);
    } catch (e) {
      return process.send({ outcome: 'error', detail: e.message });
    }
    process.send({ stage: 'sheetjs' });
    let theirs;
    try {
      const wb = XLSX.read(buf, { type: 'buffer', cellDates: true, dense: true });
      theirs = wb.SheetNames.map((name) => ({ name, cells: sheetjsCells(wb.Sheets[name]) }));
    } catch (e) {
      return process.send({ outcome: 'pass-sheetjs-error', detail: e.message });
    }
    // SheetJS guesses types in CSV (TRUE, dates, "007" → 7); we keep text: separate those buckets.
    const buckets = compare(ours, theirs, /\.csv$/i.test(file) ? 'csv: ' : '');
    process.send({ outcome: Object.keys(buckets).length ? 'mismatch' : 'pass', buckets });
  });
}

// SheetJS cells as Map("r,c" → value) in our representation.
function sheetjsCells(ws) {
  const out = new Map();
  for (const [r, row] of (ws?.['!data'] ?? []).entries()) {
    for (const [c, cell] of (row ?? []).entries()) {
      if (!cell || cell.t === 'z') continue;
      out.set(`${r},${c}`, cell.t === 'e' ? cell.w ?? `#ERR${cell.v}` : cell.v);
    }
  }
  return out;
}

function compare(ours, theirs, prefix) {
  const buckets = {};
  const add = (b, ex) => (buckets[prefix + b] ??= ex);
  const names = ours.map((s) => s.name);
  if (names.join('\0') !== theirs.map((s) => s.name).join('\0')) add('sheet names differ', `${JSON.stringify(names)} vs ${JSON.stringify(theirs.map((s) => s.name))}`);
  for (const t of theirs) {
    const o = ours.find((s) => s.name === t.name);
    if (!o) continue;
    const mine = new Map();
    o.rows.forEach((row, r) => row.forEach((v, c) => v !== null && mine.set(`${r},${c}`, v)));
    for (const key of new Set([...mine.keys(), ...t.cells.keys()])) {
      const a = mine.get(key);
      const b = t.cells.get(key);
      const kind = diff(a, b);
      if (kind) add(kind, `${t.name}!${key}: ${show(a)} vs SheetJS ${show(b)}`);
    }
  }
  return buckets;
}

const show = (v) => (v instanceof Date ? (isNaN(v) ? 'Invalid Date' : v.toISOString()) : JSON.stringify(v));

// Why two values differ, or undefined when they agree.
function diff(a, b) {
  if (a instanceof Date && b instanceof Date) {
    if (isNaN(a) || isNaN(b)) return isNaN(a) === isNaN(b) ? undefined : 'invalid date on one side';
    const d = Math.abs(a - b);
    return d <= 1 ? undefined : d < 1000 ? 'date: sub-second difference' : d % 86_400_000 === 0 ? 'date: whole days apart' : 'date: different';
  }
  if (a === b) return undefined;
  if (a === undefined) return b === '' ? 'empty string: SheetJS only' : `value only in SheetJS (${typeOf(b)})`;
  if (b === undefined) return a === '' ? 'empty string: rapid-sheets only' : `value only in rapid-sheets (${typeOf(a)})`;
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? 'number: last-digit difference' : 'number: different';
  }
  if (typeof a === 'number' && b instanceof Date) return 'number here, date in SheetJS';
  if (a instanceof Date && typeof b === 'number') return 'date here, number in SheetJS';
  if (typeof a === 'string' && typeof b === 'string') {
    if (a.trim() === b.trim()) return 'string: whitespace';
    if (a.replace(/&amp;/g, '&') === b || a === b.replace(/&amp;/g, '&')) return 'string: &amp; unescaping';
    if (/_x[0-9A-Fa-f]{4}_/.test(a + b)) return 'string: _xHHHH_ escapes';
    if (/^#/.test(a) || /^#/.test(b)) return 'error text';
    return 'string: different';
  }
  return `type: ${typeOf(a)} here, ${typeOf(b)} in SheetJS`;
}

const typeOf = (v) => (v instanceof Date ? 'date' : typeof v);
