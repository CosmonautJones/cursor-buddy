// Pure layout helpers for labels, sketches and ink (no DOM), loaded before marks.js and required by tests.
// Rects are {x, y, w, h} in overlay DIPs.
(function () {
  function overlapArea(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
  }
  const inside = (r, b) => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;
  const cost = (r, obstacles) => obstacles.reduce((s, o) => s + overlapArea(r, o), 0);

  // Best spot for a label of `size` next to `anchor`: 8 candidates in preference order, then 4 a step further
  // above and below (for a crowded corner), least overlap with `obstacles` wins, off-screen candidates are
  // rejected (clamped only if every one is off-screen).
  // grid (optional, a busy grid in the same units): busy cells under a candidate cost half as much as an obstacle,
  // so a label keeps off the screen's text where it can (callers weigh plates higher by listing them more than once).
  function placeLabel(anchor, size, obstacles, bounds, gap = 10, grid = null) {
    const { x, y } = anchor, { w, h } = size, far = gap + h + 30;
    const cands = [
      [x + gap, y - h - gap], [x - w - gap, y - h - gap], [x + gap, y + gap], [x - w - gap, y + gap],
      [x + gap, y - h / 2], [x - w - gap, y - h / 2], [x - w / 2, y - h - gap], [x - w / 2, y + gap],
      [x + gap, y - h - far], [x - w - gap, y - h - far], [x + gap, y + far], [x - w - gap, y + far],
    ].map(([cx, cy]) => ({ x: cx, y: cy, w, h }));
    let best = null, bestCost = Infinity;
    for (const r of cands) {
      if (!inside(r, bounds)) continue;
      const c = 8 * cost(r, obstacles) + (grid ? 4 * busyArea(r, grid) : 0);
      if (c < bestCost) { best = r; bestCost = c; if (!c) break; }
    }
    return best || clampRect(cands[0], bounds);
  }

  function clampRect(r, b) {
    return { ...r, x: Math.max(b.x, Math.min(r.x, b.x + b.w - r.w)), y: Math.max(b.y, Math.min(r.y, b.y + b.h - r.h)) };
  }

  // Whiteboard card beside the cursor: right, left, below, above (each clamped on screen); least overlap wins.
  function placeSketch(cursor, size, obstacles, bounds) {
    const { x, y } = cursor, { w, h } = size;
    const cands = [[x + 40, y + 30], [x - w - 40, y + 30], [x - w / 2, y + 40], [x - w / 2, y - h - 40]]
      .map(([cx, cy]) => clampRect({ x: cx, y: cy, w, h }, bounds));
    const all = [...obstacles, { x: x - 12, y: y - 12, w: 40, h: 40 }]; // keep the cursor and buddy visible
    let best = cands[0], bestCost = Infinity;
    for (const r of cands) { const c = cost(r, all); if (c < bestCost) { best = r; bestCost = c; } }
    return best;
  }

  // The caption plate beside the buddy at `anchor` (its pointer tip): below right, below left, above right, above
  // left (each clamped on screen). Least overlap with `obstacles` (the target ring, marks, labels, the buddy) wins;
  // on a tie the one farther from `away` (the pointed target) wins, then `prev` (the side used last frame, so it
  // does not hop), then the order above. anchor.rx: the right-hand plates' left edge instead of x + 18 (the face
  // plate's x, so caption and face line up). grid (optional, the screenshot's busy grid): after obstacles, the side
  // over the least screen text wins (counted in whole cells, so a small shift does not make it hop).
  function placeCaption(anchor, size, obstacles, bounds, away = null, prev = 0, grid = null) {
    const { x, y } = anchor, { w, h } = size, rx = anchor.rx ?? x + 18;
    const base = [[rx, y + 36], [x - 18 - w, y + 36], [rx, y - 18 - h], [x - 18 - w, y - 18 - h]];
    // With a grid, each side may also slide outward (away from the buddy) a third or two thirds of its width to
    // clear text, on the same row, at most 160 px so it still reads as the buddy's; a slid plate only wins when it is
    // a whole cell quieter than every side.
    const slid = grid ? [1, 2].flatMap(k => base.map(([cx, cy], i) => [cx + (i % 2 ? -1 : 1) * Math.min(Math.round(k * w / 3), k * 80), cy])) : [];
    const cands = [...base, ...slid].map(([cx, cy]) => clampRect({ x: cx, y: cy, w, h }, bounds));
    const far = r => (away ? Math.round(Math.hypot(r.x + w / 2 - away.x, r.y + h / 2 - away.y) / 24) : 0);
    const score = (r, i) => [Math.round(cost(r, obstacles)), Math.round(busyArea(r, grid) / 256), i < 4 ? 0 : 1, -far(r), i % 4 === prev ? 0 : 1, i];
    let best = 0, bs = score(cands[0], 0);
    for (let i = 1; i < cands.length; i++) {
      const s = score(cands[i], i);
      for (let j = 0; j < s.length; j++) if (s[j] !== bs[j]) { if (s[j] < bs[j]) { best = i; bs = s; } break; }
    }
    return { ...cands[best], side: best % 4 };
  }

  // The plan / text card beside the buddy at `anchor`: above right, above left, below right, below left (each
  // clamped on screen), plus the nearest spot in each quiet rect of `grid` whose edge is within `near` px. Least overlap with
  // `obstacles` (the buddy, the target ring, marks) wins, then the least screen text under it (whole cells), then
  // the nearest, then the order above. No grid: the first clear corner.
  function placeCard(anchor, size, obstacles, bounds, grid = null, near = 360) {
    const { x, y } = anchor, { w, h } = size;
    const cands = [[x + 18, y - 18 - h], [x - 26 - w, y - 18 - h], [x + 18, y + 48], [x - 26 - w, y + 48]]
      .map(([cx, cy]) => clampRect({ x: cx, y: cy, w, h }, bounds));
    const dist = r => Math.hypot(Math.max(r.x - x, 0, x - r.x - w), Math.max(r.y - y, 0, y - r.y - h));
    if (grid) for (const q of quietRects(grid, { minW: w, minH: h })) {
      const r = placeInQuiet(size, anchor, [q], obstacles, bounds, grid);
      if (r && dist(r) <= near) cands.push(r);
    }
    const score = (r, i) => [Math.round(cost(r, obstacles)), Math.round(busyArea(r, grid) / 256), Math.round(dist(r) / 48), i];
    let best = 0, bs = score(cands[0], 0);
    for (let i = 1; i < cands.length; i++) {
      const s = score(cands[i], i);
      for (let j = 0; j < s.length; j++) if (s[j] !== bs[j]) { if (s[j] < bs[j]) { best = i; bs = s; } break; }
    }
    return cands[best];
  }

  // Areas a mark covers that labels and sketches should stay off (arrows: just their padded ends).
  function markBoxes(m) {
    const rect = (x1, y1, x2, y2, pad = 0) => ({ x: Math.min(x1, x2) - pad, y: Math.min(y1, y2) - pad, w: Math.abs(x2 - x1) + pad * 2, h: Math.abs(y2 - y1) + pad * 2 });
    switch (m.kind) {
      case 'circle': { const rx = m.r * 1.12 * 1.1, ry = m.r * 1.1; return [{ x: m.x - rx, y: m.y - ry, w: rx * 2, h: ry * 2 }]; }
      case 'pin': return [rect(m.x, m.y, m.x, m.y, 12)];
      case 'arrow': // a route: its waypoints' bounding box
        if (m.pts && m.pts.length >= 3) { const xs = m.pts.map(p => p[0]), ys = m.pts.map(p => p[1]); return [rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 12)]; }
        return [rect(m.x1, m.y1, m.x1, m.y1, 12), rect(m.x2, m.y2, m.x2, m.y2, 12)];
      case 'callout': return [rect(m.x, m.y, m.x, m.y, 23)]; // the 11 px ring + 12
      case 'box': // a region map names a whole pane: only its corner brackets are kept clear
        if ((m.forms || []).includes('fill')) { const b = regionBox(m); return bracketArms(b).map(l => { const xs = l.map(p => p[0]), ys = l.map(p => p[1]); return rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 6); }); }
        return [rect(m.x1, m.y1, m.x2, m.y2, 6)];
      case 'highlight': case 'spotlight': return [rect(m.x1, m.y1, m.x2, m.y2, 6)];
      case 'underline': return [rect(m.x1, m.y1 - 18, m.x2, m.y2 + 6)];
      case 'sketch': return m.card ? [{ x: m.card.x, y: m.card.y, w: m.card.W, h: m.card.H }] : [];
      default: return [];
    }
  }

  // Pairs of rects that overlap (the preview logs this for placed labels).
  function countOverlaps(rects) {
    let n = 0;
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlapArea(rects[i], rects[j]) > 0) n++;
    return n;
  }

  // Smooth stroke through pts: quadratic curves via midpoints (adds to the current path).
  function smoothPath(g, pts) {
    if (!pts.length) return;
    g.moveTo(pts[0][0], pts[0][1]);
    if (pts.length < 3) { if (pts[1]) g.lineTo(pts[1][0], pts[1][1]); return; }
    for (let i = 1; i < pts.length - 1; i++) {
      const [x, y] = pts[i], [nx, ny] = pts[i + 1];
      g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    const last = pts[pts.length - 1];
    g.lineTo(last[0], last[1]);
  }

  // ---------- empty space (SPEC §10.6) ----------
  // Busy grid from a screenshot: pixels RGBA (or BGRA) w x h; a cell of `cell` px is busy when its luminance
  // range passes 28 (text, icons, borders; flat fills and soft gradients stay quiet).
  // Returns {cell, cols, rows, bits} (bits[r * cols + c] = 1 when busy), in the input's pixel units.
  function busyGrid(pixels, w, h, { cell = 16, bgra = false, threshold = 28 } = {}) {
    const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell), lo = new Uint8Array(cols * rows).fill(255), hi = new Uint8Array(cols * rows);
    const R = bgra ? 2 : 0, B = bgra ? 0 : 2;
    for (let y = 0; y < h; y++) {
      const rowBase = ((y / cell) | 0) * cols;
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        const L = (pixels[i + R] * 54 + pixels[i + 1] * 183 + pixels[i + B] * 19) >> 8, k = rowBase + ((x / cell) | 0);
        if (L < lo[k]) lo[k] = L;
        if (L > hi[k]) hi[k] = L;
      }
    }
    const bits = new Uint8Array(cols * rows);
    for (let k = 0; k < bits.length; k++) bits[k] = hi[k] - lo[k] > threshold ? 1 : 0;
    return { cell, cols, rows, bits };
  }

  // Area (px²) of r over busy cells.
  function busyArea(r, grid) {
    if (!grid) return 0;
    const { cell, cols, rows, bits } = grid;
    let s = 0;
    for (let row = Math.max(0, Math.floor(r.y / cell)); row < Math.min(rows, Math.ceil((r.y + r.h) / cell)); row++)
      for (let c = Math.max(0, Math.floor(r.x / cell)); c < Math.min(cols, Math.ceil((r.x + r.w) / cell)); c++)
        if (bits[row * cols + c]) s += overlapArea(r, { x: c * cell, y: row * cell, w: cell, h: cell });
    return s;
  }
  const busyFraction = (r, grid) => (r.w * r.h ? busyArea(r, grid) / (r.w * r.h) : 0);

  // Maximal empty rectangles (histogram method), the `max` largest that are at least minW x minH and not inside
  // a larger one already kept.
  function quietRects(grid, { minW = 120, minH = 60, max = 6 } = {}) {
    const { cell, cols, rows, bits } = grid, heights = new Array(cols).fill(0), found = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) heights[c] = bits[r * cols + c] ? 0 : heights[c] + 1;
      const stack = [];
      for (let c = 0; c <= cols; c++) {
        const h = c < cols ? heights[c] : 0;
        let start = c;
        while (stack.length && stack[stack.length - 1].h > h) {
          const top = stack.pop();
          const rect = { x: top.start * cell, y: (r - top.h + 1) * cell, w: (c - top.start) * cell, h: top.h * cell };
          if (rect.w >= minW && rect.h >= minH) found.push(rect);
          start = top.start;
        }
        if (h > 0 && (!stack.length || stack[stack.length - 1].h < h)) stack.push({ start, h });
      }
    }
    found.sort((a, b) => b.w * b.h - a.w * a.h);
    const out = [];
    for (const r of found) {
      if (out.some(o => inside(r, o))) continue;
      out.push(r);
      if (out.length >= max) break;
    }
    return out;
  }

  // A card/callout of `size` in quiet space: inside each quiet rect that fits, the spot nearest `anchor` and the
  // four corners; least busy + obstacle overlap wins, then the shortest distance to the anchor. null: none fits.
  function placeInQuiet(size, anchor, quiet, obstacles, bounds, grid) {
    const { w, h } = size;
    let best = null, bs = null;
    for (const q of quiet || []) {
      const x0 = Math.max(q.x, bounds.x), y0 = Math.max(q.y, bounds.y), x1 = Math.min(q.x + q.w, bounds.x + bounds.w), y1 = Math.min(q.y + q.h, bounds.y + bounds.h);
      if (x1 - x0 < w || y1 - y0 < h) continue;
      const cx = Math.max(x0, Math.min(anchor.x - w / 2, x1 - w)), cy = Math.max(y0, Math.min(anchor.y - h / 2, y1 - h));
      for (const [x, y] of [[cx, cy], [x0, y0], [x1 - w, y0], [x0, y1 - h], [x1 - w, y1 - h]]) {
        const r = { x, y, w, h };
        const s = [Math.round((busyArea(r, grid) + cost(r, obstacles)) / 64), Math.hypot(x + w / 2 - anchor.x, y + h / 2 - anchor.y)];
        if (!bs || s[0] < bs[0] || (s[0] === bs[0] && s[1] < bs[1])) { best = r; bs = s; }
      }
    }
    return best;
  }

  // Does segment a-b pass through rect r (Liang-Barsky)?
  function segHits(a, b, r) {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (const [p, q] of [[-dx, a[0] - r.x], [dx, r.x + r.w - a[0]], [-dy, a[1] - r.y], [dy, r.y + r.h - a[1]]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
    return t0 < t1;
  }
  // Busy cells a polyline crosses (each counted once).
  function busyCrossed(pts, grid) {
    if (!grid) return 0;
    const seen = new Set(), step = grid.cell / 2;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
      for (let j = 0; j <= n; j++) {
        const c = Math.floor((ax + (bx - ax) * j / n) / grid.cell), r = Math.floor((ay + (by - ay) * j / n) / grid.cell);
        if (c >= 0 && r >= 0 && c < grid.cols && r < grid.rows && grid.bits[r * grid.cols + c]) seen.add(r * grid.cols + c);
      }
    }
    return seen.size;
  }

  // Leader from a target point to a plate rect: straight to its nearest edge point, or an elbow (H then V, V then
  // H) to a side's midpoint. Cost = busy cells crossed + 10 x boxes crossed (obstacles and the plate itself) +
  // length / 100; the cheapest wins. Returns {pts, cost, crossed} (crossed: obstacle boxes it passes through).
  function routeLeader(from, rect, grid, obstacles = []) {
    const f = [from.x, from.y], { x, y, w, h } = rect;
    const near = [Math.max(x, Math.min(from.x, x + w)), Math.max(y, Math.min(from.y, y + h))];
    const sides = [[x, y + h / 2], [x + w, y + h / 2], [x + w / 2, y], [x + w / 2, y + h]];
    const cands = [[f, near]];
    for (const s of sides) cands.push([f, [s[0], f[1]], s], [f, [f[0], s[1]], s]);
    const plate = { x: x + 2, y: y + 2, w: w - 4, h: h - 4 };
    let best = null;
    for (const pts of cands) {
      let len = 0, crossed = 0, own = false;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (segHits(pts[i - 1], pts[i], plate)) own = true;
      }
      for (const o of obstacles) if (pts.some((p, i) => i && segHits(pts[i - 1], p, o))) crossed++;
      const c = busyCrossed(pts, grid) + 10 * (crossed + (own ? 1 : 0)) + len / 100;
      if (!best || c < best.cost) best = { pts, cost: c, crossed };
    }
    return best;
  }

  // ---------- diagram card layout (SKETCH flow) ----------
  // Boxes left to right by dependency depth; too wide: top-down rows by depth; still too big: a grid in reading
  // order. measure(text) = the node label's width in px. Returns {W, H, pos: {name: {x, y, w, h}}, title}
  // (card-local px), always within maxW x maxH for up to 8 nodes.
  function layoutFlow(m, measure, { maxW = 560, maxH = 420 } = {}) {
    const PAD = 24, BH = 44, TITLE = m.title ? 46 : 0, NW_MIN = 96, NW_MAX = 220;
    const nodes = m.nodes || [], edges = m.edges || [];
    const nodeW = n => Math.round(Math.max(NW_MIN, Math.min(NW_MAX, measure(n) + 44)));
    const level = Object.fromEntries(nodes.map(n => [n, 0]));
    // An edge that closes a cycle (Retry->Fetch) is a back edge: it sets no depth (else every node of a loop lands in
    // its own column) and is drawn as a loop under the nodes (loopY) when the layout is horizontal.
    const kids = {}, fwd = [], back = [];
    const reaches = (a, b, seen = new Set()) => a === b || (!seen.has(a) && (seen.add(a), (kids[a] || []).some(k => reaches(k, b, seen))));
    for (const e of edges) {
      if (e.from === e.to || !(e.from in level) || !(e.to in level)) continue;
      if (reaches(e.to, e.from)) back.push(e); else { fwd.push(e); (kids[e.from] ||= []).push(e.to); }
    }
    for (let k = 0; k < nodes.length; k++) for (const e of fwd) level[e.to] = Math.max(level[e.to], level[e.from] + 1);
    const groups = [], loops = new Set(back.map(e => e.from));
    for (const n of nodes) (groups[level[n]] ||= []).push(n);
    for (const g of groups) if (g) g.sort((a, b) => loops.has(a) - loops.has(b)); // a loop's source last in its column: the loop leaves from the bottom node
    const filled = groups.filter(Boolean);
    const pos = {};
    // Horizontal: one column per depth.
    {
      const GX = edges.some(e => e.label) ? 96 : 64, GY = 22, colW = filled.map(c => Math.max(...c.map(nodeW))), rows = Math.max(0, ...filled.map(c => c.length));
      const W = PAD * 2 + colW.reduce((a, b) => a + b, 0) + GX * Math.max(0, filled.length - 1);
      const LOOP = back.length ? 40 : 0, H = PAD * 2 + TITLE + rows * BH + Math.max(0, rows - 1) * GY + LOOP;
      if (W <= maxW && H <= maxH) {
        let cx = PAD;
        filled.forEach((c, ci) => {
          const colH = c.length * BH + (c.length - 1) * GY, top = PAD + TITLE + (H - LOOP - PAD * 2 - TITLE - colH) / 2;
          c.forEach((n, ri) => { const w = nodeW(n); pos[n] = { x: cx + (colW[ci] - w) / 2, y: top + ri * (BH + GY), w, h: BH }; });
          cx += colW[ci] + GX;
        });
        return { W: Math.max(W, titleW(m, measure, PAD)), H, pos, title: m.title || '', back: back.map(e => e.from + '->' + e.to), ...(LOOP && { loopY: H - PAD - LOOP / 2 + 6 }) };
      }
    }
    // Vertical: one row per depth.
    {
      const GX = 24, GY = 40, rowW = filled.map(r => r.reduce((s, n) => s + nodeW(n), 0) + GX * (r.length - 1));
      const W = PAD * 2 + Math.max(0, ...rowW), H = PAD * 2 + TITLE + filled.length * BH + Math.max(0, filled.length - 1) * GY;
      if (W <= maxW && H <= maxH) {
        const WW = Math.max(W, titleW(m, measure, PAD));
        filled.forEach((r, ri) => {
          let x = (WW - rowW[ri]) / 2;
          for (const n of r) { const w = nodeW(n); pos[n] = { x, y: PAD + TITLE + ri * (BH + GY), w, h: BH }; x += w + GX; }
        });
        return { W: WW, H, pos, title: m.title || '' };
      }
    }
    // Grid in reading order (by depth, then as given), equal widths.
    const GX = 40, GY = 22, order = filled.flat(), nw = Math.max(NW_MIN, ...order.map(nodeW));
    const k = Math.max(1, Math.min(order.length, Math.floor((maxW - PAD * 2 + GX) / (nw + GX))));
    const rows = Math.ceil(order.length / k);
    const W = PAD * 2 + k * nw + (k - 1) * GX, H = PAD * 2 + TITLE + rows * BH + (rows - 1) * GY;
    order.forEach((n, i) => { pos[n] = { x: PAD + (i % k) * (nw + GX), y: PAD + TITLE + Math.floor(i / k) * (BH + GY), w: nw, h: BH }; });
    return { W, H, pos, title: m.title || '' };
  }
  const titleW = (m, measure, pad) => (m.title ? Math.min(560, measure(m.title) * 1.35 + pad * 2) : 0); // title type is ~1.33x the node type

  // ---------- v0.6 primitives (SPEC §10.5, §10.6) ----------
  // A callout plate (or the zoom lens): candidates in each quiet rect (the spot nearest the target), and the label
  // spots around the target. A clean one (no busy cells or obstacles under it) within `near` DIPs of the target
  // wins, then a clean one anywhere, then the least covered; among equals the one whose leader from the target
  // crosses the least text, then the nearest. leaderObstacles: boxes a leader must not cross. Never null.
  function placeCallout(size, anchor, quiet, obstacles, bounds, grid, near = 320, leaderObstacles = []) {
    const cands = [];
    for (const q of quiet || []) { const r = placeInQuiet(size, anchor, [q], obstacles, bounds, grid); if (r) cands.push(r); }
    cands.push(placeLabel(anchor, size, obstacles, bounds, 28, grid));
    let best = null, bs = null;
    for (const r of cands) {
      const under = busyArea(r, grid) + 8 * cost(r, obstacles), d = Math.hypot(Math.max(r.x - anchor.x, 0, anchor.x - r.x - r.w), Math.max(r.y - anchor.y, 0, anchor.y - r.y - r.h));
      const L = routeLeader(anchor, r, grid, leaderObstacles), s = [under ? 2 + under / 1e6 : d > near ? 1 : 0, Math.round(L.cost - L.pts.reduce((t, p, i) => t + (i ? Math.hypot(p[0] - L.pts[i - 1][0], p[1] - L.pts[i - 1][1]) : 0), 0) / 100), d];
      if (!bs || s[0] < bs[0] || (s[0] === bs[0] && (s[1] < bs[1] || (s[1] === bs[1] && s[2] < bs[2])))) { best = r; bs = s; }
    }
    return best;
  }

  // Stamp (a disc of radius r) beside a target box: right, left, above, below; a round target (a ring) first on
  // the ring at 45 degrees top right, and top left after the sides (beside the box's upper part, so a tall box gets it near its
  // top). The first candidate clear of `avoid` (labels, other marks; not the target itself) wins, the ones off the
  // target only when at most half over busy cells; else the cheapest (overlap first, then busy area). Returns {x, y}.
  function placeStamp(box, r, avoid, bounds, gap = 6, grid = null, round = false) {
    const cy = box.y + Math.min(box.h / 2, r + 4), cx = box.x + box.w / 2, k = 0.36; // on the ring: 0.72 of the radius
    const side = [[box.x + box.w + gap + r, cy], [box.x - gap - r, cy], [cx, box.y - gap - r], [cx, box.y + box.h + gap + r]];
    const cands = round ? [[cx + box.w * k, box.y + box.h / 2 - box.h * k], side[0], side[1], [cx - box.w * k, box.y + box.h / 2 - box.h * k], side[2], side[3]] : side;
    let best = null, bc = Infinity;
    for (const [i, [x, y]] of cands.entries()) {
      const rect = { x: x - r, y: y - r, w: r * 2, h: r * 2 };
      if (!inside(rect, bounds)) continue;
      const ov = cost(rect, avoid), busy = busyArea(rect, grid);
      if (!ov && ((round && i === 0) || busy <= rect.w * rect.h / 2)) return { x, y }; // free (the corner on a ring always is; elsewhere at most half over busy cells)
      const c = (ov > 0 ? 1e6 : 0) + ov + busy / 24; // a plate under it only when every spot has one
      if (c < bc) { best = { x, y }; bc = c; }
    }
    return best || { x: Math.max(bounds.x + r, Math.min(cands[0][0], bounds.x + bounds.w - r)), y: Math.max(bounds.y + r, Math.min(cy, bounds.y + bounds.h - r)) };
  }

  // Auto legend: the meanings on screen in a fixed order, only when two or more of them show (else []).
  const LEGEND = ['ok', 'no', 'warn', 'tip'];
  function legendTones(marks) {
    const live = new Set(marks.map(m => m.tone));
    const out = LEGEND.filter(t => live.has(t));
    return out.length >= 2 ? out : [];
  }

  // Zoom: the source box of a CIRCLE or BOX mark, and that box grown by 20 % (clamped to the image) for the crop.
  function zoomSource(m) {
    if (m.kind === 'circle') { const rx = m.r * 1.12; return { x: m.x - rx, y: m.y - m.r, w: rx * 2, h: m.r * 2 }; }
    return { x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) };
  }
  function cropRect(src, W, H) {
    const x = Math.max(0, src.x - src.w * 0.1), y = Math.max(0, src.y - src.h * 0.1);
    return { x, y, w: Math.min(W, src.x + src.w * 1.1) - x, h: Math.min(H, src.y + src.h * 1.1) - y };
  }
  // The lens for a crop of src {w, h} (DIPs): 2.5x, less when that is too big (down to 2x, then to 1.5x before
  // anything is cut), grown to 160 DIPs wide for tiny sources; at most 480 wide and maxH tall. Returns
  // {w, h, scale, cropped}: cropped is true only when the whole source cannot show at 1.5x.
  function lensSize(src, bounds, { minW = 160, maxW = 480, maxH = 300 } = {}) {
    const mw = Math.min(maxW, bounds.w * 0.6), mh = Math.min(maxH, bounds.h * 0.5);
    let s = Math.min(2.5, mw / src.w, mh / src.h);
    if (src.w * s < minW) s = Math.min(minW / src.w, mh / src.h, 6); // tiny: magnify more
    const cropped = s < 1.5;
    if (cropped) s = 1.5;
    return { w: Math.min(mw, src.w * s), h: Math.min(mh, src.h * s), scale: s, cropped };
  }

  // Region map corner brackets for a box: four L-shaped polylines, arms min(28, 18 % of the side).
  // A region's brackets sit 8 DIPs inside its box: whole on screen when the region runs to the screen's edge, and
  // two regions that share an edge get a gap between their corners instead of one T-shaped knot.
  function regionBox(m, inset = 8) {
    const x = Math.min(m.x1, m.x2), y = Math.min(m.y1, m.y2), w = Math.abs(m.x2 - m.x1), h = Math.abs(m.y2 - m.y1), k = Math.min(inset, w / 4, h / 4);
    return { x: x + k, y: y + k, w: w - k * 2, h: h - k * 2 };
  }
  function bracketArms(b) {
    const ax = Math.min(28, b.w * 0.18), ay = Math.min(28, b.h * 0.18), x2 = b.x + b.w, y2 = b.y + b.h;
    return [[[b.x + ax, b.y], [b.x, b.y], [b.x, b.y + ay]], [[x2 - ax, b.y], [x2, b.y], [x2, b.y + ay]],
      [[x2, y2 - ay], [x2, y2], [x2 - ax, y2]], [[b.x, y2 - ay], [b.x, y2], [b.x + ax, y2]]];
  }

  // Brace: the side of the box with the most quiet space beside it (a 150 DIP strip, on screen, least busy and
  // least covered by obstacles; ties: right, left, below, above).
  function braceSide(box, grid, bounds, obstacles = [], depth = 150) {
    const strips = {
      right: { x: box.x + box.w, y: box.y, w: depth, h: box.h }, left: { x: box.x - depth, y: box.y, w: depth, h: box.h },
      bottom: { x: box.x, y: box.y + box.h, w: box.w, h: depth * 0.4 }, top: { x: box.x, y: box.y - depth * 0.4, w: box.w, h: depth * 0.4 },
    };
    let best = 'right', bc = Infinity;
    for (const [side, r] of Object.entries(strips)) {
      if (!inside(r, bounds)) continue;
      const c = Math.round((busyFraction(r, grid) + cost(r, obstacles) / (r.w * r.h)) * 20);
      if (c < bc) { best = side; bc = c; }
    }
    return best;
  }
  // A curly brace along `side` of box, 10 DIPs off it, depth d: {pts, tip, out} (out: the unit outward normal).
  function bracePath(box, side, d = 16, off = 10) {
    const vertical = side === 'left' || side === 'right', len = vertical ? box.h : box.w;
    const sign = side === 'right' || side === 'bottom' ? 1 : -1, q = Math.min(14, len / 4), m = len / 2;
    const local = [];
    const quad = (p0, c, p1) => { for (let i = 1; i <= 8; i++) { const t = i / 8, u = 1 - t; local.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]); } };
    local.push([0, 0]); // [along, out]
    quad([0, 0], [0, d / 2], [q, d / 2]); local.push([m - q, d / 2]); quad([m - q, d / 2], [m, d / 2], [m, d]);
    quad([m, d], [m, d / 2], [m + q, d / 2]); local.push([len - q, d / 2]); quad([len - q, d / 2], [len, d / 2], [len, 0]);
    const base = vertical ? (sign > 0 ? box.x + box.w + off : box.x - off) : (sign > 0 ? box.y + box.h + off : box.y - off);
    const map = ([a, o]) => (vertical ? [base + sign * o, box.y + a] : [box.x + a, base + sign * o]);
    return { pts: local.map(map), tip: map([m, d]), out: vertical ? [sign, 0] : [0, sign] };
  }

  // An arrow's head ends just short of the text it points at: the polyline cut back (2 DIP steps, at most `max`)
  // until a 12 DIP square at its tip is off busy cells. Unchanged when no grid, the tip is quiet already or no such
  // spot is within reach.
  function quietTip(pts, grid, max = 36) {
    if (!grid || pts.length < 2) return pts;
    const quietAt = ([x, y]) => !busyArea({ x: x - 6, y: y - 6, w: 12, h: 12 }, grid);
    if (quietAt(pts[pts.length - 1])) return pts;
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    for (let d = 2; d <= Math.min(max, L / 2); d += 2) {
      const cut = trimPolyline(pts, 0, d);
      if (quietAt(cut[cut.length - 1])) return cut;
    }
    return pts;
  }

  // Cuts d0 DIPs off the start and d1 off the end of a polyline (leaders start outside the target ring).
  function trimPolyline(pts, d0 = 0, d1 = 0) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = cum[cum.length - 1], a = Math.min(d0, L / 2), b = Math.max(a, L - d1);
    const at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const s = cum[i] - cum[i - 1] || 1, f = (d - cum[i - 1]) / s; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]; };
    const out = [at(a)];
    for (let i = 1; i < pts.length - 1; i++) if (cum[i] > a && cum[i] < b) out.push(pts[i]);
    out.push(at(b));
    return out;
  }

  // Links back (§10.6.6): a word of 3+ letters (not a stop word) shared by a mark label and a diagram node.
  const STOP = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'from', 'your', 'you', 'are', 'its', 'into', 'then', 'here', 'there', 'what', 'when', 'how', 'not', 'all', 'one']);
  const words = s => String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g)?.filter(w => !STOP.has(w)) || [];
  function sharedWord(a, b) { const w = new Set(words(a)); return words(b).find(x => w.has(x)) || null; }

  // ---------- diagram layouts (SKETCH tree / timeline / cycle / bars / compare) ----------
  // Each returns {kind, W, H, title, pos: {name: rect}, nodes: [{name, x, y, w, h, ...}], edges: [{from, to, label,
  // pts}], ...} in card-local px, within maxW x maxH. measure(text, size) = text width at that font size.
  const PADC = 24, BHC = 44;
  const titleBand = m => (m.title ? 46 : 0);
  const fitTitle = (W, m, measure, maxW) => Math.min(maxW, Math.max(W, m.title ? measure(m.title, 20) + PADC * 2 : 0));
  const nodeWidth = (n, measure, max = 200) => Math.round(Math.max(88, Math.min(max, measure(n, 15) + 44)));
  const withPos = L => ({ ...L, pos: Object.fromEntries(L.nodes.map(n => [n.name, n])) });

  function layoutTree(m, measure, { maxW = 560, maxH = 420 } = {}) {
    const nodes = m.nodes || [], edges = (m.edges || []).filter(e => e.from !== e.to), depth = {}, parent = {};
    const roots = nodes.filter(n => !edges.some(e => e.to === n));
    const queue = (roots.length ? roots : nodes.slice(0, 1)).map(n => ((depth[n] = 0), n));
    while (queue.length) { const n = queue.shift(); for (const e of edges) if (e.from === n && !(e.to in depth)) { depth[e.to] = depth[n] + 1; parent[e.to] = n; queue.push(e.to); } }
    for (const n of nodes) if (!(n in depth)) depth[n] = 0;
    const rows = [];
    for (const n of nodes) (rows[depth[n]] ||= []).push(n);
    const filled = rows.filter(Boolean), TITLE = titleBand(m), GY = 36, GX = 16;
    if (PADC * 2 + TITLE + filled.length * BHC + (filled.length - 1) * GY > maxH) return flowLayout(m, measure, { maxW, maxH });
    // children under their parent: each row ordered by its parents' order
    for (let r = 1; r < filled.length; r++) { const prev = filled[r - 1]; filled[r].sort((a, b) => prev.indexOf(parent[a]) - prev.indexOf(parent[b])); }
    // Each row shares the card width among its own nodes; a row too crowded to read (under 60 px of label room
    // where a label needs more) is drawn as a flow instead.
    const capOf = r => Math.floor((maxW - PADC * 2 - GX * (r.length - 1)) / r.length), rowOf = {};
    filled.forEach(r => r.forEach(n => { rowOf[n] = r; }));
    if (filled.some(r => capOf(r) - 42 < 60 && r.some(n => nodeWidth(n, measure) > capOf(r)))) return flowLayout(m, measure, { maxW, maxH });
    const w = n => Math.min(capOf(rowOf[n]), nodeWidth(n, measure));
    const rowW = filled.map(r => r.reduce((s, n) => s + w(n), 0) + GX * (r.length - 1));
    const W = fitTitle(PADC * 2 + Math.max(...rowW), m, measure, maxW), H = PADC * 2 + TITLE + filled.length * BHC + (filled.length - 1) * GY;
    const out = [];
    filled.forEach((r, ri) => { let x = (W - rowW[ri]) / 2; for (const n of r) { out.push({ name: n, x, y: PADC + TITLE + ri * (BHC + GY), w: w(n), h: BHC }); x += w(n) + GX; } });
    const L = withPos({ kind: 'tree', W, H, title: m.title || '', nodes: out, edges: [] });
    for (const e of edges) {
      const a = L.pos[e.from], b = L.pos[e.to];
      if (!a || !b || depth[e.to] !== depth[e.from] + 1) continue;
      const ax = a.x + a.w / 2, bx = b.x + b.w / 2, y1 = a.y + a.h + 4, y2 = b.y - 6, mid = (y1 + y2) / 2;
      L.edges.push({ from: e.from, to: e.to, label: e.label, tone: e.tone, pts: Math.abs(ax - bx) < 2 ? [[ax, y1], [bx, y2]] : [[ax, y1], [ax, mid], [bx, mid], [bx, y2]] });
    }
    return L;
  }

  function layoutTimeline(m, measure, { maxW = 560 } = {}) {
    const items = m.nodes || [], n = items.length, TITLE = titleBand(m), vals = m.values || {};
    const want = Math.max(...items.map(t => Math.max(measure(t, 15), measure(String(vals[t] || ''), 13)) + 20), 84);
    const slot = Math.max(56, Math.min(150, want, (maxW - PADC * 2) / n));
    const W = fitTitle(Math.max(300, PADC * 2 + slot * n), m, measure, maxW), x0 = (W - slot * n) / 2;
    const labelY = PADC + TITLE + 4, axisY = labelY + 20 + 18, dateY = axisY + 16, H = dateY + 18 + PADC;
    const nodes = items.map((name, i) => {
      const cx = x0 + slot * (i + 0.5), lw = Math.min(slot - 10, measure(name, 15)), dw = Math.min(slot - 10, measure(String(vals[name] || ''), 13));
      return { name, x: cx - lw / 2, y: labelY, w: lw, h: 20, cx, date: vals[name] ? String(vals[name]) : '', dateRect: { x: cx - dw / 2, y: dateY, w: dw, h: 18 }, max: slot - 10 };
    });
    return withPos({ kind: 'timeline', W, H, title: m.title || '', nodes, edges: [], axis: { x1: x0 + 8, x2: x0 + slot * n - 8, y: axisY } });
  }

  function layoutCycle(m, measure, { maxW = 560, maxH = 420 } = {}) {
    const items = m.nodes || [], n = items.length, TITLE = titleBand(m), BH = 40;
    for (const cap of [170, 140, 112, 96]) {
      const w = items.map(t => Math.min(cap, nodeWidth(t, measure, cap))), wm = Math.max(...w);
      const RX = (maxW - PADC * 2 - wm) / 2, RY = (maxH - PADC * 2 - TITLE - BH) / 2;
      for (let f = 0.45; f <= 1.001; f += 0.05) {
        const rx = RX * f, ry = RY * Math.min(1, f * 1.1), cxs = [];
        const ang = i => -Math.PI / 2 + (2 * Math.PI * i) / n;
        const rects = items.map((t, i) => ({ name: t, x: Math.cos(ang(i)) * rx - w[i] / 2, y: Math.sin(ang(i)) * ry - BH / 2, w: w[i], h: BH, a: ang(i) }));
        let clash = false;
        for (let i = 0; i < n && !clash; i++) for (let j = i + 1; j < n; j++) if (overlapArea(grow(rects[i], 8), rects[j]) > 0) { clash = true; break; }
        if (clash) continue;
        const minX = Math.min(...rects.map(r => r.x)), maxX = Math.max(...rects.map(r => r.x + r.w)), minY = Math.min(...rects.map(r => r.y)), maxY = Math.max(...rects.map(r => r.y + r.h));
        const W = fitTitle(maxX - minX + PADC * 2, m, measure, maxW), H = maxY - minY + PADC * 2 + TITLE, ox = (W - (maxX - minX)) / 2 - minX, oy = PADC + TITLE - minY;
        for (const r of rects) { r.x += ox; r.y += oy; }
        const L = withPos({ kind: 'cycle', W, H, title: m.title || '', nodes: rects, edges: [], centre: [ox, oy], rx, ry });
        const pairs = (m.edges || []).length ? m.edges : items.map((t, i) => ({ from: t, to: items[(i + 1) % n], label: '' }));
        for (const e of pairs) {
          const a = L.pos[e.from], b = L.pos[e.to];
          if (!a || !b || a === b) continue;
          let a0 = a.a, a1 = b.a; while (a1 <= a0) a1 += Math.PI * 2;
          const pts = [];
          for (let k = 0; k <= 48; k++) {
            const t = a0 + (a1 - a0) * k / 48, p = [ox + Math.cos(t) * rx * 1.04, oy + Math.sin(t) * ry * 1.04];
            if (!L.nodes.some(r => p[0] > r.x - 7 && p[0] < r.x + r.w + 7 && p[1] > r.y - 7 && p[1] < r.y + r.h + 7)) pts.push(p);
            else if (pts.length) break;
          }
          if (pts.length >= 2) L.edges.push({ from: e.from, to: e.to, label: e.label || '', tone: e.tone, pts });
        }
        return L;
      }
    }
    return flowLayout(m, measure, { maxW, maxH });
  }
  const grow = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + d * 2, h: r.h + d * 2 });

  function layoutBars(m, measure, { maxW = 560 } = {}) {
    const items = (m.nodes || []).filter(t => typeof (m.values || {})[t] === 'number').slice(0, 6), TITLE = titleBand(m);
    const vals = items.map(t => Math.max(0, m.values[t])), max = Math.max(...vals, 0);
    const slot = Math.max(64, Math.min(120, Math.max(...items.map(t => measure(t, 13) + 16), 64), (maxW - PADC * 2) / items.length));
    const W = fitTitle(Math.max(280, PADC * 2 + slot * items.length), m, measure, maxW), x0 = (W - slot * items.length) / 2;
    const chartH = 170, top = PADC + TITLE + 22, base = top + chartH, barW = Math.min(64, slot - 24);
    const nodes = items.map((name, i) => {
      const h = max > 0 ? Math.max(6, (vals[i] / max) * chartH) : 6, cx = x0 + slot * (i + 0.5);
      return { name, value: m.values[name], x: cx - barW / 2, y: base - h, w: barW, h, cx, valueY: base - h - 12, nameY: base + 16, max: slot - 8 };
    });
    return withPos({ kind: 'bars', W, H: base + 32 + PADC, title: m.title || '', nodes, edges: [], base, x0, x1: x0 + slot * items.length });
  }

  function layoutCompare(m, measure, { maxW = 560 } = {}) {
    const heads = (m.nodes || []).slice(0, 2), TITLE = titleBand(m), GX = 20, ROW = 30;
    const colW = Math.min((maxW - PADC * 2 - GX) / 2, Math.max(170, ...heads.map(h => nodeWidth(h, measure, 240)), ...heads.flatMap(h => (m.values[h] || []).map(p => measure(p, 13) + 34))));
    const W = fitTitle(PADC * 2 + colW * 2 + GX, m, measure, maxW), x0 = (W - colW * 2 - GX) / 2, rows = Math.max(...heads.map(h => (m.values[h] || []).length));
    const nodes = heads.map((name, i) => {
      const x = x0 + i * (colW + GX), y = PADC + TITLE;
      return { name, x, y, w: colW, h: BHC, cat: i, points: (m.values[name] || []).map((t, k) => ({ text: t, x, y: y + BHC + 12 + k * ROW, w: colW, h: ROW - 6 })) };
    });
    return withPos({ kind: 'compare', W, H: PADC * 2 + TITLE + BHC + 12 + rows * ROW, title: m.title || '', nodes, edges: [] });
  }

  // The card layout for a sketch by its layout word (flow when none).
  function layoutSketch(m, measure, opts) {
    const f = { tree: layoutTree, timeline: layoutTimeline, cycle: layoutCycle, bars: layoutBars, compare: layoutCompare }[m.layout];
    if (f) return f(m, measure, opts);
    return flowLayout(m, measure, opts);
  }
  function flowLayout(m, measure, opts) {
    const L = layoutFlow(m, t => measure(t, 15), opts);
    return { ...L, kind: 'flow', nodes: Object.entries(L.pos).map(([name, r]) => ({ name, ...r })), edges: [] };
  }

  const api = { overlapArea, placeLabel, placeSketch, placeCaption, placeCard, markBoxes, countOverlaps, smoothPath, busyGrid, busyArea, busyFraction, quietRects, placeInQuiet, routeLeader, segHits, layoutFlow,
    placeCallout, placeStamp, legendTones, quietTip, zoomSource, cropRect, lensSize, regionBox, bracketArms, braceSide, bracePath, trimPolyline, sharedWord,
    layoutTree, layoutTimeline, layoutCycle, layoutBars, layoutCompare, layoutSketch };
  globalThis.buddyLayout = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
