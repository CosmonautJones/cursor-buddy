// Real git in a temp repo: worktree per task, merge, discard, and the guards around the user's checkout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { prepareWorktree, worktreeChanges, removeWorktree, mergeWorktree, mergeSpeech } = require('../src/worktree');

const git = args => new Promise((resolve, reject) => {
  try { resolve(execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); } catch (err) { reject(err); }
});
const sh = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// A repo with one commit (app/main.txt), a gitignored node_modules and an identity; plus a worktree root.
function makeRepo() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-wt-'));
  const repo = path.join(base, 'proj'), root = path.join(base, 'worktrees');
  fs.mkdirSync(path.join(repo, 'app'), { recursive: true });
  sh(base, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 'test@example.com'); sh(repo, 'config', 'user.name', 'Test'); sh(repo, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'app', 'main.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'init');
  fs.mkdirSync(path.join(repo, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'dep', 'index.js'), 'module.exports = 1;\n');
  return { base, repo, root, done: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('prepareWorktree: a new branch and worktree, the same subfolder, node_modules linked', async () => {
  const r = makeRepo();
  try {
    const wt = await prepareWorktree({ folder: path.join(r.repo, 'app'), id: 'a1', root: r.root, git, now: 1 });
    assert.strictEqual(wt.branch, 'buddy/a1-1');
    const real = p => fs.realpathSync.native(p).toLowerCase(); // Windows %TEMP% can be an 8.3 short path
    assert.strictEqual(real(wt.repo), real(r.repo));
    assert.strictEqual(wt.workdir, path.join(wt.worktree, 'app'));
    assert.strictEqual(fs.readFileSync(path.join(wt.workdir, 'main.txt'), 'utf8'), 'one\n');
    assert.ok(fs.existsSync(path.join(wt.worktree, 'node_modules', 'dep', 'index.js')), 'node_modules reachable');
    assert.strictEqual(await worktreeChanges(wt, git), 0, 'the link is ignored, so a fresh worktree has no changes');
    assert.match(sh(r.repo, 'branch', '--list', 'buddy/*'), /buddy\/a1-1/);
  } finally { r.done(); }
});

test('prepareWorktree: null outside git and in a repo with no commit', async () => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-plain-'));
  try {
    assert.strictEqual(await prepareWorktree({ folder: plain, id: 'a1', root: path.join(plain, 'wt'), git }), null);
    sh(plain, 'init', '-q');
    const logs = [];
    assert.strictEqual(await prepareWorktree({ folder: plain, id: 'a1', root: path.join(plain, 'wt'), git, log: l => logs.push(l) }), null);
    assert.match(logs.join('\n'), /no commit yet/);
  } finally { fs.rmSync(plain, { recursive: true, force: true }); }
});

test('mergeWorktree: the agent\'s edits and new files land in the user\'s branch; worktree, branch and link go', async () => {
  const r = makeRepo();
  try {
    const wt = await prepareWorktree({ folder: r.repo, id: 'a2', root: r.root, git, now: 2 });
    fs.writeFileSync(path.join(wt.workdir, 'app', 'main.txt'), 'two\n');
    fs.writeFileSync(path.join(wt.workdir, 'new.txt'), 'new\n');
    assert.strictEqual(await worktreeChanges(wt, git), 2);
    const res = await mergeWorktree(wt, 'Edit main', git);
    assert.deepStrictEqual(res, { ok: true, files: 2 });
    assert.strictEqual(fs.readFileSync(path.join(r.repo, 'app', 'main.txt'), 'utf8'), 'two\n');
    assert.ok(fs.existsSync(path.join(r.repo, 'new.txt')));
    assert.match(sh(r.repo, 'log', '--oneline', '-3'), /Merge Buddy agent: Edit main[\s\S]*Buddy agent: Edit main/);
    assert.ok(!fs.existsSync(wt.worktree), 'worktree removed');
    assert.strictEqual(sh(r.repo, 'branch', '--list', 'buddy/*').trim(), '', 'branch deleted');
    assert.ok(fs.existsSync(path.join(r.repo, 'node_modules', 'dep', 'index.js')), "the repo's own node_modules survives");
    assert.strictEqual(sh(r.repo, 'status', '--porcelain'), '');
    assert.doesNotMatch(sh(r.repo, 'ls-tree', '-r', '--name-only', 'HEAD'), /node_modules/, 'the node_modules link is never committed');
  } finally { r.done(); }
});

test('mergeWorktree: refuses over uncommitted user changes, aborts a conflict, reports nothing to merge', async () => {
  const r = makeRepo();
  try {
    const wt = await prepareWorktree({ folder: r.repo, id: 'a3', root: r.root, git, now: 3 });
    assert.deepStrictEqual(await mergeWorktree(wt, 't', git), { error: 'nothing' });
    fs.writeFileSync(path.join(wt.workdir, 'app', 'main.txt'), 'agent\n');
    // the user is editing the same file, uncommitted: never mixed into a merge
    fs.writeFileSync(path.join(r.repo, 'app', 'main.txt'), 'mine\n');
    assert.strictEqual((await mergeWorktree(wt, 't', git)).error, 'dirty');
    assert.strictEqual(fs.readFileSync(path.join(r.repo, 'app', 'main.txt'), 'utf8'), 'mine\n');
    // they commit it: now it conflicts, the merge is aborted and their checkout is exactly as it was
    sh(r.repo, 'commit', '-q', '-am', 'mine');
    const res = await mergeWorktree(wt, 't', git);
    assert.strictEqual(res.error, 'conflict');
    assert.strictEqual(fs.readFileSync(path.join(r.repo, 'app', 'main.txt'), 'utf8'), 'mine\n');
    assert.strictEqual(sh(r.repo, 'status', '--porcelain'), '');
    assert.match(sh(r.repo, 'branch', '--list', 'buddy/*'), /buddy\/a3-3/, 'the branch is kept');
    assert.match(mergeSpeech(res, wt.branch), /buddy\/a3-3/);
  } finally { r.done(); }
});

test('removeWorktree: discards the work and never touches the linked node_modules', async () => {
  const r = makeRepo();
  try {
    const wt = await prepareWorktree({ folder: r.repo, id: 'a4', root: r.root, git, now: 4 });
    fs.writeFileSync(path.join(wt.workdir, 'scratch.txt'), 'x');
    await removeWorktree(wt, git);
    assert.ok(!fs.existsSync(wt.worktree));
    assert.strictEqual(sh(r.repo, 'branch', '--list', 'buddy/*').trim(), '');
    assert.ok(fs.existsSync(path.join(r.repo, 'node_modules', 'dep', 'index.js')));
    assert.ok(!fs.existsSync(path.join(r.repo, 'scratch.txt')));
  } finally { r.done(); }
});

test('mergeSpeech covers each outcome', () => {
  assert.strictEqual(mergeSpeech({ ok: true, files: 1 }), 'Merged. 1 file changed in your folder.');
  assert.match(mergeSpeech({ error: 'dirty' }), /uncommitted changes/);
  assert.match(mergeSpeech({ error: 'nothing' }), /nothing to merge/);
  assert.match(mergeSpeech({ error: 'failed' }), /still in its worktree/);
});
