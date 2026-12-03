// Browsers, Deno, anything with fetch + top-level await. Loads the .wasm next to this file.
import init, * as w from '../wasm/rapid_sheets.js';
import { setBinding } from './binding.js';
await init({ module_or_path: new URL('../wasm/rapid_sheets_bg.wasm', import.meta.url) });
setBinding(w);
export * from './api.js';
export const backend = 'wasm';
