// Annotations (circle/arrow/box/highlight/underline/pin/spotlight) and whiteboard sketches.
// Loaded after layout.js and before overlay.js; shares the canvas context `g` via window.buddyInk.
(function () {
  const INK = '#2563eb', HL = 'rgba(250, 204, 21, 0.38)', HAND = '"Segoe Print", "Comic Sans MS", "Segoe UI", sans-serif';
  const { placeSketch, markBoxes, smoothPath } = buddyLayout;
  let g, bubble, badge, reserve, forget, labelRects, ease, bez;
  let marks = [], fadeAt = 0, uid = 0;
  const steps = new Map(); // step numbers sent by id, possibly before their mark arrives

  buddy.on('mark', m => {
    fadeAt = 0;
    if (m.kind === 'spotlight') drop(x => x.kind === 'spotlight'); // one spotlight at a time
    marks.push({ ...m, step: m.step ?? steps.get(m.id), uid: ++uid, t0: performance.now(), seed: Math.random() * 1000 });
    if (marks.length > 12) { const first = marks[0]; drop(x => x === first); }
  });
  buddy.on('mark-step', s => { steps.set(s.id, s.step); for (const m of marks) if (m.id === s.id) m.step = s.step; });
  buddy.on('marks-clear', () => { if (marks.length) fadeAt = performance.now(); });

  // Removes marks and their placed labels/badges from the overlay's label registry.
  function drop(pred) {
    for (const m of marks.filter(pred)) forget(k => k === `m${m.uid}` || k === `b${m.uid}`);
    marks = marks.filter(m => !pred(m));
  }

  const clamp01 = v => Math.max(0, Math.min(1, v));
  const wobble = (seed, t, amp) => Math.sin(seed + t * 7.3) * amp + Math.sin(seed * 1.7 + t * 13.1) * amp * 0.5;

  // Stroke twice: a soft white halo for contrast on any background, then the ink.
  function inkStroke(path, width = 3.2) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = width + 3.5; path(); g.stroke();
    g.strokeStyle = INK; g.lineWidth = width; g.shadowColor = 'rgba(37,99,235,0.45)'; g.shadowBlur = 6; path(); g.stroke();
    g.restore();
  }
  // Step badge at the label anchor (reserved so other labels keep off it), then the label beside it.
  function label(m, x, y) {
    if (m.step) { reserve(`b${m.uid}`, { x: x - 11, y: y - 11, w: 22, h: 22 }); badge(x, y, m.step); }
    const text = m.step && m.label ? `${m.step} · ${m.label}` : m.label;
    if (text) bubble(x, y, text, `m${m.uid}`);
  }

  function drawCircle(m, p) {
    const n = 24, end = Math.PI * 2 * 1.03 * p, a0 = -2.2, pts = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, a = a0 + end * u, r = m.r * (1 + wobble(m.seed, u, 0.04)) + u * m.r * 0.06;
      pts.push([m.x + Math.cos(a) * r * 1.12, m.y + Math.sin(a) * r]);
    }
    inkStroke(() => { g.beginPath(); smoothPath(g, pts); });
    if (p >= 1) label(m, m.x + m.r * 0.8, m.y - m.r * 0.75);
  }

  // Extra POINTs in one sentence: a small dot (the step badge when numbered) with its label.
  function drawPin(m, p) {
    if (m.step) { if (p >= 1) label(m, m.x, m.y); else badge(m.x, m.y, m.step, p); return; }
    g.save(); g.fillStyle = INK; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(m.x, m.y, 6 * p, 0, Math.PI * 2); g.fill(); g.stroke(); g.restore();
    if (p >= 1) label(m, m.x, m.y);
  }

  // Dims everything except one region (even-odd hole with 8 px padding), fading in over 250 ms.
  function drawSpotlight(m, el) {
    const a = clamp01(el / 250), x = Math.min(m.x1, m.x2) - 8, y = Math.min(m.y1, m.y2) - 8, w = Math.abs(m.x2 - m.x1) + 16, h = Math.abs(m.y2 - m.y1) + 16;
    g.save(); g.globalAlpha *= a; g.fillStyle = 'rgba(15,23,42,0.45)';
    g.beginPath(); g.rect(0, 0, innerWidth, innerHeight); g.roundRect(x, y, w, h, 10); g.fill('evenodd'); g.restore();
    if (a >= 1) label(m, x + w, y);
  }

  function drawArrow(m, p) {
    const dx = m.x2 - m.x1, dy = m.y2 - m.y1, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len, bow = Math.min(40, len * 0.12);
    const cx = (m.x1 + m.x2) / 2 + nx * bow, cy = (m.y1 + m.y2) / 2 + ny * bow;
    const t = clamp01(p / 0.85);
    const at = u => [bez(m.x1, cx, m.x2, u), bez(m.y1, cy, m.y2, u)];
    inkStroke(() => { g.beginPath(); for (let i = 0; i <= 40; i++) { const [x, y] = at(t * i / 40); i ? g.lineTo(x, y) : g.moveTo(x, y); } });
    if (p > 0.85) {
      const [ex, ey] = at(1), [bx, by] = at(0.94), ang = Math.atan2(ey - by, ex - bx), h = 14 * clamp01((p - 0.85) / 0.15);
      inkStroke(() => { g.beginPath(); g.moveTo(ex - Math.cos(ang - 0.5) * h, ey - Math.sin(ang - 0.5) * h); g.lineTo(ex, ey); g.lineTo(ex - Math.cos(ang + 0.5) * h, ey - Math.sin(ang + 0.5) * h); });
    }
    if (p >= 1) label(m, cx, cy);
  }

  function drawBox(m, p) {
    const x = Math.min(m.x1, m.x2) - 4, y = Math.min(m.y1, m.y2) - 4, w = Math.abs(m.x2 - m.x1) + 8, h = Math.abs(m.y2 - m.y1) + 8;
    const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
    inkStroke(() => {
      let left = 2 * (w + h) * p;
      g.beginPath(); g.moveTo(x, y);
      for (let i = 1; i < pts.length && left > 0; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i], seg = Math.hypot(bx - ax, by - ay), f = Math.min(1, left / seg);
        g.lineTo(ax + (bx - ax) * f + wobble(m.seed, i, 1.2), ay + (by - ay) * f + wobble(m.seed + 3, i, 1.2));
        left -= seg;
      }
    }, 2.8);
    if (p >= 1) label(m, x + w, y);
  }

  function drawHighlight(m, p) {
    const x = Math.min(m.x1, m.x2) - 3, y = Math.min(m.y1, m.y2) - 2, w = (Math.abs(m.x2 - m.x1) + 6) * p, h = Math.abs(m.y2 - m.y1) + 4;
    g.save(); g.fillStyle = HL; g.beginPath(); g.roundRect(x, y, w, h, 4); g.fill(); g.restore();
    if (p >= 1) label(m, x + w, y);
  }

  function drawUnderline(m, p) {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const u = p * i / 12;
      pts.push([m.x1 + (m.x2 - m.x1) * u, m.y1 + (m.y2 - m.y1) * u + wobble(m.seed, u * 3, 1.4) + 3]);
    }
    inkStroke(() => { g.beginPath(); smoothPath(g, pts); }, 3);
    if (p >= 1) label(m, m.x2, m.y2);
  }

  // Whiteboard card: boxes laid out left-to-right by dependency depth.
  function layoutSketch(m) {
    if (m.layout) return m.layout;
    g.save(); g.font = `15px ${HAND}`;
    const level = Object.fromEntries(m.nodes.map(n => [n, 0]));
    for (let k = 0; k < m.nodes.length; k++)
      for (const e of m.edges) if (e.from !== e.to) level[e.to] = Math.max(level[e.to], Math.min(level[e.from] + 1, m.nodes.length - 1));
    const cols = [];
    for (const n of m.nodes) (cols[level[n]] ||= []).push(n);
    const filled = cols.filter(Boolean);
    const boxW = n => Math.max(90, g.measureText(n).width + 28), BH = 44, GX = 70, GY = 26, PAD = 26, TITLE = m.title ? 40 : 10;
    const colW = filled.map(c => Math.max(...c.map(boxW)));
    const rows = Math.max(...filled.map(c => c.length));
    const W = PAD * 2 + colW.reduce((a, b) => a + b, 0) + GX * (filled.length - 1);
    const H = PAD * 2 + TITLE + rows * BH + (rows - 1) * GY;
    const pos = {};
    let cx = PAD;
    filled.forEach((c, ci) => {
      const colH = c.length * BH + (c.length - 1) * GY, top = PAD + TITLE + (H - PAD * 2 - TITLE - colH) / 2;
      c.forEach((n, ri) => { const w = boxW(n); pos[n] = { x: cx + (colW[ci] - w) / 2, y: top + ri * (BH + GY), w, h: BH }; });
      cx += colW[ci] + GX;
    });
    g.restore();
    // Beside the cursor: right, left, below or above, whichever covers the least of the other marks and labels.
    const avoid = [...marks.filter(o => o !== m).flatMap(markBoxes), ...labelRects()];
    const { x, y } = placeSketch({ x: m.anchorX, y: m.anchorY }, { w: W, h: H }, avoid, { x: 16, y: 16, w: innerWidth - 32, h: innerHeight - 32 });
    return (m.layout = { x, y, W, H, pos });
  }

  function edgeEnds(a, b) {
    if (Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) > 10) {
      const right = b.x > a.x;
      return [right ? a.x + a.w : a.x, a.y + a.h / 2, right ? b.x : b.x + b.w, b.y + b.h / 2];
    }
    const down = b.y > a.y;
    return [a.x + a.w / 2, down ? a.y + a.h : a.y, b.x + b.w / 2, down ? b.y : b.y + b.h];
  }

  function drawSketch(m, el) {
    const L = layoutSketch(m);
    const appear = clamp01(el / 250);
    g.save(); g.globalAlpha *= appear; g.translate(L.x, L.y + (1 - appear) * 10);
    g.shadowColor = 'rgba(0,0,0,0.28)'; g.shadowBlur = 24; g.shadowOffsetY = 6;
    g.fillStyle = 'rgba(255,255,255,0.97)'; g.beginPath(); g.roundRect(0, 0, L.W, L.H, 16); g.fill();
    g.shadowColor = 'transparent';
    g.strokeStyle = 'rgba(37,99,235,0.35)'; g.lineWidth = 1.5; g.stroke();
    g.textBaseline = 'middle'; g.textAlign = 'center';
    if (m.title) { g.fillStyle = '#1e293b'; g.font = `bold 17px ${HAND}`; g.fillText(m.title, L.W / 2, 32); }
    const shownAt = {};
    m.nodes.forEach((n, i) => { shownAt[n] = 250 + i * 260; });
    m.edges.forEach((e, i) => { // edges draw once both ends exist
      const a = L.pos[e.from], b = L.pos[e.to];
      if (!a || !b || a === b) return;
      const p = clamp01((el - (Math.max(shownAt[e.from], shownAt[e.to]) + 150 + i * 60)) / 380);
      if (p <= 0) return;
      const [x1, y1, x2, y2] = edgeEnds(a, b), ang = Math.atan2(y2 - y1, x2 - x1);
      g.strokeStyle = INK; g.lineWidth = 2.4; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 + (x2 - x1) * p, y1 + (y2 - y1) * p); g.stroke();
      if (p >= 1) {
        g.beginPath(); g.moveTo(x2 - Math.cos(ang - 0.45) * 11, y2 - Math.sin(ang - 0.45) * 11); g.lineTo(x2, y2); g.lineTo(x2 - Math.cos(ang + 0.45) * 11, y2 - Math.sin(ang + 0.45) * 11); g.stroke();
        if (e.label) { g.font = `12px ${HAND}`; g.fillStyle = '#475569'; g.fillText(e.label, (x1 + x2) / 2, (y1 + y2) / 2 - 12); }
      }
    });
    for (const n of m.nodes) {
      const b = L.pos[n], p = clamp01((el - shownAt[n]) / 220);
      if (p <= 0) continue;
      g.save(); g.globalAlpha *= p; g.translate(b.x + b.w / 2, b.y + b.h / 2); g.scale(0.85 + 0.15 * p, 0.85 + 0.15 * p);
      g.fillStyle = '#eff6ff'; g.strokeStyle = INK; g.lineWidth = 2.2;
      g.beginPath(); g.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, 10); g.fill(); g.stroke();
      g.fillStyle = '#0f172a'; g.font = `15px ${HAND}`; g.fillText(n, 0, 1);
      g.restore();
    }
    g.restore();
  }

  const DRAW = { circle: drawCircle, arrow: drawArrow, box: drawBox, highlight: drawHighlight, underline: drawUnderline, pin: drawPin };

  window.buddyInk = {
    init(ctx, helpers) { g = ctx; ({ bubble, badge, reserve, forget, labelRects, ease, bez } = helpers); },
    stepFor: id => steps.get(id),
    obstacles: () => marks.flatMap(markBoxes),
    draw(now) {
      if (!marks.length) return;
      const fade = fadeAt ? 1 - clamp01((now - fadeAt) / 350) : 1;
      if (fade <= 0) { drop(() => true); steps.clear(); fadeAt = 0; return; }
      g.save(); g.globalAlpha = fade;
      for (const m of marks) if (m.kind === 'spotlight') drawSpotlight(m, now - m.t0); // under everything else
      for (const m of marks) {
        const el = now - m.t0;
        if (m.kind === 'sketch') drawSketch(m, el);
        else DRAW[m.kind]?.(m, ease(clamp01(el / (m.kind === 'highlight' ? 350 : 550))));
      }
      g.restore();
    },
  };
})();
