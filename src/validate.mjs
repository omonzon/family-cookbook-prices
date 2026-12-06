// A tiny schema check of the published files against DATA_CONTRACT.md (schema 1).
// Returns a list of problems; an empty list means valid.

const CHAIN_ID = /^[a-z]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';

export const MAX_STORE_FILE_BYTES = 60 * 1024;
/** Longest promo text, in characters ("מבצע מועדון: 10 ב-100.90 ₪" is 26). */
export const MAX_PROMO_TEXT = 40;

export function validateStores(doc) {
  const e = [];
  if (!doc || typeof doc !== 'object') return ['stores.json: not an object'];
  if (doc.schema !== 1) e.push('stores.json: schema must be 1');
  if (!isStr(doc.updated) || !ISO.test(doc.updated)) e.push('stores.json: updated must be an ISO UTC time');
  if (!Array.isArray(doc.chains) || !doc.chains.length) e.push('stores.json: chains must be a non-empty array');
  const chains = new Set();
  for (const c of doc.chains ?? []) {
    if (!isStr(c.id) || !CHAIN_ID.test(c.id)) e.push(`stores.json: bad chain id ${JSON.stringify(c.id)}`);
    if (!isStr(c.name) || !c.name) e.push(`stores.json: chain ${c.id} has no name`);
    chains.add(c.id);
  }
  if (!Array.isArray(doc.stores)) return [...e, 'stores.json: stores must be an array'];
  const seen = new Set();
  doc.stores.forEach((s, i) => {
    const at = `stores.json: stores[${i}]`;
    if (!chains.has(s.chain)) e.push(`${at}: chain ${s.chain} is not in chains`);
    if (!isStr(s.id) || !/^\d+$/.test(s.id)) e.push(`${at}: id must be a string of digits`);
    if (!isStr(s.name) || !s.name) e.push(`${at}: name missing`);
    if (!isStr(s.city)) e.push(`${at}: city must be a string`);
    if (!isStr(s.address)) e.push(`${at}: address must be a string`);
    if (typeof s.online !== 'boolean') e.push(`${at}: online must be a boolean`);
    const hasLat = 'lat' in s, hasLng = 'lng' in s;
    if (hasLat !== hasLng) e.push(`${at}: lat and lng go together`);
    if (hasLat && !(isNum(s.lat) && isNum(s.lng) && s.lat > 29 && s.lat < 34 && s.lng > 34 && s.lng < 36)) e.push(`${at}: lat/lng outside Israel`);
    const k = `${s.chain}/${s.id}`;
    if (seen.has(k)) e.push(`${at}: duplicate ${k}`);
    seen.add(k);
  });
  return e;
}

export function validatePrices(doc, { chain, store, dictionary } = {}) {
  const e = [];
  const at = `prices/${chain ?? doc?.chain}/${store ?? doc?.store}.json`;
  if (!doc || typeof doc !== 'object') return [`${at}: not an object`];
  if (doc.schema !== 1) e.push(`${at}: schema must be 1`);
  if (chain && doc.chain !== chain) e.push(`${at}: chain mismatch`);
  if (store && doc.store !== store) e.push(`${at}: store mismatch`);
  if (!isStr(doc.updated) || !ISO.test(doc.updated)) e.push(`${at}: updated must be an ISO UTC time`);
  if (!doc.items || typeof doc.items !== 'object' || Array.isArray(doc.items)) return [...e, `${at}: items must be an object`];
  for (const [id, it] of Object.entries(doc.items)) {
    const w = `${at}: items.${id}`;
    if (dictionary && !dictionary[id]) e.push(`${w}: not a dictionary id`);
    if (!isStr(it.name) || !it.name) e.push(`${w}: name missing`);
    if (!isNum(it.price) || it.price <= 0) e.push(`${w}: price must be > 0`);
    if (!['kg', 'l', 'each'].includes(it.unit)) e.push(`${w}: unit must be kg, l or each`);
    if (!isNum(it.unitPrice) || it.unitPrice <= 0) e.push(`${w}: unitPrice must be > 0`);
    if (it.weighted === true) {
      if ('size' in it || 'sizeUnit' in it) e.push(`${w}: a weighted item has no size`);
    } else {
      if ('weighted' in it) e.push(`${w}: weighted is true or absent`);
      if ('size' in it !== 'sizeUnit' in it) e.push(`${w}: size and sizeUnit go together`);
      if ('size' in it && !(isNum(it.size) && it.size > 0)) e.push(`${w}: size must be > 0`);
      if ('sizeUnit' in it && !['g', 'ml', 'each'].includes(it.sizeUnit)) e.push(`${w}: sizeUnit must be g, ml or each`);
    }
    if ('promo' in it) {
      const p = it.promo;
      if (!p || typeof p !== 'object' || Array.isArray(p)) e.push(`${w}: promo must be an object`);
      else {
        if (!isStr(p.text) || !p.text.trim() || p.text.length > MAX_PROMO_TEXT) e.push(`${w}: promo.text must be 1-${MAX_PROMO_TEXT} characters`);
        if (typeof p.club !== 'boolean') e.push(`${w}: promo.club must be a boolean`);
        const extraP = Object.keys(p).filter((k) => k !== 'text' && k !== 'club');
        if (extraP.length) e.push(`${w}: promo has fields outside the contract: ${extraP.join(', ')}`);
      }
    }
    const extra = Object.keys(it).filter((k) => !['name', 'price', 'unit', 'unitPrice', 'size', 'sizeUnit', 'weighted', 'promo'].includes(k));
    if (extra.length) e.push(`${w}: fields outside the contract: ${extra.join(', ')}`);
  }
  return e;
}
