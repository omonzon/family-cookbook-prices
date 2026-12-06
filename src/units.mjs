// Pack size and price per unit of one item from a PriceFull file. ONE function, measure(), so the
// known traps are handled in one place:
// - "קילוגרם" contains "גרם" and "מיליליטר" contains "ליטר": the longer unit is always checked first.
// - UnitOfMeasure ("100 גרם", "ק"ג") is only the label of UnitOfMeasurePrice; the chains mix them up,
//   so UnitOfMeasurePrice is never trusted: the price per unit is always computed here.
// - UnitQty is sometimes "לא ידוע" (milk and oil at Rami Levi); then the name, then UnitOfMeasure.
// - Names are cut at 20 characters at some chains: 'אורז 5 ק"' and 'אורז 5 ק' at the very end mean kg.
// - Eggs come as Quantity 1 "יחידות" with the count only in the name ("12 יח").

/** Unit word -> 'kg' | 'g' | 'l' | 'ml' | 'each' | null. Numbers and spaces around it are ignored. */
export function unitKind(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).replace(/[״”“]/g, '"').replace(/[׳’`]/g, "'").replace(/[\d.,\s]/g, '').toLowerCase();
  if (!s) return null;
  if (/קילו|ק"ג|^קג$|^ק"?$|^kg$|^kilo/.test(s)) return 'kg';
  if (/מיליליטר|מ"ל|^מל$|^ml$|milli/.test(s)) return 'ml';
  if (/ליטר|^ל'?$|^l$|^ltr$|^lit/.test(s)) return 'l';
  if (/גרם|גרמים|^גר'?$|^ג'?$|^g$|^gr$|^gram/.test(s)) return 'g';
  if (/יחיד|^יח'?$|^unit|^each$|^pcs?$/.test(s)) return 'each';
  return null;
}

const DIM = { g: 'mass', kg: 'mass', ml: 'volume', l: 'volume', each: 'count' };

/** { size, sizeUnit } in g / ml / each from an amount and a unit kind. */
function toBase(q, kind) {
  if (!(q > 0) || !kind) return null;
  // "1000 קילוגרם" is a pack of 1000 g written in the wrong unit; no shop pack is 50 kg or 50 l.
  if (kind === 'kg') return q >= 50 ? { size: q, sizeUnit: 'g' } : { size: round(q * 1000, 3), sizeUnit: 'g' };
  if (kind === 'l') return q >= 50 ? { size: q, sizeUnit: 'ml' } : { size: round(q * 1000, 3), sizeUnit: 'ml' };
  if (kind === 'g') return { size: q, sizeUnit: 'g' };
  if (kind === 'ml') return { size: q, sizeUnit: 'ml' };
  return { size: q, sizeUnit: 'each' };
}

const round = (v, d = 2) => {
  const f = 10 ** d;
  return Math.round((v + Number.EPSILON) * f) / f;
};

// Size inside a name: a number (not a percentage), an optional "N*" or "*N" multiplier, and a unit.
// Units longest first; single letters only when no Hebrew letter follows ("13 ללא" is not litres).
const UNIT = String.raw`(קילוגרם|קילו|ק"ג|קג|גרמים|גרם|גר'|גר|ג'|ג|מיליליטר|מ"ל|מל|ליטרים|ליטר|ל'|ל|יחידות|יחידה|יח'|יח|ק"?)`;
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const NAME_RE = new RegExp(String.raw`(?<![\d.,])(?:(\d+)\s*[*xX×]\s*)?${NUM}(?!\s*%)(?:\s*[*xX×]\s*(\d+))?\s*${UNIT}(?![א-ת])`, 'g');
const CUT_EACH_RE = /(?<![\d.,])(\d+)\s*י$/; // "ביצים אומגה 3 DHA XL 20י": cut "יח" at the end

/** { size, sizeUnit } read from the product name, or null. */
export function sizeFromName(name) {
  if (!name) return null;
  const s = String(name).replace(/[״”“]/g, '"').replace(/[׳’`]/g, "'");
  for (const m of s.matchAll(NAME_RE)) {
    const unit = m[4];
    // A bare "ק" / 'ק"' only counts at the end of the name or before a space (cut or glued "1ק סוגת").
    if (/^ק"?$/.test(unit)) {
      const after = s.slice(m.index + m[0].length);
      if (after && !/^\s/.test(after)) continue;
    }
    const n = Number(m[2].replace(',', '.'));
    const mult = Number(m[1] ?? m[3] ?? 1);
    const base = toBase(n * mult, unitKind(unit));
    if (base) return base;
  }
  const cut = CUT_EACH_RE.exec(s);
  if (cut) return { size: Number(cut[1]), sizeUnit: 'each' };
  return null;
}

/** From Quantity + UnitQty (strong), else Quantity + the unit in UnitOfMeasure (weak). */
function sizeFromFields(item) {
  const strongKind = unitKind(item.unitQty);
  if (strongKind) {
    const b = toBase(item.quantity, strongKind);
    return b ? { ...b, strong: true } : null;
  }
  const weakKind = unitKind(item.unitOfMeasure);
  const b = toBase(item.quantity, weakKind);
  return b ? { ...b, strong: false } : null;
}

/**
 * Item -> { weighted, size, sizeUnit, unit, unitPrice }.
 * `unit` is 'kg' | 'l' | 'each'; `unitPrice` is ILS per that unit, or null when it cannot be known.
 * Weighted items (bIsWeighted) are priced per kg and have no pack size.
 */
export function measure(item) {
  const price = typeof item.price === 'number' && item.price > 0 ? item.price : null;
  // bIsWeighted means sold by weight: the price is per kg even where UnitQty says "יחידות" (Osher Ad).
  if (item.weighted) {
    return { weighted: true, unit: 'kg', unitPrice: price === null ? null : round(price), size: null, sizeUnit: null };
  }
  const fromName = sizeFromName(item.name);
  const fromFields = sizeFromFields(item);
  let pick = fromName ?? fromFields;
  if (fromName && fromFields?.strong && DIM[fromFields.sizeUnit] !== 'count' && DIM[fromName.sizeUnit] !== DIM[fromFields.sizeUnit]) pick = fromFields;
  if (!pick) return { weighted: false, size: null, sizeUnit: null, unit: null, unitPrice: null };
  const { size, sizeUnit } = pick;
  const unit = sizeUnit === 'g' ? 'kg' : sizeUnit === 'ml' ? 'l' : 'each';
  const per = sizeUnit === 'each' ? size : size / 1000;
  return { weighted: false, size, sizeUnit, unit, unitPrice: price === null ? null : round(price / per) };
}
