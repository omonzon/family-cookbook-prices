// Carrefour (Global Retail: Carrefour, Quick, Bitan online): prices.carrefour.co.il embeds the day's
// file list as JSON in the page (`const path = 'YYYYMMDD'; const files = [...]`); `?date=YYYYMMDD`
// shows an earlier day. A file is at /<path>/<name>. PriceFull is published once a day around 05:10,
// so the newest file of a store may be on the previous day's page.
import { request, decodeBody, cached, israelDate } from '../http.mjs';
import { parseStores, latestPerStore, stampToIso, storeKey, parseFileName } from '../parse.mjs';

export const id = 'carrefour';
export const name = 'קרפור';
const BASE = 'https://prices.carrefour.co.il';
const DAYS_BACK = 2;

/** The page -> { path, files: [{ name, size, modified }] }. */
export function parsePage(html) {
  const m = /const\s+path\s*=\s*'(\d{8})';\s*const\s+files\s*=\s*(\[[\s\S]*?\]);/.exec(html);
  if (!m) throw new Error('carrefour: file list not found in the page (format changed?)');
  return { path: m[1], files: JSON.parse(m[2]) };
}

let listing; // Promise<[{ name, path }]>

function allFiles() {
  listing ??= (async () => {
    const out = [];
    for (let back = 0; back <= DAYS_BACK; back++) {
      const day = israelDate(new Date(Date.now() - back * 86400_000)).replaceAll('-', '');
      const { path, files } = parsePage((await request(`${BASE}/?date=${day}`)).body.toString('utf8'));
      for (const f of files) out.push({ name: f.name, path });
    }
    return out;
  })();
  return listing;
}

const download = (f) => cached(id, f.name, async () => (await request(`${BASE}/${f.path}/${encodeURIComponent(f.name)}`, { timeoutMs: 60_000 })).body);

async function latest(storeId, kind = 'PriceFull') {
  const files = await allFiles();
  const f = latestPerStore(files.map((x) => x.name), kind).get(storeKey(storeId));
  return f ? { ...f, path: files.find((x) => x.name === f.name).path } : null;
}

export async function listStores() {
  const files = (await allFiles()).filter((f) => parseFileName(f.name)?.kind === 'Stores').sort((a, b) => (parseFileName(b.name).stamp > parseFileName(a.name).stamp ? 1 : -1));
  if (!files.length) throw new Error('carrefour: no Stores file listed');
  return parseStores(decodeBody(await download(files[0]))).stores;
}

export async function priceFullInfo(storeId) {
  const f = await latest(storeId);
  return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
}

export async function fetchPriceFull(storeId) {
  const f = await latest(storeId);
  if (!f) throw new Error(`carrefour: no PriceFull for store ${storeId}`);
  return decodeBody(await download(f));
}

export async function promoFullInfo(storeId) {
  const f = await latest(storeId, 'PromoFull');
  return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
}

export async function fetchPromoFull(storeId) {
  const f = await latest(storeId, 'PromoFull');
  if (!f) throw new Error(`carrefour: no PromoFull for store ${storeId}`);
  return decodeBody(await download(f));
}
