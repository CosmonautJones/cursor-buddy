const test = require('node:test');
const assert = require('node:assert');
const { codexStep, modelsStep, createLevelGate, doneLabel } = require('../src/onboarding/steps');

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

test('done label', () => {
  assert.equal(doneLabel(['done', 'done', 'done', 'done']), 'Finish');
  assert.equal(doneLabel(['done', 'pending', 'done', 'done']), 'Skip for now');
});
