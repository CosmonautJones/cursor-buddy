const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { foldHistory, middleTruncate, modelName, sentenceCase } = require('../src/panel/view');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'panel', 'panel.html'), 'utf8');

test('panel: every checkbox is a switch (role=switch, .toggle)', () => {
  const boxes = html.match(/<input[^>]*type="checkbox"[^>]*>/g) || [];
  assert.ok(boxes.length >= 8, `found ${boxes.length}`);
  for (const b of boxes) {
    assert.match(b, /role="switch"/, b);
    assert.match(b, /class="toggle"/, b);
  }
});

test('panel: no plain selects, every radio sits in a segmented radiogroup', () => {
  for (const s of html.match(/<select[^>]*>/g) || []) assert.match(s, /class="popup"/, s);
  const groups = html.match(/<div class="segmented[^"]*" role="radiogroup"[\s\S]*?<\/div>/g) || [];
  const inGroups = groups.join('').match(/type="radio"/g)?.length || 0;
  assert.strictEqual(inGroups, (html.match(/type="radio"/g) || []).length);
  assert.ok(!/Lessons: say/.test(html), 'the lessons paragraph moved into the Learner description');
});

test('foldHistory: act-loop continuations fold into the request that started them', () => {
  const items = [
    { user: 'what is this', assistant: 'A chart.', at: '1' },
    { user: 'filter to open', assistant: 'Opening the filter.', at: '2' },
    { user: '(continuing) filter to open', assistant: 'Choosing Open.', at: '3' },
    { user: '(continuing) filter to open', assistant: "Done. The filter's on Open.", at: '4' },
    { user: 'thanks', assistant: 'Anytime.', at: '5' },
  ];
  assert.deepStrictEqual(foldHistory(items), [
    { user: 'what is this', assistant: 'A chart.', at: '1', steps: 1 },
    { user: 'filter to open', assistant: "Done. The filter's on Open.", at: '2', steps: 3 },
    { user: 'thanks', assistant: 'Anytime.', at: '5', steps: 1 },
  ]);
  // A continuation with no request before it (history trimmed) stands alone, without the prefix; an empty
  // continuation line keeps the previous answer.
  assert.deepStrictEqual(foldHistory([{ user: '(continuing) x', assistant: 'a', at: '1' }, { user: '(continuing) x', assistant: '', at: '2' }]),
    [{ user: 'x', assistant: 'a', at: '1', steps: 2 }]);
  assert.deepStrictEqual(foldHistory([]), []);
  assert.deepStrictEqual(foldHistory(undefined), []);
});

test('middleTruncate keeps the last folder whole when it fits', () => {
  assert.strictEqual(middleTruncate(String.raw`D:\code\app`, 34), String.raw`D:\code\app`);
  const vault = String.raw`C:\Users\Travis\Documents\Agent Collaboration Vault`;
  const t = middleTruncate(vault, 34);
  assert.strictEqual(t.length, 34);
  assert.ok(t.endsWith(String.raw`\Agent Collaboration Vault`) && t.startsWith('C:') && t.includes('…'), t);
  const long = middleTruncate(String.raw`C:\a\ ` + 'x'.repeat(60), 20); // the last folder alone is too long: plain middle cut
  assert.strictEqual(long.length, 20);
  assert.ok(long.startsWith('C:') && long.endsWith('xxxx') && long.includes('…'));
  assert.strictEqual(middleTruncate('a/b/c/very-long-folder-name', 16).length, 16);
  assert.strictEqual(middleTruncate('', 10), '');
});

test('modelName: plan model ids as a person reads them; others unchanged', () => {
  assert.strictEqual(modelName('gpt-6.1-sol'), '6.1 Sol');
  assert.strictEqual(modelName('gpt-6-luna'), '6 Luna');
  assert.strictEqual(modelName('gpt-5.6-codex-mini'), '5.6 Codex Mini');
  assert.strictEqual(modelName('o4-mini'), 'o4-mini');
  assert.strictEqual(modelName(''), '');
});

test('sentenceCase: first letter up, the rest kept', () => {
  assert.strictEqual(sentenceCase('tidy the notes folder'), 'Tidy the notes folder');
  assert.strictEqual(sentenceCase('fix README'), 'Fix README');
  assert.strictEqual(sentenceCase(''), '');
});
