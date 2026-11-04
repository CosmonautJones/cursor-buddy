const test = require('node:test');
const assert = require('node:assert');
const { pathLength, strokeToImage, rasterizeStrokes, describeStroke, inkSentence, inkThumbnail } = require('../src/ink');

const ellipse = (cx, cy, rx, ry, n = 36, turn = 1) => Array.from({ length: n + 1 }, (_, i) => {
  const a = (i / n) * Math.PI * 2 * turn;
  return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
});

test('pathLength sums segment lengths', () => {
  assert.strictEqual(pathLength([[0, 0], [3, 4], [3, 10]]), 11);
  assert.strictEqual(pathLength([[5, 5]]), 0);
});

test('strokeToImage at scale 1: DIP and image px agree when the shot matches the display', () => {
  assert.deepStrictEqual(strokeToImage([[100, 50], [200, 80]], { x: 0, y: 0, width: 1920, height: 1080 }, { width: 1920, height: 1080 }), [[100, 50], [200, 80]]);
});

test('strokeToImage at scale 1.25 and 1.5 maps to the downscaled shot (inverse of mapMark)', () => {
  // 2560x1440 physical at 1.25 -> 2048x1152 DIP; shot 2048 wide: 1:1 in DIP.
  assert.deepStrictEqual(strokeToImage([[1024, 576]], { x: 0, y: 0, width: 2048, height: 1152 }, { width: 2048, height: 1152 }), [[1024, 576]]);
  // 3840x2160 at 1.5 -> 2560x1440 DIP; shot 2048x1152 (0.8x).
  assert.deepStrictEqual(strokeToImage([[1000, 500], [2560 - 1, 1440 - 1]], { x: 0, y: 0, width: 2560, height: 1440 }, { width: 2048, height: 1152 }), [[800, 400], [2047, 1151]]);
  // 3440x1440 at 1.1 -> 3128x1310 DIP; shot 2048x857 (the measured machine).
  const [[x, y]] = strokeToImage([[1564, 655]], { x: 0, y: 0, width: 3128, height: 1310 }, { width: 2048, height: 857 });
  assert.deepStrictEqual([x, y], [1024, 429]);
});

test('strokeToImage ignores the display origin (points are overlay-local), e.g. a left monitor at negative x', () => {
  const shot = { width: 2048, height: 1152 };
  const a = strokeToImage([[640, 360]], { x: -2560, y: -200, width: 2560, height: 1440 }, shot);
  const b = strokeToImage([[640, 360]], { x: 0, y: 0, width: 2560, height: 1440 }, shot);
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a, [[512, 288]]);
});

test('strokeToImage clamps points that left the display to the image edge', () => {
  assert.deepStrictEqual(strokeToImage([[-30, 50], [1950, 1200]], { x: 0, y: 0, width: 1920, height: 1080 }, { width: 960, height: 540 }), [[0, 25], [959, 539]]);
});

test('rasterizeStrokes turns pixels on the stroke orange and leaves pixels 20 px away alone', () => {
  const w = 100, h = 60, buf = Buffer.alloc(w * h * 4, 0x80);
  rasterizeStrokes(buf, w, h, [[[10, 30], [90, 30]]]);
  const px = (x, y) => [...buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
  assert.deepStrictEqual(px(50, 30), [22, 115, 249, 255]); // BGRA
  assert.deepStrictEqual(px(50, 32), [22, 115, 249, 255]); // within the 3 px radius
  assert.deepStrictEqual(px(50, 50), [0x80, 0x80, 0x80, 0x80]);
  assert.deepStrictEqual(px(50, 10), [0x80, 0x80, 0x80, 0x80]);
});

test('rasterizeStrokes has no gaps on a long diagonal and survives strokes partly outside the image', () => {
  const w = 50, h = 50, buf = Buffer.alloc(w * h * 4);
  assert.doesNotThrow(() => rasterizeStrokes(buf, w, h, [[[-40, -40], [25, 25], [200, 90]], [[3, 3]], []]));
  for (let k = 0; k < 25; k++) assert.strictEqual(buf[(k * w + k) * 4 + 2], 249, `pixel ${k},${k}`);
});

test('describeStroke: a closed round loop is a circle with center and radius', () => {
  const d = describeStroke(ellipse(812, 344, 62, 58));
  assert.strictEqual(d.kind, 'circle');
  assert.ok(Math.abs(d.cx - 812) <= 1 && Math.abs(d.cy - 344) <= 1);
  assert.ok(Math.abs(d.r - 60) <= 2, `r=${d.r}`);
});

test('describeStroke: a slightly overshooting hand circle still counts as closed', () => {
  assert.strictEqual(describeStroke(ellipse(400, 300, 50, 45, 40, 0.92)).kind, 'circle');
});

test('describeStroke: an open flat stroke is an underline', () => {
  const pts = Array.from({ length: 31 }, (_, i) => [100 + i * 10, 500 + (i % 2 ? 3 : -3)]);
  assert.deepStrictEqual(describeStroke(pts), { kind: 'underline', x1: 100, y1: 500, x2: 400, y2: 500 });
});

test('describeStroke: an open, mostly straight steep stroke is a line from start to end', () => {
  const pts = Array.from({ length: 11 }, (_, i) => [200 + i * 6, 100 + i * 20]);
  assert.deepStrictEqual(describeStroke(pts), { kind: 'line', x1: 200, y1: 100, x2: 260, y2: 300 });
});

test('describeStroke: a zigzag is a scribble with its bounding box; a closed wide loop is a closed scribble', () => {
  const zig = Array.from({ length: 9 }, (_, i) => [100 + i * 10, i % 2 ? 160 : 100]);
  assert.deepStrictEqual(describeStroke(zig), { kind: 'scribble', x1: 100, y1: 100, x2: 180, y2: 160 });
  const loop = describeStroke(ellipse(220, 390, 175, 30).map(([x, y]) => [Math.round(x), Math.round(y)]));
  assert.deepStrictEqual(loop, { kind: 'scribble', x1: 45, y1: 360, x2: 395, y2: 420, closed: true });
});

test('inkSentence describes each screen with ink, and is empty without ink', () => {
  assert.strictEqual(inkSentence([[], undefined]), '');
  assert.strictEqual(
    inkSentence([[{ kind: 'circle', cx: 812, cy: 344, r: 60 }, { kind: 'underline', x1: 100, y1: 500, x2: 400, y2: 500 }]]),
    'The user drew on screen1 while talking: circled around (812,344) r≈60; underlined from (100,500) to (400,500).');
  assert.strictEqual(
    inkSentence([[], [{ kind: 'line', x1: 1, y1: 2, x2: 3, y2: 4 }], [{ kind: 'scribble', x1: 5, y1: 6, x2: 7, y2: 8, closed: true }, { kind: 'scribble', x1: 0, y1: 0, x2: 9, y2: 9 }]]),
    'The user drew on screen2 while talking: drew a line from (1,2) to (3,4); and on screen3: circled the area (5,6) to (7,8); scribbled over (0,0) to (9,9).');
});

test('inkThumbnail maps DIP strokes into the thumbnail, burns them in and describes them', () => {
  const w = 200, h = 100, bitmap = Buffer.alloc(w * h * 4);
  let made = null;
  const thumb = { getSize: () => ({ width: w, height: h }), toBitmap: () => bitmap };
  const nativeImage = { createFromBitmap: (buf, size) => (made = { buf, size }) };
  const { image, ink } = inkThumbnail(thumb, [[[20, 100], [380, 100]]], { x: -400, y: 0, width: 400, height: 200 }, nativeImage);
  assert.strictEqual(image, made);
  assert.deepStrictEqual(made.size, { width: 200, height: 100 });
  assert.strictEqual(made.buf[(50 * w + 100) * 4 + 2], 249);
  assert.deepStrictEqual(ink, [{ kind: 'underline', x1: 10, y1: 50, x2: 190, y2: 50 }]);
});
