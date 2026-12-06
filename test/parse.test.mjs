import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parsePriceFull, parseStores, parseFileName, latestPerStore, stampToIso, storeKey, decodeEntities } from '../src/parse.mjs';
import { decodeBody, looksLikeDataFile, pruneRaw } from '../src/http.mjs';
import { parseListing, lastPage } from '../src/fetch/shufersal.mjs';
import { namesOfDir, csrfOf } from '../src/fetch/cerberus.mjs';
import { parsePage } from '../src/fetch/carrefour.mjs';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));
const CHAINS = ['shufersal', 'ramilevi', 'yochananof', 'carrefour', 'osherad', 'tivtaam'];

for (const c of CHAINS) {
  test(`parsePriceFull: ${c} fixture`, () => {
    const { chainId, storeId, items } = parsePriceFull(decodeBody(fx(`${c}-pricefull.xml`)));
    assert.match(chainId, /^729\d{10}$/);
    assert.ok(storeId !== '');
    assert.ok(items.length >= 40, `${items.length} items`);
    for (const it of items) {
      assert.ok(it.name.length > 0);
      assert.equal(typeof it.price, 'number');
      assert.equal(typeof it.weighted, 'boolean');
    }
    assert.ok(items.some((i) => i.name.startsWith('קמח')));
  });

  test(`parseStores: ${c} fixture`, () => {
    const { stores } = parseStores(decodeBody(fx(`${c}-stores.xml`)));
    assert.ok(stores.length >= 5);
    for (const s of stores) {
      assert.match(s.id, /^\d+$/);
      assert.ok(s.name.length > 0);
    }
  });
}

test('parseStores: Shufersal nests stores in SubChain blocks; ids keep their spelling', () => {
  const { chainId, stores } = parseStores(decodeBody(fx('shufersal-stores.xml')));
  assert.equal(chainId, '7290027600007');
  assert.equal(stores[0].id, '756');
  assert.equal(stores[0].subChainName, 'שופרסל שלי');
  assert.equal(stores[0].city, '2530');
});

test('parseStores: Rami Levi keeps leading zeros', () => {
  const { stores } = parseStores(decodeBody(fx('ramilevi-stores.xml')));
  assert.equal(stores[0].id, '001');
  assert.equal(stores[0].name, 'תלפיות');
});

test('parsePriceFull: Rami Levi milk with UnitQty "לא ידוע"', () => {
  const { items } = parsePriceFull(decodeBody(fx('ramilevi-pricefull.xml')));
  const milk = items.find((i) => i.name.startsWith('חלב 3%'));
  assert.ok(milk);
  assert.equal(milk.unitQty, 'לא ידוע');
});

test('parsePriceFull: lower-case and Product tags, entities, self-closed tags', () => {
  const xml = '<root><ChainId>7290000000001</ChainId><StoreId>5</StoreId><Products><Product><itemcode>1</itemcode><itemname>קמח &quot;לבן&quot; 1 ק&quot;ג</itemname><ManufacturerName/><Quantity>1</Quantity><UnitQty>קילוגרם</UnitQty><bIsWeighted>0</bIsWeighted><ItemPrice>5.90</ItemPrice></Product></Products></root>';
  const { chainId, storeId, items } = parsePriceFull(xml);
  assert.equal(chainId, '7290000000001');
  assert.equal(storeId, '5');
  assert.equal(items[0].name, 'קמח "לבן" 1 ק"ג');
  assert.equal(items[0].manufacturer, '');
  assert.equal(items[0].price, 5.9);
});

test('decodeEntities: numeric forms', () => {
  assert.equal(decodeEntities('A&#x5D0;&#1488;&amp;'), 'Aאא&');
});

test('decodeBody: gzip, UTF-8 BOM, UTF-16 LE and BE', () => {
  const s = '<?xml version="1.0"?><a>קמח</a>';
  assert.equal(decodeBody(gzipSync(Buffer.from(s, 'utf8'))), s);
  assert.equal(decodeBody(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(s, 'utf8')])), s);
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);
  assert.equal(decodeBody(le), s);
  assert.equal(decodeBody(gzipSync(le)), s);
  const be = Buffer.from(s, 'utf16le');
  be.swap16();
  assert.equal(decodeBody(Buffer.concat([Buffer.from([0xfe, 0xff]), be])), s);
});

test('looksLikeDataFile: a login page is not a data file', () => {
  assert.equal(looksLikeDataFile(gzipSync(Buffer.from('<a/>'))), true);
  assert.equal(looksLikeDataFile(Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Root/>')), true);
  assert.equal(looksLikeDataFile(Buffer.from('﻿<?xml version="1.0"?><Root/>')), true);
  assert.equal(looksLikeDataFile(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<a/>', 'utf16le')])), true);
  assert.equal(looksLikeDataFile(Buffer.from('<!DOCTYPE html><html><head><meta name="csrftoken" content="x"/>')), false);
  assert.equal(looksLikeDataFile(Buffer.from('{"error":"expired"}')), false);
  assert.equal(looksLikeDataFile(Buffer.alloc(0)), false);
});

test('pruneRaw: removes date folders older than the kept days only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'raw-'));
  for (const d of ['2026-11-30', '2026-12-02', '2026-12-03', '2026-12-06', 'notes']) mkdirSync(join(root, d));
  const removed = await pruneRaw(3, { root, today: '2026-12-06' });
  assert.deepEqual(removed, ['2026-11-30', '2026-12-02']);
  assert.deepEqual(readdirSync(root).sort(), ['2026-12-03', '2026-12-06', 'notes']);
});

test('parseFileName: the chains\' name patterns', () => {
  assert.deepEqual(parseFileName('PriceFull7290027600007-001-164-20261205-030000.gz'), { kind: 'PriceFull', chainId: '7290027600007', subChain: '001', store: '164', stamp: '202612050300' });
  assert.equal(parseFileName('Price7290058140886-001-001-20261205-070002.gz').kind, 'Price');
  assert.equal(parseFileName('Stores7290027600007-000-20261205-020').kind, 'Stores');
  assert.equal(parseFileName('Stores7290055700007-000-20261206-000100.xml').stamp, '202612060001');
  assert.equal(parseFileName('readme.txt'), null);
});

test('latestPerStore: newest PriceFull per store, Price files ignored', () => {
  const names = namesOfDir(JSON.parse(fx('cerberus-dir.json').toString('utf8')));
  const best = latestPerStore(names);
  assert.equal(best.get('1').name, 'PriceFull7290058140886-001-001-20261206-001003.gz');
  assert.equal(best.get('2').name, 'PriceFull7290058140886-001-002-20261205-121500.gz');
  assert.equal(best.size, 2);
});

test('storeKey: "001" and "1" are the same store', () => {
  assert.equal(storeKey('001'), storeKey('1'));
  assert.equal(storeKey('0'), '0');
});

test('stampToIso: Israel local time to UTC, winter and summer', () => {
  assert.equal(stampToIso('202612050300'), '2026-12-05T01:00:00Z');
  assert.equal(stampToIso('202607120300'), '2026-07-12T00:00:00Z');
});

test('shufersal listing: rows, signed URL unescaped, pager', () => {
  const html = fx('shufersal-listing.html').toString('utf8');
  const rows = parseListing(html);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'PriceFull7290027600007-001-001-20261205-030000');
  assert.ok(rows[0].url.includes('&sig=TEST&'));
  assert.equal(lastPage(html), 22);
});

test('cerberus: csrf token from the login page', () => {
  assert.equal(csrfOf('<meta name="csrftoken" content="abc_DEF-1"/>'), 'abc_DEF-1');
  assert.equal(csrfOf('<html></html>'), null);
});

test('carrefour: file list embedded in the page', () => {
  const { path, files } = parsePage(fx('carrefour-page.html').toString('utf8'));
  assert.equal(path, '20261205');
  assert.equal(files.length, 4);
  assert.throws(() => parsePage('<html>changed</html>'), /format changed/);
});
