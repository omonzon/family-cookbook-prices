import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateStores, validatePrices } from '../src/validate.mjs';

const goodStores = () => ({
  schema: 1,
  updated: '2026-12-06T04:10:00Z',
  chains: [{ id: 'shufersal', name: 'שופרסל' }],
  stores: [
    { chain: 'shufersal', id: '001', name: 'שופרסל דיל רמת אביב', city: 'תל אביב', address: 'איינשטיין 40', lat: 32.1135, lng: 34.8, online: false },
    { chain: 'shufersal', id: '002', name: 'שלי', city: '', address: '', online: false },
  ],
});

const goodPrices = () => ({
  schema: 1,
  chain: 'shufersal',
  store: '001',
  updated: '2026-12-06T03:00:00Z',
  items: {
    flour: { name: 'קמח לבן אלומה 1 ק"ג', price: 5.0, unit: 'kg', unitPrice: 5.0, size: 1000, sizeUnit: 'g' },
    lemon: { name: 'לימון', price: 12.9, unit: 'kg', unitPrice: 12.9, weighted: true },
  },
});

test('the contract examples are valid', () => {
  assert.deepEqual(validateStores(goodStores()), []);
  assert.deepEqual(validatePrices(goodPrices(), { chain: 'shufersal', store: '001', dictionary: { flour: {}, lemon: {} } }), []);
});

test('prices: an optional promo { text, club } is valid', () => {
  const d = goodPrices();
  d.items.flour.promo = { text: '2 ב-8.90 ₪', club: false };
  d.items.lemon.promo = { text: 'מבצע מועדון: 9.90 ₪ לק״ג', club: true };
  assert.deepEqual(validatePrices(d, { chain: 'shufersal', store: '001', dictionary: { flour: {}, lemon: {} } }), []);
});

test('prices: a promo of the wrong shape is reported', () => {
  const cases = [
    [{ text: '', club: false }, /promo.text/],
    [{ text: 'א'.repeat(41), club: false }, /promo.text/],
    [{ text: 7, club: false }, /promo.text/],
    [{ text: '2 ב-8.90 ₪' }, /promo.club/],
    [{ text: '2 ב-8.90 ₪', club: 'true' }, /promo.club/],
    [{ text: '2 ב-8.90 ₪', club: false, id: '123' }, /promo has fields outside the contract/],
    ['2 ב-8.90 ₪', /promo must be an object/],
    [null, /promo must be an object/],
  ];
  for (const [promo, re] of cases) {
    const d = goodPrices();
    d.items.flour.promo = promo;
    const e = validatePrices(d, { chain: 'shufersal', store: '001', dictionary: { flour: {}, lemon: {} } });
    assert.ok(e.some((x) => re.test(x)), `${JSON.stringify(promo)}: ${re} not reported: ${e}`);
  }
});

test('stores.json: each rule', () => {
  const cases = [
    [(d) => (d.schema = 2), /schema/],
    [(d) => (d.updated = '6.12.2026'), /updated/],
    [(d) => (d.chains[0].id = 'Shufersal'), /chain id/],
    [(d) => (d.stores[0].chain = 'ramilevi'), /not in chains/],
    [(d) => (d.stores[0].id = 1), /digits/],
    [(d) => delete d.stores[0].lng, /together/],
    [(d) => (d.stores[0].lat = 48.85), /outside Israel/],
    [(d) => (d.stores[1].id = '001'), /duplicate/],
    [(d) => delete d.stores[0].online, /online/],
  ];
  for (const [mutate, re] of cases) {
    const d = goodStores();
    mutate(d);
    const e = validateStores(d);
    assert.ok(e.some((x) => re.test(x)), `${re} not reported: ${e}`);
  }
});

test('prices: each rule', () => {
  const cases = [
    [(d) => (d.items.flour.price = 0), /price must be/],
    [(d) => (d.items.flour.unit = 'g'), /unit must be/],
    [(d) => (d.items.lemon.size = 1000), /weighted item has no size/],
    [(d) => (d.items.flour.weighted = false), /weighted is true or absent/],
    [(d) => delete d.items.flour.sizeUnit, /together/],
    [(d) => (d.items.flour.barcode = '7290000000001'), /outside the contract/],
    [(d) => (d.items['קמח'] = d.items.flour), /not a dictionary id/],
    [(d) => (d.store = '002'), /store mismatch/],
  ];
  for (const [mutate, re] of cases) {
    const d = goodPrices();
    mutate(d);
    const e = validatePrices(d, { chain: 'shufersal', store: '001', dictionary: { flour: {}, lemon: {} } });
    assert.ok(e.some((x) => re.test(x)), `${re} not reported: ${e}`);
  }
});
