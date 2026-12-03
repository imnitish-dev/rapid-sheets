// Run: npm run build && cd bench && npm install && node make-data.mjs && node bench.js
// Every library runs in its own process: median of 3 runs after a warm-up; peak memory above baseline.
import { execFileSync } from 'node:child_process';
import { TASKS } from './tasks.mjs';
for (const [task, libs] of Object.entries(TASKS)) {
  console.log(`\n### ${task}\n\n| Library | Time | Peak memory |\n|---|---|---|`);
  const res = {};
  for (const lib of Object.keys(libs).filter((k) => k !== 'input')) {
    try { res[lib] = JSON.parse(execFileSync(process.execPath, ['run.mjs', task, lib], { cwd: import.meta.dirname, encoding: 'utf8', maxBuffer: 1e8 }).trim().split('\n').pop()); }
    catch (e) { res[lib] = { error: e.message.split('\n')[0] }; }
  }
  const ours = res['rapid-sheets'].ms;
  for (const [lib, r] of Object.entries(res)) {
    console.log(r.error ? `| ${lib} | failed: ${r.error} | |` : `| ${lib} | ${Math.round(r.ms).toLocaleString('en')} ms${lib === 'rapid-sheets' ? '' : ` (${(r.ms / ours).toFixed(1)}× slower)`} | ${Math.round(r.peakMB)} MB |`);
  }
}
