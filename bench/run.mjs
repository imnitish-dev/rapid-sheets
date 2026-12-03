// node run.mjs "<task>" "<library>": median of 3 timed runs after a warm-up, plus peak memory.
import { TASKS } from './tasks.mjs';
const [task, lib] = process.argv.slice(2);
const t = TASKS[task], input = t.input();
const base = process.memoryUsage().rss;
await t[lib](input);
const times = [];
for (let i = 0; i < 3; i++) { const s = performance.now(); await t[lib](input); times.push(performance.now() - s); }
times.sort((a, b) => a - b);
console.log(JSON.stringify({ ms: times[1], peakMB: (process.resourceUsage().maxRSS * 1024 - base) / 1e6 }));
