// stores.json entries (DATA_CONTRACT.md): the chain's Stores record, the city name (from the CBS
// code where a chain writes one), and coordinates from a committed geocache (data/geocache.json),
// filled one-off through Nominatim at most once a second. Only new addresses are ever looked up;
// a failed lookup is cached too and retried after 30 days, so daily runs do not repeat it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { request } from './http.mjs';

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const RETRY_MISS_DAYS = 30;
const GAP_MS = 1100;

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
  if (!a || !city || /^\d+$/.test(a)) return null;
  // "רחוב X" -> "X"; an address that already ends with the city is fine as it is.
  const clean = a.replace(/^רח(?:וב|')?\s+/, '').replace(/,\s*$/, '');
  return clean.includes(city) ? clean : `${clean}, ${city}`;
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
    this.cache = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).entries : {};
    this.last = 0;
    this.stats = { hits: 0, lookups: 0, found: 0, missed: 0, skipped: 0 };
    this.dirty = false;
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
      this.cache[key] = { lat: hit.lat, lng: hit.lng };
    } else {
      this.stats.missed++;
      this.cache[key] = { miss: true, retryAfter: new Date(this.now() + RETRY_MISS_DAYS * 86400_000).toISOString().slice(0, 10) };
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

/** One Nominatim search, Israel only, first result. */
export async function nominatim(q) {
  const url = `${NOMINATIM}?format=json&limit=1&countrycodes=il&q=${encodeURIComponent(q)}`;
  const r = await request(url, { headers: { 'Accept-Language': 'he' }, retries: 1 });
  const list = JSON.parse(r.body.toString('utf8'));
  if (!Array.isArray(list) || !list.length) return null;
  const lat = Math.round(Number(list[0].lat) * 1e5) / 1e5;
  const lng = Math.round(Number(list[0].lon) * 1e5) / 1e5;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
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
  const pos = geocoder ? await geocoder.locate(geocodeQuery(s.address, city)) : null;
  if (pos) {
    out.lat = pos.lat;
    out.lng = pos.lng;
  }
  out.online = isOnline(s);
  return out;
}
