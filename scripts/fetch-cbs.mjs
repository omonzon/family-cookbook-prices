// One-off: downloads the CBS settlement table (code -> Hebrew name) from data.gov.il into
// data/cbs-settlements.json. Several chains write `City` as this code (3000 = ירושלים).
// Dataset "רשימת ישובים בישראל" (citiesandsettelments), resource 5c78e9fa-c2e2-4771-93ff-7f400a12f7ba.
//
//   node scripts/fetch-cbs.mjs
import { writeFileSync } from 'node:fs';
import { request } from '../src/http.mjs';

const RESOURCE = '5c78e9fa-c2e2-4771-93ff-7f400a12f7ba';
const r = await request(`https://data.gov.il/api/3/action/datastore_search?resource_id=${RESOURCE}&limit=5000`);
const j = JSON.parse(r.body.toString('utf8'));
const records = j.result.records;
const key = (rec, re) => Object.keys(rec).find((k) => re.test(k));
const codeK = key(records[0], /סמל.?ישוב/);
const nameK = key(records[0], /^שם.?ישוב$/);
if (!codeK || !nameK) throw new Error(`unexpected columns: ${Object.keys(records[0]).join(', ')}`);
const out = {};
for (const rec of records) {
  const code = String(rec[codeK]).trim().replace(/^0+(?=\d)/, '');
  const name = String(rec[nameK]).replace(/\s+/g, ' ').trim();
  if (code && name && code !== '0') out[code] = name;
}
writeFileSync(new URL('../data/cbs-settlements.json', import.meta.url), JSON.stringify({ _why: `CBS settlement codes from data.gov.il resource ${RESOURCE}`, codes: out }, null, 0) + '\n');
console.log(`${Object.keys(out).length} settlements`);
