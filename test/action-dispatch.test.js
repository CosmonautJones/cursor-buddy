const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createActLoop, fireAt } = require('../src/actions');
const { typeRefusal } = require('../src/policy');

// Exercise the actual main-process handlers with fake clocks/input, never desktop input.
const source = fs.readFileSync(require.resolve('../src/main'), 'utf8');
function handler(name, env) {
  const start = source.indexOf(`function ${name}(`), end = source.indexOf('\n}', start) + 2;
  return vm.runInNewContext(`(${source.slice(start - (source.slice(start - 6, start) === 'async ' ? 6 : 0), end)})`, env);
}
test('automatic dispatch starts during speech, while asked actions and cancelled timers do nothing', () => {
  const act = createActLoop();
  const a = { kind: 'type', text: 'hello', decision: 'run-shown', arrivedAt: 1000, spokenAt: 1000 };
  act.dispatch('propose', { action: a, goal: 'type hello' });
  const timers = [], fired = [];
  const env = { act, actTimer: null, fireAt, store: { get: () => ({ mode: 'buddy' }) }, modeFor: () => ({ voice: true }), Date: { now: () => 1000 }, clearTimeout: () => {}, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return 1; }, approveAction: by => fired.push(by) };
  const maybeFire = handler('maybeFire', env);
  maybeFire();
  assert.equal(timers[0].ms, 150);
  timers[0].fn();
  assert.deepEqual(fired, ['auto']); // no speech-done event occurred
  a.decision = 'ask'; maybeFire();
  assert.equal(timers.length, 1);
  a.decision = 'run-shown'; maybeFire(); act.dispatch('abort'); timers[1].fn();
  assert.equal(fired.length, 1);
});

test('typing cancelled during the async focus check never reaches the input helper', async () => {
  const act = createActLoop(), a = { kind: 'type', text: 'hello', label: 'type hello' };
  act.dispatch('propose', { action: a, goal: 'type hello' }); act.dispatch('approve');
  let resolveFocus, typed = false;
  const env = { act, turnSeq: 1, FOCUS_MS: 1000, input: { focus: () => new Promise(r => { resolveFocus = r; }), type: () => { typed = true; } }, typeRefusal, log: () => {} };
  const typing = handler('guardedType', env)(a);
  act.dispatch('abort'); resolveFocus({ isPassword: false });
  await assert.rejects(typing, /action cancelled/);
  assert.equal(typed, false);
});

test('the next action step waits for model completion; cancellation prevents another capture', async () => {
  for (const cancelled of [false, true]) {
    const act = createActLoop(), a = { kind: 'click', label: 'click prompt', decision: 'run-shown' };
    act.dispatch('propose', { action: a, goal: 'type prompt' });
    let finish, executed = 0, captures = 0, next = 0;
    const completion = new Promise(r => { finish = r; });
    const noop = () => {};
    const env = { act, turnSeq: 1, modelTurns: new Map([[1, completion]]), clearTimeout: noop, actTimer: null, shortcut: noop, toOverlays: noop, setInk: noop, marksKept: false, audit: noop, store: { get: () => ({ access: 'auto' }) }, setMode: noop, runAction: async () => { executed++; }, META_KINDS: new Set(['plan', 'level']), sessionCount: noop, sleep: async () => {}, SETTLE_MS: 0, captureScreens: async () => { captures++; return []; }, routeTurn: () => 'talk', runTurn: async () => { next++; }, actGoalText: () => 'next', ACT_MAX: 10, log: noop };
    const running = handler('approveAction', env)('auto');
    await Promise.resolve(); await Promise.resolve();
    assert.equal(executed, 1); assert.equal(captures, 0);
    if (cancelled) act.dispatch('abort');
    finish(); await running;
    assert.equal(captures, cancelled ? 0 : 1);
    assert.equal(next, cancelled ? 0 : 1);
  }
});

test('quiet action delivery bypasses TTS even if the model includes narration', () => {
  const proposed = [], spoken = [];
  const deliver = handler('deliverSegment', { proposeAction: a => proposed.push(a), toEngine: (channel, segment) => spoken.push(segment) });
  const action = { kind: 'type', text: 'hello' };
  deliver({ text: 'Now I will type hello.', action, marks: [] }, true);
  assert.deepEqual(proposed, [action]);
  assert.deepEqual(spoken, []);
  deliver({ text: 'Opening it first.', marks: [] }, true);
  assert.equal(spoken.length, 0);
  deliver({ text: 'Ready to send?', action: { kind: 'click', risky: true }, marks: [] });
  assert.equal(spoken[0].text, 'Ready to send?');
  deliver({ text: 'Finished.', marks: [] });
  assert.equal(spoken[1].text, 'Finished.');
});

test('quiet execution uses the same approval policy as action execution', () => {
  const { executionDecision } = require('../src/policy');
  const action = { kind: 'click', label: 'Prompt field', step: { n: 1 } };
  assert.equal(executionDecision(action, 'auto').decision, 'run-shown');
  assert.equal(executionDecision(action, 'plan', { plan: { steps: ['Focus field'] }, lastStep: 0 }).decision, 'run-shown');
  for (const [a, level] of [[action, 'ask'], [action, 'plan'], [{ ...action, label: 'Send' }, 'auto'], [{ kind: 'plan' }, 'auto']]) {
    assert.equal(executionDecision(a, level).decision, 'ask');
  }
  assert.equal(executionDecision(action, 'look').decision, 'block');
  assert.equal(executionDecision(action, 'plan', { state: 'done', plan: { steps: ['Focus field'] }, lastStep: 0 }).decision, 'ask');
});
