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

test('demoTimeline: press 150, glide at 260 px/s within 900-2200 ms, release 150, hold 400', () => {
  const { demoTimeline } = require('../src/overlay/motion');
  const mid = demoTimeline([[0, 0], [390, 0]]); // 390 px -> 1500 ms
  assert.deepStrictEqual([mid.press, mid.glide, mid.release, mid.hold], [150, 1500, 150, 400]);
  assert.deepStrictEqual([mid.glideAt, mid.releaseAt, mid.holdAt, mid.total], [150, 1650, 1800, 2200]);
  assert.strictEqual(demoTimeline([[0, 0], [60, 0]]).glide, 900, 'short drags glide at least 900 ms');
  assert.strictEqual(demoTimeline([[0, 0], [2000, 0]]).glide, 2200, 'long drags at most 2200 ms');
  assert.strictEqual(demoTimeline([[0, 0], [300, 0], [300, 220]]).glide, 2000, 'length along every segment');
  assert.strictEqual(demoTimeline([[5, 5]]).total, 150 + 900 + 150 + 400);
});

test('alongPath and demoAt: the pointer and the trail share one eased glide', () => {
  const { alongPath, demoAt, demoTimeline, partialPolyline } = require('../src/overlay/motion');
  const pts = [[0, 0], [100, 0], [100, 100]];
  assert.deepStrictEqual(alongPath(pts, 0), [0, 0]);
  assert.deepStrictEqual(alongPath(pts, 0.25), [50, 0]);
  assert.deepStrictEqual(alongPath(pts, 0.75), [100, 50]);
  assert.deepStrictEqual(alongPath(pts, 1), [100, 100]);
  assert.deepStrictEqual(alongPath(pts, 7), [100, 100], 'clamped');
  const tl = demoTimeline([[0, 0], [390, 0]]);
  assert.deepStrictEqual(demoAt(tl, 0), { phase: 'press', u: 0, down: 0 });
  assert.strictEqual(demoAt(tl, 75).down, 0.5);
  assert.deepStrictEqual(demoAt(tl, 150), { phase: 'glide', u: 0, down: 1 });
  assert.ok(Math.abs(demoAt(tl, 900).u - 0.5) < 1e-9, 'halfway in time is halfway along');
  assert.ok(demoAt(tl, 300).u < 0.1 && demoAt(tl, 1500).u > 0.9, 'eased in and out');
  assert.deepStrictEqual(demoAt(tl, 1650), { phase: 'release', u: 1, down: 1 });
  assert.strictEqual(demoAt(tl, 1725).down, 0.5);
  assert.deepStrictEqual(demoAt(tl, 1900), { phase: 'hold', u: 1, down: 0 });
  assert.strictEqual(demoAt(tl, 2200).phase, 'done');
  const u = demoAt(tl, 600).u, head = partialPolyline(pts, u).pop();
  assert.deepStrictEqual(alongPath(pts, u), head, 'the pointer sits on the trail head');
});
