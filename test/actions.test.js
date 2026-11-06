const test = require('node:test');
const assert = require('node:assert');
const { parseKeys, actionPoint, actionLabel, pillText, classifyReply, createActLoop, actGoalText, planGoalText } = require('../src/actions');

test('parseKeys maps names to virtual keys in order', () => {
  assert.deepStrictEqual(parseKeys('ctrl+s'), [0x11, 0x53]);
  assert.deepStrictEqual(parseKeys('Ctrl + Shift + Esc'), [0x11, 0x10, 0x1B]);
  assert.deepStrictEqual(parseKeys('alt+f4'), [0x12, 0x73]);
  assert.deepStrictEqual(parseKeys('win+3'), [0x5B, 0x33]);
  assert.deepStrictEqual(parseKeys('pagedown'), [0x22]);
  assert.deepStrictEqual(parseKeys('enter'), [0x0D]);
});

test('parseKeys rejects unknown names, empty parts and long combos', () => {
  assert.strictEqual(parseKeys('ctrl+banana'), null);
  assert.strictEqual(parseKeys(''), null);
  assert.strictEqual(parseKeys('ctrl+'), null);
  assert.strictEqual(parseKeys('f13'), null);
  assert.strictEqual(parseKeys('ctrl+alt+shift+win+a'), null);
});

// Stub of screen.dipToScreenPoint for displays laid out side by side, each with its own scale.
const stubDip = displays => p => {
  const d = displays.find(d => p.x >= d.bounds.x && p.x < d.bounds.x + d.bounds.width) || displays[0];
  const px = d.physX ?? d.bounds.x;
  return { x: px + (p.x - d.bounds.x) * d.scale, y: (p.y - d.bounds.y) * d.scale };
};

test('actionPoint at scale 1.1: image px -> local DIP -> physical px', () => {
  const display = { id: 1, bounds: { x: 0, y: 0, width: 3128, height: 1310 }, scale: 1.1 };
  const screens = [{ display, width: 2048, height: 857 }];
  const r = actionPoint({ kind: 'click', x: 1024, y: 428.5, screen: 1 }, screens, stubDip([display]));
  assert.strictEqual(r.local.displayId, 1);
  assert.strictEqual(r.local.x, 1564); assert.strictEqual(r.local.y, 655);
  assert.deepStrictEqual(r.physical, { x: 1720, y: 721 }); // 1564*1.1, 655*1.1 (rounded)
});

test('actionPoint on a second display at scale 1.5 adds its origin and no clamp', () => {
  const a = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scale: 1 };
  const b = { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 720 }, scale: 1.5, physX: 1920 };
  const screens = [{ display: a, width: 1920, height: 1080 }, { display: b, width: 1920, height: 1080 }];
  const r = actionPoint({ kind: 'rightclick', x: 1920, y: 0, screen: 2 }, screens, stubDip([a, b]));
  assert.deepStrictEqual(r.local, { displayId: 2, x: 1280, y: 0 }); // the edge itself: mapPoint would clamp to 4 px
  const mid = actionPoint({ kind: 'click', x: 960, y: 540, screen: 2 }, screens, stubDip([a, b]));
  assert.deepStrictEqual(mid.local, { displayId: 2, x: 640, y: 360 });
  assert.deepStrictEqual(mid.physical, { x: 1920 + 960, y: 540 });
});

test('actionPoint: drags map both ends, keyboard actions and off-image points give null', () => {
  const display = { id: 7, bounds: { x: 0, y: 0, width: 1000, height: 500 } };
  const screens = [{ display, width: 2000, height: 1000 }];
  const id = p => p;
  const d = actionPoint({ kind: 'drag', x1: 100, y1: 200, x2: 300, y2: 400, screen: 1 }, screens, id);
  assert.deepStrictEqual(d.physical, { x: 50, y: 100 });
  assert.deepStrictEqual(d.to.physical, { x: 150, y: 200 });
  assert.strictEqual(actionPoint({ kind: 'type', text: 'x' }, screens, id), null);
  assert.strictEqual(actionPoint({ kind: 'click', x: 2100, y: 10 }, screens, id), null);
  assert.strictEqual(actionPoint({ kind: 'click', x: -1, y: 10 }, screens, id), null);
  assert.strictEqual(actionPoint({ kind: 'click', x: 1, y: 1 }, [], id), null);
});

test('actionLabel says what will happen', () => {
  assert.strictEqual(actionLabel({ kind: 'click', label: 'Save' }), 'click Save');
  assert.strictEqual(actionLabel({ kind: 'doubleclick', label: 'report.pdf' }), 'double-click report.pdf');
  assert.strictEqual(actionLabel({ kind: 'rightclick', label: '' }), 'right-click here');
  assert.strictEqual(actionLabel({ kind: 'type', text: 'hello' }), "type 'hello'");
  assert.strictEqual(actionLabel({ kind: 'type', text: 'x'.repeat(45) }), `type '${'x'.repeat(40)}…'`);
  assert.strictEqual(actionLabel({ kind: 'key', keys: 'ctrl+s' }), 'press Ctrl+S');
  assert.strictEqual(actionLabel({ kind: 'key', keys: 'alt+pagedown' }), 'press Alt+PageDown');
  assert.strictEqual(actionLabel({ kind: 'scroll', notches: 3 }), 'scroll down 3');
  assert.strictEqual(actionLabel({ kind: 'scroll', notches: -2 }), 'scroll up 2');
  assert.strictEqual(actionLabel({ kind: 'drag', label: 'Item to Folder' }), 'drag Item to Folder');
});

test('pillText says it like a person, actionLabel is unchanged', () => {
  assert.strictEqual(pillText({ kind: 'click', label: 'Send' }), 'Send');
  assert.strictEqual(pillText({ kind: 'click', label: 'all statuses' }), 'All statuses');
  assert.strictEqual(pillText({ kind: 'click', label: '' }), 'Click here');
  assert.strictEqual(pillText({ kind: 'doubleclick', label: 'report.pdf' }), 'Open report.pdf');
  assert.strictEqual(pillText({ kind: 'rightclick', label: 'the file' }), 'Menu for the file');
  assert.strictEqual(pillText({ kind: 'type', text: 'hello' }), "Type 'hello'");
  assert.strictEqual(pillText({ kind: 'type', text: 'x'.repeat(45) }), `Type '${'x'.repeat(40)}…'`);
  assert.strictEqual(pillText({ kind: 'key', keys: 'ctrl+s' }), 'Press Ctrl+S');
  assert.strictEqual(pillText({ kind: 'scroll', notches: 3 }), 'Scroll down');
  assert.strictEqual(pillText({ kind: 'scroll', notches: -2 }), 'Scroll up');
  assert.strictEqual(pillText({ kind: 'drag', label: 'WO-1044 to Open' }), 'Move WO-1044 to Open');
  assert.strictEqual(pillText({ kind: 'paste', text: 'a' + String.fromCharCode(10) + 'b' }), 'Paste the draft (2 lines)');
  assert.strictEqual(actionLabel({ kind: 'click', label: 'Send' }), 'click Send'); // the log/risk wording stays
});

test('classifyReply: approve, reject or a new request', () => {
  for (const t of ['Yes.', 'yeah', 'Yep!', 'Do it.', 'Go ahead', 'OK', 'okay', 'Sure.', 'confirm', 'Yes, do it.', 'yes please'])
    assert.strictEqual(classifyReply(t), 'approve', t);
  for (const t of ['No.', 'nope', 'Stop!', 'Cancel that', "Don't.", 'Wait.', 'abort', "No, don't do it", 'Wait, no.', 'don’t do it'])
    assert.strictEqual(classifyReply(t), 'reject', t);
  for (const t of ['', 'what is this button for?', 'click the other one instead', 'yes and then also open the settings page please'])
    assert.strictEqual(classifyReply(t), 'other', t);
});

test('classifyReply: no-words, questions and a bare okay with more words never approve', () => {
  for (const t of ['okay wait', 'okay stop', 'ok no', 'yeah no', 'okay, cancel that', "sure, don't", 'okay hold on', 'yes but not that one',
    'okay what does this do', 'okay so which button is it', 'yes?', 'okay great', 'go ahead, how long will it take'])
    assert.notStrictEqual(classifyReply(t), 'approve', t);
  for (const t of ['okay wait', 'okay stop', 'ok no', 'okay hold on']) assert.strictEqual(classifyReply(t), 'reject', t);
  for (const t of ['Okay.', 'okay do it', 'OK, yes.', 'yes go ahead']) assert.strictEqual(classifyReply(t), 'approve', t);
});

const click = { kind: 'click', x: 1, y: 2, label: 'click Save' };

test('act loop: a full multi-step run to done', () => {
  const loop = createActLoop({ maxSteps: 10 });
  assert.strictEqual(loop.state, 'idle');
  assert.ok(loop.dispatch('propose', { action: click, goal: 'save it' }));
  assert.strictEqual(loop.state, 'proposed'); assert.strictEqual(loop.goal, 'save it'); assert.strictEqual(loop.action, click);
  assert.ok(loop.dispatch('spoken')); assert.strictEqual(loop.state, 'awaiting');
  assert.ok(loop.dispatch('approve')); assert.strictEqual(loop.state, 'executing');
  assert.ok(loop.dispatch('executed', { result: 'done' })); assert.strictEqual(loop.state, 'settling');
  assert.deepStrictEqual(loop.steps, [{ label: 'click Save', result: 'done', kind: 'click' }]); // no coordinates
  assert.ok(loop.dispatch('settled')); assert.strictEqual(loop.state, 'observing');
  assert.ok(loop.dispatch('propose', { action: { ...click, label: 'type x' }, goal: 'ignored' }));
  assert.strictEqual(loop.goal, 'save it'); assert.strictEqual(loop.steps.length, 1); // a next step keeps the task
  loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed'); loop.dispatch('settled');
  assert.ok(loop.dispatch('finish')); assert.strictEqual(loop.state, 'done');
  assert.strictEqual(loop.active(), false);
});

test('act loop: an answer without an action ends it; reject cancels; a new propose restarts', () => {
  const loop = createActLoop();
  loop.dispatch('propose', { action: click, goal: 'g' }); loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed'); loop.dispatch('settled');
  assert.ok(loop.dispatch('noAction')); assert.strictEqual(loop.state, 'done');
  assert.ok(loop.dispatch('propose', { action: click, goal: 'g2' }));
  assert.strictEqual(loop.goal, 'g2'); assert.deepStrictEqual(loop.steps, []);
  assert.ok(loop.dispatch('reject')); assert.strictEqual(loop.state, 'aborted'); assert.strictEqual(loop.action, null);
  loop.dispatch('propose', { action: click, goal: 'g3' }); loop.dispatch('spoken');
  assert.ok(loop.dispatch('reject')); assert.strictEqual(loop.state, 'aborted');
});

test('act loop: out-of-order events are ignored (nothing executes before approval)', () => {
  const loop = createActLoop();
  assert.strictEqual(loop.dispatch('approve'), false);
  loop.dispatch('propose', { action: click, goal: 'g' });
  assert.strictEqual(loop.dispatch('approve'), false); // still speaking it
  assert.strictEqual(loop.dispatch('executed'), false);
  assert.strictEqual(loop.state, 'proposed');
  loop.dispatch('spoken');
  assert.strictEqual(loop.dispatch('finish'), false);
  assert.strictEqual(loop.dispatch('propose', { action: click }), false);
  assert.strictEqual(loop.state, 'awaiting');
});

test('act loop: the step cap', () => {
  const loop = createActLoop({ maxSteps: 3 });
  loop.dispatch('propose', { action: click, goal: 'g' });
  for (let i = 1; i <= 3; i++) {
    loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed');
    if (i < 3) { assert.strictEqual(loop.state, 'settling'); loop.dispatch('settled'); loop.dispatch('propose', { action: click }); }
  }
  assert.strictEqual(loop.state, 'capped');
  assert.strictEqual(loop.steps.length, 3);
  assert.strictEqual(loop.active(), false);
});

test('act loop: abort from every active state, not from idle or finished ones', () => {
  const reach = {
    proposed: l => l.dispatch('propose', { action: click, goal: 'g' }),
    awaiting: l => { reach.proposed(l); l.dispatch('spoken'); },
    executing: l => { reach.awaiting(l); l.dispatch('approve'); },
    settling: l => { reach.executing(l); l.dispatch('executed'); },
    observing: l => { reach.settling(l); l.dispatch('settled'); },
  };
  for (const [state, go] of Object.entries(reach)) {
    const loop = createActLoop(); go(loop);
    assert.strictEqual(loop.state, state);
    assert.ok(loop.dispatch('abort'), state);
    assert.strictEqual(loop.state, 'aborted');
    assert.strictEqual(loop.dispatch('approve'), false);
  }
  const idle = createActLoop();
  assert.strictEqual(idle.dispatch('abort'), false);
  assert.strictEqual(idle.state, 'idle');
  const done = createActLoop(); reach.observing(done); done.dispatch('finish');
  assert.strictEqual(done.dispatch('abort'), false);
  assert.strictEqual(done.state, 'done');
});

test('actGoalText lists the goal, done steps and the step count', () => {
  const t = actGoalText('set the filter to Open', [{ label: 'click Filter', result: 'done' }], 10);
  assert.match(t, /Goal \(what the user asked\): "set the filter to Open"/);
  assert.match(t, /1\. click Filter: done/);
  assert.match(t, /Next is step 2 of 10/);
  assert.match(t, /\[DONE:short summary\]/);
});

test('actionLabel for an agent task names the folder, and a task has no screen point', () => {
  assert.strictEqual(actionLabel({ kind: 'task', title: 'rename photos', folder: 'D:\\Pictures\\Trip\\' }), 'start agent: rename photos · in Trip');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'rename photos' }), 'start agent: rename photos');
  assert.strictEqual(actionPoint({ kind: 'task', title: 'x' }, [{ width: 10, height: 10, display: { id: 1, bounds: { x: 0, y: 0, width: 10, height: 10 } } }], p => p), null);
});

test('an approved plan is stored on the loop, not counted as a step; STEP numbers track lastStep', () => {
  const loop = createActLoop({ maxSteps: 10 });
  const plan = { kind: 'plan', title: 'Filter to Open', steps: ['Open the filter', 'Choose Open'] };
  loop.dispatch('propose', { action: plan, goal: 'set the filter to Open' }); loop.dispatch('spoken'); loop.dispatch('approve');
  loop.dispatch('executed', { result: 'plan approved' });
  assert.deepStrictEqual(loop.plan, { title: 'Filter to Open', steps: ['Open the filter', 'Choose Open'] });
  assert.deepStrictEqual([loop.steps.length, loop.lastStep, loop.state], [0, 0, 'settling']);
  loop.dispatch('settled');
  loop.dispatch('propose', { action: { kind: 'click', label: 'click Filter', step: { n: 1, total: 2 } } }); loop.dispatch('spoken'); loop.dispatch('approve');
  loop.dispatch('executed');
  assert.deepStrictEqual([loop.steps.length, loop.lastStep, loop.goal], [1, 1, 'set the filter to Open']);
  assert.ok(loop.plan);
  loop.dispatch('settled'); loop.dispatch('finish');
  loop.dispatch('propose', { action: { kind: 'click', label: 'x' }, goal: 'new goal' }); // a new loop forgets the plan
  assert.deepStrictEqual([loop.plan, loop.lastStep, loop.steps.length], [null, 0, 0]);
});

test('a level switch is approved like an action but is not a step', () => {
  const loop = createActLoop();
  loop.dispatch('propose', { action: { kind: 'level', to: 'auto', name: 'Autopilot' } }); loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed');
  assert.deepStrictEqual([loop.steps.length, loop.state], [0, 'settling']);
});

test('labels for a plan and a level switch', () => {
  assert.strictEqual(actionLabel({ kind: 'plan', title: 'Filter to Open', steps: ['a', 'b'] }), 'run plan: Filter to Open (2 steps)');
  assert.strictEqual(actionLabel({ kind: 'plan', title: '', steps: ['a'] }), 'run plan: this task (1 step)');
  assert.strictEqual(actionLabel({ kind: 'level', to: 'auto', name: 'Autopilot' }), 'switch to Autopilot');
});

test('actGoalText with an approved plan asks for STEP tags; planGoalText asks for a PLAN and no action', () => {
  const t = actGoalText('set the filter to Open', [], 10, { title: 'Filter', steps: ['Open the filter', 'Choose Open'] });
  assert.match(t, /Approved plan \(the user approved all of it once\): Filter\n1\/2\. Open the filter\n2\/2\. Choose Open/);
  assert.match(t, /\[STEP:k\/n:title\]/);
  assert.doesNotMatch(actGoalText('x', [], 10), /STEP|Approved plan/);
  const p = planGoalText('set the filter to Open');
  assert.match(p, /^Goal \(what the user asked\): "set the filter to Open"\n/);
  assert.match(p, /\[PLAN:Goal\|step one\|step two\|\.\.\.\] with 1 to 10/);
  assert.match(p, /No action tag yet/);
});

test('actionLabel: paste and copy count lines', () => {
  assert.strictEqual(actionLabel({ kind: 'paste', text: 'Hi\nthere\n' }), 'paste the draft (2 lines)');
  assert.strictEqual(actionLabel({ kind: 'copy', text: 'one' }), 'copy the result (1 line)');
});

test('act loop: escalateNext is a flag main sets; a new loop clears it, the next step keeps it', () => {
  const loop = createActLoop();
  assert.strictEqual(loop.escalateNext, false);
  loop.dispatch('propose', { action: { kind: 'click', label: 'Save' }, goal: 'g' });
  loop.escalateNext = true;
  loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed', { result: 'failed: helper error' }); loop.dispatch('settled');
  assert.deepStrictEqual(loop.steps, [{ label: 'Save', result: 'failed: helper error', kind: 'click' }]);
  loop.dispatch('propose', { action: { kind: 'click', label: 'Save' } }); // from observing: same loop
  assert.strictEqual(loop.escalateNext, true);
  loop.dispatch('abort');
  loop.dispatch('propose', { action: { kind: 'click', label: 'Open' }, goal: 'new' });
  assert.strictEqual(loop.escalateNext, false);
});

test('actionLabel: the deep tier shows on an agent approval, other tiers do not', () => {
  assert.strictEqual(actionLabel({ kind: 'task', title: 'Refactor parser', tier: 'deep', folder: 'D:/w/proj' }), 'start agent: Refactor parser · deep · in proj');
  assert.strictEqual(actionLabel({ kind: 'task', title: 'Rename files', tier: 'quick' }), 'start agent: Rename files');
});

const { fireAt } = require('../src/actions');
test('fireAt: an unasked action fires as its phrase starts, after the buddy settles', () => {
  assert.strictEqual(fireAt({ speechStartedAt: 2000, arrivedAt: 1000 }), 2000); // speech is the later one
  assert.strictEqual(fireAt({ speechStartedAt: 1000, arrivedAt: 950 }), 1100); // a beat after arrival
  assert.strictEqual(fireAt({ speechStartedAt: null, arrivedAt: 1000 }), null); // speech has not started
  assert.strictEqual(fireAt({ speechStartedAt: 1000, arrivedAt: null }), null); // still flying
  assert.strictEqual(fireAt({ speechStartedAt: 1000, arrivedAt: 1000, voice: true }), 1150);
});
test('fireAt: with no voice (Focus) it waits only for the flight', () => {
  assert.strictEqual(fireAt({ speechStartedAt: null, arrivedAt: 1000, voice: false }), 1400);
  assert.strictEqual(fireAt({ speechStartedAt: 5000, arrivedAt: 1000, voice: false }), 1400);
  assert.strictEqual(fireAt({ speechStartedAt: 5000, arrivedAt: null, voice: false }), null);
});

test('act loop steps keep kind, short typed text and keys, never coordinates or secrets (SPEC §11.5)', () => {
  const loop = createActLoop({ maxSteps: 10 });
  const step = a => { loop.dispatch('propose', { action: a, goal: 'g' }); loop.dispatch('spoken'); loop.dispatch('approve'); loop.dispatch('executed'); loop.dispatch('settled'); };
  step({ kind: 'type', text: 'hello', label: "type 'hello'" });
  step({ kind: 'type', text: 'y'.repeat(61), label: 'type long' });
  step({ kind: 'type', text: 'password: hunter2hunter2', label: 'type pw' });
  step({ kind: 'key', keys: 'ctrl+s', vks: [17, 83], label: 'press Ctrl+S' });
  step({ kind: 'drag', x1: 1, y1: 2, x2: 3, y2: 4, label: 'drag it' });
  assert.deepStrictEqual(loop.steps, [
    { label: "type 'hello'", result: 'done', kind: 'type', text: 'hello' },
    { label: 'type long', result: 'done', kind: 'type', text: '' },
    { label: 'type pw', result: 'done', kind: 'type', text: '' },
    { label: 'press Ctrl+S', result: 'done', kind: 'key', keys: 'ctrl+s' },
    { label: 'drag it', result: 'done', kind: 'drag' }]);
});

test('execution speech is quiet for automatic tasks, but questions and approval modes keep speaking', () => {
  const { holdActionSpeech } = require('../src/actions');
  for (const text of ['Type the prompt into the box', 'Can you fill this in for me?', 'I need you to open the settings', 'Please set the filter to Open', 'Create a prompt and paste it here']) {
    assert.equal(holdActionSpeech(text, 'answer', 'auto'), true, text);
  }
  assert.equal(holdActionSpeech('next step', 'act', 'plan'), true);
  assert.equal(holdActionSpeech('How do I type into this?', 'answer', 'auto'), false);
  assert.equal(holdActionSpeech('What does this error mean?', 'answer', 'auto'), false);
  assert.equal(holdActionSpeech('Type it', 'answer', 'ask'), false);
  assert.equal(holdActionSpeech('Type it', 'answer', 'look'), false);
});
