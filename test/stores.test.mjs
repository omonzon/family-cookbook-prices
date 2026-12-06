import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cityName, cityInText, isOnline, geocodeQuery, streetQuery, Geocoder, storeEntry, loadCbs } from '../src/stores.mjs';

const cbs = loadCbs();

test('cityName: CBS code, zero, name', () => {
  assert.equal(cityName('3000', cbs), 'ירושלים');
  assert.equal(cityName('7100', cbs), 'אשקלון');
  assert.equal(cityName('0070', cbs), 'אשדוד');
  assert.equal(cityName('0', cbs), '');
  assert.equal(cityName('', cbs), '');
  assert.equal(cityName('גן-יבנה', cbs), 'גן-יבנה');
  assert.equal(cityName('99999999', cbs), '');
});

test('cityInText: Yochananof writes City 0, the store name holds the city', () => {
  assert.equal(cityInText('יוחננוף רמת גן', cbs), 'רמת גן');
  assert.equal(cityInText('יוחננוף מפוח', cbs), '');
});

test('isOnline: the online pseudo-stores', () => {
  assert.equal(isOnline({ name: 'שופרסל ONLINE' }), true);
  assert.equal(isOnline({ name: 'רמי לוי אונליין' }), true);
  assert.equal(isOnline({ name: 'שלי הרצליה- הבנים' }), false);
});

test('geocodeQuery: address + city, unknown addresses skipped', () => {
  assert.equal(geocodeQuery('הבנים 46', 'הרצליה'), 'הבנים 46, הרצליה');
  assert.equal(geocodeQuery('רחוב המפוח 11, אזור התעשיה', ''), null);
  assert.equal(geocodeQuery('unknown', 'ירושלים'), null);
  assert.equal(geocodeQuery('', 'ירושלים'), null);
  assert.equal(geocodeQuery('האומן,15', 'ירושלים'), 'האומן,15, ירושלים');
});

test('geocodeQuery: real misses of the first run, rewritten', () => {
  assert.equal(geocodeQuery('121 שדרות ירושליים', 'ראשון לציון'), 'שדרות ירושליים 121, ראשון לציון');
  assert.equal(geocodeQuery('16 שד.האורנים', 'תל אביב - יפו'), 'שדרות האורנים 16, תל אביב - יפו');
  assert.equal(geocodeQuery("1 רח' הרצל", 'אשדוד'), 'הרצל 1, אשדוד');
  assert.equal(geocodeQuery('42 שדרות י-ם', 'באר שבע'), 'שדרות ירושלים 42, באר שבע');
  assert.equal(geocodeQuery('https://www.quik.co.il', 'כפר סבא'), null);
});

test('streetQuery: drop house numbers, keep the city', () => {
  assert.equal(streetQuery('הבנים 46, הרצליה'), 'הבנים, הרצליה');
  assert.equal(streetQuery('גרפית 4-6, תל אביב - יפו'), 'גרפית, תל אביב - יפו');
  assert.equal(streetQuery('א.ת שילת'), null);
  assert.equal(streetQuery(null), null);
});

test('Geocoder: cache hits, cached misses until retry date, lookup budget, saved file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-'));
  const path = join(dir, 'geocache.json');
  const asked = [];
  let t = Date.parse('2026-12-06T00:00:00Z');
  const geo = new Geocoder({ path, gapMs: 0, maxLookups: 2, now: () => t, lookup: async (q) => (asked.push(q), q.startsWith('הבנים') ? { lat: 32.16, lng: 34.84 } : null) });
  assert.deepEqual(await geo.locate('הבנים 46, הרצליה'), { lat: 32.16, lng: 34.84 });
  assert.equal(await geo.locate('אין כזה 1, ירושלים'), null);
  assert.equal(await geo.locate('עוד אחד 2, ירושלים'), null); // over budget: not asked
  assert.deepEqual(await geo.locate('הבנים 46, הרצליה'), { lat: 32.16, lng: 34.84 }); // cached
  assert.deepEqual(asked, ['הבנים 46, הרצליה', 'אין כזה 1, ירושלים']);
  geo.save();
  const saved = JSON.parse(readFileSync(path, 'utf8')).entries;
  assert.equal(saved['אין כזה 1, ירושלים'].miss, true);

  const again = new Geocoder({ path, gapMs: 0, now: () => t, lookup: async (q) => (asked.push(q), null) });
  assert.equal(await again.locate('אין כזה 1, ירושלים'), null);
  assert.equal(asked.length, 2, 'a cached miss is not looked up again before its date');
  t += 31 * 86400_000;
  await again.locate('אין כזה 1, ירושלים');
  assert.equal(asked.length, 3, 'retried after 30 days');
});

test('storeEntry: contract shape, lat/lng omitted when not placed', async () => {
  const geocoder = { locate: async (q) => (q ? { lat: 31.77, lng: 35.21 } : null) };
  const placed = await storeEntry('ramilevi', { id: '001', name: 'תלפיות', address: 'האומן,15', city: '3000' }, { cbs, geocoder });
  assert.deepEqual(placed, { chain: 'ramilevi', id: '001', name: 'תלפיות', city: 'ירושלים', address: 'האומן,15', lat: 31.77, lng: 35.21, online: false });
  const unplaced = await storeEntry('yochananof', { id: '002', name: 'יוחננוף ישן', address: 'unknown', city: '0' }, { cbs, geocoder });
  assert.equal('lat' in unplaced, false);
  assert.equal(unplaced.city, '');
});
