const test = require('node:test');
const assert = require('node:assert');
const { teachIntent, isHowTo, teachCommand, createLesson, frameDiff, grayscale, shouldAutoCheck, lessonText } = require('../src/teach');

test('teachIntent finds the goal and strips the trigger', () => {
  assert.strictEqual(teachIntent('Teach me how to show only open work orders.'), 'show only open work orders');
  assert.strictEqual(teachIntent('teach me to make a pivot table'), 'make a pivot table');
  assert.strictEqual(teachIntent('Can you show me the best way to rename these layers?'), 'rename these layers');
  assert.strictEqual(teachIntent('walk me through setting up a VPN'), 'setting up a VPN');
  assert.strictEqual(teachIntent('Walk me through how to export a PDF'), 'export a PDF');
  assert.strictEqual(teachIntent('How do I freeze the top row, step by step?'), 'freeze the top row');
  assert.strictEqual(teachIntent('how do I add a chart step-by-step'), 'add a chart');
});

test('teachIntent ignores ordinary questions', () => {
  assert.strictEqual(teachIntent('how do I freeze the top row?'), null);
  assert.strictEqual(teachIntent('what is this button'), null);
  assert.strictEqual(teachIntent('teach me'), null);
  assert.strictEqual(teachIntent(''), null);
  assert.strictEqual(teachIntent(undefined), null);
});

test('isHowTo spots how-to questions', () => {
  assert.ok(isHowTo('How do I freeze the top row?'));
  assert.ok(isHowTo('how can I export this'));
  assert.ok(isHowTo('not sure how to merge these'));
  assert.ok(!isHowTo('what does this button do'));
});

test('teachCommand maps short lesson phrases', () => {
  for (const t of ['done', 'Done.', 'next', 'I did it!', 'finished', 'okay, done', "I'm done", 'next step']) assert.strictEqual(teachCommand(t), 'check', t);
  for (const t of ['skip', 'Skip this step.', 'skip it please']) assert.strictEqual(teachCommand(t), 'skip', t);
  for (const t of ['back', 'Go back.', 'previous', 'previous step']) assert.strictEqual(teachCommand(t), 'back', t);
  for (const t of ['stop teaching', 'Exit lesson.', 'stop', 'okay stop']) assert.strictEqual(teachCommand(t), 'stop', t);
  for (const t of ['do it', 'Can you do this step?', 'do this one for me', 'could you do it for me', 'you do it']) assert.strictEqual(teachCommand(t), 'doStep', t);
});

test('teachCommand treats everything else as a question', () => {
  for (const t of ['why does that matter?', 'how do I know when it is done', 'what does the status column mean', 'go back to the start of the video', '', 'yes']) {
    assert.strictEqual(teachCommand(t), 'question', t);
  }
});

test('teachCommand: a plain yes after offering to do the step means doStep', () => {
  assert.strictEqual(teachCommand('yes please', { offered: true }), 'doStep');
  assert.strictEqual(teachCommand('Sure.', { offered: true }), 'doStep');
  assert.strictEqual(teachCommand('sure', { offered: false }), 'question');
});

const planned = (n = 3) => {
  const l = createLesson();
  l.dispatch('start', { goal: 'show open orders' });
  l.dispatch('plan', { title: 'Filter', steps: Array.from({ length: n }, (_, i) => `step ${i + 1}`) });
  return l;
};

test('lesson: start asks for a plan, plan moves to coaching step 1', () => {
  const l = createLesson();
  assert.strictEqual(l.state, 'off');
  assert.strictEqual(l.active(), false);
  assert.deepStrictEqual(l.dispatch('start', { goal: 'g' }), { state: 'planning', effects: ['askPlan'] });
  assert.strictEqual(l.active(), true);
  assert.strictEqual(l.dispatch('plan', { steps: [] }), null, 'an empty plan is not a plan');
  assert.deepStrictEqual(l.dispatch('plan', { title: 'T', steps: ['a', ' b ', ''] }), { state: 'coaching', effects: [] });
  assert.deepStrictEqual(l.steps, ['a', 'b']);
  assert.strictEqual(l.step, 0);
  assert.strictEqual(l.title, 'T');
  assert.strictEqual(l.dispatch('start', {}), null, 'start needs a goal');
});

test('lesson: plans are capped at 8 steps', () => {
  const l = planned(12);
  assert.strictEqual(l.steps.length, 8);
});

test('lesson: coached is only accepted while coaching', () => {
  const l = createLesson();
  assert.strictEqual(l.dispatch('coached'), null);
  l.dispatch('start', { goal: 'g' });
  assert.strictEqual(l.dispatch('coached'), null);
  l.dispatch('plan', { steps: ['a'] });
  assert.deepStrictEqual(l.dispatch('coached'), { state: 'coaching', effects: [] });
});

test('lesson: check -> pass advances, pass on the last step celebrates', () => {
  const l = planned(2);
  assert.deepStrictEqual(l.dispatch('check', { trigger: 'voice' }), { state: 'checking', effects: ['askCheck'] });
  assert.strictEqual(l.checks, 1);
  assert.strictEqual(l.dispatch('check'), null, 'already checking');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'pass' }), { state: 'coaching', effects: [] });
  assert.strictEqual(l.step, 1);
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'pass' }), { state: 'done', effects: ['celebrate'] });
  assert.strictEqual(l.active(), false);
  assert.strictEqual(l.dispatch('check'), null);
});

test('lesson: second fail in a row offers to do the step; fails reset on advance', () => {
  const l = planned(3);
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'fail', hint: 'pick Open' }), { state: 'coaching', effects: ['speakHint'] });
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'unsure' }), { state: 'coaching', effects: [] });
  assert.strictEqual(l.fails, 1, 'unsure leaves the count alone');
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'fail' }), { state: 'coaching', effects: ['speakHint', 'offerDo'] });
  assert.strictEqual(l.fails, 2);
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('verdict', { result: 'fail' }), { state: 'coaching', effects: ['speakHint'] }, 'offered once');
  l.dispatch('check');
  l.dispatch('verdict', { result: 'pass' });
  assert.strictEqual(l.step, 1);
  assert.strictEqual(l.fails, 0);
  l.dispatch('check'); l.dispatch('verdict', { result: 'fail' });
  l.dispatch('skip');
  assert.strictEqual(l.fails, 0, 'skip resets too');
});

test('lesson: verdict outside checking is ignored', () => {
  const l = planned();
  assert.strictEqual(l.dispatch('verdict', { result: 'pass' }), null);
  assert.strictEqual(l.step, 0);
});

test('lesson: skip advances and re-coaches; skip on the last step finishes', () => {
  const l = planned(2);
  assert.deepStrictEqual(l.dispatch('skip'), { state: 'coaching', effects: ['askCoach'] });
  assert.strictEqual(l.step, 1);
  assert.deepStrictEqual(l.dispatch('skip'), { state: 'done', effects: [] });
  assert.strictEqual(l.dispatch('skip'), null);
});

test('lesson: skip works while a check is in flight', () => {
  const l = planned(3);
  l.dispatch('check');
  assert.deepStrictEqual(l.dispatch('skip'), { state: 'coaching', effects: ['askCoach'] });
  assert.strictEqual(l.step, 1);
});

test('lesson: back goes one step back, and stays on step 1', () => {
  const l = planned(3);
  l.dispatch('skip'); l.dispatch('skip');
  assert.strictEqual(l.step, 2);
  assert.deepStrictEqual(l.dispatch('back'), { state: 'coaching', effects: ['askCoach'] });
  assert.strictEqual(l.step, 1);
  l.dispatch('back');
  assert.deepStrictEqual(l.dispatch('back'), { state: 'coaching', effects: ['askCoach'] });
  assert.strictEqual(l.step, 0);
  assert.strictEqual(createLesson().dispatch('back'), null);
});

test('lesson: doStep runs the act loop, then actionDone checks and actionCancelled returns to coaching', () => {
  const l = planned(2);
  assert.deepStrictEqual(l.dispatch('doStep'), { state: 'doing', effects: ['startAct'] });
  assert.strictEqual(l.dispatch('check'), null, 'no checks while Buddy acts');
  assert.strictEqual(l.dispatch('doStep'), null);
  assert.deepStrictEqual(l.dispatch('actionDone'), { state: 'checking', effects: ['askCheck'] });
  assert.strictEqual(l.checks, 1);
  l.dispatch('verdict', { result: 'fail' });
  l.dispatch('doStep');
  assert.deepStrictEqual(l.dispatch('actionCancelled'), { state: 'coaching', effects: [] });
  assert.strictEqual(l.dispatch('actionDone'), null);
  assert.strictEqual(l.dispatch('actionCancelled'), null);
});

test('lesson: stop from every state clears everything', () => {
  const states = {
    planning: () => { const l = createLesson(); l.dispatch('start', { goal: 'g' }); return l; },
    coaching: () => planned(),
    checking: () => { const l = planned(); l.dispatch('check'); return l; },
    doing: () => { const l = planned(); l.dispatch('doStep'); return l; },
    done: () => { const l = planned(1); l.dispatch('skip'); return l; },
  };
  for (const [name, make] of Object.entries(states)) {
    const l = make();
    assert.strictEqual(l.state, name);
    assert.deepStrictEqual(l.dispatch('stop'), { state: 'off', effects: [] }, name);
    assert.deepStrictEqual([l.goal, l.steps, l.step, l.fails, l.checks], ['', [], 0, 0, 0]);
  }
  assert.strictEqual(createLesson().dispatch('stop'), null);
});

test('lesson: a new start replaces the current lesson', () => {
  const l = planned(3);
  l.dispatch('skip');
  assert.deepStrictEqual(l.dispatch('start', { goal: 'other' }), { state: 'planning', effects: ['askPlan'] });
  assert.strictEqual(l.step, 0);
  assert.deepStrictEqual(l.steps, []);
  assert.strictEqual(l.dispatch('nonsense'), null);
});

test('frameDiff is the mean absolute difference', () => {
  assert.strictEqual(frameDiff(new Uint8Array([0, 0, 0, 0]), new Uint8Array([0, 0, 0, 0])), 0);
  assert.strictEqual(frameDiff(new Uint8Array([0, 10, 20, 30]), new Uint8Array([10, 0, 20, 70])), 15);
  assert.strictEqual(frameDiff(new Uint8Array([255]), new Uint8Array([0])), 255);
  assert.strictEqual(frameDiff(new Uint8Array(3), new Uint8Array(4)), 255, 'a size change counts as changed');
  assert.strictEqual(frameDiff(null, new Uint8Array(4)), 255);
});

test('grayscale converts BGRA to luma', () => {
  const g = grayscale(Buffer.from([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 255, 255]));
  assert.deepStrictEqual([...g], [0, 255, 76]);
});

test('shouldAutoCheck gates the gentle auto-check', () => {
  const ok = { now: 100_000, lastCheckAt: 80_000, changedAt: 90_000, stillMs: 2000, checks: 3, speaking: false, listening: false, state: 'coaching' };
  assert.strictEqual(shouldAutoCheck(ok), true);
  assert.strictEqual(shouldAutoCheck({ ...ok, state: 'checking' }), false);
  assert.strictEqual(shouldAutoCheck({ ...ok, state: 'doing' }), false);
  assert.strictEqual(shouldAutoCheck({ ...ok, speaking: true }), false);
  assert.strictEqual(shouldAutoCheck({ ...ok, listening: true }), false);
  assert.strictEqual(shouldAutoCheck({ ...ok, lastCheckAt: 86_000, changedAt: 90_000 }), false, 'under 15 s since the last check');
  assert.strictEqual(shouldAutoCheck({ ...ok, changedAt: null }), false, 'nothing changed');
  assert.strictEqual(shouldAutoCheck({ ...ok, changedAt: 70_000 }), false, 'changed before the last check');
  assert.strictEqual(shouldAutoCheck({ ...ok, stillMs: 1999 }), false, 'still moving');
  assert.strictEqual(shouldAutoCheck({ ...ok, checks: 30 }), false, 'check budget spent');
  assert.strictEqual(shouldAutoCheck({ ...ok, checks: 29 }), true);
});

test('lessonText shows the goal, the ticked plan and the current step', () => {
  assert.strictEqual(lessonText({ goal: 'g' }), 'Lesson goal: "g"\nNo plan yet.');
  assert.strictEqual(lessonText({ goal: 'show open orders', steps: ['Open the filter', 'Choose Open', 'Check the list'], step: 1 }), [
    'Lesson goal: "show open orders"', 'Plan:', '✓ 1. Open the filter', '→ 2. Choose Open', '  3. Check the list', 'Current step: 2 of 3: Choose Open',
  ].join('\n'));
});
