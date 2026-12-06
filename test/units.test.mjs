import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure, unitKind, sizeFromName } from '../src/units.mjs';

// Real item rows from the chains' PriceFull files (Dec 2026), trimmed to the fields that matter.
const CASES = [
  // [why, item, expected]
  ['kg in UnitQty: "קילוגרם" contains "גרם" and must not read as grams', { name: 'קמח לבן 1 קילו - קרפ', quantity: 1, unitQty: 'קילוגרם', unitOfMeasure: 'קילוגרם', price: 5 }, { size: 1000, sizeUnit: 'g', unit: 'kg', unitPrice: 5 }],
  ['UnitOfMeasure "100 גרם" is only the price label; the pack is 200 g', { name: 'חמאה תנובה 200 גרם מ', quantity: 200, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 8.9 }, { size: 200, sizeUnit: 'g', unit: 'kg', unitPrice: 44.5 }],
  ['"מיליליטר" contains "ליטר" and must not read as litres', { name: 'שמנת מתוקה השף הלבן', quantity: 250, unitQty: 'מיליליטר', unitOfMeasure: '100 מיליליטר', price: 6.9 }, { size: 250, sizeUnit: 'ml', unit: 'l', unitPrice: 27.6 }],
  ['UnitQty "לא ידוע": the name has the size', { name: 'חלב 3% תנובה 1 ליטר', quantity: 1, unitQty: 'לא ידוע', unitOfMeasure: 'ליטר', price: 7.2 }, { size: 1000, sizeUnit: 'ml', unit: 'l', unitPrice: 7.2 }],
  ['UnitQty "לא ידוע", name cut at 20 chars: UnitOfMeasure ק"ג tells the unit', { name: 'קמח שקדים קירקלנד 1.', quantity: 1.36, unitQty: 'לא ידוע', unitOfMeasure: 'ק"ג', price: 79.9 }, { size: 1360, sizeUnit: 'g', unit: 'kg', unitPrice: 58.75 }],
  ['UnitQty "לא ידוע" and a wrong UnitOfMeasure (ליטר for sugar): the name wins', { name: 'סוכר חום שקית 1 ק"ג', quantity: 1, unitQty: 'לא ידוע', unitOfMeasure: 'ליטר', price: 14.9 }, { size: 1000, sizeUnit: 'g', unit: 'kg', unitPrice: 14.9 }],
  ['UnitQty "לא ידוע", 2 litres in the name', { name: 'שמן קנולה 1 ליטר רמי', quantity: 1, unitQty: 'לא ידוע', unitOfMeasure: 'ליטר', price: 8.9 }, { size: 1000, sizeUnit: 'ml', unit: 'l', unitPrice: 8.9 }],
  ['name truncated to 20 chars ending in ק" means kg', { name: 'אורז בסמטי גולד 5 ק"', quantity: 5, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 43.9 }, { size: 5000, sizeUnit: 'g', unit: 'kg', unitPrice: 8.78 }],
  ['truncated "5 ק" with UnitQty יחידות: still 5 kg', { name: 'אורז בסמטי שקדיה 5 ק', quantity: 5, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 49.9 }, { size: 5000, sizeUnit: 'g', unit: 'kg', unitPrice: 9.98 }],
  ['"1ק" glued to the word before it', { name: 'אורז בסמטי קלאסי1ק סוגת', quantity: 1, unitQty: 'קילוגרם', unitOfMeasure: '1קילוגרם', price: 17.9 }, { size: 1000, sizeUnit: 'g', unit: 'kg', unitPrice: 17.9 }],
  ['eggs: Quantity 1 יחידות, the count is in the name', { name: 'ביצים 12 יח גדול L', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 14.2 }, { size: 12, sizeUnit: 'each', unit: 'each', unitPrice: 1.18 }],
  ['eggs: "30יח" glued', { name: 'ביצים 30יח גדול L', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידות', price: 36.2 }, { size: 30, sizeUnit: 'each', unit: 'each', unitPrice: 1.21 }],
  ['eggs: a multipack 2*30', { name: "ביצים 2*30 יח' בינונ", quantity: 60, unitQty: 'יחידות', unitOfMeasure: 'יחידה', price: 66.8 }, { size: 60, sizeUnit: 'each', unit: 'each', unitPrice: 1.11 }],
  ['a percentage is not a size: "3%" then "2 ליטר"', { name: 'חלב 3% בקרטון 2 ליטר', quantity: 2, unitQty: 'ליטר', unitOfMeasure: '1ליטר', price: 14.7 }, { size: 2000, sizeUnit: 'ml', unit: 'l', unitPrice: 7.35 }],
  ['"82.5%גרם" is not 82.5 g; the fields say 200 g', { name: 'חמאה FERMA 82.5%גרם 200', quantity: 200, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 14.9 }, { size: 200, sizeUnit: 'g', unit: 'kg', unitPrice: 74.5 }],
  ['multipack 3*400ג', { name: 'עגבניות חתוכות דק 3*400ג', quantity: 1.2, unitQty: 'קילוגרם', unitOfMeasure: '1קילוגרם', price: 18.9 }, { size: 1200, sizeUnit: 'g', unit: 'kg', unitPrice: 15.75 }],
  ['multipack written 400*3ג', { name: 'עגבניות חתוכות דק 400*3ג', quantity: 1.2, unitQty: 'קילוגרם', unitOfMeasure: '1קילוגרם', price: 18.9 }, { size: 1200, sizeUnit: 'g', unit: 'kg', unitPrice: 15.75 }],
  ['sachets 10*10 גרם', { name: 'אבקת אפיה 10*10 גרם', quantity: 100, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 3 }, { size: 100, sizeUnit: 'g', unit: 'kg', unitPrice: 30 }],
  ['name and fields disagree in dimension (50ג vs 50 ml): the fields win', { name: 'תמצית טעם וניל שופרסל50ג', quantity: 50, unitQty: 'מיליליטר', unitOfMeasure: '100 מיליליטר', price: 5.9 }, { size: 50, sizeUnit: 'ml', unit: 'l', unitPrice: 118 }],
  ['the name has the true size when the fields say a round 1000 g', { name: 'קמח כוסמת 580 גר', quantity: 1000, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 11.5 }, { size: 580, sizeUnit: 'g', unit: 'kg', unitPrice: 19.83 }],
  ['no size in a truncated name: the fields', { name: 'שוקולד מריר מעולה 85', quantity: 100, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 9.9 }, { size: 100, sizeUnit: 'g', unit: 'kg', unitPrice: 99 }],
  ['"ללא" after a number is not litres', { name: 'קמח שטיבל 13 ללא ניפוי 1 ק"ג', quantity: 1000, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 10.4 }, { size: 1000, sizeUnit: 'g', unit: 'kg', unitPrice: 10.4 }],
  ['grams given as kg-quantity in UnitQty kg (Quantity 1000 kg is really g)', { name: 'קמח חיטה', quantity: 1000, unitQty: 'קילוגרם', unitOfMeasure: 'קילוגרם', price: 10.9 }, { size: 1000, sizeUnit: 'g', unit: 'kg', unitPrice: 10.9 }],
  ['gershayim ״ and geresh ׳ variants', { name: 'שמנת מתוקה 250 מ״ל', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידה', price: 7.9 }, { size: 250, sizeUnit: 'ml', unit: 'l', unitPrice: 31.6 }],
  ["גר' with a geresh", { name: "חמאה פרזידנט 200 גר'", quantity: 200, unitQty: 'גרם', unitOfMeasure: '100 גרם', price: 15.9 }, { size: 200, sizeUnit: 'g', unit: 'kg', unitPrice: 79.5 }],
  ['UnitQty in English (some chains)', { name: 'Olive oil', quantity: 750, unitQty: 'ml', unitOfMeasure: '100 ml', price: 39.9 }, { size: 750, sizeUnit: 'ml', unit: 'l', unitPrice: 53.2 }],
];

for (const [why, item, want] of CASES) {
  test(`measure: ${why}`, () => {
    const got = measure(item);
    assert.equal(got.weighted, false);
    assert.equal(got.size, want.size, `size of "${item.name}"`);
    assert.equal(got.sizeUnit, want.sizeUnit);
    assert.equal(got.unit, want.unit);
    assert.equal(got.unitPrice, want.unitPrice);
  });
}

test('measure: weighted produce is priced per kg and has no pack size', () => {
  const got = measure({ name: 'לימון', quantity: 1, unitQty: 'קילוגרם', unitOfMeasure: 'קילוגרם', weighted: true, price: 6.7 });
  assert.deepEqual(got, { weighted: true, unit: 'kg', unitPrice: 6.7, size: null, sizeUnit: null });
});

test('measure: weighted with UnitQty "יחידות" (Osher Ad) is still per kg', () => {
  const got = measure({ name: 'עגבניה', quantity: 1, unitQty: 'יחידות', unitOfMeasure: 'יחידה', weighted: true, price: 6.9 });
  assert.equal(got.weighted, true);
  assert.equal(got.unit, 'kg');
  assert.equal(got.unitPrice, 6.9);
});

test('measure: unknown everything gives a null unitPrice, not a guess', () => {
  const got = measure({ name: 'מארז מתנה', quantity: null, unitQty: 'לא ידוע', unitOfMeasure: '', price: 49.9 });
  assert.equal(got.unitPrice, null);
  assert.equal(got.size, null);
});

test('measure: zero or missing price gives a null unitPrice', () => {
  assert.equal(measure({ name: 'קמח לבן 1 ק"ג', quantity: 1, unitQty: 'קילוגרם', price: 0 }).unitPrice, null);
  assert.equal(measure({ name: 'קמח לבן 1 ק"ג', quantity: 1, unitQty: 'קילוגרם', price: null }).unitPrice, null);
});

test('unitKind: the order of checks (kg before g, ml before l)', () => {
  assert.equal(unitKind('קילוגרם'), 'kg');
  assert.equal(unitKind('1קילוגרם'), 'kg');
  assert.equal(unitKind('ק"ג'), 'kg');
  assert.equal(unitKind('ק״ג'), 'kg');
  assert.equal(unitKind('גרם'), 'g');
  assert.equal(unitKind('100 גרם'), 'g');
  assert.equal(unitKind('גרמים'), 'g');
  assert.equal(unitKind('מיליליטר'), 'ml');
  assert.equal(unitKind('100 מיליליטר'), 'ml');
  assert.equal(unitKind('מ"ל'), 'ml');
  assert.equal(unitKind('ליטר'), 'l');
  assert.equal(unitKind('1ליטר'), 'l');
  assert.equal(unitKind('יחידות'), 'each');
  assert.equal(unitKind('יחידה'), 'each');
  assert.equal(unitKind("יח'"), 'each');
  assert.equal(unitKind('לא ידוע'), null);
  assert.equal(unitKind(''), null);
  assert.equal(unitKind(undefined), null);
});

test('sizeFromName: none for names without a size', () => {
  assert.equal(sizeFromName('לימון'), null);
  assert.equal(sizeFromName('חלב 3%'), null);
  assert.equal(sizeFromName('קמח 00 קלאסי רב תכלי'), null);
  assert.equal(sizeFromName('שמנת מתוקה להקצפה32% 250'), null);
});

test('sizeFromName: a long Hebrew name, empty input', () => {
  assert.deepEqual(sizeFromName('שוקולד מריר 70% אקוודור חד זני במארז מתנה מהודר 3*100 גרם'), { size: 300, sizeUnit: 'g' });
  assert.equal(sizeFromName(''), null);
  assert.equal(sizeFromName(undefined), null);
});
