// stores.json entries (DATA_CONTRACT.md): the chain's Stores record, the city name (from the CBS
// code where a chain writes one), and coordinates from a committed geocache (data/geocache.json),
// filled one-off through Nominatim at most once a second. Only new addresses are ever looked up;
// a failed lookup is cached too and retried after 30 days, so daily runs do not repeat it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { request } from './http.mjs';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const RETRY_MISS_DAYS = 30;
const GAP_MS = 1100;
const CACHE_VERSION = 3;

export function loadCbs(path = new URL('../data/cbs-settlements.json', import.meta.url)) {
  return JSON.parse(readFileSync(path, 'utf8')).codes;
}

/** "3000" -> "ירושלים" through the CBS table; "0" / "" -> ""; a name stays a name. */
export function cityName(city, cbs) {
  const c = String(city ?? '').trim();
  if (!c || /^0+$/.test(c) || /^unknown$/i.test(c)) return '';
  if (/^\d+$/.test(c)) return cbs[c.replace(/^0+/, '')] ?? '';
  return c;
}

/** Online-only "stores" (delivery hubs), which the app never offers. */
export function isOnline(store) {
  return /online|אונליין|און ליין|אינטרנט|משלוחים|ecommerce|e-commerce|דיגיטל/i.test(`${store.name} ${store.subChainName ?? ''}`);
}

/** The geocoding query for a store, or null when the address cannot be placed. */
export function geocodeQuery(address, city) {
  const a = String(address ?? '').replace(/\s+/g, ' ').replace(/^unknown$/i, '').trim();
  if (!a || !city || /^\d+$/.test(a) || /https?:|www\./i.test(a)) return null;
  const clean = a
    .replace(/(^|\s)רח(?:וב|['׳])\s*/g, '$1') // "רחוב X", "רח' X" -> "X"
    .replace(/(^|\s)שד(?:רות|['׳.])\s*/g, '$1שדרות ') // "שד.הארזים" -> "שדרות הארזים"
    .replace(/\bי-ם\b|(?<![א-ת])י-ם(?![א-ת])/g, 'ירושלים')
    .replace(/^(\d+(?:-\d+)?)\s+(.+)$/, '$2 $1') // "121 שדרות ירושלים" -> "שדרות ירושלים 121"
    .replace(/\s+/g, ' ')
    .replace(/,\s*$/, '')
    .trim();
  return clean.includes(city) ? clean : `${clean}, ${city}`;
}

/** The same query without house numbers ("הבנים 46, הרצליה" -> "הבנים, הרצליה"): street level. */
export function streetQuery(query) {
  if (!query) return null;
  const q = query.replace(/(^|[\s,])\d+(?:[-/]\d+)?(?=[\s,]|$)/g, '$1').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
  return q !== query && /[א-ת]{2}.*,/.test(q) ? q : null;
}

export class Geocoder {
  /**
   * @param {object} o
   * @param {string|URL} o.path  geocache file
   * @param {(q: string) => Promise<{lat:number,lng:number}|null>} [o.lookup]  for tests
   * @param {number} [o.maxLookups]  network lookups allowed in this run
   * @param {number} [o.gapMs]  pause between lookups (Nominatim: at most 1 per second)
   */
  constructor({ path = new URL('../data/geocache.json', import.meta.url), lookup = nominatim, maxLookups = Infinity, gapMs = GAP_MS, now = () => Date.now() } = {}) {
    this.path = path;
    this.lookup = lookup;
    this.left = maxLookups;
    this.gapMs = gapMs;
    this.now = now;
    // Entries from before the city check (no v: 2) are looked up again.
    const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).entries : {};
    // Hits from v2 stay valid; misses before v3 (stricter city names) are retried.
    this.cache = Object.fromEntries(Object.entries(saved).filter(([, v]) => (v.miss ? v.v >= CACHE_VERSION : v.v >= 2)));
    this.dirty = Object.keys(this.cache).length !== Object.keys(saved).length;
    this.last = 0;
    this.stats = { hits: 0, lookups: 0, found: 0, missed: 0, skipped: 0 };
  }

  async locate(query) {
    if (!query) return null;
    const key = query.replace(/\s+/g, ' ').trim();
    const c = this.cache[key];
    if (c && c.lat !== undefined) {
      this.stats.hits++;
      return { lat: c.lat, lng: c.lng };
    }
    if (c && c.miss && Date.parse(c.retryAfter) > this.now()) {
      this.stats.hits++;
      return null;
    }
    if (this.left <= 0) {
      this.stats.skipped++;
      return null;
    }
    this.left--;
    const wait = this.last + this.gapMs - this.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = this.now();
    this.stats.lookups++;
    let hit = null;
    try {
      hit = await this.lookup(key);
    } catch {
      this.stats.missed++;
      return null; // a network error is not cached: next run tries again
    }
    this.dirty = true;
    if (hit) {
      this.stats.found++;
      this.cache[key] = { lat: hit.lat, lng: hit.lng, v: CACHE_VERSION };
    } else {
      this.stats.missed++;
      this.cache[key] = { v: CACHE_VERSION, miss: true, retryAfter: new Date(this.now() + RETRY_MISS_DAYS * 86400_000).toISOString().slice(0, 10) };
    }
    return hit;
  }

  save() {
    if (!this.dirty) return;
    const entries = Object.fromEntries(Object.entries(this.cache).sort(([a], [b]) => (a < b ? -1 : 1)));
    writeFileSync(this.path, JSON.stringify({ _why: 'Nominatim (OpenStreetMap) results by query "address, city". Misses are retried after their date.', entries }, null, 1) + '\n');
    this.dirty = false;
  }
}

const AREA_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'suburb', 'quarter', 'neighbourhood', 'municipality', 'county', 'state', 'region', 'country', 'district']);
// OSM writes "תל־אביב–יפו" (maqaf, en dash); the CBS table "תל אביב - יפו".
const squash = (s) => String(s ?? '').replace(/["'״׳\s\-–—־.()]/g, '');

/**
 * The first Nominatim result (format jsonv2, with address details) that is a real place in the
 * queried city: never a whole town or district (its centre would mislead "nearest stores"), and
 * never a street of the same name in another town.
 */
export function pickResult(list, query) {
  const city = squash(query.split(',').at(-1));
  for (const r of Array.isArray(list) ? list : []) {
    // category "place" also covers house-number nodes (addresstype "place"); areas are told by addresstype.
    if (r.category === 'boundary' || AREA_TYPES.has(r.addresstype)) continue;
    const a = r.address ?? {};
    // A village inside a regional council often has only `municipality` (the council): no check then.
    const where = [a.city, a.town, a.village, a.hamlet, a.suburb].filter(Boolean).map(squash);
    if (city && where.length && !where.some((w) => w.includes(city) || city.includes(w))) continue;
    const lat = Math.round(Number(r.lat) * 1e5) / 1e5;
    const lng = Math.round(Number(r.lon) * 1e5) / 1e5;
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
  }
  return null;
}

/** One Nominatim search, Israel only. */
export async function nominatim(q) {
  const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&limit=3&countrycodes=il&q=${encodeURIComponent(q)}`;
  const r = await request(url, { headers: { 'Accept-Language': 'he' }, retries: 1 });
  return pickResult(JSON.parse(r.body.toString('utf8')), q);
}

let cityNames;
/** A settlement named inside a text ("יוחננוף רמת גן" -> "רמת גן"), longest name first; "" if none. */
export function cityInText(text, cbs) {
  cityNames ??= [...new Set(Object.values(cbs))].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
  const t = ` ${String(text ?? '').replace(/[-–,()]/g, ' ').replace(/\s+/g, ' ')} `;
  return cityNames.find((n) => t.includes(` ${n} `)) ?? '';
}

/** Contract entry for one store (lat/lng only when placed). */
export async function storeEntry(chain, s, { cbs, geocoder }) {
  const city = cityName(s.city, cbs) || cityInText(`${s.name} ${s.address}`, cbs);
  const out = { chain, id: s.id, name: s.name.replace(/\s+/g, ' ').trim(), city, address: s.address === 'unknown' ? '' : s.address };
  const q = geocodeQuery(s.address, city);
  // Street level when the house number is unknown to OpenStreetMap: good enough for "nearest stores".
  const pos = geocoder ? ((await geocoder.locate(q)) ?? (await geocoder.locate(streetQuery(q)))) : null;
  if (pos) {
    out.lat = pos.lat;
    out.lng = pos.lng;
  }
  out.online = isOnline(s);
  return out;
}
