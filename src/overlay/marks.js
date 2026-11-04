// Drawings (SPEC §10): cased-ink annotations (circle/arrow/box/highlight/underline/pin/spotlight, step badges)
// and diagram cards, revealed in step with speech. Loaded after motion.js and layout.js, before overlay.js;
// shares the canvas context `g` via window.buddyInk. Colours come only from theme.marks (no literals here: a
// test greps this file).
(function () {
  const T = buddyTheme, K = T.marks, KM = K.motion, M = buddyMotion;
  const { placeSketch, markBoxes, layoutFlow, placeInQuiet, quietRects } = buddyLayout;
  const FAR = 10000; // shadow-only passes draw the shape this far off-canvas and offset the shadow back
  let g, pill, reserve, forget, labelRects, buddyBox, calm;
  let marks = [], uid = 0, group = 0, lastSeg, breakGroup = false, settled = false, space = null, quiet = [], lastNow = 0;
  const steps = new Map(); // step numbers sent by id, possibly before their mark arrives
  const exempt = m => m.kind === 'sketch' || m.kind === 'spotlight'; // not counted in the live cap, never recede
  const toneOf = m => K.tones[m.tone] || K.tones.accent;
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const UI = (px, w = '') => `${w} ${px}px ${T.font}`.trim();
  const rand = s => { const v = Math.sin(s * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
  const seedOf = m => ((m.x ?? m.x1 ?? 0) * 13.7 + (m.y ?? m.y1 ?? 0) * 7.1 + (m.x2 ?? 0) * 3.3 + (m.y2 ?? 0) * 1.9 + (m.r ?? 0)) % 997;

  buddy.on('mark', m => {
    settled = false;
    if (breakGroup || m.seg !== lastSeg) { group++; lastSeg = m.seg; breakGroup = false; }
    if (m.kind === 'spotlight') drop(x => x.kind === 'spotlight'); // one spotlight at a time
    marks.push({ ...m, step: m.step ?? steps.get(m.id), uid: ++uid, arrive: performance.now(), group, order: m.order || 0, segMs: m.segMs || 0, seed: seedOf(m), level: 1 });
    if (marks.length > K.cap) { const first = marks[0]; drop(x => x === first); }
  });
  buddy.on('mark-step', s => { steps.set(s.id, s.step); for (const m of marks) if (m.id === s.id && m.step !== s.step) { m.step = s.step; m.bmp = null; } });
  // A new turn (or a press) clears: every live mark fades out over 350 ms; marks that arrive after keep showing.
  buddy.on('marks-clear', () => { const now = performance.now(); for (const m of marks) if (!m.outAt) { m.outAt = now; m.outMs = KM.fadeMs; } breakGroup = true; steps.clear(); });
  buddy.on('marks-settle', () => { settled = true; }); // speech is done: everything back to 100 % for the hold
  // The screenshot's busy grid in overlay DIPs (main sends it once per turn): labels and cards keep off busy cells.
  buddy.on('space', s => { space = s && s.bits ? s : null; quiet = space ? quietRects(space, { minW: 120, minH: 60 }) : []; });

  // Removes marks and their placed labels/badges from the overlay's label registry.
  function drop(pred) {
    for (const m of marks.filter(pred)) forget(k => k === `m${m.uid}` || k === `b${m.uid}`);
    marks = marks.filter(m => !pred(m));
  }

  // ---------- geometry (overlay DIPs, built once per mark) ----------
  // lines: [{pts, cum, w}] stroked in order; head: an arrow head; discs: filled dots; labelAt / badgeAt anchors.
  function geom(m) {
    if (m.G) return m.G;
    const amp = K.wobble[0] + (K.wobble[1] - K.wobble[0]) * rand(m.seed);
    const jit = u => amp * (Math.sin(m.seed + u * 9.3) + 0.5 * Math.sin(m.seed * 1.7 + u * 17.1)) / 1.5;
    const G = { lines: [], discs: [], head: null, fill: null };
    const line = (pts, w) => G.lines.push({ pts, cum: M.polyLengths(pts), w });
    switch (m.kind) {
      case 'circle': {
        const rx = m.r * 1.12, ry = m.r, n = 64, a0 = -2.2, sweep = Math.PI * 2 * 1.06, pts = [];
        for (let i = 0; i <= n; i++) { const u = i / n, a = a0 + sweep * u, k = 1 + u * 0.05; pts.push([m.x + Math.cos(a) * (rx * k + jit(u)), m.y + Math.sin(a) * (ry * k + jit(u))]); }
        line(pts, K.core);
        G.labelAt = [m.x + rx * 0.8, m.y - ry * 0.75]; G.badgeAt = [m.x + Math.cos(-2.5) * rx * 1.08, m.y + Math.sin(-2.5) * ry * 1.08];
        break;
      }
      case 'box': {
        const x = Math.min(m.x1, m.x2) - 4, y = Math.min(m.y1, m.y2) - 4, w = Math.abs(m.x2 - m.x1) + 8, h = Math.abs(m.y2 - m.y1) + 8;
        const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y], [x + Math.min(16, w / 3), y]], pts = [];
        for (let i = 1; i < corners.length; i++) {
          const [ax, ay] = corners[i - 1], [bx, by] = corners[i], n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 40)), len = Math.hypot(bx - ax, by - ay) || 1;
          for (let j = i === 1 ? 0 : 1; j <= n; j++) { const u = j / n, e = (j === 0 || j === n) ? 0 : jit(i + u); pts.push([ax + (bx - ax) * u - (by - ay) / len * e, ay + (by - ay) * u + (bx - ax) / len * e]); }
        }
        line(pts, K.thin);
        G.labelAt = [x + w, y]; G.badgeAt = [x, y];
        break;
      }
      case 'underline': {
        const pts = [];
        for (let i = 0; i <= 20; i++) { const u = i / 20; pts.push([m.x1 + (m.x2 - m.x1) * u, m.y1 + (m.y2 - m.y1) * u + 3 + jit(u * 3)]); }
        line(pts, K.core);
        G.labelAt = [m.x2, m.y2]; G.badgeAt = [m.x1 - 22, m.y1 + 3];
        break;
      }
      case 'arrow': {
        let pts;
        if (m.pts && m.pts.length >= 3) pts = M.catmullRom(m.pts, 14);
        else {
          const dx = m.x2 - m.x1, dy = m.y2 - m.y1, len = Math.hypot(dx, dy) || 1, bow = Math.min(40, len * 0.12);
          const cx = (m.x1 + m.x2) / 2 - dy / len * bow, cy = (m.y1 + m.y2) / 2 + dx / len * bow;
          pts = [];
          for (let i = 0; i <= 40; i++) { const u = i / 40, v = 1 - u; pts.push([v * v * m.x1 + 2 * v * u * cx + u * u * m.x2 + jit(u) * 0.5, v * v * m.y1 + 2 * v * u * cy + u * u * m.y2 + jit(u + 2) * 0.5]); }
          pts[pts.length - 1] = [m.x2, m.y2];
        }
        line(pts, K.core);
        const tip = pts[pts.length - 1], cum = G.lines[0].cum, back = M.partialPolyline(pts, Math.max(0, 1 - 14 / (cum[cum.length - 1] || 1)), cum);
        const b = back[back.length - 1];
        G.head = { tip, ang: Math.atan2(tip[1] - b[1], tip[0] - b[0]) };
        const mid = M.partialPolyline(pts, 0.5, cum);
        G.labelAt = mid[mid.length - 1]; G.badgeAt = [pts[0][0], pts[0][1]];
        break;
      }
      case 'pin':
        if (!m.step) G.discs.push({ x: m.x, y: m.y, r: K.pin.r });
        G.labelAt = [m.x, m.y]; G.badgeAt = [m.x, m.y]; G.gap = m.step ? 12 + K.badge.r + K.badge.gap : 12 + K.pin.r; // the label clears the badge / dot
        break;
      case 'highlight': {
        const x = Math.min(m.x1, m.x2) - 3, y = Math.min(m.y1, m.y2) - 2, w = Math.abs(m.x2 - m.x1) + 6, h = Math.abs(m.y2 - m.y1) + 4;
        G.fill = { x, y, w, h };
        G.labelAt = [x + w, y]; G.badgeAt = [x - 22, y + h / 2];
        break;
      }
    }
    const len = G.lines.reduce((s, l) => s + l.cum[l.cum.length - 1], 0) || (G.fill ? G.fill.w : 0);
    G.dur = m.kind === 'pin' ? 280 : M.drawMs(len);
    // Bitmap box: everything this mark paints, plus the shadow and pulse margin.
    const xs = [], ys = [], grow = r => (px, py) => { xs.push(px - r, px + r); ys.push(py - r, py + r); };
    for (const l of G.lines) for (const [px, py] of l.pts) grow(l.w / 2 + K.casing / 2)(px, py);
    if (G.head) grow(K.head + K.core)(...G.head.tip);
    for (const d of G.discs) grow(d.r + K.pin.outline)(d.x, d.y);
    if (G.fill) { xs.push(G.fill.x, G.fill.x + G.fill.w); ys.push(G.fill.y, G.fill.y + G.fill.h); }
    if (m.step) grow(K.badge.r + K.badge.gap + K.badge.ring)(...G.badgeAt);
    const P = K.pad;
    G.box = xs.length ? { x: Math.floor(Math.min(...xs) - P), y: Math.floor(Math.min(...ys) - P), w: Math.ceil(Math.max(...xs) - Math.min(...xs) + P * 2), h: Math.ceil(Math.max(...ys) - Math.min(...ys) + P * 2) } : null;
    return (m.G = G);
  }

  // ---------- painting ----------
  const polyPath = pts => { const p = new Path2D(); pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y))); return p; };
  const headPts = (h, len) => [[h.tip[0] - Math.cos(h.ang - 0.5) * len, h.tip[1] - Math.sin(h.ang - 0.5) * len], h.tip, [h.tip[0] - Math.cos(h.ang + 0.5) * len, h.tip[1] - Math.sin(h.ang + 0.5) * len]];

  // The visible strokes at draw progress p (0..1) and head progress hp: [{pts, w}].
  function strokesAt(m, G, p, hp) {
    const out = G.lines.map(l => ({ pts: p >= 1 ? l.pts : M.partialPolyline(l.pts, p, l.cum), w: l.w }));
    if (G.head && hp > 0) out.push({ pts: headPts(G.head, K.head * hp), w: K.core });
    return out;
  }

  // Cased strokes: every casing first, then every core, so a head's casing never cuts the shaft's core.
  // mode 'shadow' strokes the casing shape only (for the shadow pass); widen adds to the core (the pulse).
  function strokeAll(x, list, color, dash, mode, widen = 0) {
    x.lineCap = 'round'; x.lineJoin = 'round';
    x.setLineDash(dash || []);
    const paths = list.map(s => polyPath(s.pts));
    x.strokeStyle = mode === 'shadow' ? T.ink : K.casingColor; // shadow pass: opaque shape, the shadow carries the alpha
    list.forEach((s, i) => { x.lineWidth = s.w + K.casing; x.stroke(paths[i]); });
    if (mode === 'shadow') return;
    x.strokeStyle = color;
    list.forEach((s, i) => { x.lineWidth = s.w * (1 + widen); x.stroke(paths[i]); });
    x.setLineDash([]);
  }

  function disc(x, d, color, mode, scale = 1) {
    x.beginPath(); x.arc(d.x, d.y, (d.r + K.pin.outline) * scale, 0, Math.PI * 2);
    x.fillStyle = mode === 'shadow' ? T.ink : K.casingColor; x.fill();
    if (mode === 'shadow') return;
    x.beginPath(); x.arc(d.x, d.y, d.r * scale, 0, Math.PI * 2); x.fillStyle = color; x.fill();
  }

  // Step badge: 30 px ink disc, 2.5 px paper outline, 2.5 px tone ring 3 px outside, 16 px mono bold number.
  function stepBadge(x, cx, cy, n, color, mode, scale = 1) {
    const B = K.badge, R = B.r * scale;
    x.beginPath(); x.arc(cx, cy, R + B.outline / 2, 0, Math.PI * 2);
    if (mode === 'shadow') { x.fillStyle = T.ink; x.fill(); return; }
    x.fillStyle = T.ink; x.fill();
    x.lineWidth = B.outline; x.strokeStyle = T.paper; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.stroke();
    x.lineWidth = B.ring; x.strokeStyle = color; x.beginPath(); x.arc(cx, cy, R + B.gap + B.ring / 2 + B.outline / 2, 0, Math.PI * 2); x.stroke();
    x.fillStyle = T.paper; x.font = `700 ${Math.round(B.font * scale)}px ${T.mono}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(String(n), cx, cy + 1);
  }

  // Paints mark m at progress p (head hp) into context x. mode 'ink' or 'shadow'.
  function paint(x, m, G, p, hp, mode, widen = 0) {
    const color = toneOf(m), dash = m.tone === 'no' ? K.dash : null;
    if (G.fill) {
      if (mode === 'shadow') return;
      const f = G.fill, w = f.w * p;
      x.fillStyle = K.highlight.fill; x.beginPath(); x.roundRect(f.x, f.y, w, f.h, 4); x.fill();
      x.fillStyle = m.tone && m.tone !== 'accent' ? color : K.highlight.bar; x.beginPath(); x.roundRect(f.x, f.y + f.h - 3, w, 3, 1.5); x.fill();
    }
    if (G.lines.length) strokeAll(x, strokesAt(m, G, p, hp), color, dash, mode, widen);
    for (const d of G.discs) disc(x, d, color, mode, M.easeOutQuint(p));
    if (m.step && p >= 1) stepBadge(x, G.badgeAt[0], G.badgeAt[1], m.step, color, mode);
  }

  // Renders the finished mark once into bitmaps: its soft shadow (a shadow-only pass, blurred once here, never
  // per frame) and the ink. Rebuilt only when the step number or the screen scale changes.
  function bake(m, G) {
    const dpr = window.devicePixelRatio || 1, b = G.box;
    if (m.bmp && m.bmp.dpr === dpr) return m.bmp;
    const make = mode => {
      const c = new OffscreenCanvas(Math.max(1, Math.ceil(b.w * dpr)), Math.max(1, Math.ceil(b.h * dpr))), x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, -b.x * dpr, -b.y * dpr);
      if (mode === 'shadow') {
        x.shadowColor = K.shadow.color; x.shadowBlur = K.shadow.blur * dpr; x.shadowOffsetX = FAR * dpr; x.shadowOffsetY = K.shadow.y * dpr;
        x.translate(-FAR, 0);
      }
      paint(x, m, G, 1, 1, mode);
      return c;
    };
    return (m.bmp = { dpr, shadow: G.fill && !G.lines.length ? null : make('shadow'), ink: make('ink') });
  }

  // One mark this frame. a: its opacity (recede, fade out, calm fade-in); el: ms since it became visible.
  function drawMark(m, el, a) {
    const G = geom(m);
    if (!G.box) return;
    const glow = clamp01((m.level - KM.recede) / (1 - KM.recede)); // receded marks lose the shadow and the glow
    g.save(); g.globalAlpha *= a;
    if (calm() || el >= G.dur + KM.pulseMs) { // finished: blit
      const bm = bake(m, G), b = G.box;
      if (bm.shadow && glow > 0) { g.globalAlpha = a * glow; g.drawImage(bm.shadow, b.x, b.y, b.w, b.h); g.globalAlpha = a; }
      g.drawImage(bm.ink, b.x, b.y, b.w, b.h);
    } else if (el < G.dur) { // drawing on like a marker, a white nib at the head
      const shaft = G.head ? Math.max(1, G.dur - KM.headMs) : G.dur, p = M.easeOutQuint(el / shaft), hp = G.head ? clamp01((el - shaft) / KM.headMs) : 0;
      paint(g, m, G, p, hp, 'ink');
      const s = G.lines[0];
      if (s && p < 1) {
        const head = M.partialPolyline(s.pts, p, s.cum).pop();
        g.fillStyle = K.casingColor; g.beginPath(); g.arc(head[0], head[1], (s.w + K.casing) / 2 + 0.5, 0, Math.PI * 2); g.fill();
      }
    } else { // one pulse: the shadow settles in, the casing glows and the core swells once
      const t = el - G.dur, pv = M.pulse(t, KM.pulseMs), bm = bake(m, G), b = G.box;
      if (bm.shadow) { g.globalAlpha = a * glow * clamp01(t / KM.pulseMs); g.drawImage(bm.shadow, b.x, b.y, b.w, b.h); g.globalAlpha = a; }
      if (pv > 0.01 && G.lines.length) {
        g.save(); g.globalAlpha = a * 0.45 * pv; g.strokeStyle = K.casingColor; g.lineCap = g.lineJoin = 'round';
        for (const s of strokesAt(m, G, 1, 1)) { g.lineWidth = s.w + K.casing + 20 * pv; g.stroke(polyPath(s.pts)); }
        g.restore();
      }
      if (pv > 0.01 && G.lines.length) paint(g, m, G, 1, 1, 'ink', 0.4 * pv);
      else g.drawImage(bm.ink, b.x, b.y, b.w, b.h);
      if (pv > 0.01 && G.lines.length && m.step) stepBadge(g, G.badgeAt[0], G.badgeAt[1], m.step, toneOf(m), 'ink');
      if (pv > 0.01 && G.discs.length) { g.globalAlpha = a * 0.4 * pv; for (const d of G.discs) { g.beginPath(); g.arc(d.x, d.y, d.r + K.pin.outline + 8 * pv, 0, Math.PI * 2); g.fillStyle = K.casingColor; g.fill(); } g.globalAlpha = a; for (const d of G.discs) disc(g, d, toneOf(m), 'ink', 1 + 0.25 * pv); }
    }
    g.restore();
    if (calm() || el >= G.dur) label(m, G, a);
  }

  // Step badge reserved in the label registry (other labels keep off it), then the label: the round 4 plate,
  // headline type and a tone dot.
  function label(m, G, a) {
    if (m.step) { const R = K.badge.r + K.badge.gap; reserve(`b${m.uid}`, { x: G.badgeAt[0] - R, y: G.badgeAt[1] - R, w: R * 2, h: R * 2 }); }
    if (!m.label) return;
    g.save(); g.globalAlpha *= a;
    const [size, , weight] = T.type.headline;
    pill(G.labelAt[0], G.labelAt[1], [{ dot: toneOf(m) }, { text: m.label, size, weight: String(weight) }], `m${m.uid}`, G.gap || 12, undefined, space);
    g.restore();
  }

  // Spotlight: everything dimmed but a rounded, feathered hole; the dim is drawn once per size offscreen.
  function drawSpotlight(m, el, a) {
    const S = K.spot, pad = 8, x = Math.min(m.x1, m.x2) - pad, y = Math.min(m.y1, m.y2) - pad, w = Math.abs(m.x2 - m.x1) + pad * 2, h = Math.abs(m.y2 - m.y1) + pad * 2;
    const W = Math.ceil(innerWidth), H = Math.ceil(innerHeight), key = `${W}x${H}`;
    if (!m.dim || m.dim.key !== key) {
      const c = new OffscreenCanvas(W, H), d = c.getContext('2d');
      d.fillStyle = S.dim; d.fillRect(0, 0, W, H);
      d.globalCompositeOperation = 'destination-out';
      d.shadowColor = T.ink; d.shadowBlur = S.feather / 2; d.shadowOffsetX = FAR; // blur b ~ a 2b-wide edge // any opaque colour: it only cuts
      d.fillStyle = T.ink; d.beginPath(); d.roundRect(x - S.feather / 2 - FAR, y - S.feather / 2, w + S.feather, h + S.feather, S.radius + S.feather / 2); d.fill();
      m.dim = { key, c };
    }
    const fa = a * clamp01(el / (calm() ? KM.calmMs : 250));
    g.save(); g.globalAlpha *= fa; g.drawImage(m.dim.c, 0, 0, W, H); g.restore();
    if (fa >= a * 0.99) label(m, { labelAt: [x + w + S.feather / 2, y], badgeAt: [x, y] }, a);
  }

  // ---------- diagram card (SKETCH, flow) ----------
  function cardLayout(m) {
    if (m.card) return m.card;
    const [size, , weight] = T.type.headline;
    g.save(); g.font = UI(size, weight);
    const F = layoutFlow(m, s => g.measureText(s).width, { maxW: K.card.maxW, maxH: K.card.maxH });
    g.restore();
    const avoid = [...marks.filter(o => o !== m && o.kind !== 'spotlight').flatMap(markBoxes), ...labelRects(), buddyBox()];
    const bounds = { x: 16, y: 16, w: innerWidth - 32, h: innerHeight - 32 };
    const anchor = { x: m.anchorX ?? innerWidth / 2, y: m.anchorY ?? innerHeight / 2 }, AIR = 12, size2 = { w: F.W + AIR * 2, h: F.H + AIR * 2 }; // with air around it
    const inQuiet = placeInQuiet(size2, anchor, quiet, avoid, bounds, space), r = inQuiet || placeSketch(anchor, size2, avoid, bounds), at = { x: r.x + AIR, y: r.y + AIR };
    const shownAt = {};
    (m.nodes || []).forEach((n, i) => { shownAt[n] = 150 + M.stagger(i, m.nodes.length, m.segMs); });
    return (m.card = { ...F, x: at.x, y: at.y, shownAt, quiet: !!inQuiet });
  }

  function edgeEnds(a, b) {
    if (Math.abs((a.x + a.w / 2) - (b.x + b.w / 2)) > 10) {
      const right = b.x > a.x;
      return [right ? a.x + a.w + 4 : a.x - 4, a.y + a.h / 2, right ? b.x - 4 : b.x + b.w + 4, b.y + b.h / 2];
    }
    const down = b.y > a.y;
    return [a.x + a.w / 2, down ? a.y + a.h + 4 : a.y - 4, b.x + b.w / 2, down ? b.y - 4 : b.y + b.h + 4];
  }
  const ellipsize = (x, text, maxW) => { if (x.measureText(text).width <= maxW) return text; let t = text; while (t.length > 1 && x.measureText(t + '…').width > maxW) t = t.slice(0, -1); return t + '…'; };

  // The card's plate: overlayPlate fill at .95, r 16, --shadow-2, title in type.title; card-local coordinates.
  function cardPlate(x, C) {
    for (const s of T.shadows[2]) {
      x.save(); x.shadowColor = s.color; x.shadowBlur = s.blur * x.getTransform().a; x.shadowOffsetX = FAR * x.getTransform().a; x.shadowOffsetY = s.y * x.getTransform().a;
      x.fillStyle = T.ink; x.beginPath(); x.roundRect(-FAR, 0, C.W, C.H, K.card.radius); x.fill(); x.restore();
    }
    x.fillStyle = K.card.fill; x.beginPath(); x.roundRect(0, 0, C.W, C.H, K.card.radius); x.fill();
    x.strokeStyle = T.overlayPlate.edge; x.lineWidth = 1; x.beginPath(); x.roundRect(0.5, 0.5, C.W - 1, C.H - 1, K.card.radius); x.stroke();
    if (C.title) {
      const [ts, , tw] = T.type.title;
      x.font = `${tw} ${ts}px ${T.fontDisplay}`; x.fillStyle = T.text; x.textBaseline = 'middle'; x.textAlign = 'left';
      x.fillText(ellipsize(x, C.title, C.W - 48), 24, 24 + 13);
    }
  }

  // Edges and nodes at card time el (calm: each fades in at its staged time). Returns true when all is shown.
  function cardContent(x, m, C, el) {
    let done = true;
    const still = calm(), color = K.tones.accent;
    (m.edges || []).forEach(e => {
      const a = C.pos[e.from], b = C.pos[e.to];
      if (!a || !b || a === b) return;
      const t0 = Math.max(C.shownAt[e.from], C.shownAt[e.to]) + 220, [x1, y1, x2, y2] = edgeEnds(a, b), len = Math.hypot(x2 - x1, y2 - y1);
      const dur = still ? KM.calmMs : M.drawMs(len), u = clamp01((el - t0) / dur);
      if (u < 1) done = false;
      if (u <= 0) return;
      const p = still ? 1 : M.easeOutQuint(u), ang = Math.atan2(y2 - y1, x2 - x1);
      x.save(); if (still) x.globalAlpha *= u;
      const list = [{ pts: [[x1, y1], [x1 + (x2 - x1) * p, y1 + (y2 - y1) * p]], w: K.thin }];
      if (p >= 1) list.push({ pts: headPts({ tip: [x2, y2], ang }, 10), w: K.thin });
      x.lineCap = x.lineJoin = 'round';
      const paths = list.map(s => polyPath(s.pts));
      x.strokeStyle = K.casingColor; x.lineWidth = K.thin + 4; paths.forEach(pp => x.stroke(pp));
      x.strokeStyle = color; x.lineWidth = K.thin; paths.forEach(pp => x.stroke(pp));
      if (e.label && u >= 1) {
        x.font = UI(13, '600'); x.fillStyle = K.card.edgeLabel; x.textAlign = 'center'; x.textBaseline = 'middle';
        // beside the edge's middle, off the line: above it (or to its right when it runs up and down)
        let nx = -(y2 - y1) / (len || 1), ny = (x2 - x1) / (len || 1);
        if (ny > 0 || (Math.abs(ny) < 0.3 && nx < 0)) { nx = -nx; ny = -ny; }
        const tw = x.measureText(e.label).width;
        x.fillText(e.label, (x1 + x2) / 2 + nx * (10 + Math.abs(nx) * tw / 2), (y1 + y2) / 2 + ny * 14);
      }
      x.restore();
    });
    const [size, , weight] = T.type.headline;
    for (const n of m.nodes || []) {
      const b = C.pos[n], u = clamp01((el - C.shownAt[n]) / (still ? KM.calmMs : 220));
      if (u < 1) done = false;
      if (!b || u <= 0) continue;
      const e = still ? 1 : M.easeOutQuint(u), s = 0.9 + 0.1 * e;
      x.save(); x.globalAlpha *= u; x.translate(b.x + b.w / 2, b.y + b.h / 2); x.scale(s, s); x.translate(-b.w / 2, -b.h / 2);
      x.fillStyle = T.ink; x.beginPath(); x.roundRect(0, 0, b.w, b.h, 10); x.fill();
      x.strokeStyle = T.paper; x.lineWidth = 2.5; x.stroke();
      x.fillStyle = color; x.beginPath(); x.arc(17, b.h / 2, 4.5, 0, Math.PI * 2); x.fill();
      x.font = UI(size, weight); x.fillStyle = T.text; x.textAlign = 'left'; x.textBaseline = 'middle';
      x.fillText(ellipsize(x, n, b.w - 42), 30, b.h / 2 + 1);
      x.restore();
    }
    return done;
  }

  function drawSketch(m, el, a) {
    const C = cardLayout(m), dpr = window.devicePixelRatio || 1, M2 = 48; // margin for --shadow-2
    const bitmap = full => {
      const c = new OffscreenCanvas(Math.ceil((C.W + M2 * 2) * dpr), Math.ceil((C.H + M2 * 2) * dpr)), x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, M2 * dpr, M2 * dpr);
      cardPlate(x, C);
      if (full) cardContent(x, m, C, Infinity);
      return c;
    };
    const appear = clamp01(el / (calm() ? KM.calmMs : 250));
    g.save(); g.globalAlpha *= a * appear;
    const oy = calm() ? 0 : (1 - M.easeOutQuint(appear)) * 10;
    if (m.cardBmp && m.cardBmp.dpr === dpr) g.drawImage(m.cardBmp.c, C.x - M2, C.y - M2 + oy, C.W + M2 * 2, C.H + M2 * 2);
    else {
      if (!m.plateBmp || m.plateBmp.dpr !== dpr) m.plateBmp = { dpr, c: bitmap(false) };
      g.drawImage(m.plateBmp.c, C.x - M2, C.y - M2 + oy, C.W + M2 * 2, C.H + M2 * 2);
      g.translate(C.x, C.y + oy);
      if (cardContent(g, m, C, el) && appear >= 1) m.cardBmp = { dpr, c: bitmap(true) }; // rendered once after the reveal
    }
    g.restore();
  }

  // ---------- frame ----------
  function draw(now) {
    const dt = Math.min(100, now - (lastNow || now)); lastNow = now;
    if (!marks.length) return;
    const isCalm = calm();
    // Staged reveal: mark i of the n in its segment shows at arrive + stagger(i, n, segMs).
    for (const m of marks) {
      if (m.start != null) continue;
      const n = marks.filter(x => x.group === m.group).length, at = m.arrive + M.stagger(m.order, n, m.segMs, KM.staggerMin, KM.staggerMax);
      if (now < at) continue;
      m.start = at; m.shownAt = now;
      if (exempt(m)) continue;
      const live = marks.filter(x => !exempt(x) && x.start != null && !x.outAt);
      if (live.length > K.live) { live[0].outAt = now; live[0].outMs = KM.recedeMs; } // a 5th live mark: the oldest fades out
    }
    // Focus follows speech: older segments recede to 55 % (not in calm, not after speech is done).
    const latest = Math.max(0, ...marks.filter(x => !exempt(x)).map(x => x.group));
    for (const m of marks) {
      const want = isCalm || settled || exempt(m) || m.group === latest ? 1 : KM.recede, step = dt * (1 - KM.recede) / KM.recedeMs;
      m.level = isCalm ? want : m.level < want ? Math.min(want, m.level + step) : Math.max(want, m.level - step);
    }
    const gone = marks.filter(m => m.outAt && now - m.outAt >= m.outMs);
    if (gone.length) drop(m => gone.includes(m));
    const alpha = (m, el) => m.level * (m.outAt ? 1 - clamp01((now - m.outAt) / m.outMs) : 1) * (isCalm ? clamp01(el / KM.calmMs) : 1);
    for (const m of marks) if (m.kind === 'spotlight' && m.start != null) drawSpotlight(m, now - m.start, alpha(m, Infinity)); // under everything else
    for (const m of marks) if (m.start != null && !exempt(m)) drawMark(m, now - m.start, alpha(m, now - m.start));
    for (const m of marks) if (m.kind === 'sketch' && m.start != null) drawSketch(m, now - m.start, alpha(m, Infinity));
  }

  window.buddyInk = {
    init(ctx, helpers) { g = ctx; ({ pill, reserve, forget, labelRects, calm } = helpers); buddyBox = helpers.box; },
    stepFor: id => steps.get(id),
    obstacles: () => marks.flatMap(markBoxes),
    grid: () => space,
    draw,
    // For the preview: the live marks, and each one's core strokes / discs (legibility masks).
    marks: () => marks,
    cores: () => marks.filter(m => m.start != null && !exempt(m)).map(m => {
      const G = geom(m);
      return { uid: m.uid, kind: m.kind, tone: m.tone || 'accent', lines: strokesAt(m, G, 1, 1), dash: m.tone === 'no' ? K.dash : null, casing: K.casing, pinOutline: K.pin.outline, discs: G.discs, fill: G.fill, badge: m.step ? { x: G.badgeAt[0], y: G.badgeAt[1], r: K.badge.r } : null, box: G.box };
    }),
  };
})();
