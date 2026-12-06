// npm run publish [-- --dry-run]
// Puts out/ (stores.json + prices/) into ONE commit on an orphan `data` branch, built in a throwaway
// repository in .publish/ (never the main working tree), and force-pushes it to origin's `data`
// branch, so the branch history never grows. GitHub Pages serves it.
// Sanity gate: refuses when the new stores.json lists fewer than half of the stores in the currently
// published one, so a broken run never overwrites good data. A missing `data` branch (first run) passes.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateStores } from './validate.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const AUTHOR = { name: 'omonzon', email: '58423588+omonzon@users.noreply.github.com' };
const BRANCH = 'data';

export const INDEX_HTML = `<!doctype html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8"><title>family-cookbook-prices: data</title></head>
<body>
<h1>מחירי סופרמרקטים לרשימת הקניות של family-cookbook</h1>
<p>קבצי נתונים בלבד. הם נבנים פעם ביום מקובצי שקיפות המחירים שהרשתות מפרסמות לפי חוק, ומכילים רק מוצרים שמתאימים למילון המצרכים של האפליקציה.</p>
<ul>
<li><a href="stores.json">stores.json</a>: הרשתות והסניפים (שם, עיר, כתובת, מיקום משוער).</li>
<li><code>prices/&lt;chain&gt;/&lt;storeId&gt;.json</code>: המחיר של כל מצרך בסניף, ומחיר לק"ג, לליטר או ליחידה.</li>
</ul>
<p>המחירים להתרשמות בלבד: בלי מבצעים ובלי מחירי מועדון, וקובץ של רשת יכול להיות בן יום. המבנה מתואר ב-<a href="https://github.com/omonzon/family-cookbook-prices/blob/main/DATA_CONTRACT.md">DATA_CONTRACT.md</a>.</p>
<p lang="en" dir="ltr">Data files only: daily supermarket prices from the Israeli price-transparency files, filtered to the family-cookbook ingredient dictionary. Indicative prices, no promotions or club prices. Format: DATA_CONTRACT.md. Code: <a href="https://github.com/omonzon/family-cookbook-prices">omonzon/family-cookbook-prices</a> (AGPL-3.0).</p>
</body>
</html>
`;

/** null when the new count may replace the old one, else the reason to refuse. */
export function gate(newCount, oldCount) {
  if (!(newCount > 0)) return 'the new stores.json lists no stores';
  if (oldCount === null || oldCount === undefined) return null; // nothing published yet
  if (newCount < oldCount * 0.5) return `the new stores.json lists ${newCount} stores, fewer than half of the ${oldCount} published now`;
  return null;
}

/** git fetch failed because the branch does not exist yet (first publish), not because of the network. */
export const isMissingBranch = (msg) => /couldn't find remote ref|could not find remote ref|no such ref/i.test(String(msg));

function git(cwd, args, opts = {}) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
}

/** Stores in the published stores.json, or null when there is no data branch yet. */
function publishedCount(dir, remote) {
  try {
    git(dir, ['fetch', '--depth', '1', remote, BRANCH]);
  } catch (e) {
    const msg = `${e.stderr ?? ''}${e.message}`;
    if (isMissingBranch(msg)) return null;
    throw new Error(`cannot read the published data branch: ${msg.trim().split('\n').at(-1)}`);
  }
  try {
    return JSON.parse(git(dir, ['show', 'FETCH_HEAD:stores.json'], { maxBuffer: 64 * 1024 * 1024 })).stores.length;
  } catch {
    return 0; // a data branch without a readable stores.json: nothing worth protecting
  }
}

function dirSize(p) {
  let n = 0, files = 0;
  for (const f of readdirSync(p, { withFileTypes: true })) {
    const q = join(p, f.name);
    if (f.isDirectory()) {
      if (f.name === '.git') continue;
      const s = dirSize(q);
      n += s.n;
      files += s.files;
    } else {
      n += statSync(q).size;
      files++;
    }
  }
  return { n, files };
}

export async function publish({ dryRun = false, out = join(ROOT, 'out'), dir = join(ROOT, '.publish'), remote } = {}) {
  remote ??= git(ROOT, ['remote', 'get-url', 'origin']);
  const storesPath = join(out, 'stores.json');
  if (!existsSync(storesPath)) throw new Error('out/stores.json is missing: run npm run build first');
  const stores = JSON.parse(readFileSync(storesPath, 'utf8'));
  const invalid = validateStores(stores);
  if (invalid.length) throw new Error(`out/stores.json is invalid: ${invalid.slice(0, 3).join('; ')}`);

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q']);
  const old = publishedCount(dir, remote);
  const refusal = gate(stores.stores.length, old);
  console.log(`published now: ${old === null ? 'nothing (no data branch yet)' : `${old} stores`}; new: ${stores.stores.length} stores`);
  if (refusal) throw new Error(`refusing to publish: ${refusal}`);

  git(dir, ['checkout', '-q', '--orphan', BRANCH]);
  cpSync(join(out, 'stores.json'), join(dir, 'stores.json'));
  cpSync(join(out, 'prices'), join(dir, 'prices'), { recursive: true });
  writeFileSync(join(dir, '.nojekyll'), '');
  writeFileSync(join(dir, 'index.html'), INDEX_HTML);
  git(dir, ['add', '-A']);
  const env = { ...process.env, GIT_AUTHOR_NAME: AUTHOR.name, GIT_AUTHOR_EMAIL: AUTHOR.email, GIT_COMMITTER_NAME: AUTHOR.name, GIT_COMMITTER_EMAIL: AUTHOR.email };
  const msg = `data: ${stores.updated}, ${stores.stores.length} stores, ${stores.chains.map((c) => c.id).join(' ')}`;
  git(dir, ['-c', `user.name=${AUTHOR.name}`, '-c', `user.email=${AUTHOR.email}`, 'commit', '-q', '-m', msg], { env });
  const { n, files } = dirSize(dir);
  console.log(`commit ${git(dir, ['rev-parse', '--short', 'HEAD'])} "${msg}"`);
  console.log(`author ${git(dir, ['log', '-1', '--format=%an <%ae>'])}; ${files} files, ${(n / 1024 / 1024).toFixed(2)} MB`);
  if (dryRun) {
    console.log(`dry run: not pushed (would run: git push --force ${remote} HEAD:${BRANCH})`);
    return { pushed: false, files, bytes: n };
  }
  git(dir, ['push', '--force', '-q', remote, `HEAD:${BRANCH}`]);
  console.log(`pushed to ${remote} ${BRANCH}`);
  return { pushed: true, files, bytes: n };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    await publish({ dryRun: process.argv.includes('--dry-run') });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
