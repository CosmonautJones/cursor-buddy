// Ghost of a proposed action: the buddy's pointer (full paper outline, lighter fill) with a pulsing dashed
// ring at the target and a pill "click Save · Enter ✓ · Esc ✕". Risky actions get the danger color on the
// ring, arrow, chevrons and the pill's rule. Drags get a dashed arrow, scrolls get chevrons, and typing or key
// presses show just the pill by the buddy. Drawing only: the overlay stays click-through.
// Loaded after layout.js and before overlay.js, which calls buddyGhost.draw each frame before the buddy and
// buddyGhost.label after it, so the pill avoids where the buddy (and its face pill) is this frame.
(function () {
  let g, bubble, forget, reserve, anchor, pointer, box, ghost = null, placedFor = null;
  const clear = () => { forget(k => k === 'ghost' || k.startsWith('ghost-target')); placedFor = null; };

  buddy.on('action-pending', a => { clear(); ghost = { ...a, t0: performance.now() }; });
  buddy.on('action-clear', () => { clear(); ghost = null; });

  const color = () => (ghost.risky ? buddyTheme.danger : buddyTheme.accent);

  function ring(x, y, now) {
    const r = 21 + Math.sin(now / 220) * 3; // 18-24 px
    g.save(); g.setLineDash([5, 4]); g.lineDashOffset = -now / 40;
    g.strokeStyle = 'rgba(31,31,31,0.8)'; g.lineWidth = 5; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = color(); g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.restore();
  }

  function dashedArrow(x1, y1, x2, y2, now) {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    g.save(); g.lineCap = 'round'; g.setLineDash([9, 7]); g.lineDashOffset = -now / 30;
    g.strokeStyle = 'rgba(31,31,31,0.8)'; g.lineWidth = 6; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.strokeStyle = color(); g.lineWidth = 3; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.setLineDash([]); g.beginPath();
    g.moveTo(x2 - Math.cos(ang - 0.5) * 14, y2 - Math.sin(ang - 0.5) * 14); g.lineTo(x2, y2); g.lineTo(x2 - Math.cos(ang + 0.5) * 14, y2 - Math.sin(ang + 0.5) * 14);
    g.stroke(); g.restore();
  }

  // Three chevrons below (down) or above (up) the pointer, rippling in the scroll direction.
  function chevrons(x, y, down, now) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = color(); g.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const k = down ? i : 2 - i, cy = y + (down ? 40 : -24) + i * 11, d = down ? 7 : -7;
      g.globalAlpha = 0.35 + 0.65 * ((Math.sin(now / 160 - k * 1.1) + 1) / 2);
      g.beginPath(); g.moveTo(x - 10, cy - d / 2); g.lineTo(x, cy + d / 2); g.lineTo(x + 10, cy - d / 2); g.stroke();
    }
    g.restore();
  }

  const targeted = () => !(ghost.kind === 'type' || ghost.kind === 'key' || ghost.x == null);

  window.buddyGhost = {
    init(ctx, helpers) { g = ctx; ({ bubble, forget, reserve, anchor, pointer, box } = helpers); },
    active: () => !!ghost,
    // The target: ring, arrow, chevrons and the ghost pointer. Their areas are reserved so no label covers them.
    draw(now) {
      if (!ghost || !targeted()) return;
      const a = Math.min(1, (now - ghost.t0) / 200), drag = ghost.kind === 'drag';
      g.save(); g.globalAlpha = a;
      if (drag) dashedArrow(ghost.x, ghost.y, ghost.x2, ghost.y2, now);
      ring(drag ? ghost.x2 : ghost.x, drag ? ghost.y2 : ghost.y, now);
      if (ghost.kind === 'scroll') chevrons(ghost.x, ghost.y, ghost.notches > 0, now);
      pointer(ghost.x, ghost.y, { fillAlpha: 0.85 });
      g.restore();
      reserve('ghost-target', { x: ghost.x - 26, y: ghost.y - 26, w: 52, h: ghost.kind === 'scroll' ? 90 : 52 });
      if (drag) reserve('ghost-target-end', { x: ghost.x2 - 26, y: ghost.y2 - 26, w: 52, h: 52 });
    },
    // The pill, after the buddy is drawn: placed again whenever the buddy's footprint moved since it was placed.
    label(now) {
      if (!ghost) return;
      // auto: it runs by itself in a moment (Autopilot, an approved plan), so only Esc is offered.
      const text = ghost.auto ? `${ghost.label} · Esc ✕` : `${ghost.label} · Enter ✓ · Esc ✕`;
      const b = box();
      if (placedFor && (Math.abs(b.x - placedFor.x) > 2 || Math.abs(b.y - placedFor.y) > 2 || Math.abs(b.w - placedFor.w) > 2)) forget(k => k === 'ghost');
      placedFor = { ...b };
      const p = targeted() ? { x: ghost.x, y: ghost.y } : anchor();
      if (!p) return;
      g.save(); g.globalAlpha = Math.min(1, (now - ghost.t0) / 200);
      bubble(p.x, p.y, text, 'ghost', ghost.risky ? 'danger' : undefined, targeted() ? 28 : 12);
      g.restore();
    },
  };
})();
