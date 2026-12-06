// Prints what each chain returned for the 15 shopping-list names of the feasibility study, from out/
// (one store per chain: the given one or the first), to read matches by eye after a build.
//
//   node scripts/samples.mjs [chain:storeId ...] [--all]   (--all: every priced id, not only the 15)
import { readFileSync, readdirSync } from 'node:fs';

const SAMPLES = ['brown-sugar', 'flour', 'egg', 'milk', 'oil', 'vanilla', 'lemon', 'butter', 'cream', 'baking-powder', 'dark-chocolate', 'rice', 'onion', 'tomato', 'chicken-breast'];
const out = new URL('../out/prices/', import.meta.url);
const picks = Object.fromEntries(process.argv.slice(2).filter((a) => a.includes(':')).map((a) => a.split(':')));
const all = process.argv.includes('--all');
const rules = Object.keys(JSON.parse(readFileSync(new URL('../data/match-rules.json', import.meta.url), 'utf8')).rules);

for (const chain of readdirSync(out)) {
  const files = readdirSync(new URL(`${chain}/`, out)).sort();
  if (!files.length) continue;
  const file = picks[chain] ? `${picks[chain]}.json` : files[0];
  const doc = JSON.parse(readFileSync(new URL(`${chain}/${file}`, out), 'utf8'));
  console.log(`== ${chain} store ${doc.store} (${files.length} stores, ${Object.keys(doc.items).length}/${rules.length} ids, file ${doc.updated})`);
  for (const id of all ? rules : SAMPLES) {
    const it = doc.items[id];
    console.log(`  ${id.padEnd(17)} ${it ? `${it.name} | ${it.price} ₪ | ${it.unitPrice} ₪/${it.unit}${it.weighted ? ' (by weight)' : ` (${it.size} ${it.sizeUnit})`}` : '-'}`);
  }
}
