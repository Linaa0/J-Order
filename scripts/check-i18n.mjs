// Fails the build if any language is missing a text that English has (or has extras),
// or if a translation drops a {placeholder} used by the English text.
import { readFileSync } from 'node:fs';

const dir = new URL('../web/src/i18n/locales/', import.meta.url);
const load = (l) => JSON.parse(readFileSync(new URL(`${l}.json`, dir), 'utf8'));
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]));
const en = new Map(flat(load('en')));
let problems = 0;
for (const lang of ['rw', 'fr', 'sw']) {
  const other = new Map(flat(load(lang)));
  for (const [k, v] of en) {
    if (!other.has(k)) { console.error(`[i18n] ${lang}: missing "${k}"`); problems++; continue; }
    const need = (String(v).match(/\{\w+\}/g) ?? []).sort().join();
    const have = (String(other.get(k)).match(/\{\w+\}/g) ?? []).sort().join();
    if (need !== have) { console.error(`[i18n] ${lang}: "${k}" placeholders ${have || 'none'} ≠ ${need}`); problems++; }
  }
  for (const k of other.keys()) if (!en.has(k)) { console.error(`[i18n] ${lang}: extra "${k}"`); problems++; }
}
if (problems) { console.error(`[i18n] ${problems} problem(s)`); process.exit(1); }
console.log(`[i18n] ${en.size} texts complete in rw, en, fr, sw.`);
