import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gate, isMissingBranch, publish } from '../src/publish.mjs';

test('gate: first run, enough stores, too few stores, none', () => {
  assert.equal(gate(300, null), null);
  assert.equal(gate(300, 400), null);
  assert.equal(gate(200, 400), null);
  assert.match(gate(199, 400), /fewer than half/);
  assert.match(gate(0, null), /no stores/);
});

test('isMissingBranch: git\'s message for a branch that does not exist', () => {
  assert.equal(isMissingBranch("fatal: couldn't find remote ref data"), true);
  assert.equal(isMissingBranch('fatal: unable to access: Could not resolve host'), false);
});

function fakeOut(root, n) {
  const out = join(root, `out${n}`);
  mkdirSync(join(out, 'prices', 'ramilevi'), { recursive: true });
  const stores = [];
  for (let i = 1; i <= n; i++) {
    const id = String(i).padStart(3, '0');
    stores.push({ chain: 'ramilevi', id, name: `סניף ${i}`, city: 'ירושלים', address: 'האומן 15', online: false });
    writeFileSync(join(out, 'prices', 'ramilevi', `${id}.json`), JSON.stringify({ schema: 1, chain: 'ramilevi', store: id, updated: '2026-12-06T03:00:00Z', items: {} }));
  }
  writeFileSync(join(out, 'stores.json'), JSON.stringify({ schema: 1, updated: '2026-12-06T04:00:00Z', chains: [{ id: 'ramilevi', name: 'רמי לוי' }], stores }));
  return out;
}

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();

test('publish: first run into a repo without a data branch, then the 50% gate, dry run never pushes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pub-'));
  const remote = join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', remote);

  const dry = await publish({ dryRun: true, out: fakeOut(root, 10), dir: join(root, 'w1'), remote });
  assert.equal(dry.pushed, false);
  assert.throws(() => git(remote, 'rev-parse', '--verify', 'refs/heads/data'), 'a dry run must not create the branch');

  const first = await publish({ out: fakeOut(root, 10), dir: join(root, 'w2'), remote });
  assert.equal(first.pushed, true);
  assert.equal(git(remote, 'log', '-1', '--format=%an <%ae>', 'data'), 'omonzon <58423588+omonzon@users.noreply.github.com>');
  assert.equal(git(remote, 'rev-list', '--count', 'data'), '1');
  const files = git(remote, 'ls-tree', '-r', '--name-only', 'data').split('\n');
  for (const f of ['.nojekyll', 'index.html', 'stores.json', 'prices/ramilevi/001.json']) assert.ok(files.includes(f), f);

  await assert.rejects(publish({ out: fakeOut(root, 4), dir: join(root, 'w3'), remote }), /fewer than half/);

  await publish({ out: fakeOut(root, 6), dir: join(root, 'w4'), remote });
  assert.equal(git(remote, 'rev-list', '--count', 'data'), '1', 'force-pushed: still one commit');
});
