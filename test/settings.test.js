const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, createHistory, snapshotHistory, DEFAULTS, MAX_AGENT_FOLDERS } = require('../src/settings');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-'));
const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

test('defaults when no file, and new keys are written to disk', () => {
  const dir = tmp();
  const s = createStore(dir);
  assert.deepStrictEqual(s.get(), DEFAULTS);
  assert.strictEqual(read(dir, 'settings.json').hotkey, 'ctrl-alt');
  assert.strictEqual(DEFAULTS.onboardingDone, false);
  assert.strictEqual(DEFAULTS.access, 'plan'); // a first run shows the plan before acting; risky steps still ask
  assert.strictEqual(DEFAULTS.mode, 'buddy'); // lessons start only on 'teach me...' unless in learner mode
  assert.ok(!('actions' in DEFAULTS) && !('teachMode' in DEFAULTS));
});

test('access and mode are validated', () => {
  const { normalize } = createStore(tmp());
  for (const access of ['look', 'ask', 'plan', 'auto']) assert.strictEqual(normalize({ access }).access, access);
  for (const mode of ['buddy', 'learner', 'dev', 'focus']) assert.strictEqual(normalize({ mode }).mode, mode);
  assert.strictEqual(normalize({ access: 'root' }).access, 'plan'); // unknown falls back to the safe default
  assert.strictEqual(normalize({ mode: 7 }).mode, 'buddy');
});

test('buddyStyle: cursor by default, ascii allowed, anything else falls back', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.buddyStyle, 'cursor');
  assert.strictEqual(normalize({ buddyStyle: 'ascii' }).buddyStyle, 'ascii');
  for (const buddyStyle of ['emoji', '', null, 3]) assert.strictEqual(normalize({ buddyStyle }).buddyStyle, 'cursor');
});

test('v0.3 actions/teachMode migrate to access/mode and are dropped', () => {
  const { normalize } = createStore(tmp());
  assert.deepStrictEqual([normalize({ actions: false }).access, normalize({ actions: true }).access], ['look', 'plan']);
  assert.deepStrictEqual([normalize({ teachMode: true }).mode, normalize({ teachMode: false }).mode], ['learner', 'buddy']);
  const both = normalize({ actions: false, teachMode: true });
  assert.ok(!('actions' in both) && !('teachMode' in both));
  assert.strictEqual(normalize({ actions: false, access: 'auto' }).access, 'auto'); // an explicit level wins
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ actions: false, teachMode: true, voice: 'bf_emma' }));
  const s = createStore(dir);
  assert.deepStrictEqual([s.get().access, s.get().mode, s.get().voice], ['look', 'learner', 'bf_emma']);
  const disk = read(dir, 'settings.json');
  assert.ok(!('actions' in disk) && !('teachMode' in disk));
  assert.strictEqual(disk.access, 'look');
});

test('existing file merges over defaults and unknown keys are dropped', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ voice: 'bf_emma', junk: 1 }));
  const s = createStore(dir);
  assert.strictEqual(s.get().voice, 'bf_emma');
  assert.strictEqual(s.get().model, DEFAULTS.model);
  assert.ok(!('junk' in s.get()));
});

test('corrupt file falls back to defaults', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{not json');
  assert.deepStrictEqual(createStore(dir).get(), DEFAULTS);
});

test('normalize clamps speed, validates hotkey and coerces booleans', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(normalize({ speed: 3 }).speed, 1.4);
  assert.strictEqual(normalize({ speed: 0.1 }).speed, 0.8);
  assert.strictEqual(normalize({ speed: 'x' }).speed, DEFAULTS.speed);
  assert.strictEqual(normalize({ hotkey: 'f13' }).hotkey, 'ctrl-alt');
  assert.strictEqual(normalize({ hotkey: 'ctrl-space' }).hotkey, 'ctrl-space');
  assert.strictEqual(normalize({ captions: 0, launchAtLogin: 'yes' }).captions, false);
  assert.strictEqual(normalize({ launchAtLogin: 'yes' }).launchAtLogin, true);
  assert.deepStrictEqual(normalize(null), DEFAULTS);
});

test('agent settings: no folder and no network by default, normalised', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.agentFolder, '');
  assert.strictEqual(DEFAULTS.agentNetwork, false);
  assert.strictEqual(normalize({ agentFolder: 'D:\\work' }).agentFolder, 'D:\\work');
  assert.strictEqual(normalize({ agentFolder: 42 }).agentFolder, '');
  assert.strictEqual(normalize({ agentFolder: null }).agentFolder, '');
  assert.strictEqual(normalize({ agentNetwork: 'yes' }).agentNetwork, true);
  assert.strictEqual(normalize({ agentNetwork: 0 }).agentNetwork, false);
  assert.strictEqual(DEFAULTS.agentMaxRunning, 2);
  for (const [v, want] of [[1, 1], [3, 3], [2.4, 2], ['3', 3], [0, 1], [9, 3], ['x', 2], [undefined, 2]]) assert.strictEqual(normalize({ agentMaxRunning: v }).agentMaxRunning, want, String(v));
});

test('set saves, emits changed keys, and round-trips through a new store', () => {
  const dir = tmp();
  const s = createStore(dir);
  const events = [];
  s.on('change', keys => events.push(keys));
  s.set({ speed: 1.2, voice: 'af_heart', hotkey: 'right-alt' });
  assert.deepStrictEqual(events, [['speed', 'hotkey']]);
  s.set({ speed: 1.2 });
  assert.strictEqual(events.length, 1);
  assert.strictEqual(createStore(dir).get().hotkey, 'right-alt');
  assert.strictEqual(read(dir, 'settings.json').speed, 1.2);
});

test('history retains every exchange, bounds model context, persists and clears', () => {
  const dir = tmp();
  const h = createHistory(dir);
  for (let i = 0; i < 60; i++) h.add({ user: `q${i}`, assistant: `a${i}`, at: `t${i}` });
  assert.strictEqual(h.list().length, 60);
  assert.strictEqual(h.list()[0].user, 'q0');
  assert.deepStrictEqual(h.recent(2).map(x => x.user), ['q58', 'q59']);
  assert.strictEqual(h.recent().length, 30);
  assert.strictEqual(createHistory(dir).list().length, 60);
  h.clear();
  assert.deepStrictEqual(read(dir, 'history.json'), []);
  assert.strictEqual(createHistory(dir).list().length, 0);
});

test('corrupt history file starts empty', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'history.json'), '{"a":1}');
  assert.deepStrictEqual(createHistory(dir).list(), []);
});

test('history saves pending requests, partial responses and raw payloads without duplicating turns', () => {
  const dir = tmp(), h = createHistory(dir);
  h.add({ id: 'turn1', user: 'type the prompt', assistant: '', status: 'pending' });
  assert.strictEqual(createHistory(dir).list()[0].user, 'type the prompt');
  const text = 'A detailed prompt\n'.repeat(400);
  h.update('turn1', { assistant: text, raw: `[DRAFT:${text}]`, status: 'interrupted' });
  const saved = createHistory(dir).list();
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].assistant, text);
  assert.strictEqual(saved[0].raw, `[DRAFT:${text}]`);
  h.clear();
  assert.strictEqual(h.update('turn1', { assistant: 'late response' }), undefined);
  assert.deepStrictEqual(h.list(), []);
});

test('conversation context excludes the current turn and bounds text without truncating stored history', () => {
  const h = createHistory(tmp());
  for (let i = 0; i < 40; i++) h.add({ id: `t${i}`, user: 'q'.repeat(100), assistant: 'a'.repeat(500) });
  h.add({ id: 'current', user: 'type that', assistant: '' });
  assert.strictEqual(h.recent(30, 32000, 'current').length, 30);
  assert.ok(h.recent(30, 2000, 'current').reduce((n, r) => n + r.user.length + r.assistant.length, 0) <= 2000);
  assert.strictEqual(h.list().length, 41);
});

test('vault memory: on by default with an auto-detected path; vaultPath must be a string', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.vaultMemory, true);
  assert.strictEqual(DEFAULTS.vaultPath, '');
  assert.strictEqual(normalize({ vaultMemory: 0 }).vaultMemory, false);
  assert.strictEqual(normalize({ vaultPath: 'D:\Vault' }).vaultPath, 'D:\Vault');
  assert.strictEqual(normalize({ vaultPath: 42 }).vaultPath, '');
});

test('brains: Talk stays `model`; think and agent tier models default to automatic; Think deeper on', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.model, 'gpt-6-luna');
  for (const k of ['thinkModel', 'agentQuickModel', 'agentStandardModel', 'agentDeepModel']) {
    assert.strictEqual(DEFAULTS[k], '', k);
    assert.strictEqual(normalize({ [k]: 'gpt-6-astra' })[k], 'gpt-6-astra', k);
    assert.strictEqual(normalize({ [k]: 7 })[k], '', k);
    assert.strictEqual(normalize({ [k]: null })[k], '', k);
  }
  assert.strictEqual(DEFAULTS.thinkDeeper, true);
  assert.strictEqual(normalize({ thinkDeeper: 0 }).thinkDeeper, false);
  assert.strictEqual(normalize({ model: 'gpt-6.1-sol' }).model, 'gpt-6.1-sol'); // no migration
});

test('sounds: on by default, stored as a boolean', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.sounds, true);
  assert.strictEqual(normalize({ sounds: 0 }).sounds, false);
  assert.strictEqual(normalize({}).sounds, true);
});

test('snapshotHistory: three short synthetic exchanges (one act loop), oldest first', () => {
  const now = Date.parse('2026-11-04T12:00:00Z');
  const h = snapshotHistory(now);
  const { foldHistory } = require('../src/panel/view');
  assert.strictEqual(foldHistory(h).length, 3);
  assert.ok(h.some(x => x.user.startsWith('(continuing) ')));
  for (const x of h) {
    assert.ok(x.user && x.assistant && x.user.length < 60 && x.assistant.length < 80);
    assert.ok(Date.parse(x.at) < now);
  }
  assert.deepStrictEqual(h.map(x => x.at), h.map(x => x.at).slice().sort());
  assert.deepStrictEqual(snapshotHistory(now), h); // deterministic for a given clock
});

test('learning and learnShots default on and are booleans', () => {
  const { normalize } = createStore(tmp());
  assert.strictEqual(DEFAULTS.learning, true);
  assert.strictEqual(DEFAULTS.learnShots, true);
  assert.deepStrictEqual([normalize({ learning: 0, learnShots: '' }).learning, normalize({ learnShots: 0 }).learnShots], [false, false]);
});

test('oversized context entries are shortened within budget without changing the archive', () => {
  const h = createHistory(tmp());
  h.add({ user: 'q'.repeat(40000), assistant: 'a'.repeat(40000) });
  const [context] = h.recent();
  assert.ok(context.user.length + context.assistant.length <= 32000);
  assert.equal(h.list()[0].assistant.length, 40000);
});

test('first run starts at Ask once per task; an existing Autopilot choice is kept', () => {
  const fresh = tmp();
  assert.strictEqual(createStore(fresh).get().access, 'plan');
  assert.strictEqual(read(fresh, 'settings.json').access, 'plan');
  const existing = tmp();
  fs.writeFileSync(path.join(existing, 'settings.json'), JSON.stringify({ access: 'auto', onboardingDone: true }));
  assert.strictEqual(createStore(existing).get().access, 'auto');
  assert.strictEqual(read(existing, 'settings.json').access, 'auto');
});

test('agentFolders: empty by default; a v0.4 single folder becomes a list of one', () => {
  const { normalize } = createStore(tmp());
  assert.deepStrictEqual(DEFAULTS.agentFolders, []);
  assert.deepStrictEqual(normalize({ agentFolder: 'D:\\work' }).agentFolders, ['D:\\work']);
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ agentFolder: 'D:\\work' }));
  assert.deepStrictEqual(createStore(dir).get().agentFolders, ['D:\\work']);
  assert.deepStrictEqual(read(dir, 'settings.json').agentFolders, ['D:\\work']);
});

test('agentFolders: strings only, trimmed, no duplicates by case or trailing slash, the active one always kept', () => {
  const { normalize } = createStore(tmp());
  const n = normalize({ agentFolders: ['D:\\a', ' D:\\b ', 'd:\\A\\', 7, null, '', 'D:\\c'], agentFolder: 'D:\\c' });
  assert.deepStrictEqual(n.agentFolders, ['D:\\a', 'D:\\b', 'D:\\c']);
  assert.strictEqual(n.agentFolder, 'D:\\c');
  assert.deepStrictEqual(normalize({ agentFolders: 'D:\\a' }).agentFolders, []);
  assert.deepStrictEqual(normalize({ agentFolders: ['D:\\a'], agentFolder: '' }), { ...DEFAULTS, agentFolders: ['D:\\a'] });
  const many = Array.from({ length: 14 }, (_, i) => `D:\\f${i}`);
  const capped = normalize({ agentFolders: many, agentFolder: 'D:\\f0' });
  assert.strictEqual(capped.agentFolders.length, MAX_AGENT_FOLDERS);
  assert.ok(capped.agentFolders.includes('D:\\f0'), 'the folder in use is never dropped');
  assert.ok(capped.agentFolders.includes('D:\\f13'), 'the newest folders stay');
});

test('agentFolders: set emits a change only when the list differs, and get returns a copy', () => {
  const s = createStore(tmp()), events = [];
  s.on('change', keys => events.push(keys));
  s.set({ agentFolders: ['D:\\a'] });
  s.set({ agentFolders: ['D:\\a'] });
  assert.deepStrictEqual(events, [['agentFolders']]);
  s.get().agentFolders.push('C:\\Windows');
  assert.deepStrictEqual(s.get().agentFolders, ['D:\\a']);
});


test('micKeep: always by default, validated, and 0.7.1 micReady off becomes 2 min', () => {
  const { normalize } = require('../src/settings');
  assert.strictEqual(normalize({}).micKeep, 'always');
  assert.strictEqual(normalize({ micKeep: '15m' }).micKeep, '15m');
  assert.strictEqual(normalize({ micKeep: 'forever' }).micKeep, 'always');
  assert.strictEqual(normalize({ micReady: false }).micKeep, '2m');
});
