// Price coverage of the app's shopping-list corpus (src/prices/coverageCorpus.ts in the app) against the
// store files in out/prices. Runs the app's own code (lookup, parseIngredientLines, costList), so the
// numbers are what the price comparison would show. Nothing is written.
//
//   node --import ./scripts/ts-register.mjs scripts/coverage.mjs <app path> [--out <dir>] [--json <file>] [--spot <n>]
//
// Two figures per chain, each the mean over that chain's store files:
//   found  - the item resolves to a dictionary id and the store has a price for it (amount ignored)
//   priced - what the app prices: recipe lines with their parsed amount, typed items with none (as typed)
// Wrong = a line that resolves to an id other than the one the corpus expects (priced as another product).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const app = argv[0];
if (!app || app.startsWith('--')) {
  console.error('usage: node --import ./scripts/ts-register.mjs scripts/coverage.mjs <app path> [--out <dir>] [--json <file>] [--spot <n>]');
  process.exit(2);
}
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i > 0 ? argv[i + 1] : dflt;
};
const OUT = resolve(opt('--out', new URL('../out', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const imp = (p) => import(pathToFileURL(resolve(app, p)).href);

const { RECIPE_LINES, TYPED_ITEMS, REPO_NAMES } = await imp('src/prices/coverageCorpus.ts');
const { lookupIngredient } = await imp('src/model/diet.ts');
const { seedItems } = await imp('src/model/options.ts');
const { parseIngredientLines } = await imp('src/recipes/parseIngredientLines.ts');
const { parseQty } = await imp('src/model/qty.ts');
const { costList } = await imp('src/prices/cost.ts');
const { parsePriceFile } = await imp('src/prices/contract.ts');
const { INGREDIENTS } = await imp('src/model/ingredients.ts');

const UNITS = seedItems('unit').map((s, i) => ({ id: `u_cov${i}x${(i * 7919 + 4242).toString(36)}`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));

let n = 0;
const shop = (name, qty, unitId) => ({ id: `cov${++n}`, name, qty, unitId, aisleId: null, fromRecipeIds: [], checked: false, addedBy: 'coverage' });
const lines = [];
for (const [text, want] of RECIPE_LINES) {
  const row = parseIngredientLines(text, UNITS).groups[0]?.items[0];
  const qty = row ? (parseQty(row.qtyText) ?? null) : null;
  lines.push({ group: 'recipe', text, want, item: shop(row?.name || text, qty, row?.unitId ?? null) });
}
for (const [text, want] of [...TYPED_ITEMS, ...REPO_NAMES]) lines.push({ group: 'typed', text, want, item: shop(text, null, null) });
const items = lines.map((l) => l.item);
const amountless = lines.map((l) => ({ ...l.item, qty: 1, unitId: null }));

// Lexicon level: a store that has every id, unsized and per piece, so only unknown / other-form can miss.
const ALL = Object.fromEntries(INGREDIENTS.map((e) => [e.id, { name: e.id, price: 1, unit: 'each', unitPrice: 1, size: null, sizeUnit: null, weighted: false }]));
const lex = costList(amountless, UNITS, ALL).lines;
const lexicon = { resolved: 0, unknown: [], otherForm: [], wrong: [], rightlyUnpriced: 0, wantedIds: 0 };
lines.forEach((l, i) => {
  const r = lex[i];
  const id = r.status === 'priced' ? lookupIngredient(l.item.name)?.id ?? null : null;
  l.lexId = id;
  l.lexReason = r.status === 'none' ? r.reason : null;
  if (l.want !== null) lexicon.wantedIds++;
  if (r.status === 'priced') {
    if (id === l.want) lexicon.resolved++;
    else lexicon.wrong.push(`${l.text} -> ${id} (want ${l.want})`);
  } else if (l.want === null) lexicon.rightlyUnpriced++;
  else (r.reason === 'unknown' ? lexicon.unknown : lexicon.otherForm).push(`${l.text} (want ${l.want})`);
});

const chains = readdirSync(join(OUT, 'prices'));
const perChain = {};
const missCount = new Map(); // `${reason}|${text}` -> stores
const realMiss = new Map(); // text -> stores where the amount could not be converted
let storeTotal = 0;
for (const chain of chains) {
  const acc = { stores: 0, found: 0, priced: 0, reasons: {} };
  for (const f of readdirSync(join(OUT, 'prices', chain))) {
    const file = parsePriceFile(JSON.parse(readFileSync(join(OUT, 'prices', chain, f), 'utf8')), { chain, store: f.replace(/\.json$/, '') });
    if (!file) continue;
    acc.stores++;
    storeTotal++;
    const real = costList(items, UNITS, file.items).lines;
    lines.forEach((l, i) => {
      if (l.want === null) return; // correctly unpriced lines are neither hits nor misses
      const okId = (r) => r.status === 'priced' && lookupIngredient(l.item.name)?.id === l.want;
      if (l.lexId === l.want && Object.hasOwn(file.items, l.lexId)) acc.found++;
      else {
        const reason = l.lexReason ?? (l.lexId !== l.want ? 'wrong-id' : 'not-sold');
        const key = `${reason}|${l.text}`;
        missCount.set(key, (missCount.get(key) ?? 0) + 1);
      }
      const rr = real[i];
      if (okId(rr)) acc.priced++;
      else {
        const reason = rr.status === 'none' ? rr.reason : 'wrong-id';
        acc.reasons[reason] = (acc.reasons[reason] ?? 0) + 1;
        if (reason === 'no-conversion') realMiss.set(l.text, (realMiss.get(l.text) ?? 0) + 1);
      }
    });
  }
  perChain[chain] = acc;
}

const wanted = lines.filter((l) => l.want !== null).length;
const pct = (x) => `${(100 * x).toFixed(1)}%`;
console.log(`corpus: ${lines.length} lines (${lines.filter((l) => l.group === 'recipe').length} recipe, ${lines.filter((l) => l.group === 'typed').length} typed), ${wanted} with an expected id`);
console.log(`lexicon: ${lexicon.resolved}/${wanted} resolve to the expected id; unknown ${lexicon.unknown.length}, other-form ${lexicon.otherForm.length}, WRONG id ${lexicon.wrong.length}; must-stay-unpriced kept unpriced ${lexicon.rightlyUnpriced}/${lines.length - wanted}`);
const sum = { stores: 0, found: 0, priced: 0, reasons: {} };
console.log('chain       stores  found (id in store)   priced (as the app runs)  misses per store by reason');
for (const [c, a] of Object.entries(perChain)) {
  sum.stores += a.stores;
  sum.found += a.found;
  sum.priced += a.priced;
  for (const [k, v] of Object.entries(a.reasons)) sum.reasons[k] = (sum.reasons[k] ?? 0) + v;
  const reasons = Object.entries(a.reasons).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${(v / a.stores).toFixed(1)}`).join(', ');
  console.log(`${c.padEnd(11)} ${String(a.stores).padStart(6)}  ${(a.found / a.stores).toFixed(1).padStart(6)}/${wanted} ${pct(a.found / a.stores / wanted).padStart(6)}   ${(a.priced / a.stores).toFixed(1).padStart(6)}/${wanted} ${pct(a.priced / a.stores / wanted).padStart(6)}   ${reasons}`);
}
const reasonsAll = Object.entries(sum.reasons).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${(v / sum.stores).toFixed(1)}`).join(', ');
console.log(`${'ALL'.padEnd(11)} ${String(sum.stores).padStart(6)}  ${(sum.found / sum.stores).toFixed(1).padStart(6)}/${wanted} ${pct(sum.found / sum.stores / wanted).padStart(6)}   ${(sum.priced / sum.stores).toFixed(1).padStart(6)}/${wanted} ${pct(sum.priced / sum.stores / wanted).padStart(6)}   ${reasonsAll}`);

const top = [...missCount.entries()].filter(([, v]) => v >= storeTotal / 2).sort((a, b) => b[1] - a[1]);
const byReason = {};
for (const [k] of top) {
  const [reason, text] = k.split('|');
  (byReason[reason] ??= []).push(text);
}
console.log('\nmissing in at least half the stores (amount ignored):');
for (const [r, list] of Object.entries(byReason)) console.log(`  ${r} (${list.length}): ${list.join(' | ')}`);
const conv = [...realMiss.entries()].filter(([, v]) => v >= storeTotal / 2).map(([k]) => k);
if (conv.length) console.log(`  no-conversion with the parsed amount (${conv.length}): ${conv.join(' | ')}`);
if (lexicon.wrong.length) console.log(`\nWRONG id:\n  ${lexicon.wrong.join('\n  ')}`);

const json = opt('--json');
if (json) writeFileSync(json, JSON.stringify({ lines: lines.length, wanted, lexicon, perChain, byReason }, null, 1));
