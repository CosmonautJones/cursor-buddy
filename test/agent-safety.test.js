// Folder safety for agent tasks: removed folders stop their tasks, tasks without a worktree never share a folder,
// and an in-place task is copied for undo before it runs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { AgentManager, followUpSpec, statusSpeech, agentIntent, overlaps } = require('../src/agents');

function fakeSpawn(children) {
  let pid = 2000;
  return (exe, args, opts) => {
    const c = new EventEmitter();
    Object.assign(c, { pid: ++pid, exitCode: null, args, opts, stdout: new PassThrough(), stderr: new PassThrough() });
    c.stdin = new PassThrough();
    c.finish = (code, lines = []) => { for (const l of lines) c.stdout.write(l + '\n'); c.stdout.end(); setImmediate(() => { c.exitCode = code; c.emit('exit', code); }); };
    children.push(c);
    return c;
  };
}
const tick = () => new Promise(r => setTimeout(r, 20));
const ok = ['{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}', '{"type":"turn.completed","usage":{}}'];
const wt = id => ({ repo: 'D:\\repo', worktree: `C:\\wt\\${id}`, workdir: `C:\\wt\\${id}`, branch: `buddy/${id}`, base: 'abc' });
const manager = (children, opts = {}) => new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, maxRunning: 3, ...opts });
const status = m => m.list().map(t => t.status);

test('overlaps: same folder or one inside the other, as Windows compares paths', () => {
  assert.ok(overlaps('D:\\w', 'd:\\W\\'));
  assert.ok(overlaps('D:\\w', 'D:\\w\\sub') && overlaps('D:\\w\\sub', 'D:\\w'));
  assert.ok(!overlaps('D:\\w', 'D:\\work') && !overlaps('D:\\a', 'E:\\a'));
});

test('tasks without a worktree take turns in one folder (nested too); other folders and worktree tasks run in parallel', async () => {
  const children = [], m = manager(children);
  const a = m.start({ title: 'a', instructions: 'x', folder: 'D:\\photos' });
  m.start({ title: 'b', instructions: 'x', folder: 'd:\\Photos\\2024' }); // inside a's folder: waits
  m.start({ title: 'c', instructions: 'x', folder: 'D:\\docs' }); // another folder: runs now
  assert.deepStrictEqual(status(m), ['running', 'queued', 'running']);
  assert.match(m.list()[1].last, /another task is changing this folder/);
  assert.ok(m.busy('D:\\photos\\2024') && !m.busy('D:\\music'));
  children[0].finish(0, ok);
  await tick();
  assert.deepStrictEqual(status(m), ['done', 'running', 'running']);
  assert.strictEqual(m.list()[1].last, 'starting');
  assert.strictEqual(m.get(a).status, 'done');
  // Worktree tasks of one repo each have their own checkout: they run side by side.
  const children2 = [], m2 = manager(children2);
  for (const id of ['w1', 'w2']) m2.start({ title: id, instructions: 'x', folder: 'D:\\repo', worktree: wt(id) });
  assert.deepStrictEqual(status(m2), ['running', 'running']);
  m.cancelAll(); m2.cancelAll();
});

test('a later task in a free folder starts ahead of one waiting for its folder', () => {
  const children = [], m = manager(children, { maxRunning: 2 });
  m.start({ title: 'a', instructions: 'x', folder: 'D:\\w' });
  m.start({ title: 'b', instructions: 'x', folder: 'D:\\w' });
  m.start({ title: 'c', instructions: 'x', folder: 'D:\\other' });
  assert.deepStrictEqual(status(m), ['running', 'queued', 'running']);
  m.cancelAll();
});

test('lock() holds a folder (an undo or merge in progress) until released', () => {
  const children = [], m = manager(children);
  const release = m.lock('D:\\w');
  m.start({ title: 'a', instructions: 'x', folder: 'D:\\w\\sub' });
  assert.deepStrictEqual(status(m), ['queued']);
  release(); release(); // twice is harmless
  assert.deepStrictEqual(status(m), ['running']);
  assert.deepStrictEqual(m.locks, []);
  m.cancelAll();
});

test('canRun is asked at every start: a task whose folder was removed while queued never runs', () => {
  const children = [], allowed = new Set(['d:\\w']);
  const m = manager(children, { maxRunning: 1, canRun: t => (allowed.has(t.folder.toLowerCase()) ? null : 'not one of your agent folders') });
  m.start({ title: 'a', instructions: 'x', folder: 'D:\\w\\..\\x' }); // never allowed
  assert.deepStrictEqual(status(m), ['cancelled']);
  assert.strictEqual(m.list()[0].last, 'not started: not one of your agent folders');
  assert.strictEqual(children.length, 0);
});

test('recheck: removing a folder stops its queued and running tasks and leaves the rest alone', async () => {
  const children = [], kills = [], allowed = new Set(['D:\\w', 'D:\\keep']);
  const m = manager(children, { maxRunning: 2, kill: pid => kills.push(pid), canRun: t => (allowed.has(t.folder) ? null : 'not one of your agent folders') });
  m.start({ title: 'run here', instructions: 'x', folder: 'D:\\w', worktree: wt('a') });
  m.start({ title: 'run there', instructions: 'x', folder: 'D:\\keep' });
  m.start({ title: 'queued here', instructions: 'x', folder: 'D:\\w', worktree: wt('c') });
  assert.deepStrictEqual(status(m), ['running', 'running', 'queued']);
  allowed.delete('D:\\w');
  const stopped = m.recheck();
  assert.deepStrictEqual(stopped.map(t => t.title), ['queued here', 'run here']); // queued first, so the freed slot goes to no one
  assert.deepStrictEqual(status(m), ['cancelled', 'running', 'cancelled']);
  assert.strictEqual(m.list()[0].last, 'stopped: not one of your agent folders');
  assert.deepStrictEqual(kills, [children[0].pid]); // the running one is killed, not left writing
  assert.deepStrictEqual(m.recheck(), []);
  children[1].finish(0, ok);
  await tick();
  assert.deepStrictEqual(status(m), ['cancelled', 'done', 'cancelled']);
});

test('in place: the folder is copied before the agent starts and recorded when it ends', async () => {
  const children = [], calls = [];
  let finishTake;
  const undo = { take: t => { calls.push(`take ${t.id}`); return new Promise(r => { finishTake = r; }); }, settle: t => calls.push(`settle ${t.id} ${t.snapshot.dir}`), drop: s => calls.push(`drop ${s.dir}`) };
  const m = manager(children, { undo });
  const id = m.start({ title: 'rename', instructions: 'x', folder: 'D:\\photos' });
  m.start({ title: 'repo task', instructions: 'x', folder: 'D:\\repo', worktree: wt('w') }); // a worktree needs no copy
  assert.deepStrictEqual(calls, [`take ${id}`]);
  assert.strictEqual(children.length, 1); // only the worktree task spawned so far
  assert.strictEqual(m.get(id).last, 'saving a copy for undo');
  assert.ok(m.busy('D:\\photos')); // nothing else may start in the folder while it is copied
  finishTake({ dir: 'U:\\snap\\a1', files: 3, bytes: 10 });
  await tick();
  assert.strictEqual(children.length, 2);
  assert.deepStrictEqual(m.get(id).snapshot, { dir: 'U:\\snap\\a1', files: 3, bytes: 10 });
  children[1].finish(0, ok);
  await tick();
  assert.deepStrictEqual(calls, [`take ${id}`, `settle ${id} U:\\snap\\a1`]);
  m.cancelAll();
});

test('in place: too big to copy is blocked with a way forward; noUndo runs without a copy; cancel while copying drops it', async () => {
  const children = [], calls = [];
  let resolveTake;
  const undo = { take: t => (t.title === 'big' ? Promise.resolve({ skipped: 'the folder has more than 5000 files' }) : new Promise(r => { resolveTake = r; })), settle: () => calls.push('settle'), drop: s => calls.push(`drop ${s.dir}`) };
  const m = manager(children, { undo });
  const big = m.start({ title: 'big', instructions: 'x', folder: 'D:\\big' });
  await tick();
  const t = m.get(big);
  assert.strictEqual(t.status, 'blocked');
  assert.match(t.blocker, /couldn't keep an undo copy \(the folder has more than 5000 files\).*Run without undo.*git/);
  assert.deepStrictEqual(t.snapshot, { skipped: 'the folder has more than 5000 files' });
  assert.strictEqual(children.length, 0);
  // The user chose Run without undo: no copy, straight to work.
  const forced = m.start({ title: 'big', instructions: 'x', folder: 'D:\\big', parentId: big, origin: 'rerun', noUndo: true });
  assert.strictEqual(children.length, 1);
  assert.strictEqual(m.get(forced).noUndo, true);
  // Cancelled while its copy is being made: the copy is dropped and the agent never starts.
  const slow = m.start({ title: 'slow', instructions: 'x', folder: 'D:\\slow' });
  m.cancel(slow);
  resolveTake({ dir: 'U:\\snap\\slow', files: 1, bytes: 1 });
  await tick();
  assert.deepStrictEqual(calls, ['drop U:\\snap\\slow']);
  assert.strictEqual(children.length, 1);
  m.cancelAll();
});

test('the undo copy and noUndo persist; setSnapshot updates the board', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-safety-')), file = path.join(dir, 'agents.json');
  const m = new AgentManager({ file, maxRunning: 0 });
  const a = m.start({ title: 'a', instructions: 'x', folder: 'D:\\w', noUndo: true });
  m.setSnapshot(a, { dir: 'U:\\snap\\a1', files: 2, bytes: 5 });
  m.cancel(a);
  const again = new AgentManager({ file }).get(a);
  assert.deepStrictEqual([again.snapshot, again.noUndo], [{ dir: 'U:\\snap\\a1', files: 2, bytes: 5 }, true]);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.tasks[0].snapshot = { dir: 7 };
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.strictEqual(new AgentManager({ file }).get(a).snapshot, null); // a malformed copy record is dropped
});

test('followUpSpec noUndo: always asked, says why, and is never inherited', () => {
  const parent = { id: 'a1', title: 'rename', instructions: 'x', folder: 'D:\\big', status: 'blocked', network: false, attempt: 1, files: [], snapshot: { skipped: 'too big' } };
  const now = { folder: 'D:\\big', network: true, folderProblem: () => null };
  const spec = followUpSpec(parent, [parent], { noUndo: true }, now);
  assert.deepStrictEqual([spec.noUndo, spec.risky], [true, true]);
  assert.match(spec.why, /without an undo copy/);
  assert.match(followUpSpec(parent, [parent], { noUndo: true, network: true }, now).why, /network access.*and runs without an undo copy/);
  const plain = followUpSpec({ ...parent, noUndo: true }, [parent], {}, now);
  assert.ok(!plain.noUndo && !plain.risky); // a later retry is copied again
  // An in-place task whose undo copy still waits can still be followed up (unlike an unmerged worktree).
  assert.ok(!followUpSpec({ ...parent, status: 'done', snapshot: { dir: 'U:\\s' } }, [parent], {}, now).error);
});

test('status and voice: an in-place task waiting for Undo or Keep', () => {
  const t = { id: 'a1', title: 'Rename photos', status: 'done', snapshot: { dir: 'U:\\s' }, resolved: '', endedAt: 1 };
  assert.match(statusSpeech([t]), /Rename photos is done and waiting for you: say undo it, or keep it from the Tasks tab/);
  assert.strictEqual(statusSpeech([{ ...t, resolved: 'kept' }]), 'No agents are running.');
  for (const s of ['undo it', 'revert that', 'undo the changes']) assert.strictEqual(agentIntent(s, { recent: true }), 'discard', s);
  assert.strictEqual(agentIntent('undo it'), null); // only right after a result
  assert.strictEqual(agentIntent('keep it', { recent: true }), null); // never merges by a stray "keep it"
});
