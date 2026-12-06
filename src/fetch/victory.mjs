// Victory (and other chains on laibcatalog.co.il: H. Cohen, Machsanei HaShuk): a JSON API.
// GET webapi/api/getfiles?edi=<ChainID> -> [{ fileName, branchNumber, fileType, fileSize, fileDate }],
// a file is at webapi/<ChainID>/<fileName>. The ChainID comes from the chain's own page
// (https://laibcatalog.co.il/victory/index.html, DEFAULT_EDI). The API lists only the current day's
// files: Victory publishes once a day, 08:00-09:00, so an early-morning run finds nothing.
import { request, decodeBody, cached } from '../http.mjs';
import { parseStores, latestPerStore, stampToIso, storeKey, parseFileName } from '../parse.mjs';

const API = 'https://laibcatalog.co.il/webapi';

export function makeLaib({ id, name, edi }) {
  let listing;
  const files = () => (listing ??= request(`${API}/api/getfiles?edi=${edi}`).then((r) => {
    const list = JSON.parse(r.body.toString('utf8'));
    if (!Array.isArray(list) || !list.length) throw new Error(`${id}: getfiles returned an empty list (files are published 08:00-09:00)`);
    return list.map((f) => f.fileName ?? f.FileName).filter(Boolean);
  }));
  const download = (fname) => cached(id, fname, async () => (await request(`${API}/${edi}/${encodeURIComponent(fname)}`, { timeoutMs: 60_000 })).body);
  const latest = async (storeId, kind = 'PriceFull') => latestPerStore(await files(), kind).get(storeKey(storeId)) ?? null;
  return {
    id,
    name,
    async listStores() {
      const stores = (await files()).filter((n) => parseFileName(n)?.kind === 'Stores').sort((a, b) => (parseFileName(b).stamp > parseFileName(a).stamp ? 1 : -1));
      if (!stores.length) throw new Error(`${id}: no Stores file listed`);
      return parseStores(decodeBody(await download(stores[0]))).stores;
    },
    async priceFullInfo(storeId) {
      const f = await latest(storeId);
      return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
    },
    async fetchPriceFull(storeId) {
      const f = await latest(storeId);
      if (!f) throw new Error(`${id}: no PriceFull for store ${storeId}`);
      return decodeBody(await download(f.name));
    },
    async promoFullInfo(storeId) {
      const f = await latest(storeId, 'PromoFull');
      return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
    },
    async fetchPromoFull(storeId) {
      const f = await latest(storeId, 'PromoFull');
      if (!f) throw new Error(`${id}: no PromoFull for store ${storeId}`);
      return decodeBody(await download(f.name));
    },
  };
}

export const victory = makeLaib({ id: 'victory', name: 'ויקטורי', edi: '7290696200003' });
