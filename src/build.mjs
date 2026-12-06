// npm run build [-- --chains shufersal,ramilevi --max-stores 5 --geocode-minutes 25 --min-items 15]
// Fetches each chain's Stores and PriceFull files, keeps the items that match the dictionary
// rules, adds a display-only promotion text from the store's PromoFull (src/promo.mjs), writes out/stores.json and out/prices/<chain>/<storeId>.json (DATA_CONTRACT.md), validates
// every file, and prints a run report (also out/report.json). A chain that fails is recorded and the
// others go on. Exit code 1 when every chain failed.
import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as shufersal from './fetch/shufersal.mjs';
import * as carrefour from './fetch/carrefour.mjs';
import { ramilevi, yochananof, osherad, tivtaam } from './fetch/cerberus.mjs';
import { victory } from './fetch/victory.mjs';
import { parsePriceFull } from './parse.mjs';
import { pruneRaw } from './http.mjs';
import { loadRules, matchStoreDetailed } from './match.mjs';
import { attachPromos, israelNow } from './promo.mjs';
import { loadCbs, storeEntry, isOnline, Geocoder } from './stores.mjs';
import { validateStores, validatePrices, MAX_STORE_FILE_BYTES } from './validate.mjs';

/** In the order the brief asks for. */
export const CHAINS = [shufersal, ramilevi, victory, yochananof, carrefour, osherad, tivtaam];

const OUT = fileURLToPath(new URL('../out/', import.meta.url));
const DICT = JSON.parse(readFileSync(new URL('../data/dictionary.json', import.meta.url), 'utf8')).ids;

function args(argv) {
  const o = { chains: null, maxStores: Infinity, geocodeMinutes: 25, minItems: 15, concurrency: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === '--chains') (o.chains = v.split(',')), i++;
    else if (a === '--max-stores') (o.maxStores = Number(v)), i++;
    else if (a === '--geocode-minutes') (o.geocodeMinutes = Number(v)), i++;
    else if (a === '--min-items') (o.minItems = Number(v)), i++;
    else if (a === '--concurrency') (o.concurrency = Number(v)), i++;
  }
  return o;
}

async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) await fn(list[i++]);
  }));
}

const write = (path, obj) => {
  const text = JSON.stringify(obj);
  writeFileSync(path, text);
  return Buffer.byteLength(text);
};

/**
 * Adds `promo` to the matched items from the store's PromoFull (display only). Never fails the store:
 * no file or a bad one leaves the items without promotions and is counted in the report.
 */
async function addPromos(chain, storeId, detailed, r, now) {
  if (!chain.promoFullInfo) return 0;
  try {
    if (!(await chain.promoFullInfo(storeId))) {
      r.promoNoFile++;
      return 0;
    }
    return attachPromos(detailed, await chain.fetchPromoFull(storeId), { now });
  } catch (e) {
    for (const d of Object.values(detailed)) delete d.item.promo;
    r.promoFailed.push(`${storeId}: ${e.message}`.slice(0, 200));
    return 0;
  }
}

async function buildChain(chain, rules, o, report) {
  const r = { chain: chain.id, listed: 0, online: 0, withPrices: 0, written: 0, tooFew: 0, failed: [], itemsTried: Object.keys(rules).length, matchedAvg: 0, ids: {}, promoFiles: 0, promoItems: 0, promoNoFile: 0, promoFailed: [], ms: 0, error: null };
  report.chains.push(r);
  const t0 = Date.now();
  const kept = [];
  try {
    const stores = await chain.listStores();
    r.listed = stores.length;
    const physical = stores.filter((s) => !isOnline(s));
    r.online = stores.length - physical.length;
    const todo = [];
    for (const s of physical) {
      const info = await chain.priceFullInfo(s.id);
      if (info) todo.push({ s, info });
    }
    r.withPrices = todo.length;
    let total = 0;
    mkdirSync(join(OUT, 'prices', chain.id), { recursive: true });
    await pool(todo.slice(0, o.maxStores), o.concurrency, async ({ s, info }) => {
      try {
        const items = parsePriceFull(await chain.fetchPriceFull(s.id)).items;
        const detailed = matchStoreDetailed(items, rules);
        const matched = Object.fromEntries(Object.entries(detailed).map(([id, d]) => [id, d.item]));
        const n = Object.keys(matched).length;
        if (n < o.minItems) {
          r.tooFew++;
          return;
        }
        const promos = await addPromos(chain, s.id, detailed, r, o.now);
        const doc = { schema: 1, chain: chain.id, store: s.id, updated: info.updated, items: matched };
        const errs = validatePrices(doc, { chain: chain.id, store: s.id, dictionary: DICT });
        if (errs.length) throw new Error(errs.slice(0, 3).join('; '));
        const bytes = write(join(OUT, 'prices', chain.id, `${s.id}.json`), doc);
        if (bytes > MAX_STORE_FILE_BYTES) throw new Error(`file is ${bytes} bytes`);
        total += n;
        r.promoItems += promos;
        if (promos) r.promoFiles++;
        for (const id of Object.keys(matched)) r.ids[id] = (r.ids[id] ?? 0) + 1;
        r.written++;
        kept.push(s);
      } catch (e) {
        r.failed.push(`${s.id}: ${e.message}`.slice(0, 200));
      }
    });
    r.matchedAvg = r.written ? Math.round((total / r.written) * 10) / 10 : 0;
  } catch (e) {
    r.error = e.message.slice(0, 300);
  }
  r.ms = Date.now() - t0;
  return kept;
}

export async function build(argv = process.argv.slice(2)) {
  const o = { ...args(argv), now: israelNow() };
  const rules = loadRules();
  const cbs = loadCbs();
  const started = new Date();
  const pruned = await pruneRaw(3);
  if (pruned.length) console.log(`removed old downloads: raw/${pruned.join(', raw/')}`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, 'prices'), { recursive: true });
  const report = { started: started.toISOString(), chains: [], geocode: null, files: 0, bytes: 0, largest: 0, invalid: [] };
  const chains = CHAINS.filter((c) => !o.chains || o.chains.includes(c.id));
  const kept = [];
  for (const chain of chains) {
    console.log(`-- ${chain.id}`);
    const stores = await buildChain(chain, rules, o, report);
    kept.push(...stores.map((s) => ({ chain, s })));
    const r = report.chains.at(-1);
    console.log(r.error ? `   FAILED: ${r.error}` : `   ${r.written} files of ${r.withPrices} stores with prices (${r.listed} listed), ${r.matchedAvg} ids matched on average, ${(r.ms / 1000).toFixed(0)} s`);
  }

  // Geocode within the time budget (Nominatim: 1 request per second); the cache keeps the rest for later runs.
  const geocoder = new Geocoder({ maxLookups: Math.floor(o.geocodeMinutes * 60 / 1.1) });
  const entries = [];
  for (const { chain, s } of kept) entries.push(await storeEntry(chain.id, s, { cbs, geocoder }));
  geocoder.save();
  report.geocode = { ...geocoder.stats, placed: entries.filter((e) => 'lat' in e).length, stores: entries.length };

  const usedChains = CHAINS.filter((c) => entries.some((e) => e.chain === c.id)).map((c) => ({ id: c.id, name: c.name }));
  entries.sort((a, b) => (a.chain === b.chain ? a.id.localeCompare(b.id, 'en', { numeric: true }) : a.chain < b.chain ? -1 : 1));
  const storesDoc = { schema: 1, updated: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), chains: usedChains, stores: entries };
  report.invalid.push(...validateStores(storesDoc));
  if (entries.length) write(join(OUT, 'stores.json'), storesDoc);

  // Final pass: every file on disk validates and fits the size limits.
  for (const c of readdirSync(join(OUT, 'prices'))) {
    for (const f of readdirSync(join(OUT, 'prices', c))) {
      const p = join(OUT, 'prices', c, f);
      const size = statSync(p).size;
      report.files++;
      report.bytes += size;
      report.largest = Math.max(report.largest, size);
      const errs = validatePrices(JSON.parse(readFileSync(p, 'utf8')), { chain: c, store: f.replace(/\.json$/, ''), dictionary: DICT });
      if (errs.length) report.invalid.push(...errs);
      if (size > MAX_STORE_FILE_BYTES) report.invalid.push(`${c}/${f}: ${size} bytes`);
      if (!entries.some((e) => e.chain === c && `${e.id}.json` === f)) report.invalid.push(`${c}/${f}: not listed in stores.json`);
    }
  }
  if (entries.length) report.bytes += statSync(join(OUT, 'stores.json')).size;
  report.finished = new Date().toISOString();
  report.seconds = Math.round((Date.now() - started) / 1000);
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  printReport(report);
  return report;
}

function printReport(rep) {
  console.log('\n== run report');
  for (const r of rep.chains) {
    if (r.error) console.log(`${r.chain.padEnd(11)} FAILED  ${r.error}`);
    else console.log(`${r.chain.padEnd(11)} listed ${r.listed}, online ${r.online}, with prices ${r.withPrices}, written ${r.written}, too few items ${r.tooFew}, failed ${r.failed.length}; ids matched ${r.matchedAvg} of ${r.itemsTried} on average; promos on ${r.promoItems} items in ${r.promoFiles} files (no PromoFull ${r.promoNoFile}, failed ${r.promoFailed.length}); ${(r.ms / 1000).toFixed(0)} s`);
    for (const f of r.failed.slice(0, 5)) console.log(`            ! ${f}`);
    for (const f of r.promoFailed.slice(0, 3)) console.log(`            ! promo ${f}`);
  }
  const g = rep.geocode;
  console.log(`geocode     ${g.placed} of ${g.stores} stores placed; cache hits ${g.hits}, lookups ${g.lookups} (found ${g.found}, missed ${g.missed}), left for later ${g.skipped}`);
  console.log(`files       ${rep.files} store files, ${(rep.bytes / 1024 / 1024).toFixed(2)} MB in all, largest ${(rep.largest / 1024).toFixed(1)} KB; ${rep.seconds} s`);
  console.log(rep.invalid.length ? `INVALID     ${rep.invalid.length}: ${rep.invalid.slice(0, 5).join(' | ')}` : 'valid       all files match the contract');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const rep = await build();
  const ok = rep.chains.some((r) => r.written > 0);
  process.exit(ok && !rep.invalid.length ? 0 : 1);
}
