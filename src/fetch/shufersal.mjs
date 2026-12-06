// Shufersal: prices.shufersal.co.il lists files in an HTML grid (catID 2 = PriceFull, 4 = PromoFull, 5 = Stores),
// 20 rows a page, each with a signed Azure Blob link that expires after a few hours. The list is
// read again on every run; the downloads are cached by file name, never by URL.
import { request, decodeBody, cached } from '../http.mjs';
import { parseStores, latestPerStore, stampToIso, storeKey, parseFileName } from '../parse.mjs';

export const id = 'shufersal';
export const name = 'שופרסל';
const BASE = 'https://prices.shufersal.co.il/FileObject/UpdateCategory';
const MAX_AGE_DAYS = 3;

/** Rows of one listing page: [{ url, name }]. */
export function parseListing(html) {
  const out = [];
  // Rows alternate between class "webgrid-row-style" and "webgrid-alternating-row".
  for (const m of html.matchAll(/<tr\s+class="webgrid-(?:row-style|alternating-row(?:-style)?)"\s*>([\s\S]*?)<\/tr>/g)) {
    const url = /<a href="([^"]+)"/.exec(m[1])?.[1]?.replace(/&amp;/g, '&');
    const tds = [...m[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((x) => x[1].trim());
    const fname = tds.find((t) => /^(PriceFull|Price|Promo|PromoFull|Stores)\d/.test(t));
    if (url && fname) out.push({ url, name: fname });
  }
  return out;
}

/** Highest page number in the pager (1 when there is none). */
export function lastPage(html) {
  const pages = [...html.matchAll(/[?&](?:amp;)?page=(\d+)/g)].map((m) => +m[1]);
  return pages.length ? Math.max(...pages) : 1;
}

async function listCategory(catID) {
  const first = (await request(`${BASE}?catID=${catID}&storeId=0&page=1`)).body.toString('utf8');
  const rows = parseListing(first);
  const n = lastPage(first);
  const rest = await Promise.all(
    Array.from({ length: n - 1 }, (_, i) => request(`${BASE}?catID=${catID}&storeId=0&page=${i + 2}`).then((r) => parseListing(r.body.toString('utf8')))),
  );
  return rows.concat(...rest);
}

const indexes = {}; // kind -> Promise<Map(storeKey -> { name, url, stamp })>
const CATEGORY = { PriceFull: 2, PromoFull: 4 };

function fileIndex(kind) {
  indexes[kind] ??= listCategory(CATEGORY[kind]).then((rows) => {
    const byName = new Map(rows.map((r) => [r.name, r.url]));
    const latest = latestPerStore(rows.map((r) => r.name), kind);
    const fresh = new Map();
    const cutoff = Date.now() - MAX_AGE_DAYS * 86400_000;
    for (const [k, f] of latest) if (Date.parse(stampToIso(f.stamp)) >= cutoff) fresh.set(k, { ...f, url: byName.get(f.name) });
    return fresh;
  });
  return indexes[kind];
}
const priceIndex = () => fileIndex('PriceFull');

/** Stores of the newest Stores file, as parsed records. */
export async function listStores() {
  const rows = await listCategory(5);
  const stores = rows.filter((r) => parseFileName(r.name)?.kind === 'Stores').sort((a, b) => (parseFileName(b.name).stamp > parseFileName(a.name).stamp ? 1 : -1));
  if (!stores.length) throw new Error('shufersal: no Stores file listed');
  const f = stores[0];
  const buf = await cached(id, f.name + '.gz', async () => (await request(f.url)).body);
  return parseStores(decodeBody(buf)).stores;
}

/** { file, updated } of the store's newest PriceFull (at most 3 days old), or null. */
export async function priceFullInfo(storeId) {
  const f = (await priceIndex()).get(storeKey(storeId));
  return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
}

/** The decoded XML text of the store's newest PriceFull. */
export async function fetchPriceFull(storeId) {
  const f = (await priceIndex()).get(storeKey(storeId));
  if (!f) throw new Error(`shufersal: no PriceFull for store ${storeId}`);
  const buf = await cached(id, f.name + '.gz', async () => (await request(f.url)).body);
  return decodeBody(buf);
}

/** { file, updated } of the store's newest PromoFull (catID 4, at most 3 days old), or null. */
export async function promoFullInfo(storeId) {
  const f = (await fileIndex('PromoFull')).get(storeKey(storeId));
  return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
}

/** The decoded XML text of the store's newest PromoFull. */
export async function fetchPromoFull(storeId) {
  const f = (await fileIndex('PromoFull')).get(storeKey(storeId));
  if (!f) throw new Error(`shufersal: no PromoFull for store ${storeId}`);
  const buf = await cached(id, f.name + '.gz', async () => (await request(f.url)).body);
  return decodeBody(buf);
}
