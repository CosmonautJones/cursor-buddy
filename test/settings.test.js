const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore, createHistory, DEFAULTS } = require('../src/settings');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-'));
const read = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

test('defaults when no file, and new keys are written to disk', () => {
  const dir = tmp();
  const s = createStore(dir);
  assert.deepStrictEqual(s.get(), DEFAULTS);
  assert.strictEqual(read(dir, 'settings.json').hotkey, 'ctrl-alt');
  assert.strictEqual(DEFAULTS.onboardingDone, false);
  assert.strictEqual(DEFAULTS.actions, true); // Buddy may click and type, always after asking
  assert.strictEqual(DEFAULTS.teachMode, false); // lessons start only on 'teach me...' unless switched on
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

test('history keeps the last 50, recent(n), persists and clears', () => {
  const dir = tmp();
  const h = createHistory(dir);
  for (let i = 0; i < 60; i++) h.add({ user: `q${i}`, assistant: `a${i}`, at: `t${i}` });
  assert.strictEqual(h.list().length, 50);
  assert.strictEqual(h.list()[0].user, 'q10');
  assert.deepStrictEqual(h.recent(2).map(x => x.user), ['q58', 'q59']);
  assert.strictEqual(h.recent().length, 10);
  assert.strictEqual(createHistory(dir).list().length, 50);
  h.clear();
  assert.deepStrictEqual(read(dir, 'history.json'), []);
  assert.strictEqual(createHistory(dir).list().length, 0);
});

test('corrupt history file starts empty', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'history.json'), '{"a":1}');
  assert.deepStrictEqual(createHistory(dir).list(), []);
});
