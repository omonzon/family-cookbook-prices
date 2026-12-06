// Cuts a small test fixture out of a downloaded PriceFull or Stores file (raw/ is never committed).
// The item blocks are copied byte for byte, so the fixture keeps the chain's real tag names and quirks.
//
//   node scripts/make-fixture.mjs prices <raw PriceFull file> <out.xml> [perPrefix=4]
//   node scripts/make-fixture.mjs stores <raw Stores file> <out.xml> [count=8]
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeBody } from '../src/http.mjs';
import { fields } from '../src/parse.mjs';
import { measure } from '../src/units.mjs';

// The 15 shopping-list names of the feasibility study plus the decoys that fooled the naive matcher.
const PREFIXES = ['סוכר חום', 'סוכר לבן', 'סוכר', 'קמח לבן', 'קמח', 'ביצים', 'חלב 3', 'חלב', 'שמן קנולה', 'שמן', 'תמצית', 'לימון', 'חמאה', 'שמנת מתוקה', 'שמנת', 'אבקת אפי', 'שוקולד מריר', 'אורז', 'בצל', 'עגבני', 'חזה עוף'];
const DECOYS = ['מרגרינה', 'בטעם חמאה', 'טונה בשמן', 'רוטב לימון', 'פתיתים', 'אורז מיקס', 'מרוסקות', 'סוכריות', 'בצלצלי', 'לימונדה', 'סודה לימון', 'ממרח'];

const [mode, src, out, nArg] = process.argv.slice(2);
const xml = decodeBody(readFileSync(src));

if (mode === 'stores') {
  const n = Number(nArg ?? 8);
  const blocks = [...xml.matchAll(/<(Store|STORE)\s*>[\s\S]*?<\/\1\s*>/g)];
  // The first n stores plus online / non-food ones, which the pipeline must recognise.
  const odd = blocks.filter((m) => /ONLINE|אונליין|אינטרנט|BE |ביי/i.test(m[0])).slice(0, 3);
  const keep = [...new Set([...blocks.slice(0, n), ...odd])].map((m) => m[0]);
  const head = xml.slice(0, blocks[0].index);
  const tail = xml.slice(blocks.at(-1).index + blocks.at(-1)[0].length);
  writeFileSync(out, head + keep.join('\n') + tail);
  console.log(`${keep.length} stores -> ${out}`);
} else {
  const per = Number(nArg ?? 4);
  const blocks = [...xml.matchAll(/<(Item|Product)\s*>[\s\S]*?<\/\1\s*>/gi)].map((m) => ({ m, f: fields(m[0]) }));
  const chosen = new Set();
  for (const p of PREFIXES) {
    const hits = blocks
      .filter((b) => (b.f.itemname ?? '').trim().startsWith(p) && !chosen.has(b))
      .map((b) => ({ b, mz: measure({ name: b.f.itemname, quantity: Number(b.f.quantity), unitQty: b.f.unitqty, unitOfMeasure: b.f.unitofmeasure, weighted: b.f.bisweighted === '1', price: Number(b.f.itemprice) }) }))
      .sort((x, y) => (y.mz.weighted - x.mz.weighted) || ((x.mz.unitPrice ?? 1e9) - (y.mz.unitPrice ?? 1e9)));
    for (const h of hits.slice(0, per)) chosen.add(h.b);
  }
  for (const d of DECOYS) for (const b of blocks.filter((b) => (b.f.itemname ?? '').includes(d)).slice(0, 2)) chosen.add(b);
  const list = blocks.filter((b) => chosen.has(b));
  const first = blocks[0].m;
  const last = blocks.at(-1).m;
  const head = xml.slice(0, first.index);
  const tail = xml.slice(last.index + last[0].length);
  writeFileSync(out, head + list.map((b) => b.m[0]).join('\n') + tail);
  console.log(`${list.length} items -> ${out}`);
}
