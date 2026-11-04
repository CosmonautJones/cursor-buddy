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
  // grid (optional, a busy grid in the same units): busy cells under a candidate cost too (1/16 of an obstacle, so
  // labels still keep off each other and the marks first).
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
      const c = cost(r, obstacles) + (grid ? busyArea(r, grid) / 16 : 0);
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
  // plate's x, so caption and face line up).
  function placeCaption(anchor, size, obstacles, bounds, away = null, prev = 0) {
    const { x, y } = anchor, { w, h } = size, rx = anchor.rx ?? x + 18;
    const cands = [[rx, y + 36], [x - 18 - w, y + 36], [rx, y - 18 - h], [x - 18 - w, y - 18 - h]]
      .map(([cx, cy]) => clampRect({ x: cx, y: cy, w, h }, bounds));
    const far = r => (away ? Math.round(Math.hypot(r.x + w / 2 - away.x, r.y + h / 2 - away.y) / 24) : 0);
    const score = (r, i) => [Math.round(cost(r, obstacles)), -far(r), i === prev ? 0 : 1, i];
    let best = 0, bs = score(cands[0], 0);
    for (let i = 1; i < cands.length; i++) {
      const s = score(cands[i], i);
      for (let j = 0; j < s.length; j++) if (s[j] !== bs[j]) { if (s[j] < bs[j]) { best = i; bs = s; } break; }
    }
    return { ...cands[best], side: best };
  }

  // Areas a mark covers that labels and sketches should stay off (arrows: just their padded ends).
  function markBoxes(m) {
    const rect = (x1, y1, x2, y2, pad = 0) => ({ x: Math.min(x1, x2) - pad, y: Math.min(y1, y2) - pad, w: Math.abs(x2 - x1) + pad * 2, h: Math.abs(y2 - y1) + pad * 2 });
    switch (m.kind) {
      case 'circle': { const rx = m.r * 1.12 * 1.1, ry = m.r * 1.1; return [{ x: m.x - rx, y: m.y - ry, w: rx * 2, h: ry * 2 }]; }
      case 'pin': return [rect(m.x, m.y, m.x, m.y, 12)];
      case 'arrow': return [rect(m.x1, m.y1, m.x1, m.y1, 12), rect(m.x2, m.y2, m.x2, m.y2, 12)];
      case 'box': case 'highlight': case 'spotlight': return [rect(m.x1, m.y1, m.x2, m.y2, 6)];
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
    for (let k = 0; k < nodes.length; k++)
      for (const e of edges) if (e.from !== e.to && e.from in level && e.to in level) level[e.to] = Math.max(level[e.to], Math.min(level[e.from] + 1, nodes.length - 1));
    const groups = [];
    for (const n of nodes) (groups[level[n]] ||= []).push(n);
    const filled = groups.filter(Boolean);
    const pos = {};
    // Horizontal: one column per depth.
    {
      const GX = edges.some(e => e.label) ? 96 : 64, GY = 22, colW = filled.map(c => Math.max(...c.map(nodeW))), rows = Math.max(0, ...filled.map(c => c.length));
      const W = PAD * 2 + colW.reduce((a, b) => a + b, 0) + GX * Math.max(0, filled.length - 1);
      const H = PAD * 2 + TITLE + rows * BH + Math.max(0, rows - 1) * GY;
      if (W <= maxW && H <= maxH) {
        let cx = PAD;
        filled.forEach((c, ci) => {
          const colH = c.length * BH + (c.length - 1) * GY, top = PAD + TITLE + (H - PAD * 2 - TITLE - colH) / 2;
          c.forEach((n, ri) => { const w = nodeW(n); pos[n] = { x: cx + (colW[ci] - w) / 2, y: top + ri * (BH + GY), w, h: BH }; });
          cx += colW[ci] + GX;
        });
        return { W: Math.max(W, titleW(m, measure, PAD)), H, pos, title: m.title || '' };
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

  const api = { overlapArea, placeLabel, placeSketch, placeCaption, markBoxes, countOverlaps, smoothPath, busyGrid, busyArea, busyFraction, quietRects, placeInQuiet, routeLeader, segHits, layoutFlow };
  globalThis.buddyLayout = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
