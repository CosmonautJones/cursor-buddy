const test = require('node:test');
const assert = require('node:assert');
const { findCodex, backoffMs, userMcpOff } = require('../src/codex');

test('backoffMs: 1, 2, 4, 8, 16 s then capped at 30 s', () => {
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 20].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test('findCodex: a missing BUDDY_CODEX_EXE is NOT_INSTALLED', () => {
  assert.throws(() => findCodex({ PATH: '', BUDDY_CODEX_EXE: 'C:\nope.exe' }), { code: 'NOT_INSTALLED' });
});

test('findCodex: nothing on PATH is NOT_INSTALLED', () => {
  assert.throws(() => findCodex({ PATH: '' }), { code: 'NOT_INSTALLED' });
});

test('findCodex: an existing BUDDY_CODEX_EXE wins', () => {
  assert.strictEqual(findCodex({ PATH: '', BUDDY_CODEX_EXE: process.execPath }), process.execPath);
});

// A brain with a fake app-server: records thread/start params; reject(params) decides which fail.
function fakeBrain(reject = () => false) {
  const { CodexBrain } = require('../src/codex');
  const logs = [], starts = [];
  const b = new CodexBrain({ systemPrompt: 'SYS', log: m => logs.push(m) });
  b.child = {}; b.workDir = 'W';
  b.request = (method, params) => {
    if (method === 'thread/unsubscribe') return Promise.resolve({});
    starts.push(params);
    return reject(params) ? Promise.reject(new Error('unknown field')) : Promise.resolve({ thread: { id: `t${starts.length}` } });
  };
  return { b, logs, starts };
}

test('setMemory: the next thread gets developerInstructions, base instructions unchanged', async () => {
  const { b, logs, starts } = fakeBrain();
  b._prepareStandby();
  assert.strictEqual(await b.standby, 't1');
  assert.ok(!('developerInstructions' in starts[0]));
  b.setMemory('NOTES');
  assert.strictEqual(await b.standby, 't2');
  assert.strictEqual(starts[1].developerInstructions, 'NOTES');
  assert.strictEqual(starts[1].baseInstructions, 'SYS');
  assert.ok(logs.includes('memory: developerInstructions accepted (5 chars)'));
  b.setMemory('NOTES'); // unchanged: no new thread
  assert.strictEqual(starts.length, 2);
});

test('setMemory: a rejected developerInstructions falls back to baseInstructions', async () => {
  const { b, logs, starts } = fakeBrain(p => 'developerInstructions' in p);
  b.setMemory('NOTES');
  assert.strictEqual(await b.standby, 't2');
  assert.strictEqual(starts[1].baseInstructions, 'SYS\n\nNOTES');
  assert.ok(logs.some(l => l.startsWith('memory: developerInstructions rejected')));
  assert.ok(logs.includes('memory: baseInstructions accepted (5 chars)'));
  b.setMemory('MORE'); // remembered: straight to baseInstructions
  await b.standby;
  assert.strictEqual(starts.length, 3);
  assert.strictEqual(starts[2].baseInstructions, 'SYS\n\nMORE');
});

test('userMcpOff: every MCP server table in the user config is switched off, sub-tables ignored', () => {
  const cfg = '[features]\nhooks = true\n[mcp_servers.node_repl]\ncommand = "x"\n[mcp_servers.node_repl.env]\nA = "1"\n[mcp_servers."my server"]\n  [mcp_servers.kali]\n[plugins."a@b"]\n';
  assert.deepStrictEqual(userMcpOff(cfg), { node_repl: { enabled: false }, 'my server': { enabled: false }, kali: { enabled: false } });
  assert.deepStrictEqual(userMcpOff(''), {});
});

test('ask: per-call model, effort and serviceTier override the talk brain; the result names the model', async () => {
  const { b, starts } = fakeBrain();
  b.ready = Promise.resolve();
  const turns = [];
  const base = b.request;
  b.request = (method, params) => method === 'turn/start' ? (turns.push(params), Promise.resolve({ turn: { id: `u${turns.length}` } })) : base(method, params);
  const line = (method, params) => b._onLine(JSON.stringify({ method, params: { threadId: b.active.threadId, ...params } }));
  const p1 = b.ask({ text: 'q', images: [], onDelta: () => {}, model: 'gpt-6.1-sol', effort: 'medium', serviceTier: null });
  await new Promise(r => setImmediate(r));
  line('item/agentMessage/delta', { delta: 'Hi.' });
  line('turn/completed', { turn: { status: 'completed' } });
  const r1 = await p1;
  assert.deepStrictEqual([turns[0].model, turns[0].effort, 'serviceTier' in turns[0]], ['gpt-6.1-sol', 'medium', false]);
  assert.strictEqual(r1.model, 'gpt-6.1-sol');
  const p2 = b.ask({ text: 'q', images: [], onDelta: () => {} });
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual([turns[1].model, turns[1].effort, turns[1].serviceTier], ['gpt-6-luna', 'low', 'priority']);
  line('item/agentMessage/delta', { delta: 'Let me think. [DEEP]' });
  await b.interrupt();
  const r2 = await p2;
  assert.deepStrictEqual([r2.status, r2.model, typeof r2.firstDeltaMs, typeof r2.totalMs], ['interrupted', 'gpt-6-luna', 'number', 'number']);
  assert.ok(starts.length >= 2);
});

test('talk brain: the user model is checked against the catalog, the Fast tier only when listed', () => {
  const { normCatalog } = require('../src/brains');
  const { b } = fakeBrain();
  b.catalog = normCatalog([{ id: 'gpt-6.1-sol', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }], serviceTiers: [{ id: 'priority' }] },
    { id: 'gpt-6-luna', supportedReasoningEfforts: [{ reasoningEffort: 'low' }], serviceTiers: [] }]);
  b.setModel('gpt-9-gone');
  assert.deepStrictEqual([b.model, b.effort, b.serviceTier], ['gpt-6-luna', 'low', null]); // luna lists no tier here
  b.setModel('gpt-6.1-sol');
  assert.deepStrictEqual([b.model, b.serviceTier], ['gpt-6.1-sol', 'priority']);
  b.setFast(false);
  assert.strictEqual(b.serviceTier, null);
});

test('streamed replies survive empty completion messages and multiple response items', () => {
  const { b } = fakeBrain();
  let result;
  b._release = () => {};
  b.active = { threadId: 't', text: '', onDelta: () => {}, resolve: r => { result = r; }, startedAt: Date.now() };
  const line = (method, params) => b._onLine(JSON.stringify({ method, params: { threadId: 't', ...params } }));
  line('item/agentMessage/delta', { itemId: 'one', delta: 'The full prompt.' });
  line('item/completed', { item: { type: 'agentMessage', id: 'one', text: '' } });
  line('item/agentMessage/delta', { itemId: 'two', delta: ' Ready to use.' });
  line('item/completed', { item: { type: 'agentMessage', id: 'two', text: ' Ready to use.' } });
  line('turn/completed', { turn: { status: 'completed' } });
  assert.equal(result.text, 'The full prompt.\n Ready to use.');
});


test('findCodex: discovers hoisted npm/pnpm packages and arm64 binaries (with x64 fallback on arm64)', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-find-'));
  try {
    const hoistedX64 = path.join(root, 'x64bin', 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'bin', 'codex.exe');
    fs.mkdirSync(path.dirname(hoistedX64), { recursive: true });
    fs.writeFileSync(hoistedX64, 'exe');
    assert.strictEqual(findCodex({ PATH: path.join(root, 'x64bin') }, 'x64'), hoistedX64);
    assert.strictEqual(findCodex({ PATH: path.join(root, 'x64bin') }, 'arm64'), hoistedX64);

    const hoistedArm = path.join(root, 'armbin', 'node_modules', '@openai', 'codex-win32-arm64', 'vendor', 'aarch64-pc-windows-msvc', 'bin', 'codex.exe');
    fs.mkdirSync(path.dirname(hoistedArm), { recursive: true });
    fs.writeFileSync(hoistedArm, 'exe');
    assert.strictEqual(findCodex({ PATH: `${path.join(root, 'x64bin')};${path.join(root, 'armbin')}` }, 'arm64'), hoistedArm);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
