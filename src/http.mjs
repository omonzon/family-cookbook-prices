// Polite HTTP for the chains' portals: one User-Agent, at most 2 requests at a time per host,
// a 30 s timeout, retries with backoff for network errors, 429 and 5xx (never for other 4xx),
// and a raw/<date>/ cache so a rerun on the same day downloads nothing twice.
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { mkdir, readFile, writeFile, rename, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USER_AGENT = 'family-cookbook-prices/1.0 (+https://github.com/omonzon/family-cookbook-prices)';
export const MAX_PER_HOST = 2;
export const TIMEOUT_MS = 30_000;

const slots = new Map(); // host -> { active, queue }

async function acquire(host) {
  let s = slots.get(host);
  if (!s) slots.set(host, (s = { active: 0, queue: [] }));
  if (s.active < MAX_PER_HOST) {
    s.active++;
    return;
  }
  await new Promise((resolve) => s.queue.push(resolve));
}

function release(host) {
  const s = slots.get(host);
  const next = s.queue.shift();
  if (next) next();
  else s.active--;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(url, status, snippet) {
    super(`HTTP ${status} for ${url}${snippet ? `: ${snippet}` : ''}`);
    this.status = status;
    this.url = url;
  }
}

/**
 * fetch() with the house rules. Returns { status, headers, body: Buffer, url }.
 * Non-2xx/3xx answers throw HttpError after the retries (3xx is returned when redirect is 'manual').
 */
export async function request(url, { method = 'GET', headers = {}, body, redirect = 'follow', retries = 3, timeoutMs = TIMEOUT_MS } = {}) {
  const host = new URL(url).host;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250));
    await acquire(host);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'User-Agent': USER_AGENT, ...headers },
        body,
        redirect,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const buf = Buffer.from(await res.arrayBuffer());
      if (res.status >= 200 && res.status < 400) return { status: res.status, headers: res.headers, body: buf, url: res.url || url };
      const err = new HttpError(url, res.status, buf.toString('utf8', 0, 200).replace(/\s+/g, ' '));
      if (res.status !== 429 && res.status < 500) throw err; // a 4xx is an answer, not a hiccup
      lastErr = err;
    } catch (e) {
      if (e instanceof HttpError && e.status !== 429 && e.status < 500) throw e;
      lastErr = e;
    } finally {
      release(host);
    }
  }
  throw lastErr;
}

/** Bytes of a downloaded file as text: gzip or zip unpacked, UTF-8 / UTF-16 (LE or BE) by BOM. */
export function decodeBody(buf) {
  let b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) b = gunzipSync(b);
  else if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) b = unzipFirst(b);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const le = Buffer.from(b.subarray(2));
    le.swap16();
    return le.toString('utf16le');
  }
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  // UTF-16 without a BOM: "<\0?\0" or "\0<\0?"
  if (b.length >= 4 && b[0] === 0x3c && b[1] === 0x00 && b[2] === 0x3f && b[3] === 0x00) return b.toString('utf16le');
  return b.toString('utf8');
}

/** The first entry of a zip archive (stored or deflated), from its local file header. */
function unzipFirst(b) {
  const method = b.readUInt16LE(8);
  let compSize = b.readUInt32LE(18);
  const nameLen = b.readUInt16LE(26);
  const extraLen = b.readUInt16LE(28);
  const start = 30 + nameLen + extraLen;
  if (compSize === 0) {
    // sizes in a data descriptor: take everything up to the central directory
    const cd = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), start);
    compSize = (cd > 0 ? cd : b.length) - start;
  }
  const data = b.subarray(start, start + compSize);
  if (method === 0) return data;
  if (method === 8) return inflateRawSync(data);
  throw new Error(`zip method ${method} not supported`);
}

/** The Israeli calendar date (YYYY-MM-DD) of a moment, for the raw/<date>/ cache folder. */
export function israelDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export const RAW_ROOT = new URL('../raw/', import.meta.url);

/**
 * True for gzip, zip, a BOM, or XML text. An expired portal session answers a download with its
 * HTML login page and status 200; that must fail the store, not be cached for the day.
 */
export function looksLikeDataFile(buf) {
  if (!buf || buf.length < 2) return false;
  if (buf[0] === 0x1f && buf[1] === 0x8b) return true;
  if (buf[0] === 0x50 && buf[1] === 0x4b) return true;
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return true;
  if (buf[0] === 0x3c && buf[1] === 0x00) return true; // UTF-16 LE "<" without a BOM
  const head = buf.toString('utf8', buf[0] === 0xef ? 3 : 0, 200).trimStart();
  return head.startsWith('<') && !/^<!doctype html|^<html/i.test(head);
}

/** Deletes raw/<date>/ folders older than `keepDays` (each day is a few hundred MB). */
export async function pruneRaw(keepDays = 3, { root = RAW_ROOT, today = israelDate() } = {}) {
  const dir = root instanceof URL ? fileURLToPath(root) : root;
  const cutoff = new Date(Date.parse(today) - keepDays * 86400_000).toISOString().slice(0, 10);
  let names = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const old = names.filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && n < cutoff);
  for (const n of old) await rm(join(dir, n), { recursive: true, force: true });
  return old;
}

/** Cached bytes: raw/<date>/<chain>/<name>. `download` returns a Buffer; called only on a miss. */
export async function cached(chain, name, download, { date = israelDate(), root = RAW_ROOT } = {}) {
  const safe = name.replace(/[^\w.\-]/g, '_');
  const path = join(root instanceof URL ? fileURLToPath(root) : root, date, chain, safe);
  try {
    return await readFile(path);
  } catch {
    const buf = await download();
    if (!looksLikeDataFile(buf)) throw new Error(`${chain}: ${name} is not a data file (got "${buf.toString('utf8', 0, 60).replace(/\s+/g, ' ')}"), not cached`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + '.part', buf);
    await rename(path + '.part', path);
    return buf;
  }
}

/** A tiny cookie jar for portals with a login (Cerberus). */
export class CookieJar {
  constructor() {
    this.map = new Map();
  }
  take(headers) {
    const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    for (const c of list) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.map.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  header() {
    return [...this.map].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  get(name) {
    return this.map.get(name);
  }
}
