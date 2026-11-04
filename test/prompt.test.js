const test = require('node:test');
const assert = require('node:assert');
const { StreamParser, parseTag, cleanSpeech, buildUserText, numberSteps, SYSTEM_PROMPT } = require('../src/prompt');

function feed(chunks) {
  const p = new StreamParser();
  const out = [];
  for (const c of chunks) out.push(...p.push(c));
  out.push(...p.end());
  return out;
}
const seg = (text, point = null, marks = []) => ({ text, point, marks });

test('parseTag reads point coords, label and screen', () => {
  assert.deepStrictEqual(parseTag('[POINT:812,44:Share button:screen2]'), { kind: 'point', x: 812, y: 44, label: 'Share button', screen: 2 });
  assert.deepStrictEqual(parseTag('[POINT:10,20]'), { kind: 'point', x: 10, y: 20, label: '', screen: 1 });
  assert.strictEqual(parseTag('[nope]'), null);
  assert.strictEqual(parseTag('[POINT:abc]'), null);
});

test('parseTag reads annotation shapes', () => {
  assert.deepStrictEqual(parseTag('[CIRCLE:100,120,30:Save:screen1]'), { kind: 'circle', x: 100, y: 120, r: 30, label: 'Save', screen: 1 });
  assert.deepStrictEqual(parseTag('[ARROW:1,2,3,4:drag here:screen2]'), { kind: 'arrow', x1: 1, y1: 2, x2: 3, y2: 4, label: 'drag here', screen: 2 });
  assert.deepStrictEqual(parseTag('[HIGHLIGHT:10,20,300,40:screen1]'), { kind: 'highlight', x1: 10, y1: 20, x2: 300, y2: 40, label: '', screen: 1 });
  assert.strictEqual(parseTag('[BOX:1,2,3]'), null);
});

test('parseTag reads sketches', () => {
  assert.deepStrictEqual(parseTag('[SKETCH:OAuth|App->Auth server:redirect|Auth server->App:code|Token]'), {
    kind: 'sketch', title: 'OAuth', nodes: ['App', 'Auth server', 'Token'],
    edges: [{ from: 'App', to: 'Auth server', label: 'redirect' }, { from: 'Auth server', to: 'App', label: 'code' }],
  });
});

test('splits sentences as they stream', () => {
  const p = new StreamParser();
  assert.deepStrictEqual(p.push('Hey there! How'), [seg('Hey there!')]);
  assert.deepStrictEqual(p.push(' are you'), []);
  assert.deepStrictEqual(p.end(), [seg('How are you')]);
});

test('tag split across deltas attaches to the following sentence', () => {
  const out = feed(['Sure. [POI', 'NT:100,200:File menu:scr', 'een1] Click File first. Then Save.']);
  assert.deepStrictEqual(out, [
    seg('Sure.'),
    seg('Click File first.', { x: 100, y: 200, label: 'File menu', screen: 1 }),
    seg('Then Save.'),
  ]);
});

test('annotations and a point ride on the same sentence', () => {
  const out = feed(['Okay. [CIRCLE:5,6,20:here:screen1][POINT:5,6:here:screen1] This one. [SKETCH:A->B] Like so.']);
  assert.strictEqual(out[1].text, 'This one.');
  assert.deepStrictEqual(out[1].point, { x: 5, y: 6, label: 'here', screen: 1 });
  assert.strictEqual(out[1].marks[0].kind, 'circle');
  assert.strictEqual(out[2].marks[0].kind, 'sketch');
});

test('trailing tag still fires', () => {
  const out = feed(['That is the button. [POINT:5,6:it:screen1]']);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[1], seg('', { x: 5, y: 6, label: 'it', screen: 1 }));
});

test('non-tag brackets are dropped, not stuck', () => {
  assert.deepStrictEqual(feed(['Use [brackets] wisely.']), [seg('Use brackets wisely.')]);
});

test('first chunk breaks early at a clause', () => {
  const p = new StreamParser();
  assert.deepStrictEqual(p.push('Okay so that button up top, '), [seg('Okay so that button up top,')]);
  assert.deepStrictEqual(p.push('is Share, and this one'), []);
});

test('cleanSpeech strips markdown and tags', () => {
  assert.strictEqual(cleanSpeech('**Bold** and `code` # head [BOX:1,2,3,4]'), 'Bold and code head');
});

test('buildUserText includes history and screens', () => {
  const t = buildUserText('what is this', [{ user: 'hi', assistant: 'hello' }], [{ width: 1280, height: 720, hasCursor: true, cursorX: 5, cursorY: 6 }]);
  assert.match(t, /User: hi/);
  assert.match(t, /screen1: 1280x720 px, the user's cursor is here at about \(5, 6\)/);
  assert.match(t, /"what is this"/);
  assert.doesNotMatch(t, /drew/);
});

test('buildUserText describes user ink per screen, before what the user said', () => {
  const t = buildUserText('what is this', [], [
    { width: 2048, height: 857, hasCursor: true, cursorX: 5, cursorY: 6 },
    { width: 1920, height: 1080, hasCursor: false, ink: [{ kind: 'circle', cx: 812, cy: 344, r: 60 }] },
  ]);
  assert.match(t, /screen2: 1920x1080 px\nThe user drew on screen2 while talking: circled around \(812,344\) r≈60\.\n\nThe user just said: "what is this"/);
});

test('SYSTEM_PROMPT explains orange user ink', () => {
  assert.match(SYSTEM_PROMPT, /Orange ink on a screenshot is the USER's own drawing/);
});

test('several POINTs before one sentence: first is the point, the rest become pins in order', () => {
  const out = feed(['Here. [POINT:10,20:One:screen1][POINT:30,40:Two:screen1][POINT:50,60:Three:screen2] These three.']);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[1], seg('These three.', { x: 10, y: 20, label: 'One', screen: 1 }, [
    { kind: 'pin', x: 30, y: 40, label: 'Two', screen: 1 },
    { kind: 'pin', x: 50, y: 60, label: 'Three', screen: 2 },
  ]));
});

test('parseTag reads SPOTLIGHT like BOX and cleanSpeech strips it', () => {
  assert.deepStrictEqual(parseTag('[SPOTLIGHT:10,20,300,400:Filters:screen2]'), { kind: 'spotlight', x1: 10, y1: 20, x2: 300, y2: 400, label: 'Filters', screen: 2 });
  assert.strictEqual(cleanSpeech('Look [SPOTLIGHT:1,2,3,4:here:screen1] here.'), 'Look here.');
});

test('numberSteps numbers targeting visuals in order only when there are two or more', () => {
  const one = [seg('a', { x: 1, y: 1, label: 'p', screen: 1 }, [{ kind: 'highlight', x1: 0, y1: 0, x2: 1, y2: 1 }])];
  assert.deepStrictEqual(numberSteps(one), one);
  const segs = [
    seg('a', { x: 1, y: 1, label: 'p', screen: 1 }, [{ kind: 'pin', x: 2, y: 2 }, { kind: 'highlight', x1: 0, y1: 0, x2: 1, y2: 1 }]),
    seg('b'),
    seg('c', null, [{ kind: 'circle', x: 3, y: 3, r: 4 }, { kind: 'sketch', nodes: ['A'] }, { kind: 'spotlight', x1: 0, y1: 0, x2: 9, y2: 9 }]),
  ];
  const out = numberSteps(segs);
  assert.strictEqual(out[0].point.step, 1);
  assert.deepStrictEqual(out[0].marks.map(m => m.step), [2, undefined]);
  assert.deepStrictEqual(out[2].marks.map(m => m.step), [3, undefined, 4]);
  assert.strictEqual(segs[0].point.step, undefined); // input untouched
});
