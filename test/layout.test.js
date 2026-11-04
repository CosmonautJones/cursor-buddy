const test = require('node:test');
const assert = require('node:assert');
const { placeLabel, placeSketch, placeCaption, markBoxes, overlapArea, countOverlaps, smoothPath } = require('../src/overlay/layout');

const bounds = { x: 8, y: 8, w: 984, h: 634 };
const size = { w: 120, h: 26 };

test('two labels at the same anchor do not overlap', () => {
  const a = placeLabel({ x: 300, y: 300 }, size, [], bounds);
  const b = placeLabel({ x: 300, y: 300 }, size, [a], bounds);
  assert.strictEqual(overlapArea(a, b), 0);
  assert.strictEqual(countOverlaps([a, b]), 0);
});

test('a label near the right edge flips left and stays on screen', () => {
  const r = placeLabel({ x: 950, y: 300 }, size, [], bounds);
  assert.ok(r.x + r.w <= bounds.x + bounds.w);
  assert.ok(r.x + r.w <= 950, 'label sits left of the anchor');
});

test('a label avoids a given box', () => {
  const box = { x: 290, y: 250, w: 200, h: 60 }; // covers the default above-right spot
  const r = placeLabel({ x: 300, y: 300 }, size, [box], bounds);
  assert.strictEqual(overlapArea(r, box), 0);
});

test('a confirm pill at a bottom-right target keeps off the target ring and the buddy beside it', () => {
  const t = { x: 972, y: 582 }; // a 987x592 overlay
  const ring = { x: t.x - 26, y: t.y - 26, w: 52, h: 52 }, buddy = { x: 900, y: 520, w: 90, h: 46 };
  const r = placeLabel(t, { w: 417, h: 28 }, [ring, buddy], { x: 8, y: 8, w: 987 - 16, h: 592 - 16 }, 28);
  assert.strictEqual(overlapArea(r, ring), 0);
  assert.strictEqual(overlapArea(r, buddy), 0);
  assert.ok(r.x >= 8 && r.x + r.w <= 979 && r.y >= 8, JSON.stringify(r));
});

test('a label in a corner with no room still lands on screen', () => {
  const r = placeLabel({ x: 0, y: 0 }, { w: 2000, h: 26 }, [], bounds);
  assert.ok(r.x >= bounds.x && r.y >= bounds.y);
});

test('sketch goes right of the cursor when free, and away from marks otherwise', () => {
  const card = { w: 300, h: 200 };
  const free = placeSketch({ x: 300, y: 200 }, card, [], bounds);
  assert.deepStrictEqual([free.x, free.y], [340, 230]);
  const rows = [{ x: 320, y: 220, w: 600, h: 200 }]; // marks right of and below the cursor
  const r = placeSketch({ x: 450, y: 200 }, card, rows, bounds);
  assert.strictEqual(overlapArea(r, rows[0]), 0);
});

test('markBoxes covers circles, boxes and padded arrow ends', () => {
  assert.deepStrictEqual(markBoxes({ kind: 'box', x1: 10, y1: 20, x2: 110, y2: 60 }), [{ x: 4, y: 14, w: 112, h: 52 }]);
  assert.strictEqual(markBoxes({ kind: 'arrow', x1: 0, y1: 0, x2: 100, y2: 100 }).length, 2);
  const [c] = markBoxes({ kind: 'circle', x: 100, y: 100, r: 20 });
  assert.ok(c.x < 80 && c.x + c.w > 120 && c.y < 80 && c.y + c.h > 120);
  assert.deepStrictEqual(markBoxes({ kind: 'sketch' }), []);
});

test('smoothPath draws quadratic curves through midpoints', () => {
  const calls = [];
  const g = new Proxy({}, { get: (_t, k) => (...a) => calls.push([k, ...a]) });
  smoothPath(g, [[0, 0], [10, 0], [20, 10], [30, 10]]);
  assert.deepStrictEqual(calls, [['moveTo', 0, 0], ['quadraticCurveTo', 10, 0, 15, 5], ['quadraticCurveTo', 20, 10, 25, 10], ['lineTo', 30, 10]]);
});

test('placeCaption: below right by default, keeps off the target ring and stays on screen', () => {
  const bounds = { x: 8, y: 8, w: 984, h: 634 }, size = { w: 300, h: 60 };
  const r = placeCaption({ x: 300, y: 200 }, size, [], bounds);
  assert.deepStrictEqual([r.x, r.y, r.side], [318, 236, 0]);
  // a ring below right of the tip (a pointed target, a mark) pushes it to another side
  const ring = { x: 300, y: 220, w: 320, h: 80 };
  const moved = placeCaption({ x: 300, y: 200 }, size, [ring], bounds);
  assert.strictEqual(overlapArea(moved, ring), 0);
  // at the right edge: never off screen
  const edge = placeCaption({ x: 980, y: 600 }, size, [], bounds);
  assert.ok(edge.x >= 8 && edge.x + 300 <= 992 && edge.y >= 8 && edge.y + 60 <= 642, JSON.stringify(edge));
  // rx: the right-hand side lines up with the face plate; the left-hand side is unchanged
  assert.deepStrictEqual([placeCaption({ x: 300, y: 200, rx: 331 }, size, [], bounds).x], [331]);
  const left = placeCaption({ x: 500, y: 200, rx: 531 }, size, [{ x: 520, y: 100, w: 400, h: 250 }], bounds);
  assert.strictEqual(left.x, 500 - 18 - 300);
});

test('placeCaption: prefers the side away from the target, and keeps its side on a tie', () => {
  const bounds = { x: 8, y: 8, w: 984, h: 634 }, size = { w: 200, h: 40 };
  const away = placeCaption({ x: 500, y: 300 }, size, [], bounds, { x: 560, y: 380 }); // target below right
  assert.strictEqual(away.side, 3); // above left, the farthest from it
  assert.strictEqual(placeCaption({ x: 500, y: 300 }, size, [], bounds, null, 2).side, 2);
});
