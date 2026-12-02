// Performance and UX audit (2026-12-02): the task board's order and folding, the board's own message line, the
// provider and speech-model problem wording, and the idle frame pacing of the overlay.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { boardList, providerProblem, providerHelp } = require('../src/panel/view');
const { modelsProblem } = require('../src/onboarding/steps');
const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

const T = (id, status, extra = {}) => ({ id, status, ...extra });

test('boardList: running, then waiting on you, then queued, then ended newest first', () => {
  const tasks = [T('a1', 'done'), T('a2', 'queued'), T('a3', 'blocked'), T('a4', 'running'), T('a5', 'needs-you'), T('a6', 'failed')];
  assert.deepStrictEqual(boardList(tasks).shown.map(t => t.id), ['a4', 'a5', 'a3', 'a2', 'a6', 'a1']);
  assert.strictEqual(boardList(tasks).older, 0);
});

test('boardList: a blocked or needs-you attempt that was followed up sinks with the ended tasks', () => {
  const tasks = [T('a1', 'needs-you'), T('a2', 'done'), T('a3', 'running', { parentId: 'a1' }), T('a4', 'blocked')];
  assert.deepStrictEqual(boardList(tasks).shown.map(t => t.id), ['a3', 'a4', 'a2', 'a1']);
});

test('boardList: folds ended tasks past the limit, never live, waiting or undecided ones', () => {
  const ended = Array.from({ length: 30 }, (_, i) => T(`e${i}`, i % 2 ? 'done' : 'cancelled'));
  const tasks = [...ended, T('w1', 'done', { worktree: { branch: 'b' }, resolved: '' }), T('u1', 'done', { snapshot: { dir: 'x' } }), T('r1', 'running'), T('n1', 'needs-you')];
  tasks.unshift(T('old-merge', 'done', { worktree: { branch: 'b2' }, resolved: '' })); // oldest, still waiting for Merge or Discard
  const { shown, older } = boardList(tasks, 12);
  const ids = shown.map(t => t.id);
  for (const id of ['r1', 'n1', 'w1', 'u1', 'old-merge']) assert.ok(ids.includes(id), id);
  assert.strictEqual(ids.filter(id => id.startsWith('e')).length, 12);
  assert.deepStrictEqual(ids.filter(id => id.startsWith('e')), ['e29', 'e28', 'e27', 'e26', 'e25', 'e24', 'e23', 'e22', 'e21', 'e20', 'e19', 'e18']); // newest first
  assert.strictEqual(older, 18);
  assert.strictEqual(shown.length + older, tasks.length);
  // An open card (expanded, a follow-up being written) stays even past the limit.
  assert.ok(boardList(tasks, 12, t => t.id === 'e0').shown.some(t => t.id === 'e0'));
});

test('board: a user action’s message has its own line, so agent updates don’t wipe it', () => {
  const js = src('panel/panel.js'), html = src('panel/panel.html');
  assert.match(html, /id="board-note"[^>]*role="status"/);
  assert.doesNotMatch(js, /\$\('board-sum'\)\.textContent = r\?/, 'action results go to boardNote, not the counts');
  assert.match(js, /function boardNote\(/);
});

test('board: renders at most once a frame, skips while hidden, and only the newest attempt offers a rerun', () => {
  const js = src('panel/panel.js');
  assert.match(js, /buddy\.on\('agents', list => \{ tasks = list; scheduleTasks\(\); \}\)/);
  assert.match(js, /if \(document\.hidden\) \{ tasksFrame = -1; return; \}/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /Continued in attempt \$\{next\}/);
  assert.match(js, /if \(!next && t\.resolved !== 'continued'\)/);
  assert.match(js, /'needs-you' \? 'Answer' : 'Follow up'/);
});

test('main sends the task list to the panel only, built once per update', () => {
  const main = src('main.js'), body = main.slice(main.indexOf('function onAgentUpdate'), main.indexOf('async function settleAgent'));
  assert.strictEqual((body.match(/agents\.list\(\)/g) || []).length, 1);
  assert.doesNotMatch(body, /broadcast\('agents'/);
  assert.match(body, /panel\.webContents\.send\('agents', list\)/);
});

test('providerProblem: only the problem sentence, which providerHelp leads with', () => {
  assert.strictEqual(providerProblem('codex'), '');
  assert.strictEqual(providerProblem('claude', { found: true }), '');
  assert.strictEqual(providerProblem('claude'), '', 'not checked yet is not a problem');
  const p = providerProblem('claude', { found: false });
  assert.match(p, /isn't installed/);
  assert.ok(providerHelp('claude', { found: false }).startsWith(p));
  const l = providerProblem('local', { ok: false, error: 'connection refused' });
  assert.match(l, /didn't answer: connection refused\./);
  assert.ok(providerHelp('local', { ok: false, error: 'connection refused' }).startsWith(l));
  assert.strictEqual(providerProblem('local', { ok: true, models: [] }), '');
});

test('modelsProblem: plain words and a way forward when the speech models fail', () => {
  assert.strictEqual(modelsProblem({ stt: 'ready', tts: 'downloading' }), '');
  assert.match(modelsProblem({ stt: 'error', sttError: 'Failed to fetch', tts: 'loading' }), /internet connection, then try again/);
  assert.match(modelsProblem({ stt: 'ready', tts: 'error' }), /internet connection/);
  assert.match(modelsProblem({ stt: 'error', sttError: 'out of memory', tts: 'ready' }), /didn't load: out of memory\. Try again/);
  const html = src('onboarding/onboarding.html'), js = src('onboarding/onboarding.js'), main = src('main.js');
  assert.match(html, /id="models-retry"/);
  assert.match(js, /invoke\('engine:reload'\)/);
  // Reloading is only offered, and only done, after a failure.
  assert.match(main, /ipcMain\.handle\('engine:reload', \(\) => \{\r?\n\s+if \(!engine \|\| engine\.isDestroyed\(\) \|\| \(status\.stt !== 'error' && status\.tts !== 'error'\)\) return/);
});

test('overlay: idle frames are paced, anything from main or still animating draws at full rate', () => {
  const js = src('overlay/overlay.js');
  assert.match(js, /function frameWanted\(now\)/);
  for (const k of ['cursor', 'mode', 'target', 'flight', 'caption', 'plan', 'flags', 'settings']) assert.match(js, new RegExp(`const seen = \\[[^\\]]*\\b${k}\\b`), k);
  for (const k of ['buddyInk.active()', 'buddyTracer.active()', 'buddyGhost.active()', 'ripples.length', 'fading.length']) assert.ok(js.includes(k), k);
  assert.match(src('overlay/marks.js'), /active: \(\) => marks\.length > 0/);
  assert.match(src('overlay/tracer.js'), /active: \(\) => on \|\| strokes\.length > 0/);
});
