// Promotions: each chain's PromoFull file of a store (the price transparency law's own schema, the same
// in all seven chains: Promotion > Groups > Group > PromotionItems > PromotionItem), read into ONE short
// Hebrew text for the shelf product the matcher picked per dictionary id. Display only: the app never
// adds a promotion into a total.
//
// Read from the structured fields, never from the chain's free-text description, and checked against the
// same store's shelf price (DATA_CONTRACT.md, "promo"). What the fields mean was measured on the files of
// 6.12.2026 against the shelf prices, chain by chain:
//   RewardType 1 or 10  MinQty units for DiscountedPrice in all ("2 ב-15.90 ₪"); MinQty 1 is one price
//   RewardType 3        DiscountedPrice for one unit ("מבצע: 22.90 ₪")
//   RewardType 2        DiscountRate percent off, DiscountedPrice the price after it ("50% הנחה")
//   on a weighted item  with MinQty under 1, DiscountedPrice is the price per kg ("מבצע: 32.90 ₪ לק״ג")
// Everything else is skipped, because a wrong deal is worse than none: coupons, rewards without a
// readable price (0 "1+1 / 2+1", 6, 12), gifts at 0 ₪, two or more groups (buy X get Y), a minimum
// basket, some days of the week or part of the day, online / app / delivery deals, packaging credits,
// an employees' club, a minimum weight, and any "deal" that is not below the shelf price.

import { fields } from './parse.mjs';

const num = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
};

/** "2026-11-29T00:00:00.000" (Israel local time, no zone) -> "2026-11-29T00:00"; '' when it is not a date. */
function localTime(s, fallback) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(String(s ?? '').trim());
  return m ? `${m[1]}T${m[2] ?? fallback}` : '';
}

/**
 * PromoFull text -> [{ id, description, start, end, startHour, endHour, days, clubId, coupon,
 * groups: [{ minPurchase, items: [{ code, reward, minQty, rate, price, weighted }] }] }].
 */
export function parsePromoFull(xml) {
  const out = [];
  for (const m of xml.matchAll(/<Promotion\s*>([\s\S]*?)<\/Promotion\s*>/gi)) {
    const body = m[1];
    const g0 = body.search(/<(?:Groups|PromotionItems)\s*>/i);
    const h = fields(g0 < 0 ? body : body.slice(0, g0));
    const groups = [];
    const item = (b) => {
      const f = fields(b);
      return { code: (f.itemcode ?? '').trim(), reward: num(f.rewardtype), minQty: num(f.minqty), rate: num(f.discountrate), price: num(f.discountedprice), weighted: f.bisweighted === '1' || f.bisweighted === 'true' };
    };
    const itemsOf = (b) => [...b.matchAll(/<PromotionItem\s*>([\s\S]*?)<\/PromotionItem\s*>/gi)].map((x) => item(x[1]));
    for (const g of body.matchAll(/<Group\s*>([\s\S]*?)<\/Group\s*>/gi)) {
      const i0 = g[1].search(/<PromotionItems\s*>/i);
      const gh = fields(i0 < 0 ? g[1] : g[1].slice(0, i0));
      groups.push({ minPurchase: num(gh.minpurchaseamount), items: itemsOf(g[1]) });
    }
    if (!groups.length) groups.push({ minPurchase: num(h.minpurchaseamount), items: itemsOf(body) });
    out.push({
      id: h.promotionid ?? '',
      description: (h.promotiondescription ?? '').replace(/\s+/g, ' ').trim(),
      start: localTime(h.promotionstartdatetime, '00:00'),
      end: localTime(h.promotionenddatetime, '23:59'),
      startHour: h.promotionstarthour ?? '',
      endHour: h.promotionendhour ?? '',
      days: h.promotiondays ?? '',
      clubId: (h.clubid ?? '').trim(),
      coupon: h.additionaliscoupon === '1',
      groups,
    });
  }
  return out;
}

/** An item code compared across files: no leading zeros. null for an empty or all-zero code (a basket coupon). */
export function codeKey(code) {
  const s = String(code ?? '').trim().replace(/^0+/, '');
  return s ? s : null;
}

/** Wall-clock time in Israel, "YYYY-MM-DDTHH:MM" (the promotions' own dates have no zone). */
export function israelNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Words of a description that make a deal conditional in a way a few words cannot carry. "תו זהב" (Shufersal,
 * 5% on its own brand under ClubID "0 - כלל הלקוחות") names a membership tier: who gets it is unclear, so skipped.
 */
const SKIP_WORDS = /קופון|שובר|דיגיטל|אפליקצי|אפלקצי|באתר|אונליין|משלוח|מעל\s*\d|זיכוי\s*אריזה|קיזוז\s*אריזה|תו\s*זהב/;
/** Words that make it a club deal even under ClubID 0 (Tiv Taam writes "מועדון" only in the description). */
const CLUB_WORDS = /מועדון|אשראי|מצטרפ/;
const EMPLOYEES = /עובד/;

/** true: a club deal, false: for everyone, null: not shown (an employees' club). */
function clubOf(p) {
  if (EMPLOYEES.test(p.clubId) || EMPLOYEES.test(p.description)) return null;
  const everyone = p.clubId === '' || /^0(\s*-.*)?$/.test(p.clubId); // "0", "0 - כלל הלקוחות"
  return !everyone || CLUB_WORDS.test(p.description);
}

const hhmm = (s) => /(\d{1,2}):(\d{2})/.exec(s ?? '')?.slice(1).map((x) => x.padStart(2, '0')).join(':') ?? null;

/** Active `now` (start day today or earlier, end time still ahead), on every day and for most of the day. */
function activeAllDay(p, now) {
  if (!p.start || !p.end || p.start.slice(0, 10) > now.slice(0, 10) || p.end <= now) return false;
  const days = p.days.trim();
  if (days && new Set(days.match(/[1-7]/g) ?? []).size < 7) return false;
  const from = hhmm(p.startHour), to = hhmm(p.endHour);
  if ((from && from > '08:00') || (to && to < '20:00')) return false;
  return true;
}

/**
 * Promotions -> Map(codeKey -> offers) of the ones that can be shown `now` ("YYYY-MM-DDTHH:MM" in Israel).
 * An offer is one promotion item: { code, reward, minQty, rate, price, weighted, club, promotion }.
 */
export function offersByCode(promotions, { now = israelNow() } = {}) {
  const map = new Map();
  for (const p of promotions) {
    if (p.coupon || SKIP_WORDS.test(p.description) || !activeAllDay(p, now)) continue;
    const club = clubOf(p);
    if (club === null || p.groups.length !== 1) continue;
    const g = p.groups[0];
    if ((g.minPurchase ?? 0) > 0) continue;
    for (const it of g.items) {
      const k = codeKey(it.code);
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push({ ...it, club, promotion: p.id });
    }
  }
  return map;
}

/** 8 -> "8", 8.9 -> "8.90". */
const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * One offer on one shelf product -> { unit, core, single, club } or null. `shelf` is the matched item as
 * the chain lists it: { price (one unit, or one kg when weighted), weighted, perKg (the price is per kg) }.
 */
function evaluate(o, shelf) {
  if (!(o.price > 0 && o.price < 100_000) || o.weighted !== shelf.weighted || o.minQty === null) return null;
  let unit, core, single;
  if (shelf.weighted) {
    // MinQty under 1 kg is "any amount": the price is per kg. A minimum weight ("2 קג ב60", MinQty 1.90) is not shown.
    if (!shelf.perKg || !(o.minQty > 0 && o.minQty < 1) || ![1, 3, 10].includes(o.reward)) return null;
    [unit, core, single] = [o.price, `${money(o.price)} ₪ לק״ג`, true];
  } else {
    if (!Number.isInteger(o.minQty) || o.minQty < 1) return null;
    if (o.reward === 2) {
      if (o.minQty !== 1 || o.rate === null || !(o.rate >= 1 && o.rate < 100) || Math.abs(o.rate - Math.round(o.rate)) > 0.05) return null;
      if (Math.abs(o.price - shelf.price * (1 - o.rate / 100)) > Math.max(0.05, shelf.price * 0.02)) return null;
      [unit, core, single] = [o.price, `${Math.round(o.rate)}% הנחה`, false];
    } else if (o.reward === 1 || o.reward === 10 || (o.reward === 3 && o.minQty === 1)) {
      unit = o.price / o.minQty;
      single = o.minQty === 1;
      core = single ? `${money(o.price)} ₪` : `${o.minQty} ב-${money(o.price)} ₪`;
    } else return null;
  }
  // A real deal: below the shelf price, and not so far below that the fields were misread.
  if (!(unit < shelf.price - 0.005) || unit < shelf.price * 0.2) return null;
  return { unit, core, single, club: o.club, minQty: o.minQty };
}

/** The best offer for a shelf product as { text, club }: the lowest price per unit; on a tie, the one for everyone. */
export function bestPromo(shelf, offers) {
  if (!shelf || !(shelf.price > 0)) return null;
  let best = null;
  for (const o of offers ?? []) {
    const e = evaluate(o, shelf);
    if (!e) continue;
    const better = !best || e.unit < best.unit - 1e-9 || (Math.abs(e.unit - best.unit) <= 1e-9 && ((best.club && !e.club) || (best.club === e.club && e.minQty < best.minQty)));
    if (better) best = e;
  }
  if (!best) return null;
  const text = best.club ? `מבצע מועדון: ${best.core}` : best.single ? `מבצע: ${best.core}` : best.core;
  return { text, club: best.club };
}

/**
 * Adds `promo` to the matched items whose shelf product (by item code) has a deal in this PromoFull text.
 * `detailed` is matchStoreDetailed's result; returns how many items got one.
 */
export function attachPromos(detailed, xml, { now = israelNow() } = {}) {
  const offers = offersByCode(parsePromoFull(xml), { now });
  let n = 0;
  for (const d of Object.values(detailed)) {
    const k = codeKey(d.code);
    const p = k && offers.has(k) ? bestPromo(d.shelf, offers.get(k)) : null;
    if (p) {
      d.item.promo = p;
      n++;
    }
  }
  return n;
}
