const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeJsonAtomic, readJson } = require('../src/jsonfile');
const { createStore, createHistory } = require('../src/settings');
const { AgentManager } = require('../src/agents');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-json-'));
const corrupt = dir => fs.readdirSync(dir).filter(f => f.includes('.corrupt-'));

test('writeJsonAtomic: whole file, last good copy kept as .bak, no temp file left', () => {
  const dir = tmp(), file = path.join(dir, 'sub', 'a.json');
  writeJsonAtomic(file, { v: 1 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 1 });
  assert.ok(!fs.existsSync(`${file}.bak`)); // nothing to back up yet
  writeJsonAtomic(file, { v: 2 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { v: 1 });
  assert.deepStrictEqual(fs.readdirSync(path.dirname(file)).sort(), ['a.json', 'a.json.bak']);
  assert.throws(() => writeJsonAtomic(file, undefined), /nothing to write/);
  assert.deepStrictEqual(readJson(file).data, { v: 2 }); // a failed write leaves the file as it was
});

test('readJson: a corrupt file is set aside and the last good copy loads; a crash between renames loads .bak', () => {
  const dir = tmp(), file = path.join(dir, 'a.json'), logs = [];
  writeJsonAtomic(file, [1]); writeJsonAtomic(file, [1, 2]);
  fs.writeFileSync(file, '[1, 2, 3'); // torn write
  const r = readJson(file, { log: m => logs.push(m) });
  assert.deepStrictEqual([r.data, r.from], [[1], 'backup']);
  assert.strictEqual(corrupt(dir).length, 1);
  assert.strictEqual(fs.readFileSync(path.join(dir, corrupt(dir)[0]), 'utf8'), '[1, 2, 3'); // kept for the user, not overwritten
  assert.ok(logs.some(l => /unreadable, kept as/.test(l)) && logs.some(l => /restored from the last good copy/.test(l)));
  // Crash after the old file became .bak but before the new one was renamed in: only .bak exists.
  fs.rmSync(file, { force: true });
  assert.deepStrictEqual(readJson(file).data, [1]);
  // Wrong shape counts as corrupt.
  fs.writeFileSync(file, '{"x":1}');
  assert.deepStrictEqual(readJson(file, { valid: Array.isArray }).data, [1]);
  // Nothing at all: null, quietly.
  const none = readJson(path.join(dir, 'missing.json'), { log: m => logs.push(`!${m}`) });
  assert.deepStrictEqual([none.data, none.from], [null, 'none']);
  assert.ok(!logs.some(l => l.startsWith('!')));
});

test('settings: a corrupt settings.json keeps the user\'s folders and access from the last good copy', () => {
  const dir = tmp(), logs = [];
  const s = createStore(dir);
  s.set({ access: 'ask', agentFolders: ['D:\\work'], agentFolder: 'D:\\work' });
  s.set({ captions: false });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"access": "auto", "agentFol'); // torn, or a hand edit gone wrong
  const again = createStore(dir, { log: m => logs.push(m) }).get();
  assert.deepStrictEqual([again.access, again.agentFolders, again.agentFolder], ['ask', ['D:\\work'], 'D:\\work']);
  assert.strictEqual(corrupt(dir).length, 1);
  assert.ok(logs.some(l => /settings\.json: restored/.test(l)));
  // No good copy at all: the safe defaults, never anything broader.
  fs.writeFileSync(path.join(dir, 'settings.json'), 'garbage'); fs.rmSync(path.join(dir, 'settings.json.bak'));
  const fresh = createStore(dir).get();
  assert.deepStrictEqual([fresh.access, fresh.agentFolders, fresh.agentNetwork], ['plan', [], false]);
});

test('settings: a failed save is logged, not thrown, and the app keeps its settings in memory', () => {
  const dir = tmp(), logs = [];
  const s = createStore(dir, { log: m => logs.push(m) });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(dir, 'a file where the folder was'); // mkdir fails
  try {
    assert.strictEqual(s.set({ access: 'look' }).access, 'look');
    assert.ok(logs.some(l => /settings\.json: save failed/.test(l)));
  } finally { fs.rmSync(dir, { force: true }); }
});

test('history and agents.json recover from a corrupt file', () => {
  const dir = tmp();
  const h = createHistory(dir);
  h.add({ user: 'one', assistant: 'a' }); h.add({ user: 'two', assistant: 'b' });
  fs.writeFileSync(path.join(dir, 'history.json'), '[{"user":"one"');
  assert.deepStrictEqual(createHistory(dir).list().map(x => x.user), ['one']);
  const file = path.join(dir, 'agents.json');
  const m = new AgentManager({ file, maxRunning: 0 });
  m.cancel(m.start({ title: 'kept', instructions: 'x', folder: 'D:\\w' }));
  m.cancel(m.start({ title: 'second', instructions: 'x', folder: 'D:\\w' }));
  fs.writeFileSync(file, '{"version":1,"tasks":[{"id"');
  assert.deepStrictEqual(new AgentManager({ file }).list().map(t => [t.title, t.status]), [['kept', 'cancelled'], ['second', 'cancelled']]); // the copy before the last save
  fs.writeFileSync(file, '{"version":1}'); // parses, wrong shape
  assert.ok(new AgentManager({ file }).list().length >= 1);
});
