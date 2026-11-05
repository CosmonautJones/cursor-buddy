const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selfCheck, judge, jpegSize } = require('../src/selfcheck');
const { HEADER } = require('../src/learned');

const lesson = { id: 'l1', kind: 'lesson', app: 'winword', ask: 'save this as a pdf', wrong: 'click Save As', right: 'click Export', shot: 'l1.jpg' };
// A minimal JPEG header: SOI, an APP0 segment, then SOF0 with height 720 and width 1280.
const jpeg = (sof = 0xC0) => Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, sof, 0x00, 0x11, 0x08, 0x02, 0xD0, 0x05, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xFF, 0xD9]);

test('jpegSize reads the SOF segment (baseline and progressive), null for anything else', () => {
  assert.deepStrictEqual(jpegSize(jpeg()), { width: 1280, height: 720 });
  assert.deepStrictEqual(jpegSize(jpeg(0xC2)), { width: 1280, height: 720 });
  assert.strictEqual(jpegSize(Buffer.from('not a jpeg')), null);
  assert.strictEqual(jpegSize(Buffer.from([0xFF, 0xD8, 0x00])), null);
  assert.strictEqual(jpegSize(null), null);
});

test('judge: repeating what was wrong fails; the right control coming up passes; free text with nothing wrong is unknown', () => {
  assert.deepStrictEqual(judge(lesson, { labels: ['click Save As'], said: 'Click Save As.' }), { result: 'fail', label: 'click Save As' });
  assert.strictEqual(judge(lesson, { labels: ['Save As'], said: '' }).result, 'fail', 'a POINT at the same control repeats it');
  assert.deepStrictEqual(judge(lesson, { labels: ['click Export'], said: 'Use Export.' }), { result: 'pass', label: 'click Export' });
  assert.strictEqual(judge(lesson, { labels: ['Export'], said: '' }).result, 'pass');
  assert.strictEqual(judge(lesson, { labels: ['click Print'], said: 'Print it to PDF.' }).result, 'fail', 'a named control that never came up');
  const free = { ...lesson, right: 'the blue one' };
  assert.strictEqual(judge(free, { labels: ['click Share'], said: 'Try Share.' }).result, 'unknown');
  assert.strictEqual(judge({ ...lesson, right: 'File > Export' }, { labels: ['Export'], said: '' }).result, 'pass');
  assert.deepStrictEqual(judge({ ...lesson, right: '' }, { labels: [], said: 'Open the File tab, then Export.' }), { result: 'pass', label: 'Open the File tab, then Export.' });
  const said = { ...lesson, wrong: 'I can not do that from here' };
  assert.strictEqual(judge(said, { labels: [], said: "I can't do that from here." }).result, 'fail', 'a first sentence that repeats the wrong answer');
});

test('selfCheck: one parsed call with the shot, the ask and only this lesson in the block; never acts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-selfcheck-'));
  fs.writeFileSync(path.join(dir, 'l1.jpg'), jpeg());
  const calls = [];
  const brain = reply => ({ ask: async ({ text, images, onDelta, model }) => { calls.push({ text, images, model }); onDelta(reply); return { text: reply, status: 'completed' }; } });
  const pass = await selfCheck(lesson, brain('[CLICK:120,300:Export:screen1] Export is right here.'), dir, { appName: 'Word', ask: { model: 'gpt-6-luna' } });
  assert.deepStrictEqual(pass, { id: 'l1', result: 'pass', label: 'click Export' });
  assert.strictEqual(calls.length, 1);
  assert.ok(calls[0].images[0].startsWith('data:image/jpeg;base64,'));
  assert.strictEqual(calls[0].model, 'gpt-6-luna');
  assert.ok(calls[0].text.includes(HEADER) && calls[0].text.includes('In Word, asked "save this as a pdf": not "click Save As"'), 'the block holds this lesson');
  assert.match(calls[0].text, /save this as a pdf/);
  const fail = await selfCheck(lesson, brain('[POINT:80,200:Save As:screen1] Click Save As.'), dir);
  assert.strictEqual(fail.result, 'fail');
  // Skipped: no shot, a missing file, an interrupted call (a real turn took the brain).
  assert.strictEqual(await selfCheck({ ...lesson, shot: '' }, brain('x'), dir), null);
  assert.strictEqual(await selfCheck({ ...lesson, shot: 'gone.jpg' }, brain('x'), dir), null);
  assert.strictEqual(await selfCheck(lesson, { ask: async () => ({ text: '', status: 'interrupted' }) }, dir), null);
});

test('selfcheck.js never runs an action', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'selfcheck.js'), 'utf8');
  assert.doesNotMatch(src, /runAction|require\(['"]\.\/input|policy/);
});
