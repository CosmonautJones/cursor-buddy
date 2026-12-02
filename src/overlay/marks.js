// Drawings (SPEC §10): cased-ink annotations (circle/arrow/box/highlight/underline/pin/spotlight, step badges),
// the v0.6 primitives (callouts, routes, stamps, legend, zoom lens, region brackets, braces, links) and diagram
// cards (flow, tree, timeline, cycle, bars, compare), revealed in step with speech. Loaded after motion.js and layout.js, before overlay.js;
// shares the canvas context `g` via window.buddyInk. Colours come only from theme.marks (no literals here: a
// test greps this file).
(function () {
  const T = buddyTheme, K = T.marks, KM = K.motion, M = buddyMotion;
  const { placeSketch, markBoxes, placeInQuiet, quietRects, placeLabel, placeCallout, placeStamp, legendTones, zoomSource, lensSize, regionBox, bracketArms, braceSide, bracePath, trimPolyline, quietTip, routeLeader, sharedWord, layoutSketch, overlapArea, busyArea, segHits } = buddyLayout;
  const FAR = 10000; // shadow-only passes draw the shape this far off-canvas and offset the shadow back
  let g, pill, reserve, forget, labelRects, buddyBox, calm, plate, drawParts, shown, demo;
  let marks = [], uid = 0, group = 0, lastSeg, breakGroup = false, settled = false, held = false, space = null, quiet = [], lastNow = 0, fills = 0, legend = null;
  const steps = new Map(); // step numbers sent by id, possibly before their mark arrives
  const formOf = (m, f) => !!m.forms && m.forms.includes(f);
  const exempt = m => m.kind === 'sketch' || m.kind === 'spotlight'; // never recede, not counted in the live cap
  const structure = m => exempt(m) || formOf(m, 'fill') || formOf(m, 'brace'); // background structure: not counted in the live cap either
  const PIN_MAX = 8; // "keep it" (SPEC §10.7): pinned marks skip the fade, the live cap and later clears
  // Meaning colour: the tone; a region map's category colour by the order of its fill marks; else the accent.
  const toneOf = m => K.tones[m.tone] || (formOf(m, 'fill') ? K.cats[(m.cat || 0) % K.cats.length] : K.tones.accent);
  const STAMPED = new Set(['ok', 'no', 'warn', 'tip']);
  const WORDS = { ok: 'do this', no: 'avoid', warn: 'careful', tip: 'tip' }; // the legend
  const bounds = () => ({ x: 12, y: 12, w: innerWidth - 24, h: innerHeight - 24 });
  const subjects = (except = []) => marks.filter(o => !except.includes(o) && o.kind !== 'spotlight').flatMap(markBoxes);
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const UI = (px, w = '') => `${w} ${px}px ${T.font}`.trim();
  const rand = s => { const v = Math.sin(s * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
  const seedOf = m => ((m.x ?? m.x1 ?? 0) * 13.7 + (m.y ?? m.y1 ?? 0) * 7.1 + (m.x2 ?? 0) * 3.3 + (m.y2 ?? 0) * 1.9 + (m.r ?? 0)) % 997;

  buddy.on('mark', m => {
    settled = false; held = false; // a new answer is drawing: the user is no longer talking
    if (breakGroup || m.seg !== lastSeg) { group++; lastSeg = m.seg; breakGroup = false; }
    if (m.kind === 'spotlight') drop(x => x.kind === 'spotlight'); // one spotlight at a time
    const mk = { ...m, step: m.step ?? steps.get(m.id), uid: ++uid, arrive: performance.now(), group, order: m.order || 0, segMs: m.segMs || 0, seed: seedOf(m), level: 1 };
    if (formOf(m, 'fill')) mk.cat = fills++;
    if (m.crop) fetch(m.crop).then(r => r.blob()).then(b => createImageBitmap(b)).then(b => { mk.lensImg = b; }).catch(() => {}); // the zoom lens: decoded once
    marks.push(mk);
    if (marks.length > K.cap) { const first = marks.find(x => x.outAt) || marks.find(x => !x.pinned) || marks[0]; drop(x => x === first); } // a fading one first
  });
  buddy.on('mark-step', s => { // step 0: the badge comes off (the answer turned out to be a region map)
    steps.set(s.id, s.step);
    for (const m of marks) if (m.id === s.id && m.step !== s.step) { m.step = s.step; m.bmp = null; if (!s.step) forget(k => k === `b${m.uid}`); }
  });
  // A new turn clears: every live mark fades out over 350 ms (pinned ones only with {all: true}); marks that arrive
  // after keep showing.
  const fadeOut = (pred, now = performance.now()) => { for (const m of marks) if (!m.outAt && pred(m)) { m.outAt = now; m.outMs = KM.fadeMs; } };
  buddy.on('marks-clear', o => {
    fadeOut(m => (o && o.all) || !m.pinned);
    held = false; breakGroup = true; steps.clear(); fills = marks.filter(m => !m.outAt && formOf(m, 'fill')).length;
  });
  // A confirmed press: everything dims to 55 % while the user talks; main then pins, replays or clears (or unholds
  // a press that was too short).
  buddy.on('marks-hold', () => { held = true; });
  buddy.on('marks-unhold', () => { held = false; });
  // "keep it": the live marks (the 8 newest) are pinned; a new "keep it" replaces the earlier pins.
  buddy.on('marks-pin', () => {
    held = false;
    const fresh = marks.filter(m => !m.outAt && !m.pinned);
    if (!fresh.length) return;
    fadeOut(m => m.pinned);
    let n = 0;
    for (const m of fresh.reverse()) if (exempt(m) || n++ < PIN_MAX) m.pinned = true; else { m.outAt = performance.now(); m.outMs = KM.fadeMs; }
    breakGroup = true;
  });
  buddy.on('marks-settle', () => { settled = true; }); // speech is done: everything back to 100 % for the hold
  // The screenshot's busy grid in overlay DIPs (main sends it once per turn): labels and cards keep off busy cells.
  buddy.on('space', s => { space = s && s.bits ? s : null; quiet = space ? quietRects(space, { minW: 120, minH: 60 }) : []; });

  // Removes marks and their placed labels/badges from the overlay's label registry.
  function drop(pred) {
    for (const m of marks.filter(pred)) forget(k => /^[mbsczrk]/.test(k) && k.slice(1) === String(m.uid)); // label, badge, stamp, callout, lens, region chip, brace label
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
        G.labelAt = STAMPED.has(m.tone) ? [m.x, m.y - ry - 6] : [m.x + rx * 0.8, m.y - ry * 0.75]; // the stamp takes the top-right of the ring
        const BR = K.badge.r + K.badge.gap + K.badge.ring + 4, ox = rx * 1.1 + BR, oy = ry * 1.1 + BR;
        G.badgeAt = freeBadge(m, [[m.x - ox, m.y], [m.x + Math.cos(-2.36) * ox, m.y + Math.sin(-2.36) * oy], [m.x + ox, m.y], // outside the ring: off what it circles
          ...[-2.5, -0.64, 2.5, 0.64].map(a => [m.x + Math.cos(a) * rx * 1.08, m.y + Math.sin(a) * ry * 1.08])]);
        break;
      }
      case 'callout': { // a hollow 11 px target ring: the target stays readable
        const R = K.callout.ring, pts = [];
        for (let i = 0; i <= 40; i++) { const a = -Math.PI / 2 + (Math.PI * 2 * i) / 40; pts.push([m.x + Math.cos(a) * R, m.y + Math.sin(a) * R]); }
        line(pts, K.thin);
        G.labelAt = [m.x, m.y]; G.badgeAt = [m.x - R - 12, m.y - R - 8];
        break;
      }
      case 'box': {
        if (formOf(m, 'fill')) { // region map: soft corner brackets, a name chip (regionChip), no border, no fill
          const b = regionBox(m);
          for (const arm of bracketArms(b)) line(arm, K.thin);
          G.region = b; G.labelAt = [b.x + b.w / 2, b.y + b.h]; G.badgeAt = [b.x, b.y];
          break;
        }
        if (formOf(m, 'brace')) { // a curly brace on the side with the most quiet space; the label beyond its tip
          const b = { x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1), h: Math.abs(m.y2 - m.y1) };
          const B = bracePath(b, braceSide(b, space, bounds(), subjects([m])));
          line(B.pts, K.thin);
          G.brace = B; G.labelAt = B.tip; G.badgeAt = [b.x - 18, b.y];
          break;
        }
        const x = Math.min(m.x1, m.x2) - 4, y = Math.min(m.y1, m.y2) - 4, w = Math.abs(m.x2 - m.x1) + 8, h = Math.abs(m.y2 - m.y1) + 8;
        const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y], [x + Math.min(16, w / 3), y]], pts = [];
        for (let i = 1; i < corners.length; i++) {
          const [ax, ay] = corners[i - 1], [bx, by] = corners[i], n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 40)), len = Math.hypot(bx - ax, by - ay) || 1;
          for (let j = i === 1 ? 0 : 1; j <= n; j++) { const u = j / n, e = (j === 0 || j === n) ? 0 : jit(i + u); pts.push([ax + (bx - ax) * u - (by - ay) / len * e, ay + (by - ay) * u + (bx - ax) / len * e]); }
        }
        line(pts, K.thin);
        const BR = K.badge.r + K.badge.gap + K.badge.ring + 2;
        G.labelAt = [x + w, y]; G.badgeAt = freeBadge(m, [[x - BR - 2, y + h / 2], [x - BR, y - BR], [x - BR, y + h + BR], [x + BR, y + h + BR + 2], [x + BR, y - BR - 2], [x + w + BR + 2, y + h / 2], [x, y], [x, y + h], [x + w, y + h]], m.label ? [{ x: x + w, y: y - 48, w: 130, h: 96 }] : []); // outside: left first, then below or above its left end (the label takes the top right: kept free)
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
        const link = formOf(m, 'link');
        if (!link) pts = quietTip(pts, space); // the head stops short of the text it points at
        line(pts, link ? K.thin : K.core);
        const tip = pts[pts.length - 1], cum = G.lines[0].cum, back = M.partialPolyline(pts, Math.max(0, 1 - 14 / (cum[cum.length - 1] || 1)), cum);
        const b = back[back.length - 1];
        if (link) G.discs.push({ x: pts[0][0], y: pts[0][1], r: 5 }, { x: tip[0], y: tip[1], r: 5 }); // headless, a dot at both ends
        else G.head = { tip, ang: Math.atan2(tip[1] - b[1], tip[0] - b[0]) };
        const mid = M.partialPolyline(pts, m.pts && m.pts.length >= 3 ? 0.88 : 0.5, cum); // a route's label ("to Send") by its head
        const [sx, sy] = pts[0], nx0 = pts[Math.min(3, pts.length - 1)], dl = Math.hypot(nx0[0] - sx, nx0[1] - sy) || 1, ux = (nx0[0] - sx) / dl, uy = (nx0[1] - sy) / dl, BR = K.badge.r + K.badge.gap + K.badge.ring + 6;
        G.labelAt = mid[mid.length - 1];
        G.badgeAt = freeBadge(m, [[sx - ux * BR, sy - uy * BR], [sx - uy * BR, sy + ux * BR], [sx + uy * BR, sy - ux * BR], [sx, sy]]); // behind the tail, off what it starts on
        if (m.pts && m.pts.length >= 3) { // a route: badges beside its interior waypoints (when nothing else is numbered)
          G.route = true;
          G.ways = m.pts.slice(1, -1).map((p, i) => {
            const a = m.pts[i], c = m.pts[i + 2], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
            let nx = -(c[1] - a[1]) / l, ny = (c[0] - a[0]) / l;
            if (ny > 0 || (Math.abs(ny) < 0.2 && nx > 0)) { nx = -nx; ny = -ny; }
            return [p[0] + nx * 30, p[1] + ny * 30];
          });
        }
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
    for (const w of G.ways || []) grow(K.badge.r + K.badge.gap + K.badge.ring)(...w);
    const P = K.pad;
    G.box = xs.length ? { x: Math.floor(Math.min(...xs) - P), y: Math.floor(Math.min(...ys) - P), w: Math.ceil(Math.max(...xs) - Math.min(...xs) + P * 2), h: Math.ceil(Math.max(...ys) - Math.min(...ys) + P * 2) } : null;
    return (m.G = G);
  }

  // The first badge spot (in preference order) on screen and clear of the plates placed so far, of what mark m
  // itself marks (its box shrunk by 4), of other marks and of the screen's text (at most 15 % over busy cells);
  // else the cheapest such spot.
  function freeBadge(m, spots, keep = []) {
    const R = K.badge.r + K.badge.gap + K.badge.ring, placed = [...labelRects(), ...keep], B = bounds();
    const own = markBoxes(m).map(b => ({ x: b.x + 4, y: b.y + 4, w: Math.max(0, b.w - 8), h: Math.max(0, b.h - 8) })), others = subjects([m]);
    let best = spots[0], bc = Infinity;
    for (const [sx, sy] of spots) {
      const x = Math.max(B.x - 12 + R, Math.min(sx, B.x + B.w + 12 - R)), y = Math.max(B.y - 12 + R, Math.min(sy, B.y + B.h + 12 - R)); // pushed back on screen
      const d = { x: x - R, y: y - R, w: R * 2, h: R * 2 };
      const hit = [...placed, ...own, ...others].reduce((s, r) => s + overlapArea(r, d), 0), busy = busyArea(d, space);
      if (!hit && busy <= d.w * d.h * 0.15) return [x, y];
      const c = hit * 8 + busy;
      if (c < bc) { best = [x, y]; bc = c; }
    }
    return best;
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
    const color = toneOf(m), dash = formOf(m, 'link') ? K.dots : m.tone === 'no' ? K.dash : null;
    if (G.fill) {
      if (mode === 'shadow') return;
      const f = G.fill, w = f.w * p;
      x.fillStyle = K.highlight.fill; x.beginPath(); x.roundRect(f.x, f.y, w, f.h, 4); x.fill();
      // the bar is cased ink like every stroke: a 2 px white casing, then the marker core (reads on white and on colour)
      x.fillStyle = K.casingColor; x.beginPath(); x.roundRect(f.x - 2, f.y + f.h - 5, w + 4, 7, 3.5); x.fill();
      x.fillStyle = m.tone && m.tone !== 'accent' ? color : K.highlight.bar; x.beginPath(); x.roundRect(f.x, f.y + f.h - 3, w, 3, 1.5); x.fill();
    }
    if (G.lines.length) strokeAll(x, strokesAt(m, G, p, hp), color, dash, mode, widen);
    for (const d of G.discs) disc(x, d, color, mode, M.easeOutQuint(p));
    if (m.step && p >= 1) stepBadge(x, G.badgeAt[0], G.badgeAt[1], m.step, color, mode);
    if (!m.step && p >= 1) (G.ways || []).forEach((w, i) => stepBadge(x, w[0], w[1], i + 1, color, mode));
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
    if (calm() || el >= G.dur) {
      if (STAMPED.has(m.tone) && !formOf(m, 'fill') && !formOf(m, 'brace')) stampSpot(m, G); // before its label: the label keeps off the stamp
      label(m, G, a); extras(m, G, calm() ? Infinity : el - G.dur, a);
    }
  }

  // Step badge reserved in the label registry (other labels keep off it), then the label: the round 4 plate,
  // headline type and a tone dot.
  function label(m, G, a) {
    if (m.step && m.kind !== 'spotlight') { const R = K.badge.r + K.badge.gap; reserve(`b${m.uid}`, { x: G.badgeAt[0] - R, y: G.badgeAt[1] - R, w: R * 2, h: R * 2 }); }
    if (!m.label || m.kind === 'callout' || formOf(m, 'fill') || formOf(m, 'brace') || formOf(m, 'zoom')) return; // these place their own plates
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
    g.save(); g.globalAlpha *= fa; g.drawImage(m.dim.c, 0, 0, W, H);
    g.strokeStyle = S.rim; g.lineWidth = 2; g.beginPath(); g.roundRect(x, y, w, h, S.radius); g.stroke(); // the rim: the hole reads on dark screens too
    g.restore();
    if (fa >= a * 0.99) label(m, { labelAt: [x + w + S.feather / 2, y], badgeAt: [x, y] }, a);
  }

  // ---------- diagram card (SKETCH: flow, tree, timeline, cycle, bars, compare) ----------
  const cardFont = size => (size >= 20 ? `${T.type.title[2]} ${size}px ${T.fontDisplay}` : UI(size, size >= 15 ? '600' : '400'));
  function cardLayout(m) {
    if (m.card) return m.card;
    g.save();
    const F = layoutSketch(m, (t, size = 15) => { g.font = cardFont(size); return g.measureText(String(t)).width; }, { maxW: K.card.maxW, maxH: K.card.maxH });
    g.restore();
    const avoid = [...marks.filter(o => o !== m && o.kind !== 'spotlight').flatMap(markBoxes), ...labelRects(), buddyBox()];
    const bounds = { x: 16, y: 16, w: innerWidth - 32, h: innerHeight - 32 };
    const anchor = { x: m.anchorX ?? innerWidth / 2, y: m.anchorY ?? innerHeight / 2 }, AIR = 12, size2 = { w: F.W + AIR * 2, h: F.H + AIR * 2 }; // with air around it
    const inQuiet = placeInQuiet(size2, anchor, quiet, avoid, bounds, space), r = inQuiet || placeSketch(anchor, size2, avoid, bounds), at = { x: r.x + AIR, y: r.y + AIR };
    const shownAt = {};
    F.nodes.forEach((n, i) => { shownAt[n.name] = 150 + M.stagger(i, F.nodes.length, m.segMs); });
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

  // The card's plate: overlayPlate fill at .985 (opaque: code never shows through), r 16, --shadow-2, title in type.title; card-local coordinates.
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

  // One cased card edge along pts, drawn on from t0 (calm: fades in); its head at the end, its label beside the
  // middle. Returns true once fully shown.
  function cardEdge(x, pts, t0, el, color, label, still, labels = null) {
    const cum = M.polyLengths(pts), len = cum[cum.length - 1] || 1, dur = still ? KM.calmMs : M.drawMs(len), u = clamp01((el - t0) / dur);
    if (u <= 0) return false;
    const p = still ? 1 : M.easeOutQuint(u), end = pts[pts.length - 1], back = M.partialPolyline(pts, Math.max(0, 1 - 10 / len), cum).pop();
    x.save(); if (still) x.globalAlpha *= u;
    const list = [M.partialPolyline(pts, p, cum)];
    if (p >= 1) list.push(headPts({ tip: end, ang: Math.atan2(end[1] - back[1], end[0] - back[0]) }, 10));
    x.lineCap = x.lineJoin = 'round';
    const paths = list.map(polyPath);
    x.strokeStyle = K.casingColor; x.lineWidth = K.thin + 4; paths.forEach(pp => x.stroke(pp));
    x.strokeStyle = color; x.lineWidth = K.thin; paths.forEach(pp => x.stroke(pp));
    if (label && u >= 1) {
      x.font = UI(13, '600'); x.fillStyle = K.card.edgeLabel; x.textAlign = 'center'; x.textBaseline = 'middle';
      // beside the edge's middle, off the line: above it (or to its right when it runs up and down)
      const a = M.partialPolyline(pts, 0.45, cum).pop(), b = M.partialPolyline(pts, 0.55, cum).pop(), mid = M.partialPolyline(pts, 0.5, cum).pop();
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      if (ny > 0 || (Math.abs(ny) < 0.3 && nx < 0)) { nx = -nx; ny = -ny; }
      const tw = x.measureText(label).width, lx = mid[0] + nx * (10 + Math.abs(nx) * tw / 2), ly = mid[1] + ny * 14;
      x.fillText(label, lx, ly);
      if (labels) labels[label + pts[0]] = { x: lx - tw / 2, y: ly - 9, w: tw, h: 18 }; // card-local: links back keep off it
    }
    x.restore();
    return u >= 1;
  }

  // A diagram node: ink rounded rect, 2.5 px outline, tone dot, headline label (the buddy's own look).
  function cardNode(x, b, name, color, u, still, outline = T.paper) {
    const [size, , weight] = T.type.headline, e = still ? 1 : M.easeOutQuint(u), s = 0.9 + 0.1 * e;
    x.save(); x.globalAlpha *= u; x.translate(b.x + b.w / 2, b.y + b.h / 2); x.scale(s, s); x.translate(-b.w / 2, -b.h / 2);
    x.fillStyle = T.ink; x.beginPath(); x.roundRect(0, 0, b.w, b.h, 10); x.fill();
    x.strokeStyle = outline; x.lineWidth = 2.5; x.stroke();
    x.fillStyle = color; x.beginPath(); x.arc(17, b.h / 2, 4.5, 0, Math.PI * 2); x.fill();
    x.font = UI(size, weight); x.fillStyle = T.text; x.textAlign = 'left'; x.textBaseline = 'middle';
    x.fillText(ellipsize(x, name, b.w - 42), 30, b.h / 2 + 1);
    x.restore();
  }
  const textAt = (x, text, cx, cy, size, color, maxW, align = 'center') => {
    x.font = cardFont(size); x.fillStyle = color; x.textAlign = align; x.textBaseline = 'middle';
    x.fillText(ellipsize(x, text, maxW), cx, cy);
  };

  // Edges and nodes at card time el (calm: each fades in at its staged time). Returns true when all is shown.
  function cardContent(x, m, C, el) {
    let done = true;
    const still = calm(), color = K.tones.accent, U = n => clamp01((el - C.shownAt[n]) / (still ? KM.calmMs : 220));
    // Meaning colours (Fetch->Done:ok, Done:ok): an edge or node tone, else the accent.
    const toned = t => K.tones[t] || color, nodeColor = name => toned((m.tones || {})[name]);
    const edge = (pts, from, to, label, tone) => { if (!cardEdge(x, pts, Math.max(C.shownAt[from], C.shownAt[to]) + 220, el, toned(tone), label, still, (C.edgeLabels ||= {}))) done = false; };
    if (C.kind === 'flow') {
      (m.edges || []).forEach(e => {
        const a = C.pos[e.from], b = C.pos[e.to];
        if (!a || !b || a === b) return;
        if (C.loopY != null && (C.back || []).includes(e.from + '->' + e.to)) { // a back edge: a loop under the nodes
          const ax = a.x + a.w / 2, bx = b.x + b.w / 2, r = 14, s = Math.sign(bx - ax) || 1, Y = C.loopY;
          return edge([[ax, a.y + a.h + 4], [ax, Y - r], [ax + s * r * 0.3, Y - r * 0.3], [ax + s * r, Y], [bx - s * r, Y], [bx - s * r * 0.3, Y - r * 0.3], [bx, Y - r], [bx, b.y + b.h + 4]], e.from, e.to, e.label, e.tone);
        }
        const [x1, y1, x2, y2] = edgeEnds(a, b);
        edge([[x1, y1], [x2, y2]], e.from, e.to, e.label, e.tone);
      });
    } else for (const e of C.edges) edge(e.pts, e.from, e.to, e.label, e.tone);
    if (C.kind === 'timeline') { // the axis draws first, then each event's tick, label and date
      const A = C.axis, u = still ? 1 : M.easeOutQuint(clamp01(el / 400));
      x.save(); x.lineCap = 'round';
      x.strokeStyle = K.casingColor; x.lineWidth = K.thin + 4; x.beginPath(); x.moveTo(A.x1, A.y); x.lineTo(A.x1 + (A.x2 - A.x1) * u, A.y); x.stroke();
      x.strokeStyle = color; x.lineWidth = K.thin; x.stroke();
      x.restore();
    }
    if (C.kind === 'bars') { x.save(); x.strokeStyle = T.overlayPlate.edge; x.lineWidth = 1; x.beginPath(); x.moveTo(C.x0, C.base + 0.5); x.lineTo(C.x1, C.base + 0.5); x.stroke(); x.restore(); }
    for (const n of C.nodes) {
      const u = U(n.name);
      if (u < 1) done = false;
      if (u <= 0) continue;
      const e = still ? 1 : M.easeOutQuint(u);
      if (C.kind === 'timeline') {
        x.save(); x.globalAlpha *= u;
        x.fillStyle = T.paper; x.beginPath(); x.arc(n.cx, C.axis.y, 8.5 * (0.6 + 0.4 * e), 0, Math.PI * 2); x.fill();
        x.fillStyle = nodeColor(n.name); x.beginPath(); x.arc(n.cx, C.axis.y, 6 * (0.6 + 0.4 * e), 0, Math.PI * 2); x.fill();
        textAt(x, n.name, n.cx, n.y + n.h / 2, T.type.headline[0], T.text, n.max);
        if (n.date) textAt(x, n.date, n.cx, n.dateRect.y + 9, T.type.body[0], T.muted, n.max);
        x.restore();
      } else if (C.kind === 'bars') { // bars grow from the baseline; value above, name below
        const h = n.h * e, r = Math.min(8, n.w / 4, h / 2);
        x.save(); x.globalAlpha *= u;
        x.fillStyle = color; x.beginPath(); x.roundRect(n.x, C.base - h, n.w, h, [r, r, 2, 2]); x.fill();
        x.strokeStyle = T.paper; x.lineWidth = 2.5; x.stroke();
        textAt(x, String(n.value), n.cx, C.base - h - 12, T.type.headline[0], T.text, n.max);
        textAt(x, n.name, n.cx, n.nameY, T.type.body[0], T.muted, n.max);
        x.restore();
      } else if (C.kind === 'compare') { // two columns in the first two category colours: heading node, bulleted points
        const col = K.cats[n.cat];
        cardNode(x, n, n.name, col, u, still, col);
        x.save(); x.globalAlpha *= u;
        n.points.forEach((p, k) => {
          x.save(); x.globalAlpha *= still ? 1 : clamp01((el - C.shownAt[n.name] - 90 * (k + 1)) / 200);
          x.fillStyle = col; x.beginPath(); x.arc(p.x + 12, p.y + p.h / 2, 3.5, 0, Math.PI * 2); x.fill();
          textAt(x, p.text, p.x + 24, p.y + p.h / 2, T.type.body[0], T.text, p.w - 30, 'left');
          x.restore();
        });
        x.restore();
      } else cardNode(x, n, n.name, nodeColor(n.name), u, still);
    }
    if (C.kind === 'compare' && !still && el < Math.max(...Object.values(C.shownAt)) + 90 * 5 + 200) done = false;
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
    linksBack(m, C, el, a * appear);
  }

  // ---------- v0.6 primitives (SPEC §10.5) ----------
  // After a mark's stroke is drawn (t: ms since then; Infinity when calm): its plates, lens, stamp and chevrons.
  // Placement order (§10.6.4): the mark's own label is placed already; plates and the lens next; the stamp last,
  // beside its target and off every plate.
  function extras(m, G, t, a) {
    if (G.route && m.playing && !calm() && !formOf(m, 'still')) chevrons(G, a);
    if (m.kind === 'callout') callout(m, t, a);
    if (formOf(m, 'zoom')) lens(m, t, a);
    if (formOf(m, 'fill')) regionChip(m, G, t, a);
    if (formOf(m, 'brace')) braceLabel(m, G, t, a);
    if (STAMPED.has(m.tone)) stamp(m, G, t, a);
  }

  // Appear like the overlay's plates: fade with scale s0 -> 1 over ms (calm: at once).
  const popAt = (t, ms = 220, s0 = 0.96) => { if (calm() || t === Infinity) return { a: 1, s: 1 }; const e = M.easeOutQuint(clamp01(t / ms)); return { a: e, s: s0 + (1 - s0) * e }; };
  function popped(r, { a, s }, fn) {
    if (a <= 0) return;
    g.save(); g.globalAlpha *= a;
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    g.translate(cx, cy); g.scale(s, s); g.translate(-cx, -cy);
    fn(); g.restore();
  }
  // A plate with a tone dot and one headline line at rect r (the round 4 plate, drawn by overlay.js).
  function dotPlate(r, color, text, size = T.type.headline[0], weight = T.type.headline[2]) {
    plate(r.x, r.y, r.w, r.h);
    drawParts([{ dot: color }, { text, size, weight: String(weight) }], r.x + T.overlayPlate.padX, r.y + r.h / 2);
  }
  const partW = (text, size = T.type.headline[0], weight = T.type.headline[2]) => { g.save(); g.font = UI(size, weight); const w = g.measureText(text).width; g.restore(); return w; };

  // A leader / connector: a lighter cased line (dash: dotted lines), drawn on to progress p.
  function leaderLine(pts, cum, p, color, dash, alpha = 1) {
    if (p <= 0 || pts.length < 2) return;
    g.save(); g.globalAlpha *= alpha; g.lineCap = g.lineJoin = 'round'; g.setLineDash(dash || []);
    const path = polyPath(p >= 1 ? pts : M.partialPolyline(pts, p, cum));
    g.strokeStyle = K.casingColor; g.lineWidth = K.leader.w + K.leader.casing; g.stroke(path);
    g.strokeStyle = color; g.lineWidth = K.leader.w; g.stroke(path);
    g.restore();
  }
  const leaderDur = cum => M.drawMs(cum[cum.length - 1] || 0) * 0.7;

  // Route chevrons: small white chevrons march along the shaft at 40 px/s while the route's segment is spoken.
  function chevrons(G, a) {
    const l = G.lines[0], L = l.cum[l.cum.length - 1], gap = 28, off = (lastNow * 0.04) % gap;
    g.save(); g.globalAlpha *= a; g.strokeStyle = K.casingColor; g.lineWidth = 1.7; g.lineCap = g.lineJoin = 'round';
    for (let d = off + 16; d < L - 26; d += gap) {
      const p = M.partialPolyline(l.pts, d / L, l.cum).pop(), q = M.partialPolyline(l.pts, (d - 3) / L, l.cum).pop();
      const k = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, tx = (p[0] - q[0]) / k, ty = (p[1] - q[1]) / k;
      g.beginPath(); g.moveTo(p[0] - tx * 2.2 - ty * 2.6, p[1] - ty * 2.2 + tx * 2.6); g.lineTo(p[0] + tx * 1.6, p[1] + ty * 1.6); g.lineTo(p[0] - tx * 2.2 + ty * 2.6, p[1] - ty * 2.2 - tx * 2.6); g.stroke();
    }
    g.restore();
  }

  // A placed plate (callout, lens) that a later mark of the answer landed under (or across its leader) is placed
  // again (once per new mark) and fades in at its new spot: it must never cover what Buddy points at.
  function movedOff(m, key, prop) {
    const P = m[prop];
    if (!P || P.none || P.n === marks.length) return;
    P.n = marks.length;
    const hit = b => overlapArea(b, P.r || P.rect) > 0 || P.pts.some((p, i) => i && segHits(P.pts[i - 1], p, b)); // under the plate or its leader
    if (P.crossed || !subjects([m]).some(hit)) return; // (a leader that had to cross something stays)
    forget(k => k === `${key}${m.uid}`);
    m[prop] = null; m.movedAt = lastNow;
  }
  const movedFade = m => (m.movedAt == null || calm() ? 1 : clamp01((lastNow - m.movedAt) / 250));

  // CALLOUT: ring (the mark), an elbow leader through empty space, then a one- or two-line plate in quiet space.
  function callout(m, t, a) {
    const P = T.overlayPlate, [hs, , hw] = T.type.headline, [bs, , bw] = T.type.body, DOT = 15, color = toneOf(m);
    movedOff(m, 'c', 'co');
    a *= movedFade(m);
    if (!m.co) {
      const lines = (m.lines || [m.label]).filter(Boolean);
      if (!lines.length) { m.co = { none: true }; return; }
      const w = Math.min(K.callout.maxW, Math.max(partW(lines[0], hs, hw), lines[1] ? partW(lines[1], bs, bw) : 0) + DOT + P.padX * 2), h = P.padY * 2 + 20 + (lines[1] ? 18 : 0);
      const others = subjects([m]);
      const rect = placeCallout({ w, h }, { x: m.x, y: m.y }, quiet, [...others, ...markBoxes(m), ...labelRects(), buddyBox()], bounds(), space, 320, others);
      const L = routeLeader({ x: m.x, y: m.y }, rect, space, others), pts = trimPolyline(L.pts, K.callout.ring + 4, 1);
      reserve(`c${m.uid}`, rect);
      m.co = { rect, lines, pts, cum: M.polyLengths(pts), crossed: L.crossed, n: marks.length };
    }
    if (m.co.none) return;
    const C = m.co, r = C.rect, dur = leaderDur(C.cum);
    leaderLine(C.pts, C.cum, t / dur, color, null, a);
    popped(r, popAt(t - dur * 0.6), () => {
      g.globalAlpha *= a;
      plate(r.x, r.y, r.w, r.h);
      const inner = r.w - P.padX * 2 - DOT;
      g.save(); g.font = UI(hs, hw); const l1 = ellipsize(g, C.lines[0], inner); g.font = UI(bs, bw); const l2 = C.lines[1] ? ellipsize(g, C.lines[1], inner) : ''; g.restore();
      drawParts([{ dot: color }, { text: l1, size: hs, weight: String(hw) }], r.x + P.padX, r.y + P.padY + 10);
      if (l2) { g.font = UI(bs, bw); g.fillStyle = T.muted; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(l2, r.x + P.padX + DOT, r.y + P.padY + 20 + 9); }
    });
  }

  // Zoom lens: the source's crop at 2-2.5x in quiet space off the source, sized so the whole source shows;
  // 18 px radius, 8 px white frame, 4 px accent rim, a dotted leader from the source, a "zoomed in" caption.
  function lens(m, t, a) {
    const Z = K.lens, EDGE = Z.frame + Z.rim, CAP = 36;
    movedOff(m, 'z', 'lz');
    a *= movedFade(m);
    if (!m.lz) {
      const src = m.cropBox || zoomSource(m), S = lensSize(src, { w: innerWidth, h: innerHeight }), own = markBoxes(m)[0];
      const W = S.w + EDGE * 2, H = S.h + EDGE * 2, others = subjects([m]), anchor = { x: src.x + src.w / 2, y: src.y + src.h / 2 };
      const avoid = [...others, ...markBoxes(m), ...labelRects(), buddyBox()], size = { w: W, h: H + CAP };
      // Inside the source's own region (a fill mark around it) when that has a clean quiet spot: never across a region edge.
      const reg = marks.map(o => formOf(o, 'fill') && !o.outAt && regionBox(o)).find(b => b && anchor.x >= b.x && anchor.x <= b.x + b.w && anchor.y >= b.y && anchor.y <= b.y + b.h);
      const qIn = reg ? quiet.map(q => { const x0 = Math.max(q.x, reg.x), y0 = Math.max(q.y, reg.y), x1 = Math.min(q.x + q.w, reg.x + reg.w), y1 = Math.min(q.y + q.h, reg.y + reg.h); return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; }).filter(q => q.w >= size.w && q.h >= size.h) : [];
      const rIn = qIn.length ? placeInQuiet(size, anchor, qIn, avoid, bounds(), space) : null;
      const r = rIn && !busyArea(rIn, space) && !avoid.some(o => overlapArea(o, rIn) > 0) ? rIn : placeCallout(size, anchor, quiet, avoid, bounds(), space, 480, others);
      const body = { x: r.x, y: r.y, w: W, h: H };
      // from the side of the source ring that gives the cheapest path through empty space
      const starts = [[own.x - 4, own.y + own.h / 2], [own.x + own.w + 4, own.y + own.h / 2], [own.x + own.w / 2, own.y - 4], [own.x + own.w / 2, own.y + own.h + 4]];
      const L = starts.map(([x, y]) => routeLeader({ x, y }, body, space, others)).reduce((a, b) => (b.cost < a.cost ? b : a));
      const pts = trimPolyline(L.pts, 2, 2);
      reserve(`z${m.uid}`, r);
      m.lz = { r, body, src, S, pts, cum: M.polyLengths(pts), crossed: L.crossed, n: marks.length };
    }
    const Lz = m.lz, dur = leaderDur(Lz.cum);
    leaderLine(Lz.pts, Lz.cum, t / dur, K.tones.accent, K.dots, a);
    if (!m.lensImg) return; // still decoding (a frame or two)
    const b = Lz.body, dpr = window.devicePixelRatio || 1, M2 = 40;
    if (!m.lensBmp || m.lensBmp.dpr !== dpr) {
      const c = new OffscreenCanvas(Math.ceil((b.w + M2 * 2) * dpr), Math.ceil((b.h + M2 * 2) * dpr)), x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, M2 * dpr, M2 * dpr);
      for (const s of T.shadows[2]) { x.save(); x.shadowColor = s.color; x.shadowBlur = s.blur * dpr; x.shadowOffsetX = FAR * dpr; x.shadowOffsetY = s.y * dpr; x.fillStyle = T.ink; x.beginPath(); x.roundRect(-FAR, 0, b.w, b.h, Z.radius); x.fill(); x.restore(); }
      x.fillStyle = K.tones.accent; x.beginPath(); x.roundRect(0, 0, b.w, b.h, Z.radius); x.fill();
      x.fillStyle = K.casingColor; x.beginPath(); x.roundRect(Z.rim, Z.rim, b.w - Z.rim * 2, b.h - Z.rim * 2, Z.radius - Z.rim); x.fill();
      const iw = b.w - EDGE * 2, ih = b.h - EDGE * 2, img = m.lensImg;
      const fx = Math.min(1, iw / (Lz.src.w * Lz.S.scale)), fy = Math.min(1, ih / (Lz.src.h * Lz.S.scale)); // < 1 only when cut (cropped)
      x.save(); x.beginPath(); x.roundRect(EDGE, EDGE, iw, ih, Math.max(4, Z.radius - EDGE)); x.clip();
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, img.width * (1 - fx) / 2, img.height * (1 - fy) / 2, img.width * fx, img.height * fy, EDGE, EDGE, iw, ih);
      x.restore();
      m.lensBmp = { dpr, c };
    }
    const pp = popAt(t - dur * 0.6, 260, 0.92);
    popped(b, pp, () => { g.globalAlpha *= a; g.drawImage(m.lensBmp.c, b.x - M2, b.y - M2, b.w + M2 * 2, b.h + M2 * 2); });
    const text = m.label ? `${m.label}, zoomed in` : 'zoomed in', [, , cw] = T.type.headline, w = partW(text, 13, cw) + T.overlayPlate.padX * 2;
    const cr = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h + 6, w, h: 28 };
    popped(cr, pp, () => { g.globalAlpha *= a; plate(cr.x, cr.y, cr.w, cr.h); drawParts([{ text, size: 13, weight: String(cw) }], cr.x + T.overlayPlate.padX, cr.y + cr.h / 2); });
  }

  // Region map name chip: type.title with a tinted dot, near the region's bottom centre (or top, or middle:
  // least busy and off other plates).
  function regionChip(m, G, t, a) {
    if (!m.label) return;
    const P = T.overlayPlate, [ts, , tw] = T.type.title, color = toneOf(m);
    if (!m.chip) {
      g.save(); g.font = `${tw} ${ts}px ${T.fontDisplay}`; const w = g.measureText(m.label).width + 15 + P.padX * 2; g.restore();
      const h = 26 + P.padY * 2, R = G.region, B = bounds(), cx = R.x + R.w / 2 - w / 2;
      const clampR = r => ({ ...r, x: Math.max(B.x, Math.min(r.x, B.x + B.w - r.w)), y: Math.max(B.y, Math.min(r.y, B.y + B.h - r.h)) });
      const cands = [R.y + R.h - 18 - h, R.y + 40, R.y + R.h / 2 - h / 2].map(y => clampR({ x: cx, y, w, h }));
      const avoid = [...labelRects(), ...subjects([m]), buddyBox()];
      const score = r => busyArea(r, space) / 16 + avoid.reduce((s, o) => s + overlapArea(r, o), 0);
      const rect = cands.reduce((b, r) => (score(r) < score(b) ? r : b));
      reserve(`r${m.uid}`, rect);
      m.chip = { rect };
    }
    const r = m.chip.rect;
    popped(r, popAt(t), () => {
      g.globalAlpha *= a;
      plate(r.x, r.y, r.w, r.h);
      g.fillStyle = color; g.beginPath(); g.arc(r.x + P.padX + 4, r.y + r.h / 2, 4.5, 0, Math.PI * 2); g.fill();
      g.font = `${tw} ${ts}px ${T.fontDisplay}`; g.fillStyle = T.text; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(m.label, r.x + P.padX + 15, r.y + r.h / 2 + 1);
    });
  }

  // Brace label: one plate just beyond the brace's tip.
  function braceLabel(m, G, t, a) {
    if (!m.label) return;
    const P = T.overlayPlate;
    if (!m.bl) {
      const w = partW(m.label) + 15 + P.padX * 2, h = 20 + P.padY * 2, [tx, ty] = G.brace.tip, [ox, oy] = G.brace.out, B = bounds();
      const at = ox ? { x: ox > 0 ? tx + 10 : tx - 10 - w, y: ty - h / 2, w, h } : { x: tx - w / 2, y: oy > 0 ? ty + 10 : ty - 10 - h, w, h };
      const placed = [...labelRects(), ...subjects([m])], cands = [0, 1, -1, 2, -2].map(k => { // at the tip, else slid along the brace
        const r = { ...at, x: at.x + (ox ? 0 : k * (w / 2 + 8)), y: at.y + (ox ? k * (h + 6) : 0) };
        return { ...r, x: Math.max(B.x, Math.min(r.x, B.x + B.w - w)), y: Math.max(B.y, Math.min(r.y, B.y + B.h - h)) };
      });
      const rect = cands.find(r => !placed.some(o => overlapArea(o, r) > 0)) || placeLabel({ x: tx, y: ty }, { w, h }, [...placed, buddyBox()], B, 10, space);
      reserve(`k${m.uid}`, rect);
      m.bl = { rect };
    }
    const r = m.bl.rect;
    popped(r, popAt(t), () => { g.globalAlpha *= a; dotPlate(r, toneOf(m), m.label); });
  }

  // Stamp glyphs (stamp-local coords, radius r): check, cross, '!', a drawn lightbulb.
  function glyph(x, tone, r) {
    const k = r / 17;
    x.save(); x.scale(k, k); x.strokeStyle = x.fillStyle = T.ink; x.lineCap = x.lineJoin = 'round'; x.lineWidth = 3.4;
    x.beginPath();
    if (tone === 'ok') { x.moveTo(-7, 0.5); x.lineTo(-2.2, 5.5); x.lineTo(7.5, -5.5); x.stroke(); }
    else if (tone === 'no') { x.moveTo(-5.5, -5.5); x.lineTo(5.5, 5.5); x.moveTo(5.5, -5.5); x.lineTo(-5.5, 5.5); x.stroke(); }
    else if (tone === 'warn') { x.moveTo(0, -8); x.lineTo(0, 2.5); x.stroke(); x.beginPath(); x.arc(0, 7.5, 2.1, 0, Math.PI * 2); x.fill(); }
    else { // tip: a lightbulb
      x.lineWidth = 2.4;
      x.arc(0, -2.5, 6.2, Math.PI * 0.78, Math.PI * 2.22); x.lineTo(2.4, 4.6); x.lineTo(-2.4, 4.6); x.closePath(); x.stroke();
      x.beginPath(); x.moveTo(-2.6, 7.6); x.lineTo(2.6, 7.6); x.stroke();
      x.lineWidth = 1.8; x.beginPath(); x.moveTo(-1.6, -2.5); x.lineTo(0, -0.6); x.lineTo(1.6, -2.5); x.stroke();
    }
    x.restore();
  }
  // A stamp disc (tone fill, 3 px white outline, soft shadow, ink glyph) baked once per tone and screen scale.
  const stampBmps = {};
  function stampBitmap(tone, r) {
    const dpr = window.devicePixelRatio || 1, key = `${tone}:${r}:${dpr}`;
    if (stampBmps[key]) return stampBmps[key];
    const S = K.stamp, R = r + S.outline, half = R + 10, c = new OffscreenCanvas(Math.ceil(half * 2 * dpr), Math.ceil(half * 2 * dpr)), x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, half * dpr, half * dpr);
    x.save(); x.shadowColor = K.shadow.color; x.shadowBlur = K.shadow.blur * dpr; x.shadowOffsetY = K.shadow.y * dpr;
    x.fillStyle = K.casingColor; x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.fill(); x.restore();
    x.fillStyle = K.tones[tone]; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.fill();
    glyph(x, tone, r);
    return (stampBmps[key] = { c, half });
  }
  // Where the stamp goes: beside its target (a region's chip, a brace's label, an arrow's head), on the ring of a
  // round target, off every plate, its own badge and other marks, and off the screen's text where it can.
  function stampSpot(m, G) {
    if (m.st) return;
    const S = K.stamp, R = S.r + S.outline;
    const target = (formOf(m, 'fill') && m.chip?.rect) || (formOf(m, 'brace') && m.bl?.rect) || (m.kind === 'arrow' ? markBoxes(m).pop() : markBoxes(m)[0]);
    if (!target) return;
    const B = K.badge.r + K.badge.gap, badge = m.step || G.ways ? [{ x: G.badgeAt[0] - B, y: G.badgeAt[1] - B, w: B * 2, h: B * 2 }] : [];
    const c = placeStamp(target, R, [...labelRects(), ...subjects([m]), ...badge, buddyBox()], bounds(), 6, space, m.kind === 'circle' || m.kind === 'callout' || m.kind === 'pin');
    const rect = { x: c.x - R, y: c.y - R, w: R * 2, h: R * 2 };
    reserve(`s${m.uid}`, rect);
    m.st = { ...c, rect };
  }
  function stamp(m, G, t, a) {
    const S = K.stamp, R = S.r;
    stampSpot(m, G);
    if (!m.st) return;
    const sp = t === Infinity || calm() ? 1 : M.springIn(t, T.motion.springSoft.k, T.motion.springSoft.c);
    if (t <= 0) return;
    const bm = stampBitmap(m.tone, R), sc = 0.6 + 0.4 * sp, rot = ((S.from + (S.angle - S.from) * sp) * Math.PI) / 180;
    g.save(); g.globalAlpha *= a * (t === Infinity ? 1 : clamp01(t / 120)); g.translate(m.st.x, m.st.y); g.rotate(rot); g.scale(sc, sc);
    g.drawImage(bm.c, -bm.half, -bm.half, bm.half * 2, bm.half * 2); g.restore();
  }

  // Auto legend (§10.5): only when 2+ of the meanings show; one plate row of stamp glyphs and words, placed by
  // the label registry near the marks.
  function drawLegend(now) {
    const live = marks.filter(m => m.start != null && !m.outAt && !exempt(m) && STAMPED.has(m.tone) && (calm() || now - m.start >= geom(m).dur));
    const tones = legendTones(live), sig = tones.join(' ');
    if (!tones.length) { if (legend) { forget(k => k === 'legend'); legend = null; } return; }
    const P = T.overlayPlate, r = 9, GAP = 14, [, , hw] = T.type.headline;
    // placed again when the meanings change, a later mark lands under it or a later plate (a new label) touches it
    const plates = labelRects();
    if (!legend || legend.sig !== sig || (legend.n !== marks.length && subjects().some(b => overlapArea(b, legend.rect) > 0))
      || (legend.k !== plates.length && plates.some(r => r !== legend.rect && overlapArea(r, legend.rect) > 0))) {
      forget(k => k === 'legend');
      const items = tones.map(t => ({ t, w: r * 2 + 6 + partW(WORDS[t], 13, hw) }));
      const w = items.reduce((s, i) => s + i.w, 0) + GAP * (items.length - 1) + P.padX * 2, h = 20 + P.padY * 2;
      const boxes = live.flatMap(markBoxes), x2 = Math.max(...boxes.map(b => b.x + b.w)), y2 = Math.max(...boxes.map(b => b.y + b.h));
      const rect = placeCallout({ w, h }, { x: x2, y: y2 }, quiet, [...labelRects(), ...subjects(), buddyBox()], bounds(), space, 240);
      reserve('legend', rect);
      legend = { sig, tones, items, rect, t0: legend && legend.sig === sig ? legend.t0 : now, n: marks.length };
    }
    legend.n = marks.length; legend.k = labelRects().length;
    const L = legend, rc = L.rect;
    popped(rc, popAt(now - L.t0), () => {
      plate(rc.x, rc.y, rc.w, rc.h);
      let x = rc.x + P.padX;
      for (const it of L.items) {
        const cy = rc.y + rc.h / 2;
        g.fillStyle = K.tones[it.t]; g.beginPath(); g.arc(x + r, cy, r, 0, Math.PI * 2); g.fill();
        g.save(); g.translate(x + r, cy); g.rotate((K.stamp.angle * Math.PI) / 180); glyph(g, it.t, r); g.restore();
        drawParts([{ text: WORDS[it.t], size: 13, weight: String(hw) }], x + r * 2 + 6, cy);
        x += it.w + GAP;
      }
    });
  }

  // Links back (§10.6.6): faint dotted connectors from up to 2 live marks whose label shares a word with a node.
  function linksBack(m, C, el, a) {
    if (!m.links) {
      const last = Math.max(...Object.values(C.shownAt));
      if (!calm() && el < last + 300) return;
      const out = [];
      for (const o of marks) {
        if (out.length >= K.link.max) break;
        if (o.start == null || o.outAt || exempt(o) || !o.label) continue;
        const n = C.nodes.find(nd => sharedWord(o.label, nd.name));
        if (!n) continue;
        // The connector ends at the card's edge (never through the card) and the shared node gets a soft ring.
        const rect = { x: C.x + n.x, y: C.y + n.y, w: n.w, h: n.h }, card = { x: C.x, y: C.y, w: C.W, h: C.H }, sb = markBoxes(o)[0], cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
        const from = { x: Math.max(sb.x, Math.min(cx, sb.x + sb.w)), y: Math.max(sb.y, Math.min(cy, sb.y + sb.h)) };
        const L = routeLeader(from, card, space, subjects([o, m]));
        if (L.crossed || L.cost - M.polyLengths(L.pts).at(-1) / 100 > K.link.busy) continue; // only through empty space: never across the screen's text or another mark (busy cells, not length)
        const pts = trimPolyline(L.pts, 4, 4);
        out.push({ pts, cum: M.polyLengths(pts), crossed: L.crossed, t0: el, node: rect });
      }
      m.links = out;
    }
    for (const l of m.links) {
      const p = calm() ? 1 : (el - l.t0) / leaderDur(l.cum), r = l.node;
      leaderLine(l.pts, l.cum, p, K.tones.accent, K.dots, a * K.link.alpha);
      if (p < 1) continue;
      g.save(); g.globalAlpha *= a * 0.7; g.strokeStyle = K.tones.accent; g.lineWidth = 2; g.beginPath(); g.roundRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 13); g.stroke(); g.restore();
    }
  }

  // ---------- gesture demo (SPEC §10.7) ----------
  // An ARROW with `demo`: the buddy flies to its start, presses, glides along the drawn path with the arrow as its
  // trail, releases, holds and goes home (overlay.js runs the buddy; helpers.demo returns its state each frame).
  // Calm, or the buddy is busy pointing: a plain arrow (m.demo false). Once done it pulses like any finished mark.
  function drawDemo(m, now) {
    const G = geom(m);
    if (m.demo == null) m.demo = !calm() && G.lines.length && demo ? demo({ pts: G.lines[0].pts, cum: G.lines[0].cum, color: toneOf(m) }) || false : false;
    const st = m.demo && m.demo();
    if (!st || st.phase === 'done' || st.phase === 'hold') { m.demo = false; m.start = now - G.dur; m.demoEnd = { u: st ? st.u : 1 }; return drawMark(m, G.dur, m.level * (m.outAt ? 1 - clamp01((now - m.outAt) / m.outMs) : 1)); }
    m.demoState = st;
    if (st.phase === 'fly') return; // the buddy is on its way to the start: nothing drawn yet
    g.save(); g.globalAlpha *= m.level * (m.outAt ? 1 - clamp01((now - m.outAt) / m.outMs) : 1);
    paint(g, m, G, Math.max(0.002, st.u), st.phase === 'release' ? 1 - st.down : 0, 'ink');
    g.restore();
  }

  // ---------- frame ----------
  function draw(now) {
    const dt = Math.min(100, now - (lastNow || now)); lastNow = now;
    if (!marks.length) { if (legend) { forget(k => k === 'legend'); legend = null; } return; }
    const isCalm = calm();
    // Staged reveal: mark i of the n in its segment shows at arrive + stagger(i, n, segMs).
    for (const m of marks) {
      if (m.start != null) continue;
      const n = marks.filter(x => x.group === m.group).length, at = m.arrive + M.stagger(m.order, n, m.segMs, KM.staggerMin, KM.staggerMax);
      if (now < at) continue;
      m.start = at; m.shownAt = now;
      if (m.kind !== 'sketch' && shown) shown(m.label || (m.lines && m.lines[0]) || '', toneOf(m)); // the caption tints the words that name it
      if (structure(m)) continue;
      const live = marks.filter(x => !structure(x) && !x.pinned && x.start != null && !x.outAt);
      if (live.length > K.live) { live[0].outAt = now; live[0].outMs = KM.recedeMs; } // one past the cap: the oldest fades out
    }
    // Focus follows speech: older segments recede to 55 % (not in calm, not after speech is done).
    // Held (the user is talking) everything dims; pinned marks recede while newer marks show.
    const latest = Math.max(0, ...marks.filter(x => !exempt(x) && !x.pinned).map(x => x.group));
    const fresh = marks.some(x => !x.pinned && !x.outAt && x.start != null);
    for (const m of marks) {
      const want = held ? KM.recede : m.pinned ? (fresh ? KM.recede : 1) : isCalm || settled || exempt(m) || m.group === latest ? 1 : KM.recede, step = dt * (1 - KM.recede) / KM.recedeMs;
      m.level = isCalm ? want : m.level < want ? Math.min(want, m.level + step) : Math.max(want, m.level - step);
    }
    const gone = marks.filter(m => m.outAt && now - m.outAt >= m.outMs);
    if (gone.length) drop(m => gone.includes(m));
    const alpha = (m, el) => m.level * (m.outAt ? 1 - clamp01((now - m.outAt) / m.outMs) : 1) * (isCalm ? clamp01(el / KM.calmMs) : 1);
    for (const m of marks) if (m.kind === 'spotlight' && m.start != null) drawSpotlight(m, now - m.start, alpha(m, Infinity)); // under everything else
    for (const m of marks) m.playing = !settled && !held && !m.pinned && m.group === latest; // its segment is being spoken (route chevrons)
    for (const m of marks) if (m.start != null && !exempt(m)) (m.kind === 'arrow' && formOf(m, 'demo') && m.demo !== false ? drawDemo(m, now) : drawMark(m, now - m.start, alpha(m, now - m.start)));
    for (const m of marks) if (m.kind === 'sketch' && m.start != null) drawSketch(m, now - m.start, alpha(m, Infinity));
    drawLegend(now);
  }

  window.buddyInk = {
    init(ctx, helpers) { g = ctx; ({ pill, reserve, forget, labelRects, calm, plate, drawParts, shown, demo } = helpers); buddyBox = helpers.box; },
    stepFor: id => steps.get(id),
    active: () => marks.length > 0, // overlay.js keeps drawing at full rate while marks are up
    obstacles: () => marks.filter(m => m.kind !== 'spotlight').flatMap(markBoxes), // a spotlight frames the marks: labels may sit inside it
    grid: () => space,
    draw,
    // For the preview: the live marks, and each one's core strokes / discs (legibility masks).
    marks: () => marks,
    // For the preview: placed callouts, lenses, stamps, the legend and diagram links back (with their leaders).
    extras: () => ({
      callouts: marks.filter(m => m.co).map(m => ({ uid: m.uid, rect: m.co.rect, pts: m.co.pts, crossed: m.co.crossed })),
      lenses: marks.filter(m => m.lz).map(m => ({ uid: m.uid, rect: m.lz.r, body: m.lz.body, src: m.lz.src, size: m.lz.S, img: !!m.lensImg, pts: m.lz.pts, crossed: m.lz.crossed })),
      stamps: marks.filter(m => m.st).map(m => ({ uid: m.uid, tone: m.tone, rect: m.st.rect })),
      chips: marks.filter(m => m.chip?.rect || m.bl?.rect).map(m => ({ uid: m.uid, rect: (m.chip || m.bl).rect })),
      legend: legend && { tones: legend.tones, rect: legend.rect },
      links: marks.filter(m => m.links).flatMap(m => m.links.map(l => ({ pts: l.pts, crossed: l.crossed }))),
    }),
    cores: () => marks.filter(m => m.start != null && !exempt(m)).map(m => {
      const G = geom(m);
      return { uid: m.uid, kind: m.kind, tone: m.tone || 'accent', lines: strokesAt(m, G, 1, 1), dash: formOf(m, 'link') ? K.dots : m.tone === 'no' ? K.dash : null, casing: K.casing, pinOutline: K.pin.outline, discs: G.discs, fill: G.fill, badge: m.step ? { x: G.badgeAt[0], y: G.badgeAt[1], r: K.badge.r } : null, box: G.box };
    }),
  };
})();
