const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../src/snapshot');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-snap-'));
const put = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const has = (root, rel) => fs.existsSync(path.join(root, rel));
// mtimes move in whole milliseconds; make each edit visibly later so size+time always differ.
let clock = Date.now() / 1000 - 1000;
const edit = (root, rel, text) => { put(root, rel, text); clock += 5; fs.utimesSync(path.join(root, rel), clock, clock); };

test('snapshot: undo puts back edits, deletions and new files, and removes folders the agent made', async () => {
  const root = tmp(), dir = path.join(tmp(), 'a1');
  put(root, 'a.txt', 'original a'); put(root, 'sub/b.txt', 'original b'); put(root, 'gone.txt', 'keep me');
  put(root, 'node_modules/x/index.js', 'dep'); put(root, '.git/HEAD', 'ref');
  const snap = await S.take(root, dir);
  assert.strictEqual(snap.files, 3); // node_modules and .git are not copied
  assert.ok(snap.dir === dir && snap.bytes > 0);
  // The agent runs.
  edit(root, 'a.txt', 'agent changed a'); fs.rmSync(path.join(root, 'gone.txt')); edit(root, 'new/deep/c.txt', 'agent made c');
  assert.ok(S.settle(root, dir));
  assert.strictEqual(S.changes(dir), 3);
  const r = S.restore(root, dir);
  assert.deepStrictEqual([r.restored, r.removed, r.kept, r.failed, r.unsure], [2, 1, [], [], false]);
  assert.strictEqual(read(root, 'a.txt'), 'original a');
  assert.strictEqual(read(root, 'gone.txt'), 'keep me');
  assert.ok(!has(root, 'new/deep/c.txt') && !has(root, 'new')); // empty folders it made go too
  assert.strictEqual(read(root, 'sub/b.txt'), 'original b');
  assert.strictEqual(read(root, 'node_modules/x/index.js'), 'dep');
  assert.match(S.restoreSpeech(r), /Undone\. 3 files put back/);
});

test('snapshot: a file changed again after the task ended is left alone and reported', async () => {
  const root = tmp(), dir = path.join(tmp(), 'a2');
  put(root, 'a.txt', 'v0'); put(root, 'b.txt', 'v0');
  await S.take(root, dir);
  edit(root, 'a.txt', 'agent'); edit(root, 'b.txt', 'agent'); edit(root, 'new.txt', 'agent');
  S.settle(root, dir);
  edit(root, 'a.txt', 'the user edited this after'); edit(root, 'new.txt', 'user kept working in it');
  const r = S.restore(root, dir);
  assert.deepStrictEqual(r.kept, ['a.txt', 'new.txt']);
  assert.strictEqual(read(root, 'a.txt'), 'the user edited this after');
  assert.strictEqual(read(root, 'new.txt'), 'user kept working in it');
  assert.strictEqual(read(root, 'b.txt'), 'v0');
  assert.match(S.restoreSpeech(r), /2 files were changed again since, so I left them alone/);
});

test('snapshot: without an end record (Buddy closed mid-task) everything that differs is put back', async () => {
  const root = tmp(), dir = path.join(tmp(), 'a3');
  put(root, 'a.txt', 'v0');
  await S.take(root, dir);
  edit(root, 'a.txt', 'half done'); edit(root, 'tmp.txt', 'x');
  const r = S.restore(root, dir);
  assert.deepStrictEqual([r.restored, r.removed, r.unsure], [1, 1, true]);
  assert.strictEqual(read(root, 'a.txt'), 'v0');
  assert.strictEqual(S.changes(dir), null);
});

test('snapshot: a folder over the limits gets no copy; an incomplete copy refuses to restore', async () => {
  const root = tmp();
  for (let i = 0; i < 4; i++) put(root, `f${i}.txt`, 'x');
  const r = await S.take(root, path.join(tmp(), 'big'), { maxFiles: 3, maxBytes: 1e9 });
  assert.match(r.skipped, /more than 3 files/);
  assert.match((await S.take(root, path.join(tmp(), 'big2'), { maxFiles: 100, maxBytes: 2 })).skipped, /MB/);
  assert.match((await S.take(path.join(root, 'missing'), path.join(tmp(), 'x'))).skipped, /could not read/);
  assert.deepStrictEqual(S.restore(root, path.join(tmp(), 'empty')), { error: 'the undo copy is incomplete' });
  assert.match(S.restoreSpeech({ error: 'the undo copy is incomplete' }), /couldn't undo/);
});

test('snapshot: undo never writes outside the folder (no .., no absolute path, no symlinked parent)', async t => {
  const root = tmp(), outside = tmp();
  assert.strictEqual(S.safeTarget(root, '../x.txt'), null);
  assert.strictEqual(S.safeTarget(root, '/etc/passwd'), null);
  assert.strictEqual(S.safeTarget(root, 'a//b'), null);
  assert.strictEqual(S.safeTarget(root, 'ok/file.txt'), path.join(root, 'ok', 'file.txt'));
  try { fs.symlinkSync(outside, path.join(root, 'link'), 'junction'); } catch { t.skip('symlinks unavailable'); return; }
  assert.strictEqual(S.safeTarget(root, 'link/file.txt'), null);
  // A link is never followed when copying: files behind it aren't in the copy.
  put(outside, 'secret.txt', 's');
  assert.ok(!Object.keys(S.scan(root).files).some(f => f.includes('secret')));
  // The agent swaps a real folder for a link to somewhere else: undo refuses to write through it.
  put(root, 'sub/a.txt', 'v0');
  const dir = path.join(tmp(), 'a5');
  await S.take(root, dir);
  fs.rmSync(path.join(root, 'sub'), { recursive: true });
  fs.symlinkSync(outside, path.join(root, 'sub'), 'junction');
  S.settle(root, dir);
  const r = S.restore(root, dir);
  assert.deepStrictEqual(r.failed, ['sub/a.txt']);
  assert.ok(!has(outside, 'a.txt'));
});

test('snapshot.prune keeps only the copies still in use', () => {
  const root = tmp();
  for (const id of ['a1', 'a2', 'a3']) fs.mkdirSync(path.join(root, id));
  S.prune(root, new Set(['a2']));
  assert.deepStrictEqual(fs.readdirSync(root), ['a2']);
  S.prune(path.join(root, 'missing'), new Set()); // no folder yet: nothing to do
});
