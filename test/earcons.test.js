const test = require('node:test');
const assert = require('node:assert');
const { renderEarcon, EARCON_NAMES } = require('../src/engine/earcons');

test('earcons: the five cues exist', () => {
  assert.deepStrictEqual([...EARCON_NAMES].sort(), ['approval', 'done', 'error', 'listen-end', 'listen-start']);
});

for (const rate of [24000, 48000]) {
  test(`earcons at ${rate} Hz: short, soft and click-free`, () => {
    for (const name of EARCON_NAMES) {
      const s = renderEarcon(name, rate);
      assert.ok(s instanceof Float32Array && s.length > 0, name);
      assert.ok(s.length / rate <= 0.25, `${name}: ${s.length / rate} s`);
      let peak = 0;
      for (const v of s) peak = Math.max(peak, Math.abs(v));
      assert.ok(peak <= 0.12 && peak > 0.02, `${name}: peak ${peak}`);
      assert.ok(Math.abs(s[0]) < 0.001 && Math.abs(s[s.length - 1]) < 0.001, `${name}: ends ${s[0]} ${s[s.length - 1]}`);
      // no sample-to-sample jump a speaker would click on
      let jump = 0;
      for (let i = 1; i < s.length; i++) jump = Math.max(jump, Math.abs(s[i] - s[i - 1]));
      assert.ok(jump < 0.06, `${name}: jump ${jump}`);
    }
  });
}

test('earcons: an unknown name renders silence', () => {
  assert.strictEqual(renderEarcon('nope', 24000).length, 0);
});
