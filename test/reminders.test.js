const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { dueReminders, createReminders, MISSED_MS } = require('../src/reminders');

test('dueReminders: only due ones, oldest first, missed when more than a minute late', () => {
  const now = 1_000_000;
  const list = [{ id: 'a', at: now + 1, text: 'later' }, { id: 'b', at: now, text: 'now' }, { id: 'c', at: now - MISSED_MS - 1, text: 'missed' }, { id: 'd', at: now - 15_000, text: 'tick late' }];
  assert.deepStrictEqual(dueReminders(list, now).map(r => [r.id, r.missed]), [['c', true], ['d', false], ['b', false]]);
  assert.deepStrictEqual(dueReminders([], now), []);
  assert.strictEqual(list.length, 4); // input untouched
});

test('createReminders: add, list in time order, cancel, cancelNext, take fires once and persists', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-rem-')), file = path.join(dir, 'reminders.json');
  let t = 1_000_000;
  const store = createReminders(file, { now: () => t });
  const a = store.add({ at: t + 60_000, text: 'stretch' });
  const b = store.add({ at: t + 30_000, text: 'call Sam' });
  store.add({ at: t + 90_000, text: 'timer', timer: true });
  assert.deepStrictEqual(store.list().map(r => r.text), ['call Sam', 'stretch', 'timer']);
  assert.notStrictEqual(a.id, b.id);
  assert.strictEqual(store.cancelNext().text, 'call Sam');
  assert.strictEqual(store.cancel('nope'), null);
  assert.deepStrictEqual(createReminders(file).list().map(r => r.text), ['stretch', 'timer']); // persisted
  t += 60_000;
  assert.deepStrictEqual(store.take().map(r => [r.text, r.missed]), [['stretch', false]]);
  assert.deepStrictEqual(store.take(), []); // once
  // A restart long after the timer was due: it fires once, marked missed.
  const later = createReminders(file, { now: () => t + 3_600_000 });
  assert.deepStrictEqual(later.take().map(r => [r.text, r.missed, r.timer]), [['timer', true, true]]);
  assert.deepStrictEqual(createReminders(file).list(), []);
});

test('createReminders: at the cap a new reminder is refused, never silently dropped', () => {
  const { MAX } = require('../src/reminders');
  const t = 1_000_000, store = createReminders(null, { now: () => t });
  for (let i = 1; i <= MAX; i++) assert.ok(store.add({ at: t + i * 60_000, text: `r${i}` }));
  assert.strictEqual(store.add({ at: t + 86_400_000, text: 'pay rent' }), null);
  assert.strictEqual(store.add({ at: t + 1000, text: 'sooner' }), null);
  assert.strictEqual(store.list().length, MAX);
  assert.ok(!store.list().some(r => r.text === 'pay rent'));
  store.cancelNext();
  assert.strictEqual(store.add({ at: t + 86_400_000, text: 'pay rent' }).text, 'pay rent');
});

test('createReminders: a broken or missing file starts empty; null file stays in memory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-rem-')), file = path.join(dir, 'reminders.json');
  fs.writeFileSync(file, '{not json');
  assert.deepStrictEqual(createReminders(file).list(), []);
  const mem = createReminders(null);
  mem.add({ at: 5, text: 'x' });
  assert.strictEqual(mem.list().length, 1);
});
