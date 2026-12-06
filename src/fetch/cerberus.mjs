// The shared "Cerberus" portal url.publishedprices.co.il (Rami Levi, Yochananof, Osher Ad, Tiv Taam ...).
// Each chain logs in with the PUBLIC user name the government lists on gov.il
// (https://www.gov.il/he/pages/cpfta_prices_regulations) and an empty password, as that page says.
// Flow: GET /login (csrftoken in a meta tag) -> POST /login/user -> GET /file (new csrftoken) ->
// POST /file/json/dir with DataTables parameters -> GET /file/d/<name>.
import { request, decodeBody, cached, CookieJar } from '../http.mjs';
import { parseStores, latestPerStore, stampToIso, storeKey, parseFileName } from '../parse.mjs';

const BASE = 'https://url.publishedprices.co.il';
const MAX_AGE_DAYS = 3;

export const csrfOf = (html) => /<meta\s+name="csrftoken"\s+content="([^"]+)"/i.exec(html)?.[1] ?? null;

/** The JSON of /file/json/dir -> file names. */
export const namesOfDir = (json) => (json.aaData ?? []).map((x) => x.fname ?? x.name).filter(Boolean);

export function makeCerberus({ id, name, username }) {
  let session; // Promise<{ jar, names }>

  async function login() {
    const jar = new CookieJar();
    let r = await request(`${BASE}/login`, { redirect: 'manual' });
    jar.take(r.headers);
    const csrf = csrfOf(r.body.toString('utf8'));
    if (!csrf) throw new Error(`${id}: no csrftoken on the login page`);
    r = await request(`${BASE}/login/user`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: jar.header() },
      body: new URLSearchParams({ r: '', username, password: '', Submit: 'Sign in', csrftoken: csrf }).toString(),
    });
    jar.take(r.headers);
    const loc = r.headers.get('location') ?? '';
    if (r.status !== 302 || !/\/file/.test(loc)) throw new Error(`${id}: login refused (HTTP ${r.status}, location "${loc}")`);
    r = await request(`${BASE}/file`, { redirect: 'manual', headers: { Cookie: jar.header() } });
    jar.take(r.headers);
    const csrf2 = csrfOf(r.body.toString('utf8'));
    const params = new URLSearchParams({
      sEcho: '1', iColumns: '5', sColumns: ',,,,', iDisplayStart: '0', iDisplayLength: '100000',
      mDataProp_0: 'fname', mDataProp_1: 'typeLabel', mDataProp_2: 'size', mDataProp_3: 'ftime', mDataProp_4: '',
      sSearch: '', bRegex: 'false', iSortingCols: '0', cd: '/', csrftoken: csrf2 ?? csrf,
    });
    r = await request(`${BASE}/file/json/dir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest', Cookie: jar.header() },
      body: params.toString(),
    });
    const names = namesOfDir(JSON.parse(r.body.toString('utf8')));
    if (!names.length) throw new Error(`${id}: the file list is empty`);
    return { jar, names };
  }

  const getSession = () => (session ??= login().catch((e) => {
    session = undefined;
    throw e;
  }));

  async function download(fname) {
    const { jar } = await getSession();
    return cached(id, fname, async () => (await request(`${BASE}/file/d/${encodeURIComponent(fname)}`, { headers: { Cookie: jar.header() }, timeoutMs: 60_000 })).body);
  }

  async function latest(storeId, kind = 'PriceFull') {
    const { names } = await getSession();
    const f = latestPerStore(names, kind).get(storeKey(storeId));
    if (!f || Date.parse(stampToIso(f.stamp)) < Date.now() - MAX_AGE_DAYS * 86400_000) return null;
    return f;
  }

  return {
    id,
    name,
    async listStores() {
      const { names } = await getSession();
      const stores = names.filter((n) => parseFileName(n)?.kind === 'Stores').sort((a, b) => (parseFileName(b).stamp > parseFileName(a).stamp ? 1 : -1));
      if (!stores.length) throw new Error(`${id}: no Stores file listed`);
      return parseStores(decodeBody(await download(stores[0]))).stores;
    },
    async priceFullInfo(storeId) {
      const f = await latest(storeId);
      return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
    },
    async fetchPriceFull(storeId) {
      const f = await latest(storeId);
      if (!f) throw new Error(`${id}: no PriceFull for store ${storeId}`);
      return decodeBody(await download(f.name));
    },
    async promoFullInfo(storeId) {
      const f = await latest(storeId, 'PromoFull');
      return f ? { file: f.name, updated: stampToIso(f.stamp) } : null;
    },
    async fetchPromoFull(storeId) {
      const f = await latest(storeId, 'PromoFull');
      if (!f) throw new Error(`${id}: no PromoFull for store ${storeId}`);
      return decodeBody(await download(f.name));
    },
  };
}

export const ramilevi = makeCerberus({ id: 'ramilevi', name: 'רמי לוי', username: 'RamiLevi' });
export const yochananof = makeCerberus({ id: 'yochananof', name: 'יוחננוף', username: 'yohananof' });
export const osherad = makeCerberus({ id: 'osherad', name: 'אושר עד', username: 'osherad' });
export const tivtaam = makeCerberus({ id: 'tivtaam', name: 'טיב טעם', username: 'TivTaam' });
