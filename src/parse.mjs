// Regex parsing of the transparency XML files (PriceFull and Stores). The files are flat and
// regular, so a full XML library is not needed: about 50-100 ms per 10 MB on a desktop.
// Tag names differ in case and spelling between chains (Item / Product, StoreID / StoreId,
// ZIPCode / ZipCode, SubChainID / SubChainId), so tags are matched case-insensitively and
// stored under lower-case keys.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return ENTITIES[k] ?? m;
  });
}

/** Leaf fields of one XML block as { lowercasetag: text }. Empty and self-closed tags become ''. */
export function fields(block) {
  const out = {};
  for (const m of block.matchAll(/<([A-Za-z_][\w.-]*)\s*>([^<]*)<\/\1\s*>|<([A-Za-z_][\w.-]*)\s*\/>/g)) {
    if (m[3]) {
      const k = m[3].toLowerCase();
      if (!(k in out)) out[k] = '';
    } else {
      const k = m[1].toLowerCase();
      if (!(k in out)) out[k] = decodeEntities(m[2]).trim();
    }
  }
  return out;
}

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
};

/** Root-level fields of a file (ChainId, StoreId, ...): the leaf tags before the first item. */
function header(xml, firstItemAt) {
  return fields(xml.slice(0, firstItemAt < 0 ? Math.min(xml.length, 4000) : firstItemAt));
}

/**
 * PriceFull / Price file -> { chainId, storeId, items: [...] }.
 * Each item: { code, name, manufacturer, quantity, unitQty, unitOfMeasure, weighted, qtyInPackage,
 * price, unitOfMeasurePrice, updated }.
 */
export function parsePriceFull(xml) {
  const items = [];
  const re = /<(Item|Product)\s*>([\s\S]*?)<\/\1\s*>/gi;
  let first = -1;
  for (const m of xml.matchAll(re)) {
    if (first < 0) first = m.index;
    const f = fields(m[2]);
    const price = num(f.itemprice);
    if (!f.itemname && !f.itemcode) continue;
    items.push({
      code: f.itemcode ?? '',
      name: (f.itemname ?? '').replace(/\s+/g, ' ').trim(),
      manufacturer: f.manufacturername ?? f.manufacturename ?? '',
      quantity: num(f.quantity),
      unitQty: f.unitqty ?? '',
      unitOfMeasure: f.unitofmeasure ?? '',
      weighted: f.bisweighted === '1' || f.bisweighted === 'true',
      qtyInPackage: num(f.qtyinpackage),
      price,
      unitOfMeasurePrice: num(f.unitofmeasureprice),
      status: f.itemstatus ?? '',
      updated: f.priceupdatedate ?? f.priceupdatetime ?? '',
    });
  }
  const h = header(xml, first);
  return { chainId: h.chainid ?? '', storeId: h.storeid ?? '', items };
}

/**
 * Stores file -> { chainId, chainName, stores: [{ id, subChainId, subChainName, name, address, city,
 * zip, storeType }] }. Sub-chain fields come from the store itself or from the enclosing SubChain.
 */
export function parseStores(xml) {
  const stores = [];
  let sub = { id: '', name: '' };
  // Walk sub-chain headers and store blocks in document order.
  const re = /<(SubChain)\s*>([\s\S]*?)(?=<Stores?\s*>|<\/SubChain\s*>)|<(Store|STORE)\s*>([\s\S]*?)<\/\3\s*>/gi;
  let first = -1;
  for (const m of xml.matchAll(re)) {
    if (m[1]) {
      const f = fields(m[2]);
      sub = { id: f.subchainid ?? '', name: f.subchainname ?? '' };
      continue;
    }
    if (first < 0) first = m.index;
    const f = fields(m[4]);
    const id = f.storeid ?? f.store_id ?? '';
    if (!id) continue;
    stores.push({
      id,
      subChainId: f.subchainid ?? sub.id,
      subChainName: f.subchainname ?? sub.name,
      name: (f.storename ?? '').replace(/\s+/g, ' ').trim(),
      address: (f.address ?? '').replace(/\s+/g, ' ').trim(),
      city: (f.city ?? '').replace(/\s+/g, ' ').trim(),
      zip: f.zipcode ?? '',
      storeType: f.storetype ?? '',
    });
  }
  const h = header(xml, first);
  return { chainId: h.chainid ?? '', chainName: h.chainname ?? '', stores };
}

/**
 * A transparency file name -> { kind, chainId, subChain, store, stamp }:
 * "PriceFull7290027600007-001-164-20261205-030000.gz" -> kind PriceFull, store "164",
 * stamp "202612050300" (YYYYMMDDHHMM). Stores files have no store part.
 */
export function parseFileName(name) {
  const base = name.replace(/^.*\//, '');
  let m = /^(PriceFull|PromoFull|Price|Promo)(\d+)-(\d+)-(\d+)-(\d{8})-?(\d{4,6})?/i.exec(base);
  if (m) return { kind: canonKind(m[1]), chainId: m[2], subChain: m[3], store: m[4], stamp: m[5] + (m[6] ?? '0000').slice(0, 4).padEnd(4, '0') };
  m = /^(PriceFull|PromoFull|Price|Promo)(\d+)-(\d+)-(\d{8})(\d{4})?/i.exec(base); // chain-store-date
  if (m) return { kind: canonKind(m[1]), chainId: m[2], subChain: '', store: m[3], stamp: m[4] + (m[5] ?? '0000') };
  m = /^(Stores)(\d+)-(\d+)-(\d{8})-?(\d{3,6})?/i.exec(base);
  if (m) return { kind: 'Stores', chainId: m[2], subChain: m[3], store: '', stamp: m[4] + (m[5] ?? '0000').slice(0, 4).padEnd(4, '0') };
  return null;
}

function canonKind(k) {
  const l = k.toLowerCase();
  return l === 'pricefull' ? 'PriceFull' : l === 'promofull' ? 'PromoFull' : l === 'price' ? 'Price' : 'Promo';
}

/** Store numbers compare as numbers ("001" == "1"), ids keep their own spelling. */
export const storeKey = (s) => String(s).replace(/^0+(?=\d)/, '');

/** Latest file of a kind per store key: Map(storeKey -> { name, stamp, store, ... }). */
export function latestPerStore(names, kind = 'PriceFull') {
  const best = new Map();
  for (const n of names) {
    const p = parseFileName(n);
    if (!p || p.kind !== kind) continue;
    const k = storeKey(p.store);
    const cur = best.get(k);
    if (!cur || p.stamp > cur.stamp) best.set(k, { ...p, name: n });
  }
  return best;
}

/** "202612050300" in Israel local time -> ISO UTC string, through the Asia/Jerusalem zone. */
export function stampToIso(stamp) {
  const y = +stamp.slice(0, 4), mo = +stamp.slice(4, 6), d = +stamp.slice(6, 8), h = +stamp.slice(8, 10) || 0, mi = +stamp.slice(10, 12) || 0;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Offset of Israel at that moment (2 or 3 hours); two passes settle the DST edge.
  let t = guess - offsetMs(guess);
  t = guess - offsetMs(t);
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function offsetMs(utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(utcMs));
  const g = (t) => +parts.find((p) => p.type === t).value;
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - Math.floor(utcMs / 60000) * 60000;
}
