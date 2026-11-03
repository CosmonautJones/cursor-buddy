const test = require('node:test');
const assert = require('node:assert');
const { hintFor, micHint, turnFailureHint } = require('../src/status');

const ready = { codex: 'ready', codexDetail: 'gpt', stt: 'ready', tts: 'ready', sttPct: 100, ttsPct: 100, device: 'webgpu' };
const hint = patch => hintFor({ ...ready, ...patch }, {});

test('hintFor: empty when everything is ready', () => assert.strictEqual(hint({}), ''));

test('hintFor: codex states', () => {
  assert.strictEqual(hint({ codex: 'not-installed' }), "Codex isn't installed: tray > Setup");
  assert.strictEqual(hint({ codex: 'signed-out' }), 'sign in to Codex: tray > Setup');
  assert.strictEqual(hint({ codex: 'restarting' }), 'reconnecting to Codex…');
  assert.strictEqual(hint({ codex: 'starting' }), 'reconnecting to Codex…');
});

test('hintFor: codex problems win over speech warm-up', () => {
  assert.strictEqual(hint({ codex: 'signed-out', stt: 'downloading', sttPct: 10 }), 'sign in to Codex: tray > Setup');
});

test('hintFor: speech models', () => {
  assert.strictEqual(hint({ stt: 'downloading', sttPct: 42 }), 'warming up ears 42%');
  assert.strictEqual(hint({ tts: 'downloading', ttsPct: 42 }), 'warming up voice 42%');
  assert.strictEqual(hint({ stt: 'loading', sttPct: 0 }), 'warming up ears 0%');
  assert.strictEqual(hint({ tts: 'error' }), 'speech model failed: tray > Open log');
  assert.strictEqual(hint({ stt: 'error', tts: 'downloading' }), 'speech model failed: tray > Open log');
});

test('micHint tells blocked and missing mics apart', () => {
  assert.strictEqual(micHint('NotAllowedError'), 'mic blocked: Windows Settings > Privacy > Microphone');
  assert.strictEqual(micHint('NotFoundError'), 'no microphone found');
  assert.strictEqual(micHint('NotReadableError'), '');
});

test('turnFailureHint gives a short reason', () => {
  assert.match(turnFailureHint({ code: 'NOT_SIGNED_IN', message: 'x' }), /signed out/);
  assert.match(turnFailureHint({ info: 'unauthorized', message: 'x' }), /signed out/);
  assert.match(turnFailureHint({ info: 'usageLimitExceeded', message: 'x' }), /rate limited/);
  assert.match(turnFailureHint({ message: "You've hit your usage limit" }), /rate limited/);
  assert.match(turnFailureHint({ code: 'TIMEOUT', message: 'turn/start timed out' }), /timed out/);
  assert.strictEqual(turnFailureHint(new Error('boom')), 'Codex error, see tray > Open log');
});
