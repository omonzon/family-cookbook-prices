import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeBody } from '../src/http.mjs';
import { parsePriceFull } from '../src/parse.mjs';
import { loadRules, compileRules, matchStore, normalizeName, startsWithWord, hasWordStart } from '../src/match.mjs';

const rules = loadRules();
const dictionary = JSON.parse(readFileSync(new URL('../data/dictionary.json', import.meta.url), 'utf8'));
const CHAINS = ['shufersal', 'ramilevi', 'yochananof', 'carrefour', 'osherad', 'tivtaam'];
const matched = Object.fromEntries(
  CHAINS.map((c) => [c, matchStore(parsePriceFull(decodeBody(readFileSync(new URL(`./fixtures/${c}-pricefull.xml`, import.meta.url)))).items, rules)]),
);

// The 15 shopping-list names of the feasibility study (section 4), as dictionary ids, with what a
// correct answer must look like. `w`: must be weighted. `bad`: words the answer must not contain.
const SAMPLES = [
  { list: 'סוכר חום', id: 'brown-sugar', start: ['סוכר חום', 'סוכר דמררה'], unit: 'kg' },
  { list: 'קמח לבן', id: 'flour', start: ['קמח'], bad: ['תופח', 'מלא', 'כוסמין', 'שקדים'], unit: 'kg' },
  { list: 'ביצים L', id: 'egg', start: ['ביצים'], unit: 'each' },
  { list: 'חלב 3%', id: 'milk', start: ['חלב'], bad: ['שוקו', 'סויה', 'קוקוס'], unit: 'l' },
  { list: 'שמן קנולה', id: 'oil', start: ['שמן'], bad: ['טונה', 'זית'], unit: 'l' },
  { list: 'תמצית וניל', id: 'vanilla', start: ['תמצית'], must: 'וניל' },
  { list: 'לימון', id: 'lemon', start: ['לימון'], bad: ['רוטב', 'כבוש', 'סודה'], w: true },
  { list: 'חמאה', id: 'butter', start: ['חמאה'], bad: ['מרגרינה', 'בטעם'], unit: 'kg' },
  { list: 'שמנת מתוקה', id: 'cream', start: ['שמנת'], bad: ['צמחית', 'חמוצה'], unit: 'l' },
  { list: 'אבקת אפייה', id: 'baking-powder', start: ['אבקת אפי'], unit: 'kg' },
  { list: 'שוקולד מריר', id: 'dark-chocolate', start: ['שוקולד מריר'], unit: 'kg' },
  { list: 'אורז', id: 'rice', start: ['אורז'], bad: ['מיקס', 'פתיתים', 'פריכיות'], unit: 'kg' },
  { list: 'בצל', id: 'onion', start: ['בצל'], bad: ['ירוק', 'מטוגן', 'פתיתים'], w: true },
  { list: 'עגבניות', id: 'tomato', start: ['עגבני'], bad: ['מרוסקות', 'שימורים', 'חתוכות', 'רסק'], w: true },
  { list: 'חזה עוף', id: 'chicken-breast', start: ['חזה עוף'], bad: ['שניצל', 'פסטרמה'], unit: 'kg' },
];

// Which samples each trimmed fixture can answer (a store that does not sell an item cannot match it).
const MIN_FOUND = { shufersal: 13, ramilevi: 15, yochananof: 13, carrefour: 12, osherad: 13, tivtaam: 13 };

for (const c of CHAINS) {
  test(`15 samples: ${c}`, () => {
    let found = 0;
    for (const s of SAMPLES) {
      const got = matched[c][s.id];
      if (!got) continue;
      found++;
      const n = got.name;
      assert.ok(s.start.some((p) => n.startsWith(p)), `${c} ${s.list}: "${n}" does not start with ${s.start}`);
      for (const b of s.bad ?? []) assert.ok(!n.includes(b), `${c} ${s.list}: "${n}" contains "${b}"`);
      if (s.must) assert.ok(n.includes(s.must), `${c} ${s.list}: "${n}" lacks "${s.must}"`);
      if (s.w) assert.equal(got.weighted, true, `${c} ${s.list}: "${n}" should be sold by weight`);
      if (s.unit) assert.equal(got.unit, s.unit, `${c} ${s.list}: "${n}" unit`);
      assert.ok(got.unitPrice > 0);
    }
    assert.ok(found >= MIN_FOUND[c], `${c}: only ${found} of 15 found`);
  });
}

test('tomatoes are never canned crushed tomatoes, at any chain', () => {
  for (const c of CHAINS) {
    const t = matched[c].tomato;
    if (t) assert.equal(t.weighted, true, `${c}: ${t.name}`);
  }
});

test('lemon is never lemon sauce or soda; butter never margarine', () => {
  for (const c of CHAINS) {
    assert.ok(!/רוטב|סודה|לימונדה/.test(matched[c].lemon?.name ?? ''), c);
    assert.ok(!/מרגרינה|בטעם/.test(matched[c].butter?.name ?? ''), c);
  }
});

test('vanilla: the flavoured extract "תמצית בטעם וניל" is accepted (documented in match-rules.json)', () => {
  assert.match(matched.ramilevi.vanilla.name, /^תמצית בטעם וניל/);
});

test('eggs: price per egg, the count read from the name', () => {
  assert.equal(matched.ramilevi.egg.sizeUnit, 'each');
  assert.ok([12, 18, 30].includes(matched.ramilevi.egg.size));
  assert.ok(matched.ramilevi.egg.unitPrice > 0.5 && matched.ramilevi.egg.unitPrice < 3);
  assert.ok([12, 18, 30].includes(matched.tivtaam.egg.size));
});

test('eggs: Tiv Taam trays "ביצים אריזון 12 גדול" (Quantity 1, no unit word) are 12 eggs', () => {
  const items = [
    { name: 'ביצים אריזון 12 גדול', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 14.54 },
    { name: 'ביצים אריזון 18 בינוני', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 20 },
    { name: 'ביצים אומגה 3 12 יח L', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 25.9 },
  ];
  const egg = matchStore(items, rules).egg;
  assert.equal(egg.name, 'ביצים אריזון 18 בינוני');
  assert.equal(egg.size, 18);
  assert.equal(egg.unitPrice, 1.11);
});

test('every rule id exists in the app dictionary', () => {
  for (const id of Object.keys(rules)) assert.ok(dictionary.ids[id], `unknown dictionary id ${id}`);
});

test('every matched item satisfies the contract shape', () => {
  for (const c of CHAINS) {
    for (const [id, it] of Object.entries(matched[c])) {
      assert.ok(rules[id]);
      assert.ok(it.price > 0 && it.unitPrice > 0, `${c}/${id}`);
      assert.ok(['kg', 'l', 'each'].includes(it.unit));
      if (it.weighted) assert.equal(it.size, undefined);
      else assert.ok(it.size > 0 && ['g', 'ml', 'each'].includes(it.sizeUnit));
    }
  }
});

test('word rules: whole-word start, word-start negatives, quotes ignored', () => {
  assert.equal(normalizeName('קוטג\' 5% 250 גר'), 'קוטג 5% 250 גר');
  assert.equal(startsWithWord(normalizeName('סוכריות גומי'), 'סוכר'), false);
  assert.equal(startsWithWord(normalizeName('סוכר לבן 1 ק"ג'), 'סוכר'), true);
  assert.equal(startsWithWord(normalizeName('בצלצלי שאלוט'), 'בצל'), false);
  assert.equal(startsWithWord(normalizeName('אורזו 500 גרם'), 'אורז'), false);
  assert.equal(startsWithWord(normalizeName('סוכר.גלי פירות'), 'סוכר'), true); // so "גלי" is a sugar negative
  assert.equal(hasWordStart('עגבניות מרוסקות 800', 'מרוסקות'), true);
  assert.equal(hasWordStart('חמאה מלוחה', 'מלח'), false);
});

test('compileRules: allow lifts a default negative for one id only', () => {
  const r = compileRules({ defaults: { not: ['בטעם'] }, rules: { a: { starts: ['x'], allow: ['בטעם'] }, b: { starts: ['y'] } } });
  assert.ok(!r.a.not.includes('בטעם'));
  assert.ok(r.b.not.includes('בטעם'));
});

test('cheapest unit price wins among survivors; implausible unit prices are dropped', () => {
  const r = compileRules({ rules: { flour: { starts: ['קמח לבן'], unit: 'kg', unitPrice: [1.5, 25] } } });
  const items = [
    { name: 'קמח לבן 1 ק"ג', quantity: 1, unitQty: 'קילוגרם', price: 6.9 },
    { name: 'קמח לבן 5 ק"ג', quantity: 5, unitQty: 'קילוגרם', price: 24.9 },
    { name: 'קמח לבן', quantity: 1000, unitQty: 'יחידות', price: 1.2 }, // 0.0012 / each: wrong unit
    { name: 'קמח לבן 1', quantity: 1, unitQty: 'גרם', price: 5 }, // 5000 / kg: dropped by the bound
  ];
  assert.equal(matchStore(items, r).flour.name, 'קמח לבן 5 ק"ג');
});
