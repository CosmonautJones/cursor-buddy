const test = require('node:test');
const assert = require('node:assert');
const { springStep, settled, breath, follow } = require('../src/overlay/motion');
const theme = require('../src/overlay/theme');

// A flight of `dist` px at 60 fps: max overshoot past the target and the time it takes to settle.
function fly(dist, dt = 1 / 60) {
  const { k, c } = theme.motion.spring;
  let s = { x: 0, v: 0 }, over = 0, t = 0;
  while (!settled(s, dist) && t < 3) { s = springStep(s, dist, dt, k, c); over = Math.max(over, s.x - dist); t += dt; }
  return { over, ms: t * 1000 };
}

test('springStep: a flight arrives with at most 3 px overshoot, in about 380 ms', () => {
  for (const d of [40, 400, 1600, 3400]) {
    const { over, ms } = fly(d);
    assert.ok(over <= 3, `${d} px: overshoot ${over}`);
    assert.ok(ms < 1000, `${d} px: settles in ${ms} ms`);
  }
  // most of the way there by ~380 ms (the last few px are a soft landing)
  const { k, c } = theme.motion.spring;
  let s = { x: 0, v: 0 };
  for (let i = 0; i < 23; i++) s = springStep(s, 1000, 1 / 60, k, c);
  assert.ok(s.x > 900, `at 380 ms: ${s.x}`);
});

test('springStep: dt is clamped to 1/30 s, so a long frame does not explode', () => {
  const { k, c } = theme.motion.spring;
  const a = springStep({ x: 0, v: 0 }, 100, 5, k, c), b = springStep({ x: 0, v: 0 }, 100, 1 / 30, k, c);
  assert.deepStrictEqual(a, b);
  let s = { x: 0, v: 0 }, over = 0;
  for (let i = 0; i < 60; i++) { s = springStep(s, 500, 1 / 20, k, c); over = Math.max(over, s.x - 500); }
  assert.ok(over <= 3, `overshoot at 20 fps: ${over}`);
  assert.strictEqual(springStep({ x: 3, v: 0 }, 3, 1 / 60, k, c).x, 3); // at rest stays at rest
});

test('settled: position and speed both small', () => {
  assert.strictEqual(settled({ x: 99.4, v: 1 }, 100), true);
  assert.strictEqual(settled({ x: 99.8, v: 200 }, 100), false);
  assert.strictEqual(settled({ x: 90, v: 0 }, 100), false);
});

test('breath: 1 -> 1.025 -> 1 over 4 s', () => {
  assert.strictEqual(breath(0), 1);
  assert.ok(Math.abs(breath(2000) - 1.025) < 1e-9);
  assert.ok(Math.abs(breath(4000) - 1) < 1e-9);
  for (let t = 0; t < 8000; t += 100) assert.ok(breath(t) >= 1 && breath(t) <= 1.025 + 1e-9);
});

test('follow: 40 ms attack, 160 ms release', () => {
  assert.ok(Math.abs(follow(0, 1, 40) - (1 - Math.exp(-1))) < 1e-9); // one attack time constant
  assert.ok(Math.abs(follow(1, 0, 160) - Math.exp(-1)) < 1e-9); // one release time constant
  assert.ok(follow(0, 1, 16) > 1 - follow(1, 0, 16)); // rises faster than it falls
  assert.strictEqual(follow(0.5, 0.5, 16), 0.5);
  assert.strictEqual(follow(0.2, 1, 0), 0.2);
});
