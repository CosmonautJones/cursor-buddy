const test = require('node:test');
const assert = require('node:assert');
const { FACES, STATES, buddyState, faceFor } = require('../src/overlay/faces');
const theme = require('../src/overlay/theme');

test('faceFor: one face per state, cursor and ascii styles', () => {
  assert.deepStrictEqual(STATES, ['idle', 'listening', 'thinking', 'speaking', 'pointing', 'awaiting', 'acting', 'teaching', 'agents', 'blocked']);
  assert.strictEqual(faceFor('idle'), '(•‿•)');
  assert.strictEqual(faceFor('thinking', 'cursor'), '(◔_◔)');
  assert.strictEqual(faceFor('awaiting'), '(•_•)?');
  assert.strictEqual(faceFor('blocked'), '(×_×)');
  assert.strictEqual(faceFor('idle', 'ascii'), '◤(•‿•)'); // hotspot at the corner glyph
  assert.strictEqual(faceFor('blocked', 'ascii'), '◤(×_×)');
  for (const s of STATES) assert.ok(faceFor(s, 'ascii').startsWith('◤') && faceFor(s, 'ascii').endsWith(faceFor(s)));
  assert.strictEqual(new Set(STATES.map(s => FACES[s])).size, STATES.length); // every state looks different
});

test('faceFor: speaking mouth, agent count, unknown state', () => {
  assert.strictEqual(faceFor('speaking'), '(^◡^)');
  assert.strictEqual(faceFor('speaking', 'cursor', { open: true }), '(^o^)');
  assert.strictEqual(faceFor('idle', 'cursor', { open: true }), '(•‿•)');
  assert.strictEqual(faceFor('agents', 'cursor', { agents: 2 }), '(•◡•)⚙2');
  assert.strictEqual(faceFor('agents', 'ascii', { agents: 3 }), '◤(•◡•)⚙3');
  assert.strictEqual(faceFor('nope'), '(•‿•)');
});

test('faceFor: no glyph outside Cascadia Mono + Segoe UI Symbol coverage (no ᴗ or ᵔ)', () => {
  for (const s of STATES) assert.ok(!/[ᴗᵔ]/.test(faceFor(s)), s);
});

test('buddyState: priority of errors, approvals and acting over the turn', () => {
  assert.strictEqual(buddyState({}), 'idle');
  assert.strictEqual(buddyState({ mode: 'listening' }), 'listening');
  assert.strictEqual(buddyState({ mode: 'thinking', teaching: true }), 'thinking');
  assert.strictEqual(buddyState({ mode: 'speaking' }), 'speaking');
  assert.strictEqual(buddyState({ mode: 'speaking', pointing: true }), 'pointing');
  assert.strictEqual(buddyState({ mode: 'idle', pointing: true }), 'pointing');
  assert.strictEqual(buddyState({ mode: 'speaking', awaiting: true }), 'awaiting');
  assert.strictEqual(buddyState({ mode: 'thinking', acting: true }), 'acting');
  assert.strictEqual(buddyState({ mode: 'idle', teaching: true, agents: 2 }), 'teaching');
  assert.strictEqual(buddyState({ mode: 'idle', agents: 1 }), 'agents');
  assert.strictEqual(buddyState({ mode: 'idle', agents: 0 }), 'idle');
  assert.strictEqual(buddyState({ mode: 'idle', blocked: true, awaiting: true }), 'blocked');
});

test('theme: level colors and danger as in tokens.css', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'ui', 'tokens.css'), 'utf8');
  for (const [k, v] of Object.entries(theme.levels)) assert.ok(css.includes(`--level-${k}: ${v};`), k);
  for (const k of ['ink', 'paper', 'danger', 'success']) assert.ok(css.includes(`--${k}: ${theme[k]};`), k);
});
