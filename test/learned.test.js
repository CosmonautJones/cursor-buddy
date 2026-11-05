const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLearned, similar, pickLearned, learnedBlock, promote, levelFor, appFrom, MAX, BLOCK_MAX, HEADER } = require('../src/learned');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-learned-'));
const steps = n => Array.from({ length: n }, (_, i) => ({ kind: 'click', label: `click Step ${i + 1}` }));

test('similar: token Jaccard on lowercased words, stop-words dropped', () => {
  assert.strictEqual(similar('Save as PDF', 'save as pdf'), 1);
  assert.strictEqual(similar('how do I save this as a PDF', 'save as pdf'), 1); // only stop-words differ
  assert.strictEqual(similar('save as pdf', 'export pdf'), 1 / 3);
  assert.strictEqual(similar('open the filter', 'print the report'), 0);
  assert.strictEqual(similar('', 'save'), 0);
  assert.strictEqual(similar('the a of', 'the a of'), 0); // nothing but stop-words
  assert.strictEqual(similar("What's new?", 'whats new'), 1);
});

test('levelFor: new under 15 turns, familiar under 60, then expert', () => {
  assert.deepStrictEqual([0, 14, 15, 59, 60, 500].map(levelFor), ['new', 'new', 'familiar', 'familiar', 'expert', 'expert']);
});

test('promote: clean runs count up to trusted at 3; a fail resets to draft; dropped after 3 fails', () => {
  let r = { runs: 1, clean: 1, fails: 0, status: 'draft', goal: 'g' };
  r = promote(r, 'clean'); assert.deepStrictEqual([r.runs, r.clean, r.status], [2, 2, 'draft']);
  r = promote(r, 'clean'); assert.deepStrictEqual([r.runs, r.clean, r.status], [3, 3, 'trusted']);
  r = promote(r, 'clean'); assert.deepStrictEqual([r.clean, r.status], [4, 'trusted']);
  r = promote(r, 'fail'); assert.deepStrictEqual([r.runs, r.clean, r.fails, r.status], [4, 1, 1, 'draft']);
  r = promote(r, 'fail'); assert.deepStrictEqual([r.fails, r.status], [2, 'draft']);
  assert.strictEqual(promote(r, 'fail'), null);
  const before = { runs: 1, clean: 1, fails: 0, status: 'draft' };
  promote(before, 'clean'); assert.strictEqual(before.clean, 1); // pure
});

test('appFrom: lowercased exe key, friendly names, Buddy itself keeps the previous app, a failed read is unknown', () => {
  assert.deepStrictEqual(appFrom({ exe: 'WINWORD', title: 'Report.docx - Word', pid: 5 }), { key: 'winword', name: 'Word' });
  assert.deepStrictEqual(appFrom({ exe: 'olk', title: 'Inbox' }), { key: 'olk', name: 'Outlook' });
  assert.deepStrictEqual(appFrom({ exe: 'Code', title: 'x' }), { key: 'code', name: 'VS Code' });
  assert.deepStrictEqual(appFrom({ exe: 'explorer' }), { key: 'explorer', name: 'File Explorer' });
  assert.deepStrictEqual(appFrom({ exe: 'electron', title: 'notes.md - Obsidian' }), { key: 'electron', name: 'Obsidian' });
  assert.deepStrictEqual(appFrom({ exe: 'spotify', title: 'Song' }), { key: 'spotify', name: 'Spotify' });
  assert.deepStrictEqual(appFrom({ exe: 'Some App', title: '' }), { key: 'some-app', name: 'Some App' }); // one token, fit for an event enum
  const prev = { key: 'excel', name: 'Excel' };
  assert.deepStrictEqual(appFrom({ exe: 'electron', title: 'Cursor Buddy', pid: 42 }, prev, 42), prev);
  assert.deepStrictEqual(appFrom({ exe: '', title: '' }, prev, 42), { key: '', name: '' });
  assert.deepStrictEqual(appFrom(undefined, prev), { key: '', name: '' });
  assert.ok(!('title' in appFrom({ exe: 'chrome', title: 'secret tab' }))); // the title is never kept
});

test('createLearned: add, list, update re-sanitizes, forget, clear, atomic save and validation on load', () => {
  const dir = tmp(), file = path.join(dir, 'learned.json');
  let t = 1_000_000;
  const s = createLearned(file, { now: () => t++ });
  const rule = s.add({ kind: 'rule', text: '  Always   explain\nshortcuts. ', app: '' });
  assert.match(rule.id, /^l[0-9a-z]+$/);
  assert.strictEqual(rule.text, 'Always explain shortcuts.');
  assert.deepStrictEqual([rule.used, rule.hits, rule.app], [0, 0, '']);
  const lesson = s.add({ kind: 'lesson', app: 'WinWord', ask: 'save as pdf', wrong: 'click Save As', right: '', shot: '' });
  assert.strictEqual(lesson.app, 'winword');
  assert.strictEqual(s.add({ kind: 'rule', text: 'password: hunter2' }), null); // secret-looking text is dropped, so no row
  assert.strictEqual(s.add({ kind: 'lesson', ask: 'x' }), null);
  assert.strictEqual(s.add({ kind: 'nope', text: 'x' }), null);
  assert.strictEqual(s.add({ kind: 'rule', text: 'x'.repeat(400) }).text.length, 160);
  assert.ok(!fs.existsSync(`${file}.tmp`));
  assert.strictEqual(createLearned(file).list().length, 3); // persisted
  const up = s.update(lesson.id, { right: 'File\n> Export', id: 'lzzz', kind: 'rule', created: 1 });
  assert.deepStrictEqual([up.right, up.id, up.kind, up.created], ['File > Export', lesson.id, 'lesson', lesson.created]);
  assert.strictEqual(s.update(lesson.id, { ask: '' }), null); // a lesson needs its question
  assert.strictEqual(s.update('nope', { text: 'x' }), null);
  assert.strictEqual(s.forget(rule.id).id, rule.id);
  assert.strictEqual(s.forget(rule.id), null);
  assert.ok(!createLearned(file).list().some(r => r.id === rule.id));
  // Bad rows on disk are left out; good ones load.
  fs.writeFileSync(file, JSON.stringify([null, { kind: 'rule' }, { id: 'l1', kind: 'rule', text: 'ok', created: 1 }, { id: 'l1', kind: 'rule', text: 'dup', created: 2 }, { id: 'l2', kind: 'recipe', goal: 'g', steps: steps(1), created: 1 }]));
  assert.deepStrictEqual(createLearned(file).list().map(r => r.text), ['ok']);
  fs.writeFileSync(file, '{not json');
  assert.deepStrictEqual(createLearned(file).list(), []);
  s.clear(); assert.deepStrictEqual(createLearned(file).list(), []);
});

test('createLearned: recipes keep no coordinates, and typed text only when short and not secret', () => {
  const s = createLearned(null);
  const r = s.add({ kind: 'recipe', app: 'winword', goal: 'save as pdf', runs: 1, clean: 1, status: 'draft', steps: [
    { kind: 'click', label: 'click File', x: 10, y: 20, at: { local: { x: 1 } } },
    { kind: 'type', label: "type 'report'", text: 'report' },
    { kind: 'type', label: 'type the text', text: 'x'.repeat(61) },
    { kind: 'type', label: 'type the text', text: 'sk-abcdefghijklmnop' },
    { kind: 'key', label: 'press Ctrl+S', keys: 'ctrl+s' },
  ] });
  assert.deepStrictEqual(r.steps, [{ kind: 'click', label: 'click File' }, { kind: 'type', label: "type 'report'", text: 'report' },
    { kind: 'type', label: 'type the text', text: '' }, { kind: 'type', label: 'type the text', text: '' }, { kind: 'key', label: 'press Ctrl+S', keys: 'ctrl+s' }]);
  assert.strictEqual(s.add({ kind: 'recipe', goal: 'g', steps: steps(13) }), null); // 2 to 12 steps
  assert.strictEqual(s.add({ kind: 'recipe', goal: 'g', steps: steps(1) }), null);
});

test('createLearned: at the cap the least recently used row of that kind goes, so add never fails', () => {
  let t = 1;
  const s = createLearned(null, { now: () => t++ });
  const first = [];
  for (let i = 0; i < MAX.rule; i++) first.push(s.add({ kind: 'rule', text: `rule ${i}` }));
  s.add({ kind: 'lesson', ask: 'q', wrong: 'w' });
  s.touch([first[0].id]); // used: kept
  const extra = s.add({ kind: 'rule', text: 'one more' });
  assert.ok(extra);
  const rules = s.list().filter(r => r.kind === 'rule');
  assert.strictEqual(rules.length, MAX.rule);
  assert.ok(rules.some(r => r.id === first[0].id) && !rules.some(r => r.id === first[1].id)); // the oldest unused went
  assert.strictEqual(s.list().filter(r => r.kind === 'lesson').length, 1); // other kinds untouched
  const touched = s.list().find(r => r.id === first[0].id);
  assert.ok(touched.used > 0 && touched.hits === 1);
});

test('createLearned: forget, clear, update and the LRU drop delete a lesson\'s shot; shots outside the folder are never named', () => {
  const dir = tmp(), shots = path.join(dir, 'learned-shots');
  fs.mkdirSync(shots);
  const shot = n => { fs.writeFileSync(path.join(shots, n), 'jpg'); return n; };
  const s = createLearned(path.join(dir, 'learned.json'));
  const a = s.add({ kind: 'lesson', ask: 'q', wrong: 'w', shot: shot('a.jpg') });
  const b = s.add({ kind: 'lesson', ask: 'q2', wrong: 'w', shot: shot('b.jpg') });
  const c = s.add({ kind: 'lesson', ask: 'q3', wrong: 'w', shot: shot('c.jpg') });
  assert.strictEqual(s.add({ kind: 'lesson', ask: 'q', wrong: 'w', shot: '../evil.jpg' }).shot, '');
  s.forget(a.id); assert.ok(!fs.existsSync(path.join(shots, 'a.jpg')));
  s.update(b.id, { shot: '' }); assert.ok(!fs.existsSync(path.join(shots, 'b.jpg')));
  s.clear(); assert.ok(!fs.existsSync(path.join(shots, 'c.jpg')));
  assert.ok(c.shot === 'c.jpg');
  // The LRU drop at the cap takes the dropped lesson's shot with it.
  let t = 1;
  const full = createLearned(path.join(dir, 'learned.json'), { now: () => t++ });
  const old = full.add({ kind: 'lesson', ask: 'old', wrong: 'w', shot: shot('old.jpg') });
  for (let i = 1; i < MAX.lesson; i++) full.add({ kind: 'lesson', ask: `q${i}`, wrong: 'w' });
  assert.ok(fs.existsSync(path.join(shots, 'old.jpg')));
  full.add({ kind: 'lesson', ask: 'new', wrong: 'w' });
  assert.ok(!full.list().some(r => r.id === old.id));
  assert.ok(!fs.existsSync(path.join(shots, 'old.jpg')));
});

test('createLearned: countTurn makes the app row once, counts turns and sets the level unless pinned', () => {
  const s = createLearned(null);
  assert.strictEqual(s.countTurn('', 'x'), null);
  let r;
  for (let i = 0; i < 15; i++) r = s.countTurn('winword', 'Word');
  assert.deepStrictEqual([r.kind, r.app, r.name, r.turns, r.level], ['app', 'winword', 'Word', 15, 'familiar']);
  assert.strictEqual(s.list().filter(x => x.kind === 'app').length, 1);
  s.update(r.id, { level: 'expert', pinned: true });
  assert.strictEqual(s.countTurn('winword', 'Word').level, 'expert');
});

test('pickLearned: app scoping, thresholds and limits', () => {
  let t = 1;
  const s = createLearned(null, { now: () => t++ });
  for (let i = 0; i < 4; i++) s.add({ kind: 'rule', text: `everywhere ${i}` });
  s.add({ kind: 'rule', app: 'excel', text: 'excel only' });
  const wordRule = s.add({ kind: 'rule', app: 'winword', text: 'word only' });
  s.add({ kind: 'lesson', app: 'winword', ask: 'save as pdf', wrong: 'click Save As', right: 'File > Export' });
  s.add({ kind: 'lesson', app: 'excel', ask: 'save as pdf', wrong: 'x' });
  s.add({ kind: 'lesson', app: '', ask: 'save the pdf file', wrong: 'y' });
  s.add({ kind: 'lesson', app: 'winword', ask: 'insert a table', wrong: 'z' });
  s.add({ kind: 'recipe', app: 'winword', goal: 'save as pdf', steps: steps(3), runs: 1, clean: 1, status: 'draft' });
  const trusted = s.add({ kind: 'recipe', app: 'winword', goal: 'save as pdf', steps: steps(3), runs: 4, clean: 4, status: 'trusted' });
  s.add({ kind: 'recipe', app: 'winword', goal: 'insert table', steps: steps(2), runs: 1, clean: 1 });
  s.countTurn('winword', 'Word');
  const rows = s.list();
  const got = pickLearned(rows, { app: 'winword', text: 'how do I save this as a pdf', mode: 'answer' });
  const rules = got.filter(r => r.kind === 'rule');
  assert.deepStrictEqual(rules.map(r => r.text), ['word only', 'everywhere 3', 'everywhere 2']); // newest first, 3, no Excel rule
  assert.strictEqual(rules[0].id, wordRule.id);
  assert.deepStrictEqual(got.filter(r => r.kind === 'lesson').map(r => r.wrong), ['click Save As', 'y']); // not Excel's, not the unrelated one
  assert.deepStrictEqual(got.filter(r => r.kind === 'recipe').map(r => r.id), [trusted.id]); // the best one only
  assert.strictEqual(got.filter(r => r.kind === 'app').length, 1);
  // Unknown app: only what applies everywhere, no recipe, no level.
  assert.deepStrictEqual(pickLearned(rows, { app: '', text: 'save as pdf' }).map(r => r.kind), ['rule', 'rule', 'rule', 'lesson']);
  // Under the thresholds: nothing but rules and the level.
  assert.deepStrictEqual(pickLearned(rows, { app: 'winword', text: 'what time is it' }).map(r => r.kind), ['rule', 'rule', 'rule', 'app']);
  for (const mode of ['act', 'act-plan', 'teach-coach']) assert.ok(pickLearned(rows, { app: 'winword', text: 'save as pdf', mode }).length);
  for (const mode of ['review', 'recall', 'teach-plan', 'teach-check']) assert.deepStrictEqual(pickLearned(rows, { app: 'winword', text: 'save as pdf', mode }), []);
});

test('learnedBlock: the framed lines of the spec, at most 700 chars cut whole lines from the end', () => {
  const rows = [
    { kind: 'rule', app: '', text: 'Always explain shortcuts.' },
    { kind: 'lesson', app: 'winword', ask: 'save as pdf', wrong: 'click Save As', right: 'File > Export' },
    { kind: 'lesson', app: '', ask: 'open it', wrong: 'click Open', right: '' },
    { kind: 'recipe', app: 'winword', goal: 'save as pdf', status: 'trusted', clean: 4, steps: [{ label: 'click File' }, { label: 'click Export' }, { label: 'click Create PDF' }] },
    { kind: 'recipe', app: 'winword', goal: 'print', status: 'draft', clean: 1, steps: [{ label: 'click File' }, { label: 'click Print' }] },
    { kind: 'app', app: 'winword', name: 'Word', level: 'familiar' },
  ];
  assert.strictEqual(learnedBlock(rows, 'Word'), [HEADER,
    '- Rule: Always explain shortcuts.',
    '- In Word, asked "save as pdf": not "click Save As"; they wanted "File > Export".',
    '- Asked "open it": not "click Open".',
    '- Known route in Word for "save as pdf" (trusted: worked 4 times): 1. click File 2. click Export 3. click Create PDF',
    '- Known route in Word for "print" (draft: worked once): 1. click File 2. click Print',
    '- They are familiar with Word: skip the basics.'].join('\n'));
  assert.match(HEADER, /^What you've learned with this user/);
  assert.match(learnedBlock([{ kind: 'app', app: 'excel', name: 'Excel', level: 'new' }], 'Excel'), /They are new to Excel: name each control and where it is\.$/);
  assert.match(learnedBlock([{ kind: 'app', app: 'excel', name: 'Excel', level: 'expert' }], ''), /They are expert in Excel: be brief; shortcuts welcome\.$/);
  assert.strictEqual(learnedBlock([], 'Word'), '');
  const many = Array.from({ length: 10 }, (_, i) => ({ kind: 'rule', text: `${i} ${'x'.repeat(150)}` }));
  const cut = learnedBlock(many, 'Word');
  assert.ok(cut.length <= BLOCK_MAX, `${cut.length}`);
  assert.deepStrictEqual(cut.split('\n').slice(1).map(l => l[8]), ['0', '1', '2']); // whole lines, from the end
  const long = Array.from({ length: 12 }, () => ({ label: `click ${'z'.repeat(54)}` }));
  assert.strictEqual(learnedBlock([{ kind: 'recipe', app: 'winword', goal: 'g', status: 'draft', clean: 1, steps: long }], 'Word'), ''); // nothing fits
});

test('pickLearned + learnedBlock stay under 2 ms for a full store (220 rows)', () => {
  const s = createLearned(null);
  const apps = ['winword', 'excel', 'chrome', 'code'];
  for (let i = 0; i < MAX.rule; i++) s.add({ kind: 'rule', app: apps[i % 4], text: `from now on rule number ${i} about shortcuts and menus` });
  for (let i = 0; i < MAX.lesson; i++) s.add({ kind: 'lesson', app: apps[i % 4], ask: `how do I export report ${i} as a pdf file`, wrong: `click Save As ${i}`, right: 'File > Export' });
  for (let i = 0; i < MAX.recipe; i++) s.add({ kind: 'recipe', app: apps[i % 4], goal: `export report ${i} as pdf`, steps: steps(6), runs: 3, clean: 3, status: 'trusted' });
  for (let i = 0; i < MAX.app; i++) s.countTurn(`app${i}`, `App ${i}`);
  const rows = s.list();
  assert.strictEqual(rows.length, 220);
  let best = Infinity;
  for (let k = 0; k < 10; k++) {
    const t0 = process.hrtime.bigint();
    const block = learnedBlock(pickLearned(rows, { app: 'winword', text: 'how do I export report 7 as a pdf', mode: 'answer' }), 'Word');
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
    assert.ok(block.length > 0 && block.length <= BLOCK_MAX);
  }
  assert.ok(best < 2, `${best.toFixed(3)} ms`);
});

test('policy isolation: safety never reads what Buddy learned', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'policy.js'), 'utf8');
  assert.doesNotMatch(src, /learned/);
});
