// Fails when Kinyarwanda, French and Kiswahili do not have exactly the same
// texts, or when a translation loses or invents a {placeholder}.
import fs from 'node:fs';

const langs = ['rw', 'fr', 'sw'];
const dicts = Object.fromEntries(langs.map((l) => [l, JSON.parse(fs.readFileSync(new URL(`../web/src/i18n/${l}.json`, import.meta.url), 'utf8'))]));
const placeholders = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join(' ');
const problems = [];
const all = new Set(langs.flatMap((l) => Object.keys(dicts[l])));
for (const key of all) {
  for (const l of langs) {
    const v = dicts[l][key];
    if (typeof v !== 'string' || !v.trim()) problems.push(`${l}: missing "${key}"`);
    else if (placeholders(v) !== placeholders(key)) problems.push(`${l}: placeholders differ in "${key}"`);
  }
}
if (problems.length) {
  console.error(`Translation check failed (${problems.length}):\n${problems.slice(0, 50).join('\n')}`);
  process.exit(1);
}
console.log(`Translations OK: ${all.size} texts in ${langs.join(', ')}.`);
