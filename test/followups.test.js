// Task follow-ups, linked reruns, and the blocked / needs-you states (src/agents.js followUpSpec, endMarker,
// AgentManager lineage), plus the places that show them: the approval label, the board strip, the vault note.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { agentPrompt, endMarker, attemptContext, followUpSpec, statusSpeech, AgentManager, ENDED } = require('../src/agents');
const { executionDecision } = require('../src/policy');
const { actionLabel } = require('../src/actions');
const { boardText } = require('../src/overlay/text');
const V = require('../src/vault');

function fakeSpawn(children) {
  let pid = 2000;
  return (exe, args, opts) => {
    const c = new EventEmitter();
    Object.assign(c, { pid: ++pid, exitCode: null, args, opts, stdout: new PassThrough(), stderr: new PassThrough(), stdinText: '' });
    c.stdin = new PassThrough(); c.stdin.on('data', d => { c.stdinText += d; });
    c.finish = (code, lines = []) => { for (const l of lines) c.stdout.write(l + '\n'); c.stdout.end(); setImmediate(() => { c.exitCode = code; c.emit('exit', code); }); };
    children.push(c);
    return c;
  };
}
const tick = () => new Promise(r => setTimeout(r, 20));
const say = text => JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } });
const completed = '{"type":"turn.completed","usage":{}}';
const manager = (children, extra = {}) => new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn(children), kill: () => {}, ...extra });

test('agentPrompt asks for BLOCKED / NEEDS YOU markers and carries earlier attempts', () => {
  const p = agentPrompt('t', 'do it', 'D:\\w');
  assert.match(p, /start your final message with "BLOCKED:"/);
  assert.match(p, /start your final message with "NEEDS YOU:"/);
  assert.doesNotMatch(p, /Earlier attempts/);
  const q = agentPrompt('t', 'do it', 'D:\\w', 'Attempt 1: blocked. Stopped because: no network');
  assert.match(q, /Earlier attempts of this task[\s\S]*Attempt 1: blocked/);
  assert.ok(q.indexOf('Earlier attempts') < q.indexOf('Rules:'));
});

test('endMarker: only an opening BLOCKED: or NEEDS YOU: counts', () => {
  assert.deepStrictEqual(endMarker('BLOCKED: npm install needs the internet.'), { status: 'blocked', reason: 'npm install needs the internet.' });
  assert.deepStrictEqual(endMarker('  needs you: Should dates go first?'), { status: 'needs-you', reason: 'Should dates go first?' });
  assert.deepStrictEqual(endMarker('**NEEDS INPUT** - which branch?'), { status: 'needs-you', reason: 'which branch?' });
  assert.deepStrictEqual(endMarker('BLOCKED:'), { status: 'blocked', reason: 'blocked' });
  assert.strictEqual(endMarker('Nothing was BLOCKED: all done.'), null);
  assert.strictEqual(endMarker('Renamed 3 files.'), null);
  assert.strictEqual(endMarker(''), null);
  assert.strictEqual(endMarker(undefined), null);
});

test('AgentManager: a BLOCKED or NEEDS YOU final message ends the task blocked / needs-you, even on a failed exit', async () => {
  const children = [], m = manager(children, { maxRunning: 3 });
  const a = m.start({ title: 'a', instructions: 'x', folder: 'D:\\w' });
  const b = m.start({ title: 'b', instructions: 'x', folder: 'D:\\wb' });
  const c = m.start({ title: 'c', instructions: 'x', folder: 'D:\\wc' });
  children[0].finish(0, [say('BLOCKED: the download needs network access, which is off.'), completed]);
  children[1].finish(0, [say('NEEDS YOU: Should the dates go first or last?'), completed]);
  children[2].finish(1, [say('BLOCKED: access denied writing outside the folder.')]);
  await tick();
  const by = id => m.list().find(t => t.id === id);
  assert.strictEqual(by(a).status, 'blocked');
  assert.strictEqual(by(a).blocker, 'the download needs network access, which is off.');
  assert.strictEqual(by(a).last, by(a).blocker);
  assert.strictEqual(by(b).status, 'needs-you');
  assert.strictEqual(by(b).blocker, 'Should the dates go first or last?');
  assert.strictEqual(by(c).status, 'blocked');
  assert.ok(ENDED.includes('blocked') && ENDED.includes('needs-you'));
  const speech = statusSpeech(m.list());
  assert.match(speech, /b needs you: Should the dates/);
  assert.match(speech, /c is blocked: access denied/);
  assert.match(speech, /And 1 more waiting on you\. Follow up from the Tasks tab/);
  assert.doesNotMatch(statusSpeech([...m.list(), { id: 'z', parentId: b, status: 'running', title: 'b', startedAt: Date.now(), last: 'x' }]), /b needs you/); // followed up
});

test('AgentManager: a follow-up joins the history chain, gets the earlier attempts as context, and persists', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-follow-')), file = path.join(dir, 'agents.json');
  try {
    const children = [], m = manager(children, { file, maxRunning: 1 });
    const first = m.start({ title: 'reports', instructions: 'download the reports', folder: 'D:\\w' });
    assert.deepStrictEqual((({ parentId, rootId, attempt, origin }) => ({ parentId, rootId, attempt, origin }))(m.list()[0]), { parentId: '', rootId: first, attempt: 1, origin: 'new' });
    children[0].finish(0, [say('BLOCKED: no network.'), completed]);
    await tick();
    const ctx = attemptContext(m.chain(first));
    assert.match(ctx, /^Attempt 1: blocked\. Stopped because: no network\./);
    const second = m.start({ title: 'reports', instructions: 'download the reports\n\nFollow-up from the user: use the local copy in input/', folder: 'D:\\w', parentId: first, origin: 'followup', note: 'use the local copy in input/', context: ctx });
    await tick();
    assert.match(children[1].stdinText, /Earlier attempts of this task[\s\S]*Stopped because: no network/);
    assert.match(children[1].stdinText, /Follow-up from the user: use the local copy/);
    children[1].finish(0, [say('NEEDS YOU: Which year?'), completed]);
    await tick();
    const third = m.start({ title: 'reports', instructions: 'again', folder: 'D:\\w', parentId: second, origin: 'rerun' });
    const view = m.list().find(t => t.id === third);
    assert.deepStrictEqual([view.parentId, view.rootId, view.attempt, view.origin], [second, first, 3, 'rerun']);
    assert.deepStrictEqual(m.chain(second).map(t => [t.id, t.attempt, t.status]), [[first, 1, 'blocked'], [second, 2, 'needs-you'], [third, 3, 'running']]);
    assert.deepStrictEqual(m.chain('nope'), []);
    // Restarted: the chain, the note and the blocker survive; the running attempt loads as cancelled.
    const m2 = new AgentManager({ exe: () => 'codex.exe', spawnFn: fakeSpawn([]), kill: () => {}, file });
    assert.deepStrictEqual(m2.chain(first).map(t => [t.attempt, t.status, t.origin]), [[1, 'blocked', 'new'], [2, 'needs-you', 'followup'], [3, 'cancelled', 'rerun']]);
    assert.strictEqual(m2.get(second).note, 'use the local copy in input/');
    assert.strictEqual(m2.get(second).blocker, 'Which year?');
    m.cancelAll(); m2.cancelAll();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('AgentManager loads tasks saved before linked history as their own first attempt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-follow-')), file = path.join(dir, 'agents.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ version: 1, tasks: [{ id: 'a3', title: 'old', folder: 'D:\\w', status: 'done', instructions: 'x', network: true }, { id: 'a4', title: 'odd', folder: 'D:\\w', status: 'weird' }] }));
    const list = new AgentManager({ file }).list();
    assert.deepStrictEqual(list.map(t => [t.id, t.rootId, t.attempt, t.origin, t.parentId, t.status]), [['a3', 'a3', 1, 'new', '', 'done'], ['a4', 'a4', 1, 'new', '', 'failed']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// followUpSpec: permissions are re-checked against today's settings and never inherited broader.
const parent = { id: 'a1', title: 'reports', instructions: 'download the reports', folder: 'D:\\work', status: 'blocked', blocker: 'no network', network: false, tier: 'standard', model: '', effort: '', attempt: 1, files: [] };
const now = { folder: 'D:\\work', network: false, folderProblem: () => null };

test('followUpSpec: a rerun keeps the instructions and the same or narrower access', () => {
  const r = followUpSpec(parent, [parent], {}, now);
  assert.strictEqual(r.error, undefined);
  assert.deepStrictEqual([r.kind, r.origin, r.parentId, r.instructions, r.folder, r.network, r.risky], ['task', 'rerun', 'a1', 'download the reports', 'D:\\work', false, undefined]);
  assert.match(r.context, /Attempt 1: blocked\. Stopped because: no network/);
  // network was on for the parent but is off now: the rerun runs without it
  assert.strictEqual(followUpSpec({ ...parent, network: true }, [], {}, now).network, false);
  // network is on now but the parent never had it: not inherited, not widened
  assert.strictEqual(followUpSpec(parent, [], {}, { ...now, network: true }).network, false);
  // both: kept
  assert.strictEqual(followUpSpec({ ...parent, network: true }, [], {}, { ...now, network: true }).network, true);
  // trailing slash and case don't count as a different folder
  assert.strictEqual(followUpSpec(parent, [], {}, { ...now, folder: 'd:\\WORK\\' }).error, undefined);
});

test('followUpSpec: a follow-up adds the note, and asking for network is opt-in, needs Settings, and is always asked', () => {
  const f = followUpSpec(parent, [parent], { note: '  use the local copy  ' }, now);
  assert.strictEqual(f.origin, 'followup');
  assert.strictEqual(f.note, 'use the local copy');
  assert.strictEqual(f.instructions, 'download the reports\n\nFollow-up from the user: use the local copy');
  assert.deepStrictEqual(followUpSpec(parent, [], { note: 'x', network: true }, now), { error: 'network access is off in Settings' });
  const w = followUpSpec(parent, [], { note: 'network is fine now', network: true }, { ...now, network: true });
  assert.deepStrictEqual([w.network, w.risky], [true, true]);
  assert.match(w.why, /network access the earlier attempt did not have/);
  // Autopilot starts agent tasks without asking, but not this one: the widening is asked at every level.
  for (const level of ['auto', 'plan', 'ask']) assert.strictEqual(executionDecision(w, level).decision, 'ask', level);
  assert.match(executionDecision(w, 'auto').risk.why, /network access/);
  assert.strictEqual(executionDecision(w, 'look').decision, 'block');
  // the same follow-up without widening runs on Autopilot as any agent task does
  assert.strictEqual(executionDecision(followUpSpec(parent, [], { note: 'use the local copy' }, now), 'auto').decision, 'run');
});

test('followUpSpec refuses a changed or now-invalid folder, a live task, an undecided worktree, and nothing to run', () => {
  assert.match(followUpSpec(parent, [], {}, { ...now, folder: 'D:\\other' }).error, /folder changed/);
  assert.match(followUpSpec(parent, [], {}, { ...now, folder: '' }).error, /folder changed/);
  assert.strictEqual(followUpSpec(parent, [], {}, { ...now, folderProblem: () => 'that folder does not exist' }).error, 'agent folder: that folder does not exist');
  for (const status of ['queued', 'running']) assert.match(followUpSpec({ ...parent, status }, [], {}, now).error, /still running/);
  assert.match(followUpSpec({ ...parent, worktree: { branch: 'b' }, resolved: 'continued' }, [], {}, now).error, /newer attempt/);
  assert.strictEqual(followUpSpec({ ...parent, worktree: { branch: 'b' }, resolved: 'discarded' }, [], {}, now).error, undefined);
  assert.strictEqual(followUpSpec({ ...parent, instructions: '' }, [], {}, now).error, 'nothing to retry');
  assert.strictEqual(followUpSpec(null, [], {}, now).error, 'no such task');
  for (const status of ['done', 'failed', 'needs-you', 'cancelled']) assert.strictEqual(followUpSpec({ ...parent, status }, [], {}, now).error, undefined, status);
});

test('followUpSpec continues an unmerged worktree instead of demanding merge or discard, with no broader access', () => {
  const worktree = { repo: 'D:\\work', worktree: 'C:\\wt\\work-a1', workdir: 'C:\\wt\\work-a1', branch: 'buddy/a1-x', base: 'abc' };
  const open = { ...parent, worktree, resolved: '' };
  const f = followUpSpec(open, [], { note: '', review: "Buddy's review of the earlier attempt found these gaps:\n- The last test run ran no tests." }, now);
  assert.strictEqual(f.error, undefined);
  assert.deepStrictEqual(f.worktree, worktree); // the same worktree and branch: it builds on the unmerged work
  assert.deepStrictEqual([f.folder, f.network, f.origin, f.parentId], [parent.folder, parent.network && now.network, 'followup', parent.id]);
  assert.strictEqual(f.risky, undefined);
  assert.match(actionLabel({ ...f, label: '' }), /^follow up agent: .* · continues buddy\/a1-x · in work$/);
  // a plain retry continues there too; a merged, discarded or empty one starts fresh
  assert.deepStrictEqual(followUpSpec(open, [], {}, now).worktree, worktree);
  for (const resolved of ['merged', 'discarded', 'empty']) assert.strictEqual(followUpSpec({ ...open, resolved }, [], {}, now).worktree, undefined, resolved);
  // the folder and network are still checked against today's settings
  assert.match(followUpSpec(open, [], {}, { ...now, folder: 'D:\\other' }).error, /folder changed/);
  assert.match(followUpSpec(open, [], { network: true }, now).error || '', now.network ? /^$/ : /network access is off/);
});

test('attemptContext keeps the newest three attempts, clipped', () => {
  const chain = [1, 2, 3, 4].map(n => ({ attempt: n, status: 'failed', summary: `try ${n} ${'x'.repeat(600)}`, files: n === 4 ? ['a.js'] : [], note: n > 1 ? `note ${n}` : '' }));
  const lines = attemptContext(chain).split('\n');
  assert.strictEqual(lines.length, 3);
  assert.match(lines[0], /^Attempt 2 \(follow-up: note 2\): failed\. try 2/);
  assert.ok(lines[0].length < 500);
  assert.match(lines[2], /Files changed: a\.js$/);
  assert.strictEqual(attemptContext([]), '');
});

test('the approval label names a follow-up or rerun and any network it carries', () => {
  assert.strictEqual(actionLabel({ kind: 'task', title: 'reports', folder: 'D:\\work', origin: 'followup', parentId: 'a1', network: true }), 'follow up agent: reports · network on · in work');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'reports', folder: 'D:\\work', origin: 'rerun', parentId: 'a1', network: false }), 'rerun agent: reports · in work');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'reports', folder: 'D:\\work' }), 'start agent: reports · in work');
});

test('boardText always shows tasks waiting on the user', () => {
  assert.strictEqual(boardText({ running: 0, queued: 0, done: 2, failed: 0, needs: 1 }, false), '⚙ 1 waiting on you · 2 done');
  assert.strictEqual(boardText({ running: 1, queued: 0, done: 0, failed: 0, needs: 2 }, false), '⚙ 1 running · 2 waiting on you');
});

test('agentNote records a blocked attempt and its place in the chain', () => {
  const note = V.agentNote({ id: 'a2', title: 'reports', folder: 'D:\\work', status: 'blocked', last: 'no network', blocker: 'no network', parentId: 'a1', attempt: 2, origin: 'followup', note: 'use the local copy', startedAt: 1, endedAt: 2, files: [] }, new Date(2026, 0, 1));
  assert.match(note, /^status: blocked$/m);
  assert.match(note, /^- Attempt: 2, follow-up of a1 \(use the local copy\)$/m);
  assert.match(note, /^- Problem: no network$/m);
  assert.doesNotMatch(V.agentNote({ id: 'a1', title: 'x', folder: 'D:\\w', status: 'done', files: [] }), /Attempt:/);
});

// Merged with Buddy's review (src/agent-review.js): sending a doubtful result back is a follow-up like any other,
// so it joins the history chain and is held to the same folder and network rechecks.
test('followUpSpec with a review note: gaps go to the agent, access is rechecked and never widened', () => {
  const { reviewTask, reviewNote } = require('../src/agent-review');
  const parent = { id: 'a1', title: 'fix tests', instructions: 'make the tests pass', folder: 'D:\\w', status: 'done', network: false, summary: 'All tests pass.', commands: [], files: [] };
  const review = reviewTask(parent);
  assert.notStrictEqual(review.verdict, 'ok');
  const current = { folder: 'D:\\w', network: true, folderProblem: () => null };
  const spec = followUpSpec(parent, [parent], { review: reviewNote(review) }, current);
  assert.strictEqual(spec.origin, 'followup');
  assert.strictEqual(spec.parentId, 'a1');
  assert.match(spec.instructions, /^make the tests pass/);
  assert.match(spec.instructions, /Buddy's review of the earlier attempt found these gaps:\n- It says tests pass, but it never ran a test command\./);
  assert.doesNotMatch(spec.instructions, /Follow-up from the user/);
  assert.strictEqual(spec.network, false); // the earlier attempt had no network: a review follow-up does not add it
  assert.ok(!spec.risky);
  // The folder was removed from the list since: refused, review or not.
  assert.match(followUpSpec(parent, [parent], { review: 'x' }, { ...current, folderProblem: () => 'not in your agent folders' }).error, /not in your agent folders/);
  assert.match(followUpSpec(parent, [parent], { review: 'x' }, { ...current, folder: 'D:\\other' }).error, /agent folder changed/);
  // A user note and the review travel together.
  const both = followUpSpec(parent, [parent], { note: 'also update the changelog', review: reviewNote(review) }, current);
  assert.ok(both.instructions.indexOf('Follow-up from the user: also update the changelog') < both.instructions.indexOf("Buddy's review"));
  assert.strictEqual(both.note, 'also update the changelog');
});

test('AgentManager: a follow-up attempt records followUpOf, keeps its own commands and review', async () => {
  const children = [], m = manager(children);
  const a = m.start({ title: 'fix', instructions: 'x', folder: 'D:\\w' });
  children[0].finish(0, [say('Fixed it.'), completed]); await tick();
  m.setReview(a, { verdict: 'check', gaps: ['no tests ran'], checked: [] });
  const b = m.start({ title: 'fix', instructions: 'x', folder: 'D:\\w', parentId: a, origin: 'followup' });
  const t = m.get(b);
  assert.strictEqual(t.followUpOf, a);
  assert.strictEqual(t.attempt, 2);
  assert.strictEqual(t.review, null);
  assert.deepStrictEqual(m.get(a).review.gaps, ['no tests ran']);
  children[1].finish(0, [say('Done.'), completed]); await tick();
});
