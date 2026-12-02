const test = require('node:test');
const assert = require('node:assert');
const { hintFor, micHint, turnFailureHint } = require('../src/status');

const ready = { codex: 'ready', codexDetail: 'gpt', stt: 'ready', tts: 'ready', sttPct: 100, ttsPct: 100, device: 'webgpu' };
const hint = patch => hintFor({ ...ready, ...patch }, {});

test('hintFor: empty when everything is ready', () => assert.strictEqual(hint({}), ''));

test('hintFor: codex states', () => {
  assert.strictEqual(hint({ codex: 'not-installed' }), "Codex isn't installed. Open Setup in the tray.");
  assert.strictEqual(hint({ codex: 'signed-out' }), 'Sign in to Codex from Setup in the tray.');
  assert.strictEqual(hint({ codex: 'restarting' }), 'Reconnecting to Codex…');
  assert.strictEqual(hint({ codex: 'starting' }), 'Starting Codex…');
});

test('hintFor: codex problems win over speech warm-up', () => {
  assert.strictEqual(hint({ codex: 'signed-out', stt: 'downloading', sttPct: 10 }), 'Sign in to Codex from Setup in the tray.');
});

test('hintFor: speech models', () => {
  assert.strictEqual(hint({ stt: 'downloading', sttPct: 42 }), 'Still waking up… 42%');
  assert.strictEqual(hint({ tts: 'downloading', ttsPct: 42 }), 'Still waking up… 42%');
  assert.strictEqual(hint({ stt: 'loading', sttPct: 0 }), 'Still waking up… 0%');
  assert.strictEqual(hint({ tts: 'error' }), "My speech model didn't load. Retry in Setup.");
  assert.strictEqual(hint({ stt: 'error', tts: 'downloading' }), "My speech model didn't load. Retry in Setup.");
});

test('micHint tells blocked and missing mics apart', () => {
  assert.strictEqual(micHint('NotAllowedError'), 'Windows is blocking the mic (Privacy settings).');
  assert.strictEqual(micHint('NotFoundError'), "I can't find a microphone.");
  assert.strictEqual(micHint('NotReadableError'), '');
});

test('turnFailureHint gives a short reason', () => {
  assert.match(turnFailureHint({ code: 'NOT_SIGNED_IN', message: 'x' }), /signed out/);
  assert.match(turnFailureHint({ info: 'unauthorized', message: 'x' }), /signed out/);
  assert.match(turnFailureHint({ info: 'usageLimitExceeded', message: 'x' }), /rate limited/);
  assert.match(turnFailureHint({ message: "You've hit your usage limit" }), /rate limited/);
  assert.match(turnFailureHint({ code: 'TIMEOUT', message: 'turn/start timed out' }), /took too long/);
  assert.strictEqual(turnFailureHint(new Error('boom')), 'Something went wrong. The log has details.');
});

const { usageLine, panelBounds } = require('../src/status');

test('usageLine: formats plan usage, empty when unknown', () => {
  const r = { rateLimits: { planType: 'pro', primary: { usedPercent: 12, windowDurationMins: 300 }, secondary: { usedPercent: 40, windowDurationMins: 10080 } } };
  assert.strictEqual(usageLine(r), 'Pro plan: 12% of 5h, 40% of week');
  assert.strictEqual(usageLine({ rateLimitsByLimitId: { codex: { primary: { usedPercent: 3, windowDurationMins: 1440 } } } }), '3% of 1d');
  assert.strictEqual(usageLine(null), '');
  assert.strictEqual(usageLine({ rateLimits: { planType: 'plus', primary: null } }), '');
});

test('panelBounds: above a bottom tray, clamped to the work area', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepStrictEqual(panelBounds({ x: 1800, y: 1044, width: 24, height: 32 }, area, 380, 600), { x: 1532, y: 432, width: 380, height: 600 });
  assert.deepStrictEqual(panelBounds({ x: 900, y: 0, width: 24, height: 24 }, { x: 0, y: 30, width: 1920, height: 1050 }, 380, 600), { x: 722, y: 38, width: 380, height: 600 });
  assert.deepStrictEqual(panelBounds({ x: 0, y: 0, width: 0, height: 0 }, area, 380, 600), { x: 1532, y: 432, width: 380, height: 600 });
});

const { trayStatus, windowMaterial } = require('../src/status');

test('trayStatus: a short sentence-case header word', () => {
  assert.strictEqual(trayStatus(ready), 'Ready');
  assert.strictEqual(trayStatus(ready, 1), '1 agent running');
  assert.strictEqual(trayStatus(ready, 2), '2 agents running');
  assert.strictEqual(trayStatus({ ...ready, codex: 'signed-out' }, 2), 'Signed out'); // problems win
  assert.strictEqual(trayStatus({ ...ready, codex: 'not-installed' }), 'Codex not installed');
  assert.strictEqual(trayStatus({ ...ready, codex: 'error' }), 'Codex error');
  assert.strictEqual(trayStatus({ ...ready, codex: 'starting' }), 'Starting…');
  assert.strictEqual(trayStatus({ ...ready, stt: 'downloading' }), 'Warming up…');
  assert.strictEqual(trayStatus({ ...ready, tts: 'error' }), 'Speech model failed');
});

test('windowMaterial: mica on Windows 11 22H2+ outside snapshots, else none', () => {
  assert.strictEqual(windowMaterial('win32', '10.0.26300', false), 'mica');
  assert.strictEqual(windowMaterial('win32', '10.0.22621', false), 'mica');
  assert.strictEqual(windowMaterial('win32', '10.0.22000', false), 'none'); // Windows 11 21H2
  assert.strictEqual(windowMaterial('win32', '10.0.19045', false), 'none'); // Windows 10
  assert.strictEqual(windowMaterial('win32', '10.0.26300', true), 'none'); // --snapshot shows the solid fallback
  assert.strictEqual(windowMaterial('linux', '6.8.0', false), 'none');
  assert.strictEqual(windowMaterial('win32', '', false), 'none');
});

const { HINTS, waitingHint } = require('../src/status');
test('HINTS: short, human, no key soup', () => {
  const ready = { codex: 'ready', stt: 'ready', tts: 'ready' };
  const all = [...Object.values(HINTS),
    ...['not-installed', 'signed-out', 'starting', 'restarting', 'error'].map(codex => hintFor({ ...ready, codex })),
    hintFor({ ...ready, stt: 'downloading', sttPct: 100 }), hintFor({ ...ready, tts: 'error' }),
    micHint('NotAllowedError'), micHint('NotFoundError'),
    ...[{ code: 'NOT_SIGNED_IN' }, { info: 'usageLimitExceeded' }, { code: 'TIMEOUT' }, {}].map(turnFailureHint)];
  for (const h of all) {
    assert.ok(h.length <= 48, `${h} (${h.length})`);
    assert.ok(!h.includes('·'), h);
    assert.match(h, /^[A-Z]/, h);
  }
  for (const k of ['missed', 'tooLong', 'stopped', 'cancelled', 'noMic', 'waking', 'password', 'secret', 'deepFail', 'folder', 'nothingAgain', 'nothingKeep', 'ruleSaved', 'ruleRisky', 'noted', 'knownRoute']) assert.ok(HINTS[k], k);
});

test('waitingHint: warm-up and connecting clear on their own, problems do not', () => {
  assert.ok(waitingHint(hintFor({ codex: 'ready', stt: 'loading', tts: 'ready' })));
  assert.ok(waitingHint(hintFor({ codex: 'starting', stt: 'ready', tts: 'ready' })));
  assert.ok(waitingHint(hintFor({ codex: 'restarting', stt: 'ready', tts: 'ready' })));
  assert.ok(!waitingHint(hintFor({ codex: 'signed-out', stt: 'ready', tts: 'ready' })));
  assert.ok(!waitingHint(HINTS.missed));
});
