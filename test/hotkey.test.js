const test = require('node:test');
const assert = require('node:assert');
const { createHotkey } = require('../src/hotkey');

const K = { Ctrl: 29, CtrlRight: 3613, Alt: 56, AltRight: 3640, Space: 57, T: 20, Shift: 42 };
function rig(combo) {
  const events = [];
  const hk = createHotkey(combo, { onBegin: () => events.push('begin'), onEnd: () => events.push('end'), onCancel: () => events.push('cancel') }, K);
  const run = steps => { for (const s of steps) (s[0] === '+' ? hk.keydown : hk.keyup)(K[s.slice(1)]); return events; };
  return { hk, run, events };
}

test('ctrl-alt: begins on exactly Ctrl+Alt, ends on release', () => {
  assert.deepStrictEqual(rig('ctrl-alt').run(['+Ctrl', '+Alt', '+Alt', '-Alt', '-Ctrl']), ['begin', 'end']);
  assert.deepStrictEqual(rig('ctrl-alt').run(['+Alt', '+CtrlRight', '-CtrlRight']), ['begin', 'end']);
});

test('ctrl-alt: another key cancels, and no re-begin until a modifier is released', () => {
  assert.deepStrictEqual(rig('ctrl-alt').run(['+Ctrl', '+Alt', '+T', '-T', '+Alt', '-Alt', '+Alt']), ['begin', 'cancel', 'begin']);
  assert.deepStrictEqual(rig('ctrl-alt').run(['+Shift', '+Ctrl', '+Alt']), []);
});

test('right-alt: AltRight alone and AltGr (Ctrl+AltRight) begin; release ends', () => {
  assert.deepStrictEqual(rig('right-alt').run(['+AltRight', '-AltRight']), ['begin', 'end']);
  assert.deepStrictEqual(rig('right-alt').run(['+Ctrl', '+AltRight', '-Ctrl', '-AltRight']), ['begin', 'end']);
  assert.deepStrictEqual(rig('right-alt').run(['+Alt', '-Alt', '+Ctrl', '+Alt']), []);
});

test('right-alt: another key cancels', () => {
  assert.deepStrictEqual(rig('right-alt').run(['+AltRight', '+T', '-AltRight']), ['begin', 'cancel']);
});

test('ctrl-space: begins on Ctrl+Space, ends on either release, other key cancels', () => {
  assert.deepStrictEqual(rig('ctrl-space').run(['+Ctrl', '+Space', '-Space']), ['begin', 'end']);
  assert.deepStrictEqual(rig('ctrl-space').run(['+Space', '+CtrlRight', '-CtrlRight']), ['begin', 'end']);
  assert.deepStrictEqual(rig('ctrl-space').run(['+Ctrl', '+Space', '+Alt']), ['begin', 'cancel']);
  assert.deepStrictEqual(rig('ctrl-space').run(['+Ctrl', '+Alt']), []);
});

test('setCombo switches live and cancels an active listen', () => {
  const r = rig('ctrl-alt');
  r.run(['+Ctrl', '+Alt']);
  r.hk.setCombo('right-alt');
  assert.deepStrictEqual(r.run(['+AltRight', '-AltRight']), ['begin', 'cancel', 'begin', 'end']);
});

test('unknown combo falls back to ctrl-alt; reset clears state', () => {
  const r = rig('bogus');
  r.run(['+Ctrl', '+Alt']);
  r.hk.reset();
  assert.strictEqual(r.hk.listening, false);
  assert.deepStrictEqual(r.run(['+Ctrl', '+Alt']), ['begin', 'begin']);
});
