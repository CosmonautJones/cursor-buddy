const test = require('node:test');
const assert = require('node:assert');
const { wrapLines, buddyWanted, boardText } = require('../src/overlay/text');

const measure = s => s.length * 7;

test('wrapLines wraps on word boundaries within maxW', () => {
  const lines = wrapLines(measure, 'the export button is in the top right corner of the toolbar', 140, 10);
  assert.deepStrictEqual(lines, ['the export button is', 'in the top right', 'corner of the', 'toolbar']);
  for (const l of lines) assert.ok(measure(l) <= 140);
});

test('wrapLines keeps only the last maxLines lines, marked with … at a word boundary', () => {
  assert.deepStrictEqual(wrapLines(measure, 'one two three four five six seven eight nine ten', 70, 2), ['… nine', 'ten']);
  assert.deepStrictEqual(wrapLines(measure, 'one two three four five six seven eight nine ten', 105, 2), ['… seven eight', 'nine ten']);
  // A long path split by character never leaves a line starting mid-word.
  const lines = wrapLines(measure, 'Agent finished in D:/code/some-really-long-project-name/packages/frontend. Two tests were fixed.', 140, 3);
  assert.deepStrictEqual(lines, ['… Two', 'tests were fixed.']);
  for (const l of lines) assert.ok(measure(l) <= 140, l);
  assert.deepStrictEqual(wrapLines(measure, 'short text', 140, 2), ['short text']);
});

test('wrapLines splits words longer than maxW and handles empty text', () => {
  assert.deepStrictEqual(wrapLines(measure, 'abcdefghijklmnop', 35, 10), ['abcde', 'fghij', 'klmno', 'p']);
  assert.deepStrictEqual(wrapLines(measure, '', 100, 4), []);
  assert.deepStrictEqual(wrapLines(measure, '   ', 100, 4), []);
  assert.deepStrictEqual(wrapLines(measure, 'hi  there\nyou', 1000, 4), ['hi there you']);
});

test('wrapLines balance: the last two lines share the words, no one-word widow', () => {
  const text = 'To export, open the File menu in the top left corner and choose it.';
  const plain = wrapLines(measure, text, 230, 10);
  assert.strictEqual(plain.at(-1).split(' ').length, 1); // the widow this fixes
  const lines = wrapLines(measure, text, 230, 10, { balance: true });
  assert.strictEqual(lines.join(' '), plain.join(' ')); // same words, same order
  assert.ok(lines.at(-1).split(' ').length >= 2, JSON.stringify(lines));
  assert.ok(lines.every(l => measure(l) <= 230));
  const [a, b] = lines.slice(-2).map(measure);
  assert.ok(Math.abs(a - b) <= 40, `${a} vs ${b}`);
  assert.deepStrictEqual(wrapLines(measure, 'one line only', 230, 10, { balance: true }), ['one line only']);
  // with maxLines the balanced tail is what is kept
  const kept = wrapLines(measure, `${'word '.repeat(40)}end.`, 140, 3, { balance: true });
  assert.strictEqual(kept.length, 3);
  assert.ok(kept.at(-1).split(' ').length >= 2);
});

test('buddyWanted: always shown when alwaysShow is on', () => {
  assert.strictEqual(buddyWanted({ alwaysShow: true, mode: 'idle', quietSince: -Infinity, now: 1e6 }), true);
});

test('buddyWanted: transient buddy hides when idle and quiet, shows when busy', () => {
  const base = { alwaysShow: false, mode: 'idle', target: null, flight: null, caption: false, hint: '', quietSince: -Infinity, now: 10000 };
  assert.strictEqual(buddyWanted(base), false);
  for (const mode of ['listening', 'thinking', 'speaking']) assert.strictEqual(buddyWanted({ ...base, mode }), true);
  assert.strictEqual(buddyWanted({ ...base, target: { x: 1, y: 1 } }), true);
  assert.strictEqual(buddyWanted({ ...base, flight: {} }), true);
  assert.strictEqual(buddyWanted({ ...base, caption: true }), true);
  assert.strictEqual(buddyWanted({ ...base, hint: 'Still waking up… 42%' }), true);
  assert.strictEqual(buddyWanted({ ...base, lesson: true }), true, 'stays while a lesson runs');
  assert.strictEqual(buddyWanted({ ...base, quietSince: 9500 }), true, 'holds for 1 s after going quiet');
  assert.strictEqual(buddyWanted({ ...base, quietSince: 8900 }), false);
});

test('boardText: the agent strip while a task runs, and always in Dev mode while tasks exist', () => {
  assert.strictEqual(boardText({ running: 2, queued: 0, done: 1, failed: 0 }, false), '⚙ 2 running · 1 done');
  assert.strictEqual(boardText({ running: 1, queued: 2, done: 0, failed: 1 }, false), '⚙ 1 running · 2 queued · 1 failed');
  assert.strictEqual(boardText({ running: 0, queued: 0, done: 3, failed: 0 }, false), '');
  assert.strictEqual(boardText({ running: 0, queued: 0, done: 3, failed: 0 }, true), '⚙ 3 done');
  assert.strictEqual(boardText({ running: 0, queued: 0, done: 0, failed: 0 }, true), '');
  assert.strictEqual(boardText(null, true), '');
});

const { tintSpan, spanRuns } = require('../src/overlay/text');
test('tintSpan: the whole label, else its longest real word, always whole words', () => {
  assert.deepStrictEqual(tintSpan('Click Reply all to answer everyone', 'Reply all'), [6, 15]);
  assert.deepStrictEqual(tintSpan('click REPLY ALL here', 'Reply all'), [6, 15], 'case-insensitive');
  assert.deepStrictEqual(tintSpan('Then hit the send button.', 'Send'), [13, 17]);
  assert.deepStrictEqual(tintSpan('Open your settings first', 'Settings menu'), [10, 18], 'longest word when the phrase lacks the label');
  assert.deepStrictEqual(tintSpan('The status filter is up top', 'Status filter'), [4, 17]);
  assert.deepStrictEqual(tintSpan('Pick a filter for the status', 'Status filter'), [22, 28], 'longest word, ties in label order');
  assert.strictEqual(tintSpan('The sender is Sam', 'Send'), null, 'never inside another word');
  assert.deepStrictEqual(tintSpan('Look at the top of the page', 'The top bar'), [12, 15], 'no whole label: "top" (the is a stop word)');
  assert.strictEqual(tintSpan('Look at the page', 'The tab'), null, '"the" alone never tints');
  assert.deepStrictEqual(tintSpan('Look at the top bar', 'Top bar'), [12, 19]);
  assert.strictEqual(tintSpan('Click it', 'OK'), null, 'words under 3 letters only match as the whole label');
  assert.deepStrictEqual(tintSpan('Press OK now', 'OK'), [6, 8]);
  assert.strictEqual(tintSpan('', 'Send'), null);
  assert.strictEqual(tintSpan('Send it', ''), null);
  assert.deepStrictEqual(tintSpan('Hit (Send) now', 'Send'), [5, 9]);
});

test('spanRuns: wrapped lines cut into tinted runs, across a line break and after an ellipsis', () => {
  const text = 'Click Reply all then hit Send to finish';
  const spans = [{ start: 6, end: 15, color: 'blue' }, { start: 25, end: 29, color: 'green' }];
  assert.deepStrictEqual(spanRuns(['Click Reply', 'all then hit Send', 'to finish'], text, spans), [
    [{ t: 'Click ', color: null }, { t: 'Reply', color: 'blue' }],
    [{ t: 'all', color: 'blue' }, { t: ' then hit ', color: null }, { t: 'Send', color: 'green' }],
    [{ t: 'to finish', color: null }],
  ]);
  assert.deepStrictEqual(spanRuns(['… hit Send', 'to finish'], text, [spans[1]]), [
    [{ t: '… hit ', color: null }, { t: 'Send', color: 'green' }], [{ t: 'to finish', color: null }],
  ]);
  assert.deepStrictEqual(spanRuns(['Click Reply'], text, []), [[{ t: 'Click Reply', color: null }]]);
});
