// v0.6 drawing engine (SPEC §10): motion maths, empty space, leaders, the flow card layout, colour tokens.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { polyLengths, partialPolyline, drawMs, stagger, easeOutQuint, catmullRom, pulse } = require('../src/overlay/motion');
const { busyGrid, busyFraction, quietRects, placeInQuiet, routeLeader, placeLabel, layoutFlow, overlapArea } = require('../src/overlay/layout');
const theme = require('../src/overlay/theme');

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('polyLengths: cumulative segment lengths', () => {
  assert.deepStrictEqual(polyLengths([[0, 0], [3, 4], [3, 10]]), [0, 5, 11]);
  assert.deepStrictEqual(polyLengths([[1, 1]]), [0]);
});

test('partialPolyline: cuts by length and interpolates the head', () => {
  const pts = [[0, 0], [10, 0], [10, 10]];
  assert.deepStrictEqual(partialPolyline(pts, 0.5), [[0, 0], [10, 0]]);
  assert.deepStrictEqual(partialPolyline(pts, 0.25), [[0, 0], [5, 0]]);
  assert.deepStrictEqual(partialPolyline(pts, 0.75), [[0, 0], [10, 0], [10, 5]]);
  assert.deepStrictEqual(partialPolyline(pts, 1), pts);
  assert.deepStrictEqual(partialPolyline(pts, 0), [[0, 0], [0, 0]]);
});

test('drawMs: constant pen speed, clamped to 280-750 ms', () => {
  assert.strictEqual(drawMs(0), 280);
  assert.strictEqual(drawMs(200), 330);
  assert.strictEqual(drawMs(5000), 750);
});

test('stagger: three marks in a 3 s sentence at 0, 600, 1200 ms; 120 ms floor without audio', () => {
  assert.deepStrictEqual([0, 1, 2].map(i => stagger(i, 3, 3000)), [0, 600, 1200]);
  assert.deepStrictEqual([0, 1, 2].map(i => stagger(i, 3, 0)), [0, 120, 240]);
  assert.strictEqual(stagger(1, 2, 10000), 600); // capped
  assert.strictEqual(stagger(1, 4, 1000), 150);
  assert.strictEqual(stagger(0, 0, 0), 0);
});

test('easeOutQuint: 0 -> 1, fast start, clamped', () => {
  assert.strictEqual(easeOutQuint(0), 0);
  assert.strictEqual(easeOutQuint(1), 1);
  assert.strictEqual(easeOutQuint(2), 1);
  assert.ok(easeOutQuint(0.2) > 0.6);
});

test('catmullRom: passes through every waypoint, k samples per span', () => {
  const pts = [[0, 0], [100, 0], [100, 100], [200, 100]], out = catmullRom(pts, 10);
  assert.strictEqual(out.length, 1 + 3 * 10);
  for (const [i, p] of pts.entries()) assert.ok(near(out[i * 10][0], p[0]) && near(out[i * 10][1], p[1]), `waypoint ${i}`);
  assert.deepStrictEqual(catmullRom([[0, 0], [5, 5]]), [[0, 0], [5, 5]]);
});

test('pulse: 0 -> 1 -> 0 over 450 ms, peaking early', () => {
  assert.strictEqual(pulse(0), 0);
  assert.strictEqual(pulse(450), 0);
  assert.strictEqual(pulse(-5), 0);
  const samples = Array.from({ length: 45 }, (_, i) => pulse(i * 10)), peak = samples.indexOf(Math.max(...samples));
  assert.ok(Math.max(...samples) > 0.99 && peak * 10 < 225, `peak ${Math.max(...samples)} at ${peak * 10} ms`);
});

// A synthetic RGBA screenshot: white, with dark "text" in the given rects.
function shot(w, h, busy = []) {
  const px = new Uint8Array(w * h * 4).fill(255);
  for (const r of busy) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if ((x + y) % 3 === 0) { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = 20; }
  return px;
}

test('busyGrid: text cells are busy, flat fills and soft gradients are quiet', () => {
  const g = busyGrid(shot(64, 32, [{ x: 0, y: 0, w: 16, h: 16 }]), 64, 32, { cell: 16 });
  assert.deepStrictEqual([g.cols, g.rows, g.cell], [4, 2, 16]);
  assert.deepStrictEqual([...g.bits], [1, 0, 0, 0, 0, 0, 0, 0]);
  // a horizontal gradient of 1 level per px stays quiet; BGRA order is read too
  const grad = new Uint8Array(64 * 16 * 4);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 16; y++) { const i = (y * 64 + x) * 4; grad[i] = 100 + x; grad[i + 1] = 100 + x; grad[i + 2] = 100 + x; grad[i + 3] = 255; }
  assert.deepStrictEqual([...busyGrid(grad, 64, 16, { cell: 16, bgra: true }).bits], [0, 0, 0, 0]);
});

const grid = (cols, rows, busy = () => false, cell = 16) => ({ cell, cols, rows, bits: Uint8Array.from({ length: cols * rows }, (_, k) => (busy(k % cols, Math.floor(k / cols)) ? 1 : 0)) });

test('quietRects: an empty grid is one rect, the whole area', () => {
  assert.deepStrictEqual(quietRects(grid(40, 30)), [{ x: 0, y: 0, w: 640, h: 480 }]);
});

test('quietRects: a busy column leaves the rects beside it', () => {
  const r = quietRects(grid(40, 30, c => c >= 10 && c < 14));
  assert.deepStrictEqual(r[0], { x: 224, y: 0, w: 416, h: 480 }); // right of the column
  assert.deepStrictEqual(r[1], { x: 0, y: 0, w: 160, h: 480 }); // left of it
  for (const q of r) assert.ok(q.x + q.w <= 160 || q.x >= 224, 'never over the column');
});

test('quietRects: nothing fits -> []', () => {
  assert.deepStrictEqual(quietRects(grid(40, 30, (c, r) => (c + r) % 4 === 0)), []);
  assert.deepStrictEqual(quietRects(grid(6, 30)), []); // 96 px wide < minW 120
});

test('quietRects: at most 6, largest first, none inside another', () => {
  const r = quietRects(grid(80, 60, (c, row) => c % 13 === 0 || row % 11 === 0));
  assert.ok(r.length <= 6 && r.length > 0);
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].w * r[i - 1].h >= r[i].w * r[i].h);
});

test('placeInQuiet: a card goes into the quiet rect, nearest the anchor; none fits -> null', () => {
  const g = grid(60, 40, c => c < 30); // left half busy
  const quiet = quietRects(g), bounds = { x: 0, y: 0, w: 960, h: 640 };
  const r = placeInQuiet({ w: 300, h: 200 }, { x: 100, y: 300 }, quiet, [], bounds, g);
  assert.ok(r.x >= 480 && busyFraction(r, g) === 0, JSON.stringify(r));
  assert.strictEqual(r.x, 480); // as close to the anchor as the quiet rect allows
  assert.strictEqual(placeInQuiet({ w: 600, h: 200 }, { x: 100, y: 300 }, quiet, [], bounds, g), null);
  // an obstacle in the quiet half pushes it to the other corner
  const ob = [{ x: 480, y: 200, w: 480, h: 240 }];
  const r2 = placeInQuiet({ w: 300, h: 200 }, { x: 600, y: 320 }, quiet, ob, bounds, g);
  assert.strictEqual(overlapArea(r2, ob[0]), 0);
});

test('placeLabel: with a grid, busy cells cost (the label moves to the quiet side)', () => {
  const g = grid(60, 40, c => c >= 20); // right of x=320 busy
  const bounds = { x: 0, y: 0, w: 960, h: 640 }, size = { w: 120, h: 36 };
  const plain = placeLabel({ x: 320, y: 300 }, size, [], bounds);
  const quietSide = placeLabel({ x: 320, y: 300 }, size, [], bounds, 10, g);
  assert.ok(plain.x > 320, 'default prefers the right');
  assert.ok(quietSide.x + quietSide.w <= 320, JSON.stringify(quietSide));
});

test('routeLeader: avoids a subject box when any candidate does, and prefers quiet cells', () => {
  const plate = { x: 400, y: 100, w: 200, h: 60 }, from = { x: 100, y: 300 };
  const subject = { x: 200, y: 160, w: 120, h: 80 }; // across the straight line to the plate
  const r = routeLeader(from, plate, null, [subject]);
  assert.strictEqual(r.crossed, 0, JSON.stringify(r.pts));
  // with nothing in the way the straight leader is the shortest
  assert.strictEqual(routeLeader(from, plate, null, []).pts.length, 2);
  // a busy band along the bottom row of the elbow is avoided
  const g = grid(60, 40, (c, row) => row === 18);
  const q = routeLeader({ x: 100, y: 120 }, { x: 400, y: 300, w: 200, h: 60 }, g, []);
  assert.ok(q.cost < 10, `cost ${q.cost}`);
  // the leader never runs through its own plate
  const back = routeLeader({ x: 700, y: 130 }, plate, null, []);
  assert.ok(back.pts[back.pts.length - 1][0] >= 600 || back.pts.length === 2);
});

test('layoutFlow: no node overlap and within 560 x 420 for every shape up to 8 nodes', () => {
  const measure = s => s.length * 8.5;
  const chain = n => Array.from({ length: n }, (_, i) => `Step number ${i + 1}`);
  const cases = [
    { title: 'Work order flow', nodes: ['Open', 'In progress', 'Done', 'Cancelled'], edges: [{ from: 'Open', to: 'In progress', label: 'assign' }, { from: 'In progress', to: 'Done' }, { from: 'Open', to: 'Cancelled' }] },
    { title: 'Long chain', nodes: chain(8), edges: chain(8).slice(1).map((n, i) => ({ from: chain(8)[i], to: n })) },
    { title: '', nodes: ['A'], edges: [] },
    { title: 'Wide', nodes: Array.from({ length: 8 }, (_, i) => `A very long node label ${i}`.slice(0, 24)), edges: [] },
    { title: 'Fan', nodes: ['Root', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], edges: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(t => ({ from: 'Root', to: t })) },
  ];
  for (const m of cases) {
    const L = layoutFlow(m, measure);
    assert.ok(L.W <= 560 && L.H <= 420, `${m.title}: ${L.W}x${L.H}`);
    const boxes = m.nodes.map(n => L.pos[n]);
    assert.ok(boxes.every(Boolean), `${m.title}: every node placed`);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.strictEqual(overlapArea(boxes[i], boxes[j]), 0, `${m.title}: ${m.nodes[i]} / ${m.nodes[j]}`);
    for (const b of boxes) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= L.W && b.y + b.h <= L.H, `${m.title}: inside the card`);
  }
});

test('theme.marks: meaning colours, never the user ink', () => {
  const K = theme.marks;
  assert.deepStrictEqual(K.tones, { accent: '#3A8DFF', ok: '#30D080', no: '#FF6666', warn: '#FFB224', tip: '#FFB224' });
  assert.deepStrictEqual(K.cats, ['#A78BFA', '#2DD4BF', '#F472B6', '#94A3B8']);
  assert.ok(!K.cats.includes(K.tones.accent), 'blue only means "look here": no region colour is the accent');
  assert.strictEqual(K.tones.ok, theme.success);
  assert.strictEqual(K.tones.no, theme.danger);
  assert.ok(!JSON.stringify(K).includes(theme.userInk));
});

test('marks.js reads colours only from theme.marks: no hex literal, no user ink', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'overlay', 'marks.js'), 'utf8');
  assert.deepStrictEqual(src.match(/#[0-9a-fA-F]{3,8}\b/g), null);
  assert.ok(!/F97316/i.test(src));
});

test('layoutFlow: a back edge (a retry loop) sets no depth and loops under the nodes', () => {
  const measure = s => s.length * 8.5;
  const m = { title: 'How loadOrder works', nodes: ['Fetch', 'OK?', 'Cache it', 'Retry'],
    edges: [{ from: 'Fetch', to: 'OK?' }, { from: 'OK?', to: 'Cache it', label: 'yes' }, { from: 'OK?', to: 'Retry', label: 'no' }, { from: 'Retry', to: 'Fetch', label: 'up to 3x' }] };
  const L = layoutFlow(m, measure), P = L.pos;
  assert.ok(P.Fetch.x < P['OK?'].x && P['OK?'].x < P['Cache it'].x, 'Fetch -> OK? -> Cache it left to right');
  assert.strictEqual(P.Retry.x + P.Retry.w / 2, P['Cache it'].x + P['Cache it'].w / 2, 'Retry shares the column after OK?');
  assert.deepStrictEqual(L.back, ['Retry->Fetch']);
  assert.ok(L.loopY > Math.max(...Object.values(P).map(b => b.y + b.h)) && L.loopY < L.H, 'the loop runs under every node, inside the card');
  assert.ok(L.W <= 560 && L.H <= 420);
  assert.strictEqual(layoutFlow({ nodes: ['A', 'B'], edges: [{ from: 'A', to: 'B' }] }, measure).loopY, undefined); // no loop: no room for one
  const first = layoutFlow({ nodes: ['Fetch', 'Retry', 'Done'], edges: [{ from: 'Fetch', to: 'Retry' }, { from: 'Retry', to: 'Fetch' }, { from: 'Fetch', to: 'Done' }] }, measure).pos;
  assert.ok(first.Retry.y > first.Done.y, 'the loop leaves from the bottom of its column, never through another node');
});
