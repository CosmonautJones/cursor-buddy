const test = require('node:test');
const assert = require('node:assert');
const { codexStep, modelsStep, createLevelGate, doneButton, showRecheck } = require('../src/onboarding/steps');

test('codexStep maps codex states', () => {
  assert.equal(codexStep({ codex: 'ready' }), 'done');
  for (const c of ['signed-out', 'not-installed', 'error']) assert.equal(codexStep({ codex: c }), 'problem');
  for (const c of ['starting', 'restarting']) assert.equal(codexStep({ codex: c }), 'working');
});

test('modelsStep needs both models', () => {
  assert.equal(modelsStep({ stt: 'ready', tts: 'ready' }), 'done');
  assert.equal(modelsStep({ stt: 'ready', tts: 'downloading' }), 'working');
  assert.equal(modelsStep({ stt: 'error', tts: 'ready' }), 'problem');
});

test('level gate needs a sustained level', () => {
  const g = createLevelGate(0.02, 300);
  assert.equal(g.feed(0.05, 0), false);
  assert.equal(g.feed(0.05, 200), false);
  assert.equal(g.feed(0.001, 250), false); // dip resets
  assert.equal(g.feed(0.05, 300), false);
  assert.equal(g.feed(0.05, 599), false);
  assert.equal(g.feed(0.05, 600), true);
});

test('one bottom button: primary Done when all ready, else a secondary Skip for now', () => {
  assert.deepEqual(doneButton(['done', 'done', 'done', 'done']), { label: 'Done', primary: true });
  assert.deepEqual(doneButton(['done', 'pending', 'done', 'done']), { label: 'Skip for now', primary: false });
  assert.deepEqual(doneButton(['done', 'problem', 'done', 'done']), { label: 'Skip for now', primary: false });
});

test('Recheck shows only under a failed or signed-out Codex step', () => {
  for (const c of ['signed-out', 'not-installed', 'error']) assert.equal(showRecheck({ codex: c }), true, c);
  for (const c of ['ready', 'starting', 'restarting']) assert.equal(showRecheck({ codex: c }), false, c);
});

test('onboarding page: one circular glyph per step, no stale Recheck, meter starts hidden', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'onboarding', 'onboarding.html'), 'utf8');
  assert.equal((html.match(/class="step"/g) || []).length, 4);
  assert.equal((html.match(/class="glyph pending"/g) || []).length, 4);
  assert.match(html, /<button id="recheck"[^>]*hidden/);
  assert.match(html, /<canvas id="meter"[^>]*hidden/);
  assert.match(html, /<button id="done" class="btn secondary large">Skip for now</);
});
