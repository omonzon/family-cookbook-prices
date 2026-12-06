import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePromoFull, codeKey, offersByCode, bestPromo, attachPromos, israelNow } from '../src/promo.mjs';
import { matchStoreDetailed, compileRules } from '../src/match.mjs';

// promofull-mixed.xml: real <Promotion> blocks cut byte for byte from the chains' PromoFull files of
// 6.12.2026 (at most 3 items kept per block), one or more per chain, each a case below. The shelf prices
// are the same store's PriceFull prices of that day.
const XML = readFileSync(new URL('./fixtures/promofull-mixed.xml', import.meta.url), 'utf8');
const NOW = '2026-12-06T12:00';

/** Shelf item of a store as the matcher sees it: raw price as the chain lists it, weighted or not. */
const shelf = (price, weighted = false) => ({ price, weighted, perKg: weighted });

function promoOf(code, sh, { now = NOW, xml = XML } = {}) {
  return bestPromo(sh, offersByCode(parsePromoFull(xml), { now }).get(codeKey(code)) ?? []);
}

test('parsePromoFull: every promotion with its groups and items; empty tags are null', () => {
  const ps = parsePromoFull(XML);
  assert.equal(ps.length, 16);
  const flour = ps.find((p) => p.description.startsWith('2ב8.90 קמח'));
  assert.equal(flour.clubId, '0 - כלל הלקוחות');
  assert.equal(flour.start, '2026-11-29T00:00');
  assert.equal(flour.groups.length, 1);
  assert.deepEqual(flour.groups[0].items[0], { code: '7296073021568', reward: 10, minQty: 2, rate: null, price: 8.9, weighted: false });
  const chicken = ps.find((p) => p.description.startsWith('חזה עוף שלם'));
  assert.equal(chicken.end, '2026-12-06T23:59');
  assert.equal(chicken.groups[0].items[0].weighted, true);
  assert.equal(chicken.groups[0].items[0].minQty, 0.01);
});

test('codeKey: leading zeros dropped; empty and all-zero codes are no code', () => {
  assert.equal(codeKey('0007290000000282'), '7290000000282');
  assert.equal(codeKey(' 87 '), '87');
  assert.equal(codeKey('0000000000000'), null);
  assert.equal(codeKey(''), null);
  assert.equal(codeKey(undefined), null);
});

test('multi-buy: MinQty for DiscountedPrice in all (Shufersal, Victory, Osher Ad)', () => {
  assert.deepEqual(promoOf('7296073021568', shelf(5)), { text: '2 ב-8.90 ₪', club: false }); // קמח חיטה לבן בהיר 1 ק"ג
  assert.deepEqual(promoOf('7290018571712', shelf(10.5)), { text: '2 ב-15.90 ₪', club: false }); // אורז פרסי 1 קג
  assert.deepEqual(promoOf('7290017918730', shelf(9.9)), { text: '2 ב-18 ₪', club: false }); // סלק וואקום
});

test('one price for one unit (Shufersal RewardType 3)', () => {
  assert.deepEqual(promoOf('7290002107798', shelf(29.9)), { text: 'מבצע: 22.90 ₪', club: false });
});

test('weighted: a per-kilo promotion price on a product sold by the kilo (Rami Levy chicken breast)', () => {
  assert.deepEqual(promoOf('7290002680161', shelf(34.9, true)), { text: 'מבצע: 32.90 ₪ לק״ג', club: false });
  // The same promotion is not read onto a product that is not sold by weight, or whose raw price is not per kg.
  assert.equal(promoOf('7290002680161', shelf(34.9)), null);
  assert.equal(promoOf('7290002680161', { price: 3.49, weighted: true, perKg: false }), null);
  // A minimum weight (Yochananof "2 קג ב60", MinQty 1.90) cannot be shown in a few words: skipped.
  assert.equal(promoOf('406169', shelf(39.9, true)), null);
});

test('percent off, checked against the shelf price', () => {
  assert.deepEqual(promoOf('7296073224907', shelf(20.9)), { text: '50% הנחה', club: false });
  // DiscountedPrice that does not fit the rate and the shelf price: not shown.
  assert.equal(promoOf('7296073224907', shelf(30.9)), null);
});

test('club: by ClubID, and by the description (Tiv Taam marks club deals under ClubID 0)', () => {
  assert.deepEqual(promoOf('8858271003068', shelf(9.9)), { text: 'מבצע מועדון: 6.90 ₪', club: true }); // Rami Levy ClubID expression
  assert.deepEqual(promoOf('7290019603689', shelf(27.9)), { text: 'מבצע מועדון: 16.90 ₪', club: true }); // Carrefour (2=מועדון קרפור אשראי|...)
  assert.deepEqual(promoOf('5010509414081', shelf(99.9)), { text: 'מבצע מועדון: 89.90 ₪', club: true }); // Tiv Taam "וויסקי 89.9 מועדון"
});

test('skipped: Shufersal "תו זהב 5%" (a membership tier under ClubID "0 - כלל הלקוחות": who gets it is unclear)', () => {
  assert.equal(promoOf('7290000000282', shelf(6.9)), null);
  // The same promotion without those words would read as 5% off for everyone: the words alone decide.
  const plain = XML.replace('תו זהב 5% הנחה מותג שופרסל', '5% הנחה מותג שופרסל');
  assert.deepEqual(promoOf('7290000000282', shelf(6.9), { xml: plain }), { text: '5% הנחה', club: false });
});

test('skipped: coupons, no readable reward, employees club, packaging credits, no discount against the shelf', () => {
  assert.equal(promoOf('7296073173045', shelf(30.9)), null); // קופון דבש - מתנה
  assert.equal(promoOf('7296073756491', shelf(37.9)), null); // "ב. 2+1 נקניקיות": RewardType 0
  assert.equal(promoOf('7290019997948', shelf(6.9)), null); // Yochananof "1 - מועדון עובדים"
  assert.equal(promoOf('7290003893690', shelf(19.9, true)), null); // "קיזוז אריזה": a tare credit, not a deal
  assert.equal(promoOf('8008698004807', shelf(29.9)), null); // Rami Levy: promotion price equals the shelf price
  assert.equal(promoOf('7296073021568', shelf(4.2)), null); // 2 for 8.90 is not cheaper than 2 x 4.20
});

test('only promotions active now: not before the start day, not after the end time (Israel local time)', () => {
  assert.equal(promoOf('7290002680161', shelf(34.9, true), { now: '2026-12-07T03:00' }), null); // ended 6.12 23:59
  // The flour promotion is the file's first one starting 29.11.
  const later = XML.replace('<PromotionStartDateTime>2026-11-29T00:00:00.000</PromotionStartDateTime>', '<PromotionStartDateTime>2026-12-07T00:00:00.000</PromotionStartDateTime>');
  assert.notEqual(later, XML);
  assert.equal(promoOf('7296073021568', shelf(5), { xml: later }), null);
  // A promotion starting later today counts for the whole day.
  const today = XML.replace('<PromotionStartDateTime>2026-11-29T00:00:00.000</PromotionStartDateTime>', '<PromotionStartDateTime>2026-12-06T18:00:00.000</PromotionStartDateTime>');
  assert.deepEqual(promoOf('7296073021568', shelf(5), { xml: today }), { text: '2 ב-8.90 ₪', club: false });
});

/** The flour promotion block, edited with `edit`, alone in a file. */
function flourWith(edit) {
  const block = /<Promotion>(?:(?!<\/Promotion>)[\s\S])*?2ב8\.90 קמח[\s\S]*?<\/Promotion>/.exec(XML)[0];
  return `<Root><Promotions>${edit(block)}</Promotions></Root>`;
}

test('skipped: some days of the week, part of the day, a minimum purchase, two groups, online wording', () => {
  const cases = {
    days: (b) => b.replace('<PromotionDays />', '<PromotionDays>1</PromotionDays>'),
    hours: (b) => b.replace('<PromotionStartHour />', '<PromotionStartHour>16:00:00</PromotionStartHour>').replace('<PromotionEndHour />', '<PromotionEndHour>20:00:00</PromotionEndHour>'),
    minPurchase: (b) => b.replace('<MinPurchaseAmount></MinPurchaseAmount>', '<MinPurchaseAmount>200.00</MinPurchaseAmount>'),
    twoGroups: (b) => b.replace('</Groups>', '<Group><GroupID>2</GroupID><PromotionItems><PromotionItem><ItemCode>7290000000001</ItemCode><RewardType>3</RewardType><MinQty>1</MinQty><DiscountedPrice>1</DiscountedPrice></PromotionItem></PromotionItems></Group></Groups>'),
    online: (b) => b.replace('2ב8.90 קמח', '2ב8.90 באתר בלבד קמח'),
    overBasket: (b) => b.replace('2ב8.90 קמח', '2ב8.90 מעל 75 קמח'),
    coupon: (b) => b.replace('<AdditionalIsCoupon>0</AdditionalIsCoupon>', '<AdditionalIsCoupon>1</AdditionalIsCoupon>'),
  };
  for (const [name, edit] of Object.entries(cases)) {
    const xml = flourWith(edit);
    assert.notEqual(xml, flourWith((b) => b), name);
    assert.equal(promoOf('7296073021568', shelf(5), { xml }), null, name);
  }
  // All seven days and a whole-day window are no restriction.
  const allWeek = flourWith((b) => b.replace('<PromotionDays />', '<PromotionDays>1,2,3,4,5,6,7</PromotionDays>').replace('<PromotionStartHour />', '<PromotionStartHour>00:01:00.000</PromotionStartHour>').replace('<PromotionEndHour />', '<PromotionEndHour>23:59:00.000</PromotionEndHour>'));
  assert.deepEqual(promoOf('7296073021568', shelf(5), { xml: allWeek }), { text: '2 ב-8.90 ₪', club: false });
});

test('the best of several promotions: the lowest price per unit; on a tie the one for everyone', () => {
  const two = flourWith((b) => b + b.replace('<DiscountedPrice>8.90</DiscountedPrice>', '<DiscountedPrice>8.00</DiscountedPrice>').replace('<ClubID>0 - כלל הלקוחות</ClubID>', '<ClubID>1 - מועדון</ClubID>'));
  assert.deepEqual(promoOf('7296073021568', shelf(5), { xml: two }), { text: 'מבצע מועדון: 2 ב-8 ₪', club: true });
  const tie = flourWith((b) => b.replace('<ClubID>0 - כלל הלקוחות</ClubID>', '<ClubID>1 - מועדון</ClubID>') + b);
  assert.deepEqual(promoOf('7296073021568', shelf(5), { xml: tie }), { text: '2 ב-8.90 ₪', club: false });
});

test('attachPromos: the promotion of the SAME shelf product the matcher picked, never of another one', () => {
  const rules = compileRules({ rules: { flour: { starts: ['קמח לבן', 'קמח חיטה לבן'], unit: 'kg' }, rice: { starts: ['אורז פרסי'], unit: 'kg' } } });
  const items = [
    { code: '7296073021568', name: 'קמח חיטה לבן בהיר 1 ק"ג', price: 5, quantity: 1, unitQty: 'ק"ג', unitOfMeasure: 'ק"ג', weighted: false, qtyInPackage: null, unitOfMeasurePrice: 5 },
    // A dearer flour has the same chain's promotion code nowhere: no text for it, and the cheaper one wins the match anyway.
    { code: '7290000000999', name: 'קמח לבן מנופה 1 ק"ג', price: 6.5, quantity: 1, unitQty: 'ק"ג', unitOfMeasure: 'ק"ג', weighted: false, qtyInPackage: null, unitOfMeasurePrice: 6.5 },
    // Victory's rice promotion is on code 7290018571712; this store's rice is another product.
    { code: '7290000000555', name: 'אורז פרסי 1 קג', price: 9.9, quantity: 1, unitQty: 'ק"ג', unitOfMeasure: 'ק"ג', weighted: false, qtyInPackage: null, unitOfMeasurePrice: 9.9 },
  ];
  const detailed = matchStoreDetailed(items, rules);
  assert.equal(detailed.flour.code, '7296073021568');
  const n = attachPromos(detailed, XML, { now: NOW });
  assert.equal(n, 1);
  assert.deepEqual(detailed.flour.item.promo, { text: '2 ב-8.90 ₪', club: false });
  assert.equal('promo' in detailed.rice.item, false);
});

test('israelNow: local wall-clock time in Israel, winter and summer', () => {
  assert.equal(israelNow(new Date('2026-12-06T10:00:00Z')), '2026-12-06T12:00');
  assert.equal(israelNow(new Date('2026-07-01T21:30:00Z')), '2026-07-02T00:30');
});
