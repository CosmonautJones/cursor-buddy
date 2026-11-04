const test = require('node:test');
const assert = require('node:assert');
const { MODES, MODE_IDS, modeFor, modeCommand } = require('../src/modes');

test('four presets with the same shape', () => {
  assert.deepStrictEqual(MODE_IDS, ['buddy', 'learner', 'dev', 'focus']);
  for (const m of Object.values(MODES)) {
    assert.deepStrictEqual(Object.keys(m).sort(), ['badge', 'boardVisible', 'id', 'keepMarks', 'lessonOnHowTo', 'maxTasks', 'motion', 'name', 'styleLine', 'voice'].sort());
    assert.match(m.badge, /^[A-Z]$/);
    assert.ok(m.styleLine.length > 10 && !m.styleLine.includes('\n'));
  }
  assert.deepStrictEqual(MODE_IDS.map(id => MODES[id].badge), ['B', 'L', 'D', 'F']);
});

test('preset behaviour switches', () => {
  assert.strictEqual(MODES.learner.lessonOnHowTo, true);
  assert.strictEqual(MODES.buddy.lessonOnHowTo, false);
  assert.strictEqual(MODES.focus.voice, false);
  assert.strictEqual(MODES.focus.motion, 'minimal');
  assert.strictEqual(MODES.dev.maxTasks, 3);
  assert.strictEqual(MODES.dev.boardVisible, true);
  assert.deepStrictEqual(MODE_IDS.filter(id => MODES[id].keepMarks), ['learner'], 'only Learner keeps drawings up');
  assert.strictEqual(modeFor('nope'), MODES.buddy);
  assert.strictEqual(modeFor('dev'), MODES.dev);
});

test('modeCommand: spoken mode switches', () => {
  const cases = {
    'switch to dev mode': 'dev', 'dev mode': 'dev', 'agent mode please': 'dev', 'learner mode': 'learner', 'switch to teach mode': 'learner',
    'focus mode': 'focus', 'quiet mode': 'focus', 'go to meeting mode': 'focus', 'normal mode': 'buddy', 'back to buddy mode': 'buddy',
    'switch back to normal': 'buddy', 'okay buddy mode': 'buddy',
  };
  for (const [text, want] of Object.entries(cases)) assert.strictEqual(modeCommand(text), want, text);
  for (const text of ['dev', 'focus', 'what is focus mode in windows and how do I use it', 'switch to autopilot', 'teach me how to do this', ''])
    assert.strictEqual(modeCommand(text), null, text);
});
