// v0.6 primitives (SPEC §10.4-§10.6): callout / stamp / lens placement, legend rule, region brackets, braces,
// links back and the five new diagram layouts.
const test = require('node:test');
const assert = require('node:assert');
const L = require('../src/overlay/layout');
const { parseTag } = require('../src/prompt');

const bounds = { x: 0, y: 0, w: 1000, h: 650 };
const measure = (t, size = 15) => String(t).length * size * 0.56;
const emptyGrid = (cols = 63, rows = 41) => ({ cell: 16, cols, rows, bits: new Uint8Array(cols * rows) });
const busyCols = (g, c0, c1) => { for (let r = 0; r < g.rows; r++) for (let c = c0; c <= c1; c++) g.bits[r * g.cols + c] = 1; return g; };

test('placeCallout: quiet space near the target, never on busy cells when a quiet rect fits', () => {
  const g = busyCols(emptyGrid(), 0, 30); // x < 496 is busy text
  const quiet = L.quietRects(g);
  const r = L.placeCallout({ w: 220, h: 54 }, { x: 300, y: 200 }, quiet, [], bounds, g);
  assert.strictEqual(L.busyArea(r, g), 0);
  assert.ok(Math.hypot(r.x + r.w / 2 - 300, r.y + r.h / 2 - 200) <= 420, JSON.stringify(r));
  const ring = { x: 500, y: 180, w: 46, h: 46 }; // an obstacle in the closest quiet spot
  const r2 = L.placeCallout({ w: 220, h: 54 }, { x: 300, y: 200 }, quiet, [ring], bounds, g);
  assert.strictEqual(L.overlapArea(r2, ring), 0);
});

test('placeStamp: right, then left when the right is taken, a ring first on its top right, never on the label', () => {
  const box = { x: 400, y: 300, w: 60, h: 60 };
  assert.deepStrictEqual(L.placeStamp(box, 17, [], bounds), { x: 483, y: 321 });
  const ring = L.placeStamp(box, 17, [], bounds, 6, null, true); // a circle: on the ring at 45 degrees
  assert.ok(Math.abs(Math.hypot(ring.x - 430, ring.y - 330) - 30 * 0.72 * Math.SQRT2) < 1e-9 && ring.x > 430 && ring.y < 330);
  assert.deepStrictEqual(L.placeStamp(box, 17, [{ x: 440, y: 265, w: 60, h: 30 }], bounds, 6, null, true), { x: 483, y: 321 });
  const label = { x: 466, y: 290, w: 120, h: 36 };
  const s = L.placeStamp(box, 17, [label], bounds);
  assert.strictEqual(L.overlapArea({ x: s.x - 17, y: s.y - 17, w: 34, h: 34 }, label), 0);
  assert.ok(s.x < box.x, 'left of the box');
  const edge = L.placeStamp({ x: 960, y: 300, w: 40, h: 40 }, 17, [], bounds); // no room on the right
  assert.ok(edge.x + 17 <= 1000);
});

test('legendTones: only with two or more meanings, in a fixed order', () => {
  assert.deepStrictEqual(L.legendTones([{ tone: 'ok' }, {}, { tone: 'ok' }]), []);
  assert.deepStrictEqual(L.legendTones([{ tone: 'warn' }, { tone: 'ok' }, {}]), ['ok', 'warn']);
  assert.deepStrictEqual(L.legendTones([{ tone: 'tip' }, { tone: 'no' }, { tone: 'ok' }, { tone: 'warn' }]), ['ok', 'no', 'warn', 'tip']);
  assert.deepStrictEqual(L.legendTones([]), []);
});

test('zoom: crop box +20 % clamped; lensSize keeps the whole source visible (2-2.5x, 1.5x before cutting)', () => {
  assert.deepStrictEqual(L.zoomSource(parseTag('[BOX:10,20,110,40:x:screen1:zoom]')), { x: 10, y: 20, w: 100, h: 20 });
  assert.deepStrictEqual(Object.values(L.cropRect({ x: 10, y: 20, w: 100, h: 20 }, 1000, 650)).map(Math.round), [0, 18, 120, 24]);
  const small = L.lensSize({ w: 120, h: 24 }, { w: 1412, h: 840 });
  assert.deepStrictEqual([small.scale, small.w, small.h, small.cropped], [2.5, 300, 60, false]);
  const tiny = L.lensSize({ w: 30, h: 20 }, { w: 1412, h: 840 });
  assert.ok(tiny.w >= 160 && !tiny.cropped);
  const wide = L.lensSize({ w: 260, h: 30 }, { w: 1412, h: 840 }); // 2.5x would be 650 wide
  assert.ok(wide.scale >= 1.5 && wide.scale < 2.5 && wide.w <= 480 && Math.abs(wide.w - 260 * wide.scale) < 1e-9 && !wide.cropped);
  const huge = L.lensSize({ w: 600, h: 100 }, { w: 1412, h: 840 });
  assert.deepStrictEqual([huge.scale, huge.cropped, huge.w], [1.5, true, 480]);
});

test('region brackets: four L arms of min(28, 18 % of the side), no full border', () => {
  const arms = L.bracketArms({ x: 0, y: 0, w: 100, h: 400 });
  assert.strictEqual(arms.length, 4);
  assert.deepStrictEqual(arms[0], [[18, 0], [0, 0], [0, 28]]);
  const fill = parseTag('[BOX:0,0,245,840:Folders:screen1:fill]');
  const boxes = L.markBoxes(fill);
  assert.strictEqual(boxes.length, 4);
  assert.ok(boxes.every(b => b.w < 60 && b.h < 60), 'only the corners are subject boxes');
});

test('region brackets sit 8 DIPs inside the region: whole at the screen edge, a gap between neighbours', () => {
  assert.deepStrictEqual(L.regionBox({ x1: 0, y1: 0, x2: 245, y2: 840 }), { x: 8, y: 8, w: 229, h: 824 });
  const a = L.regionBox({ x1: 0, y1: 0, x2: 245, y2: 840 }), b = L.regionBox({ x1: 246, y1: 0, x2: 576, y2: 840 });
  assert.ok(b.x - (a.x + a.w) >= 16);
  assert.deepStrictEqual(L.regionBox({ x1: 10, y1: 10, x2: 30, y2: 26 }), { x: 14, y: 14, w: 12, h: 8 }); // tiny: a quarter of the short side
});

test('braceSide picks the quiet side; bracePath runs along it with the tip outward', () => {
  const g = busyCols(emptyGrid(), 40, 62); // busy on the right
  const box = { x: 300, y: 200, w: 200, h: 120 };
  assert.strictEqual(L.braceSide(box, g, bounds), 'left');
  assert.strictEqual(L.braceSide(box, emptyGrid(), bounds), 'right');
  const b = L.bracePath(box, 'right');
  assert.ok(b.pts.every(([x, y]) => x >= 510 - 1e-9 && y >= 200 - 1e-9 && y <= 320 + 1e-9));
  assert.deepStrictEqual(b.tip, [526, 260]);
  assert.deepStrictEqual(b.out, [1, 0]);
});

test('trimPolyline and sharedWord', () => {
  assert.deepStrictEqual(L.trimPolyline([[0, 0], [100, 0]], 10, 20), [[10, 0], [80, 0]]);
  assert.deepStrictEqual(L.trimPolyline([[0, 0], [0, 50], [50, 50]], 10), [[0, 10], [0, 50], [50, 50]]);
  assert.strictEqual(L.sharedWord('Retry loop', 'Retry'), 'retry');
  assert.strictEqual(L.sharedWord('The cache', 'Cache it'), 'cache');
  assert.strictEqual(L.sharedWord('the and', 'and the'), null);
  assert.strictEqual(L.sharedWord('Inbox', 'Box'), null); // whole words only
});

// Every layout: no two node rects overlap and the card stays within 560 x 420.
const noOverlap = (rects, what) => {
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.strictEqual(L.overlapArea(rects[i], rects[j]), 0, `${what}: ${JSON.stringify(rects[i])} / ${JSON.stringify(rects[j])}`);
};
const fits = (C, what) => assert.ok(C.W <= 560 && C.H <= 420, `${what}: ${C.W}x${C.H}`);
const sk = s => parseTag(s);

test('layoutTree: top-down by depth, children under parents', () => {
  for (const s of ['[SKETCH:tree|Org|CEO->CTO|CEO->CFO|CTO->Dev team|CTO->QA|CFO->Payroll]', '[SKETCH:tree|A->B|B->C|C->D]', '[SKETCH:tree|Root->One|Root->Two|Root->Three|Root->Four]']) {
    const C = L.layoutSketch(sk(s), measure);
    fits(C, s); noOverlap(C.nodes, s);
    assert.strictEqual(C.kind, 'tree');
    for (const e of C.edges) assert.ok(C.pos[e.to].y > C.pos[e.from].y, 'children below parents');
  }
  const deep = L.layoutSketch(sk('[SKETCH:tree|A->B|B->C|C->D|D->E|E->F|F->G|G->H]'), measure); // too deep: a flow
  fits(deep, 'deep'); noOverlap(deep.nodes, 'deep');
});

test('layoutTree: a row too crowded to read falls back to a flow; every tree label has room', () => {
  for (const s of ['[SKETCH:tree|Settings|Settings->General|Settings->Privacy|Settings->Accounts|Settings->Network|Settings->Display|Settings->Updates]', '[SKETCH:tree|Root->One|Root->Two|Root->Three|Root->Four|Root->Five|Root->Six|Root->Seven]']) {
    const C = L.layoutSketch(sk(s), measure);
    fits(C, s); noOverlap(C.nodes, s);
    assert.strictEqual(C.kind, 'flow', s);
    for (const n of C.nodes) assert.ok(n.w - 42 >= Math.min(60, measure(n.name)), `${n.name}: ${n.w - 42} px of label room`);
  }
  const ok = L.layoutSketch(sk('[SKETCH:tree|Org|CEO->CTO|CEO->CFO|CTO->Dev team|CTO->QA|CFO->Payroll]'), measure);
  assert.strictEqual(ok.kind, 'tree');
  for (const n of ok.nodes) assert.ok(n.w - 42 >= Math.min(60, measure(n.name)), `${n.name}: ${n.w - 42} px`);
  assert.ok(ok.pos.CEO.w >= Math.round(measure('CEO') + 44) - 1 || ok.pos.CEO.w >= 88, 'the root row keeps its natural width');
});

test('placeStamp: a box stamp keeps off busy text when the other side is quiet (only a ring corner is exempt)', () => {
  const cell = 16, cols = 64, rows = 40, bits = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 25; c < cols; c++) bits[r * cols + c] = 1; // busy right of x = 400
  const grid = { cell, cols, rows, bits }, box = { x: 300, y: 200, w: 90, h: 40 }, bounds = { x: 0, y: 0, w: 1024, h: 640 };
  const s = L.placeStamp(box, 20, [], bounds, 6, grid, false);
  assert.ok(s.x < box.x, `left side, got ${s.x},${s.y}`);
  assert.strictEqual(L.busyArea({ x: s.x - 20, y: s.y - 20, w: 40, h: 40 }, grid), 0);
});

test('placeLabel: beside a busy text row the label picks the quiet side', () => {
  const cell = 16, cols = 64, rows = 40, bits = new Uint8Array(cols * rows);
  for (let r = 10; r < 14; r++) for (let c = 31; c < cols; c++) bits[r * cols + c] = 1; // a text row right of the anchor at y 160-224
  const grid = { cell, cols, rows, bits }, r = L.placeLabel({ x: 500, y: 200 }, { w: 120, h: 36 }, [], { x: 0, y: 0, w: 1024, h: 640 }, 10, grid);
  assert.strictEqual(L.busyArea(r, grid), 0, JSON.stringify(r));
});

test('quietTip: an arrow head backs off the text it points at, at most 36 px', () => {
  const cell = 16, cols = 64, rows = 40, bits = new Uint8Array(cols * rows);
  for (let c = 25; c < 35; c++) bits[12 * cols + c] = 1; // a word at x 400-560, y 192-208
  const grid = { cell, cols, rows, bits };
  const cut = L.quietTip([[200, 200], [420, 200]], grid), tip = cut[cut.length - 1];
  assert.ok(tip[0] <= 394 && tip[0] >= 420 - 36, `tip at ${tip[0]}`);
  assert.deepStrictEqual(L.quietTip([[200, 200], [500, 200]], grid), [[200, 200], [500, 200]]); // deep inside the word: out of reach, unchanged
  assert.deepStrictEqual(L.quietTip([[200, 300], [450, 300]], grid), [[200, 300], [450, 300]]); // already quiet
  assert.deepStrictEqual(L.quietTip([[200, 200], [450, 200]], null), [[200, 200], [450, 200]]);
});

test('layoutTimeline: ticks on one axis, labels and dates in their slots', () => {
  for (const s of ['[SKETCH:timeline|Your order|Placed=Mon 3|Packed=Mon 3|Shipped=Tue 4|Out for delivery=Thu 6|Delivered=Thu 6]', '[SKETCH:timeline|A|B]', `[SKETCH:timeline|${[...Array(8)].map((_, i) => `Milestone ${i}=Q${i}`).join('|')}]`]) {
    const C = L.layoutSketch(sk(s), measure);
    fits(C, s); noOverlap(C.nodes, s); noOverlap(C.nodes.map(n => n.dateRect), `${s} dates`);
    assert.ok(C.nodes.every(n => n.cx > C.axis.x1 - 1 && n.cx < C.axis.x2 + 1));
  }
});

test('layoutCycle: nodes on an ellipse, curved arrows between them', () => {
  for (const s of ['[SKETCH:cycle|PDCA|Plan|Do|Check|Act]', '[SKETCH:cycle|Water|Evaporation->Condensation|Condensation->Precipitation|Precipitation->Collection|Collection->Evaporation]', `[SKETCH:cycle|${[...Array(8)].map((_, i) => `Stage number ${i}`).join('|')}]`]) {
    const C = L.layoutSketch(sk(s), measure);
    fits(C, s); noOverlap(C.nodes, s);
    assert.strictEqual(C.kind, 'cycle');
    assert.ok(C.edges.length >= C.nodes.length - 1 && C.edges.every(e => e.pts.length >= 2), 'an arc per step');
    for (const e of C.edges) for (const p of e.pts) assert.ok(!C.nodes.some(r => p[0] > r.x && p[0] < r.x + r.w && p[1] > r.y && p[1] < r.y + r.h), 'arcs stay off the nodes');
  }
});

test('layoutBars: heights from the max, values and names in their slots', () => {
  const C = L.layoutSketch(sk('[SKETCH:bars|Orders by status|Open=12|In progress=5|Done=30]'), measure);
  fits(C, 'bars'); noOverlap(C.nodes, 'bars');
  const [open, prog, done] = C.nodes;
  assert.ok(Math.abs(done.h - 170) < 1e-9 && Math.abs(open.h - 170 * 12 / 30) < 1e-9 && prog.h < open.h);
  assert.ok(C.nodes.every(n => Math.abs(n.y + n.h - C.base) < 1e-9), 'one baseline');
  const six = L.layoutSketch(sk('[SKETCH:bars|Monday=1|Tuesday=2|Wednesday=3|Thursday=4|Friday=5|Saturday=0]'), measure);
  fits(six, 'six'); noOverlap(six.nodes, 'six');
});

test('layoutCompare: two columns (accent and violet), points under each heading', () => {
  const C = L.layoutSketch(sk('[SKETCH:compare|Free vs Pro|Free=2 apps;Ads;Community help|Pro=Unlimited apps;No ads;Priority support;Sync]'), measure);
  fits(C, 'compare');
  const rects = C.nodes.flatMap(n => [n, ...n.points]);
  noOverlap(rects, 'compare');
  assert.deepStrictEqual(C.nodes.map(n => n.cat), [0, 1]);
  assert.ok(C.nodes[1].x > C.nodes[0].x + C.nodes[0].w);
});

test('springIn: stamps land from 0 to 1 with a soft spring', () => {
  const { springIn } = require('../src/overlay/motion');
  assert.strictEqual(springIn(0), 0);
  assert.ok(springIn(120) > 0.3 && springIn(120) < 1);
  assert.ok(Math.abs(springIn(900) - 1) < 0.02);
});
