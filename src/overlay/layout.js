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
  function placeLabel(anchor, size, obstacles, bounds, gap = 10) {
    const { x, y } = anchor, { w, h } = size, far = gap + h + 30;
    const cands = [
      [x + gap, y - h - gap], [x - w - gap, y - h - gap], [x + gap, y + gap], [x - w - gap, y + gap],
      [x + gap, y - h / 2], [x - w - gap, y - h / 2], [x - w / 2, y - h - gap], [x - w / 2, y + gap],
      [x + gap, y - h - far], [x - w - gap, y - h - far], [x + gap, y + far], [x - w - gap, y + far],
    ].map(([cx, cy]) => ({ x: cx, y: cy, w, h }));
    let best = null, bestCost = Infinity;
    for (const r of cands) {
      if (!inside(r, bounds)) continue;
      const c = cost(r, obstacles);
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
      case 'sketch': return m.layout ? [{ x: m.layout.x, y: m.layout.y, w: m.layout.W, h: m.layout.H }] : [];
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

  const api = { overlapArea, placeLabel, placeSketch, placeCaption, markBoxes, countOverlaps, smoothPath };
  globalThis.buddyLayout = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
