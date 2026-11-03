const test = require('node:test');
const assert = require('node:assert');
const { StreamParser, parseTag, cleanSpeech, buildUserText } = require('../src/prompt');

function feed(chunks) {
  const p = new StreamParser();
  const out = [];
  for (const c of chunks) out.push(...p.push(c));
  out.push(...p.end());
  return out;
}

test('parseTag reads coords, label and screen', () => {
  assert.deepStrictEqual(parseTag('[POINT:812,44:Share button:screen2]'), { x: 812, y: 44, label: 'Share button', screen: 2 });
  assert.deepStrictEqual(parseTag('[POINT:10,20]'), { x: 10, y: 20, label: '', screen: 1 });
  assert.strictEqual(parseTag('[nope]'), null);
});

test('splits sentences as they stream', () => {
  const p = new StreamParser();
  assert.deepStrictEqual(p.push('Hey there! How'), [{ text: 'Hey there!', point: null }]);
  assert.deepStrictEqual(p.push(' are you'), []);
  assert.deepStrictEqual(p.end(), [{ text: 'How are you', point: null }]);
});

test('tag split across deltas attaches to the following sentence', () => {
  const out = feed(['Sure. [POI', 'NT:100,200:File menu:scr', 'een1] Click File first. Then Save.']);
  assert.deepStrictEqual(out, [
    { text: 'Sure.', point: null },
    { text: 'Click File first.', point: { x: 100, y: 200, label: 'File menu', screen: 1 } },
    { text: 'Then Save.', point: null },
  ]);
});

test('trailing tag still fires', () => {
  const out = feed(['That is the button. [POINT:5,6:it:screen1]']);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[1], { text: '', point: { x: 5, y: 6, label: 'it', screen: 1 } });
});

test('non-tag brackets are dropped, not stuck', () => {
  const out = feed(['Use [brackets] wisely.']);
  assert.deepStrictEqual(out, [{ text: 'Use brackets wisely.', point: null }]);
});

test('cleanSpeech strips markdown', () => {
  assert.strictEqual(cleanSpeech('**Bold** and `code` # head'), 'Bold and code head');
});

test('buildUserText includes history and screens', () => {
  const t = buildUserText('what is this', [{ user: 'hi', assistant: 'hello' }], [{ width: 1280, height: 720, hasCursor: true, cursorX: 5, cursorY: 6 }]);
  assert.match(t, /User: hi/);
  assert.match(t, /screen1: 1280x720 px, the user's cursor is here at about \(5, 6\)/);
  assert.match(t, /"what is this"/);
});

test('first chunk breaks early at a clause', () => {
  const p = new StreamParser();
  assert.deepStrictEqual(p.push('Okay so that button up top, '), [{ text: 'Okay so that button up top,', point: null }]);
  assert.deepStrictEqual(p.push('is Share, and this one'), []);
});
