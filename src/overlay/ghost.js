// Ghost of a proposed action: a translucent blue arrow cursor with a pulsing dashed ring at the target
// and a pill "click Save · Enter ✓ · Esc ✕". Drags get a dashed arrow, scrolls get chevrons, and typing
// or key presses show just the pill by the buddy. Drawing only: the overlay stays click-through.
// Loaded after layout.js and before overlay.js, which calls buddyGhost.draw each frame.
(function () {
  const BLUE = '#2563eb';
  let g, bubble, forget, anchor, ghost = null;

  buddy.on('action-pending', a => { forget(k => k === 'ghost'); ghost = { ...a, t0: performance.now() }; });
  buddy.on('action-clear', () => { forget(k => k === 'ghost'); ghost = null; });

  // Classic arrow pointer with its tip at (x, y).
  function cursorShape(x, y, alpha) {
    const pts = [[0, 0], [0, 22], [5.5, 17], [9.5, 26], [13, 24.5], [9, 16], [16, 16]];
    g.save(); g.translate(x, y); g.globalAlpha *= alpha;
    g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.closePath();
    g.fillStyle = BLUE; g.shadowColor = 'rgba(37,99,235,0.6)'; g.shadowBlur = 10; g.fill();
    g.shadowBlur = 0; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
    g.restore();
  }

  function ring(x, y, now) {
    const r = 21 + Math.sin(now / 220) * 3; // 18-24 px
    g.save(); g.setLineDash([5, 4]); g.lineDashOffset = -now / 40;
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 4.5; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = BLUE; g.lineWidth = 2.5; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    g.restore();
  }

  function dashedArrow(x1, y1, x2, y2, now) {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    g.save(); g.lineCap = 'round'; g.setLineDash([9, 7]); g.lineDashOffset = -now / 30;
    g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 5.5; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.strokeStyle = BLUE; g.lineWidth = 3; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.setLineDash([]); g.beginPath();
    g.moveTo(x2 - Math.cos(ang - 0.5) * 14, y2 - Math.sin(ang - 0.5) * 14); g.lineTo(x2, y2); g.lineTo(x2 - Math.cos(ang + 0.5) * 14, y2 - Math.sin(ang + 0.5) * 14);
    g.stroke(); g.restore();
  }

  // Three chevrons below (down) or above (up) the pointer, rippling in the scroll direction.
  function chevrons(x, y, down, now) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = BLUE; g.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const k = down ? i : 2 - i, cy = y + (down ? 40 : -24) + i * 11, d = down ? 7 : -7;
      g.globalAlpha = 0.35 + 0.65 * ((Math.sin(now / 160 - k * 1.1) + 1) / 2);
      g.beginPath(); g.moveTo(x - 10, cy - d / 2); g.lineTo(x, cy + d / 2); g.lineTo(x + 10, cy - d / 2); g.stroke();
    }
    g.restore();
  }

  window.buddyGhost = {
    init(ctx, helpers) { g = ctx; ({ bubble, forget, anchor } = helpers); },
    active: () => !!ghost,
    draw(now) {
      if (!ghost) return;
      // auto: it runs by itself in a moment (Autopilot, an approved plan), so only Esc is offered.
      const a = Math.min(1, (now - ghost.t0) / 200), text = ghost.auto ? `${ghost.label} · Esc ✕` : `${ghost.label} · Enter ✓ · Esc ✕`;
      g.save(); g.globalAlpha = a;
      if (ghost.kind === 'type' || ghost.kind === 'key' || ghost.x == null) {
        const p = anchor();
        g.restore();
        if (p) bubble(p.x, p.y, text, 'ghost');
        return;
      }
      if (ghost.kind === 'drag') dashedArrow(ghost.x, ghost.y, ghost.x2, ghost.y2, now);
      ring(ghost.kind === 'drag' ? ghost.x2 : ghost.x, ghost.kind === 'drag' ? ghost.y2 : ghost.y, now);
      if (ghost.kind === 'scroll') chevrons(ghost.x, ghost.y, ghost.notches > 0, now);
      cursorShape(ghost.x, ghost.y, 0.55);
      g.restore();
      bubble(ghost.x, ghost.y, text, 'ghost');
    },
  };
})();
