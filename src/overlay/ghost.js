// A proposed action (SPEC §9.5): the buddy itself flies to the target, the target gets a soft highlight (a 2 px
// accent ring at 70 % with an 18 % fill, scaling in 0.9 -> 1, fading 200 ms after the action), and a pill says
// what it will do in plain words ('Send', "Type 'hello'"). Keycaps [Enter] [Esc] only on a pill that waits; an
// unasked step with its phrase in the caption shows no pill at all. A risky one gets a small danger dot and a
// danger ring (the spoken question asks), nothing else red. Drags keep a dashed
// path arrow, scrolls keep chevrons; typing and key presses show just the pill by the buddy. Drawing only: the
// overlay stays click-through. Loaded after layout.js and before overlay.js, which calls buddyGhost.draw each
// frame before the buddy and buddyGhost.label after it, so the pill avoids where the buddy is this frame.
(function () {
  let g, pill, forget, reserve, anchor, box, fly, release, arrived, calm, captioned, demoing, ghost = null, leaving = null, placedFor = null;
  const clear = fade => { forget(k => k === 'ghost' || k.startsWith('ghost-target'), fade); placedFor = null; };
  const targeted = a => !!a && !(a.kind === 'type' || a.kind === 'key' || a.x == null);

  buddy.on('action-pending', a => {
    clear(true); leaving = null;
    ghost = { ...a, t0: performance.now() };
    // A DRAG acts itself out (SPEC §10.7): asked, the pill shows on arrival and the demo plays once while it waits;
    // unasked, the demo is the glide and the arrival (main fires) comes at its end. Calm: overlay.js drops the demo.
    if (a.kind === 'drag' && a.x2 != null) {
      const pts = [[a.x, a.y], [a.x2, a.y2]], d = { pts, cum: buddyMotion.polyLengths(pts), tl: buddyMotion.demoTimeline(pts), color: color(a), t0: null };
      fly(a.waits ? { x: a.x, y: a.y, arriveId: a.id, demo: { ...d, after: 'start' } } : { x: a.x, y: a.y, demo: { ...d, after: 'end', arriveId: a.id } });
    } else if (targeted(ghost)) fly({ x: a.x, y: a.y, arriveId: a.id });
  });
  buddy.on('action-clear', () => {
    if (!ghost) return;
    clear(true);
    if (targeted(ghost)) { leaving = { ...ghost, t1: performance.now() }; release(); }
    ghost = null;
  });

  const T = () => buddyTheme;
  const color = a => (a.risky ? T().danger : T().accent);
  const rgba = (hex, al) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${al})`;

  function highlight(a, x, y, s, r = 20) {
    g.save(); g.translate(x, y); g.scale(s, s);
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2);
    g.fillStyle = rgba(color(a), 0.18); g.fill();
    g.strokeStyle = rgba(color(a), 0.7); g.lineWidth = 2; g.stroke();
    g.restore();
  }

  function dashedArrow(a, x1, y1, x2, y2, now) {
    const ang = Math.atan2(y2 - y1, x2 - x1), sx = x1 + Math.cos(ang) * 22, sy = y1 + Math.sin(ang) * 22;
    const ex = x2 - Math.cos(ang) * 22, ey = y2 - Math.sin(ang) * 22;
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.setLineDash([7, 6]); g.lineDashOffset = calm() ? 0 : -now / 40;
    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 5; g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke();
    g.strokeStyle = rgba(color(a), 0.9); g.lineWidth = 2.5; g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke();
    g.setLineDash([]); g.beginPath();
    g.moveTo(ex - Math.cos(ang - 0.5) * 11, ey - Math.sin(ang - 0.5) * 11); g.lineTo(ex, ey); g.lineTo(ex - Math.cos(ang + 0.5) * 11, ey - Math.sin(ang + 0.5) * 11);
    g.stroke(); g.restore();
  }

  // Three chevrons below (down) or above (up) the target, rippling in the scroll direction.
  function chevrons(a, x, y, down, now) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = rgba(color(a), 0.9); g.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      const k = down ? i : 2 - i, cy = y + (down ? 38 : -30) + i * 9, d = down ? 6 : -6;
      const al = g.globalAlpha;
      g.globalAlpha = al * (calm() ? 0.8 : 0.35 + 0.65 * ((Math.sin(now / 160 - k * 1.1) + 1) / 2));
      g.beginPath(); g.moveTo(x - 8, cy - d / 2); g.lineTo(x, cy + d / 2); g.lineTo(x + 8, cy - d / 2); g.stroke();
      g.globalAlpha = al;
    }
    g.restore();
  }

  function drawTarget(a, alpha, s, now) {
    g.save(); g.globalAlpha *= alpha;
    if (a.kind === 'drag') { dashedArrow(a, a.x, a.y, a.x2, a.y2, now); highlight(a, a.x2, a.y2, s, 14); }
    highlight(a, a.x, a.y, s);
    if (a.kind === 'scroll') chevrons(a, a.x, a.y, a.notches > 0, now);
    g.restore();
  }

  window.buddyGhost = {
    init(ctx, helpers) { g = ctx; ({ pill, forget, reserve, anchor, box, fly, release, arrived, calm, captioned, demoing } = helpers); },
    active: () => !!ghost,
    target: () => (targeted(ghost) ? { x: ghost.x, y: ghost.y } : null),
    // The target highlight (and the one fading out). Its area is reserved so no label covers it.
    draw(now) {
      if (leaving) {
        const al = calm() ? 0 : 1 - (now - leaving.t1) / 200;
        if (al <= 0) leaving = null; else drawTarget(leaving, al, 1, now);
      }
      if (!targeted(ghost)) return;
      const e = calm() ? 1 : 1 - Math.pow(1 - Math.min(1, (now - ghost.t0) / 200), 3);
      drawTarget(ghost, e, 0.9 + 0.1 * e, now);
      reserve('ghost-target', { x: ghost.x - 24, y: ghost.y - 24, w: 48, h: ghost.kind === 'scroll' ? 90 : 48 });
      if (ghost.kind === 'drag') reserve('ghost-target-end', { x: ghost.x2 - 18, y: ghost.y2 - 18, w: 36, h: 36 });
    },
    // The pill, once the buddy is there: placed again whenever the buddy's footprint moved since it was placed.
    label(now) {
      if (!ghost) return;
      const t = targeted(ghost);
      if (t && !arrived()) return;
      const th = buddyTheme;
      // An unasked step whose phrase is on screen needs no pill: the highlight and the caption name it.
      if (!ghost.waits && t && captioned()) { forget(k => k === 'ghost', true); placedFor = null; return; }
      const parts = [
        ...(ghost.risky ? [{ dot: th.danger }] : []),
        { text: ghost.text || ghost.label, weight: '600' },
        ...(ghost.waits ? [{ sp: 12 }, { key: 'Enter' }, { sp: 4 }, { key: 'Esc' }] : []),
      ];
      const b = box();
      if (placedFor && !demoing() && (Math.abs(b.x - placedFor.x) > 2 || Math.abs(b.y - placedFor.y) > 2 || Math.abs(b.w - placedFor.w) > 2)) forget(k => k === 'ghost', 'move');
      placedFor = { ...b };
      const p = t ? { x: ghost.x, y: ghost.y } : anchor();
      if (!p) return;
      pill(p.x, p.y, parts, 'ghost', t ? 28 : 12, now);
    },
  };
})();
