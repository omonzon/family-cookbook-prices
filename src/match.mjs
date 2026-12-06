// Picks, for each priced dictionary id, the one store item that stands for it (data/match-rules.json):
// the name STARTS with one of the rule's phrases, no negative word begins a word of the name,
// the unit fits, the price per unit is plausible, weighted produce first where the rule says so,
// no unit-price outlier far under the median, the usual pack size first, and then the cheapest price per unit.
import { readFileSync } from 'node:fs';
import { measure } from './units.mjs';

/** Name text for comparison: no quotes or geresh, dashes and dots as spaces, one space, lower case. */
export function normalizeName(s) {
  return String(s ?? '')
    .replace(/["'״׳”“’`]/g, '')
    .replace(/[-–_.,/\\()+*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const LETTER = /[א-תa-z]/;

/** True when `name` (normalised) starts with `phrase` as whole words. */
export function startsWithWord(name, phrase) {
  if (!name.startsWith(phrase)) return false;
  const next = name.charAt(phrase.length);
  return next === '' || !LETTER.test(next);
}

/** True when some word of `name` (normalised) begins with `word` (which may hold spaces). */
export function hasWordStart(name, word) {
  let i = name.indexOf(word);
  while (i >= 0) {
    if (i === 0 || !LETTER.test(name.charAt(i - 1))) return true;
    i = name.indexOf(word, i + 1);
  }
  return false;
}

const BARE_COUNTS = /(?<![\d.])(6|10|12|15|18|20|24|30)(?![\d.%])/;

/** Rules file -> compiled rules { id -> rule }. */
export function compileRules(json) {
  const defaults = (json.defaults?.not ?? []).map(normalizeName);
  const out = {};
  for (const [id, r] of Object.entries(json.rules)) {
    if (id.startsWith('_')) continue;
    const allow = new Set((r.allow ?? []).map(normalizeName));
    out[id] = {
      id,
      starts: r.starts.map(normalizeName),
      not: [...defaults.filter((w) => !allow.has(w)), ...(r.not ?? []).map(normalizeName)],
      units: new Set([r.unit ?? 'kg'].flat()),
      weighted: r.weighted ?? 'any',
      size: r.size ?? null,
      unitPrice: r.unitPrice ?? null,
      bareCount: !!r.bareCount,
    };
  }
  return out;
}

export function loadRules(path = new URL('../data/match-rules.json', import.meta.url)) {
  return compileRules(JSON.parse(readFileSync(path, 'utf8')));
}

/** Items of one store, each with its normalised name and measure, computed once. */
export function prepare(items) {
  return items
    .filter((it) => typeof it.price === 'number' && it.price > 0 && it.name)
    .map((it) => ({ it, norm: normalizeName(it.name), m: measure(it) }));
}

function withBareCount(c) {
  if (c.m.sizeUnit !== 'each' || c.m.size !== 1) return c;
  const n = BARE_COUNTS.exec(c.it.name)?.[1];
  if (!n) return c;
  const size = Number(n);
  return { ...c, m: { ...c.m, size, unitPrice: Math.round((c.it.price / size) * 100) / 100 } };
}

const OUTLIER_MIN_CANDIDATES = 4;
const OUTLIER_FACTOR = 4;

/**
 * Drops candidates whose unit price is under a quarter of the median of the same unit: a pack size read
 * wrongly ("18 ק"ג" for 1.8 kg) makes a product look far cheaper, and the cheapest wins. Only with at
 * least 4 candidates of that unit, so a short list is left alone.
 */
export function dropOutliers(cands) {
  const byUnit = new Map();
  for (const c of cands) {
    if (!byUnit.has(c.m.unit)) byUnit.set(c.m.unit, []);
    byUnit.get(c.m.unit).push(c.m.unitPrice);
  }
  const floor = new Map();
  for (const [unit, prices] of byUnit) {
    if (prices.length < OUTLIER_MIN_CANDIDATES) continue;
    const s = [...prices].sort((a, b) => a - b);
    const mid = s.length >> 1;
    const median = s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    floor.set(unit, median / OUTLIER_FACTOR);
  }
  return cands.filter((c) => !(c.m.unitPrice < (floor.get(c.m.unit) ?? 0)));
}

/** The best candidate for one rule among prepared items, or null. */
export function pick(rule, prepared) {
  let cands = prepared.filter((c) => rule.starts.some((p) => startsWithWord(c.norm, p)) && !rule.not.some((w) => hasWordStart(c.norm, w)));
  if (rule.bareCount) cands = cands.map(withBareCount);
  cands = cands.filter((c) => c.m.unitPrice !== null && rule.units.has(c.m.unit));
  if (rule.unitPrice) cands = cands.filter((c) => c.m.unitPrice >= rule.unitPrice[0] && c.m.unitPrice <= rule.unitPrice[1]);
  if (rule.weighted === 'only') cands = cands.filter((c) => c.m.weighted);
  else if (rule.weighted === 'never') cands = cands.filter((c) => !c.m.weighted);
  else if (rule.weighted === 'prefer' && cands.some((c) => c.m.weighted)) cands = cands.filter((c) => c.m.weighted);
  cands = dropOutliers(cands);
  if (rule.size) {
    const [lo, hi] = rule.size;
    const inRange = cands.filter((c) => c.m.weighted || (c.m.size >= lo && c.m.size <= hi));
    if (inRange.length) cands = inRange;
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.m.unitPrice - b.m.unitPrice || a.it.price - b.it.price || a.it.name.length - b.it.name.length);
  return cands[0];
}

/** Contract item for a chosen candidate (DATA_CONTRACT.md, prices/<chain>/<store>.json). */
export function toContractItem(c) {
  const { it, m } = c;
  if (m.weighted) return { name: it.name, price: m.unitPrice, unit: 'kg', unitPrice: m.unitPrice, weighted: true };
  return { name: it.name, price: Math.round(it.price * 100) / 100, unit: m.unit, unitPrice: m.unitPrice, size: m.size, sizeUnit: m.sizeUnit };
}

/**
 * All rules against one store's items -> { id: { item, code, shelf } }: the contract item, the chosen shelf
 * product's item code, and its raw price as the chain lists it ({ price, weighted, perKg }), so a promotion
 * can be tied to exactly this product (src/promo.mjs).
 */
export function matchStoreDetailed(items, rules) {
  const prepared = prepare(items);
  const out = {};
  for (const rule of Object.values(rules)) {
    const c = pick(rule, prepared);
    if (!c) continue;
    const perKg = c.m.weighted && Math.abs(c.m.unitPrice - c.it.price) < 0.005;
    out[rule.id] = { item: toContractItem(c), code: c.it.code ?? '', shelf: { price: c.it.price, weighted: c.m.weighted, perKg } };
  }
  return out;
}

/** All rules against one store's items -> { id: contract item }. */
export function matchStore(items, rules) {
  return Object.fromEntries(Object.entries(matchStoreDetailed(items, rules)).map(([id, d]) => [id, d.item]));
}
